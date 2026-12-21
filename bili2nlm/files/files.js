/**
 * 独立本地文件导入页面（零额外权限）
 * - 支持多选与拖拽导入文档 / 音频 / 图片（单文件 ≤ 200 MiB）
 * - 顶部双态分段「导入同一笔记本 | 每文件新建笔记本」，
 *   后者默认按去扩展名文件名各自新建（同名自动去重合并），单行可懒挂载 combobox 改选已有笔记本
 */
import {
  LOCAL_FILE_ACCEPT,
  formatFileSize,
  normalizeNotebookTitleKey,
  runLocalFileImportBatch,
  validateLocalFile,
} from '../utils/local-files.js';
import {
  createNotebookByMode,
  getNotebookHomeUrlForSettings,
  getNotebookOriginsForSettings,
  isOfficialApiMode,
  uploadFileSourceByMode,
} from '../utils/notebook-provider.js';
import { buildNotebookCacheKey } from '../utils/import-jobs.js';
import { getValidAuthContext } from '../utils/official-auth.js';
import { STORAGE_KEY, getSettings } from '../utils/storage.js';

const ext = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);

const engineBadgeEl = $('files-engine-badge');
const openNlmLinkEl = $('files-open-nlm-link');
const permBannerEl = $('files-permission-banner');
const grantPermBtnEl = $('files-grant-perm-btn');
const hintBannerEl = $('files-hint-banner');
const hintTextEl = $('files-hint-text');
const dropzoneEl = $('files-dropzone');
const fileInputEl = $('file-input');
const skipNoticeEl = $('files-skip-notice');
const refreshBtnEl = $('files-refresh-btn');
const modeSingleBtnEl = $('target-mode-single');
const modePerFileBtnEl = $('target-mode-per-file');
const globalComboSlotEl = $('global-combobox-slot');
const perFileHintEl = $('per-file-hint');
const queueCardEl = $('files-queue-card');
const queueTitleEl = $('files-queue-title');
const clearBtnEl = $('files-clear-btn');
const queueListEl = $('files-queue-list');
const submitBtnEl = $('files-submit-btn');
const statusBoxEl = $('files-status-box');
const statusTextEl = $('files-status-text');
const statusActionsEl = $('files-status-actions');

fileInputEl.accept = LOCAL_FILE_ACCEPT;

const state = {
  settings: null,
  notebooks: [],
  notebooksLoading: false,
  loadSeq: 0,
  pendingSettingsRefresh: false,
  targetMode: 'single',
  globalTarget: {
    mode: 'existing',
    notebookId: '',
    notebookTitle: '',
    newNotebookTitle: '',
  },
  singleCreatedNotebook: null,
  items: [],
  nextItemId: 1,
  activePickerItemId: null,
  activeRowPicker: null,
  busy: false,
};

const globalCombobox = globalThis.__GNC_NOTEBOOK_COMBOBOX__.createNotebookCombobox({
  onChange(sel) {
    state.globalTarget = {
      mode: sel.mode,
      notebookId: sel.notebookId,
      notebookTitle: sel.notebookTitle,
      newNotebookTitle: sel.newNotebookTitle,
    };
    const nextKey = sel.mode === 'new' ? normalizeNotebookTitleKey(sel.newNotebookTitle) : '';
    if (!nextKey || state.singleCreatedNotebook?.titleKey !== nextKey) {
      state.singleCreatedNotebook = null;
    }
    updateSubmitState();
  },
  onSubmit() {
    if (!submitBtnEl.disabled) handleImport();
  },
});
globalComboSlotEl.appendChild(globalCombobox.el);

function clearEl(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

function createEl(tag, className = '', text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function showStatus(phase, message, actions = []) {
  statusBoxEl.className = `clip-status ${phase}`;
  statusTextEl.textContent = message;
  clearEl(statusActionsEl);
  for (const act of actions) statusActionsEl.appendChild(act);
  statusBoxEl.classList.remove('hidden');
}

function hideStatus() {
  statusBoxEl.classList.add('hidden');
}

function createLinkAction(url, text = '打开笔记本 ↗') {
  const a = createEl('a', 'clip-link', text);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function createBtnAction(text, onClick, className = 'btn-mini') {
  const btn = createEl('button', className, text);
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

function buildErrorActions(errInfo, retryFn) {
  const isOfficial = isOfficialApiMode(state.settings);
  const code = errInfo?.errorCode || '';
  const actions = [];
  if (code === 'PERMISSION_REQUIRED') {
    actions.push(createBtnAction('授权', () => requestNotebookPermissions()));
  } else if (!isOfficial && (code === 'AUTH_REQUIRED' || code === 'PAGE_DRIFT')) {
    actions.push(
      createLinkAction(
        errInfo?.notebookHomeUrl || getNotebookHomeUrlForSettings(state.settings),
        '登录 Gemini Notebook ↗'
      )
    );
  } else if (
    code === 'CONFIG_REQUIRED' ||
    code === 'PERMISSION_DENIED' ||
    (isOfficial && code === 'AUTH_REQUIRED')
  ) {
    actions.push(
      createBtnAction('前往设置', () => {
        ext.runtime.sendMessage({ action: 'OPEN_OPTIONS' }).catch(() => {});
      })
    );
  }
  if (retryFn) actions.push(createBtnAction('重试', retryFn));
  return actions;
}

function syncHeader() {
  const s = state.settings || {};
  openNlmLinkEl.href = getNotebookHomeUrlForSettings(s);
  if (isOfficialApiMode(s)) {
    engineBadgeEl.textContent = s.gcpProjectId || '官方 API';
    engineBadgeEl.title = s.gcpProjectId ? `官方 API · ${s.gcpProjectId}` : '官方 API';
  } else {
    const label = `账号 #${s.googleAccountIndex ?? 0}`;
    engineBadgeEl.textContent = label;
    engineBadgeEl.title = label;
  }
}

async function checkNotebookPermissions() {
  if (!ext?.permissions?.contains || !state.settings) return true;
  const origins = getNotebookOriginsForSettings(state.settings);
  try {
    const checks = await Promise.all(
      origins.map((origin) => ext.permissions.contains({ origins: [origin] }))
    );
    const granted = checks.every(Boolean);
    permBannerEl.classList.toggle('hidden', granted);
    return granted;
  } catch {
    permBannerEl.classList.add('hidden');
    return true;
  }
}

async function requestNotebookPermissions() {
  if (!ext?.permissions?.request || !state.settings) return false;
  try {
    await ext.permissions.request({ origins: getNotebookOriginsForSettings(state.settings) });
    const granted = await checkNotebookPermissions();
    if (granted) {
      await loadNotebooks(true);
    }
    return granted;
  } catch {
    return false;
  }
}

function closeActiveRowPicker() {
  state.activePickerItemId = null;
  state.activeRowPicker = null;
}

function syncGlobalCombobox() {
  globalCombobox.setNotebooks(state.notebooks, {
    lastNotebookId: state.settings?.lastNotebookId || '',
    loading: state.notebooksLoading,
  });
  const sel = globalCombobox.getSelection();
  state.globalTarget = {
    mode: sel.mode,
    notebookId: sel.notebookId,
    notebookTitle: sel.notebookTitle,
    newNotebookTitle: sel.newNotebookTitle,
  };
}

function applySettingsContext(nextSettings) {
  if (!nextSettings) return false;
  const prevKey = state.settings ? buildNotebookCacheKey(state.settings) : '';
  const nextKey = buildNotebookCacheKey(nextSettings);
  state.settings = nextSettings;
  syncHeader();
  if (prevKey && prevKey !== nextKey) {
    state.singleCreatedNotebook = null;
    state.notebooks = [];
    closeActiveRowPicker();
    for (const item of state.items) {
      item.targetOverride = null;
      item.resolvedNotebookId = '';
      item.resolvedNotebookTitle = '';
    }
    globalCombobox.setSelection({ mode: 'existing', notebookId: nextSettings.lastNotebookId || '' });
    syncGlobalCombobox();
    return true;
  }
  return false;
}

function prependNotebookLocal(nb) {
  if (!nb?.id) return;
  state.notebooks = [
    { id: nb.id, title: nb.title || '新建笔记本', emoji: '📓', sourceCount: null },
    ...state.notebooks.filter((n) => n.id !== nb.id),
  ];
}

async function loadNotebooks(forceRefresh = false) {
  if (state.busy) return;
  const seq = ++state.loadSeq;
  state.notebooksLoading = true;
  refreshBtnEl.disabled = true;
  syncGlobalCombobox();
  updateSubmitState();

  try {
    const contextChanged = applySettingsContext(await getSettings());
    if (seq !== state.loadSeq || state.busy) return;
    if (contextChanged) await checkNotebookPermissions();
    if (seq !== state.loadSeq || state.busy) return;
    const res = await ext.runtime.sendMessage({ action: 'LIST_NOTEBOOKS', forceRefresh });
    if (seq !== state.loadSeq || state.busy) return;
    state.notebooksLoading = false;
    if (!res?.ok) {
      syncGlobalCombobox();
      if (contextChanged) renderQueue();
      updateSubmitState();
      showStatus('error', res?.errorMessage || '获取笔记本列表失败', buildErrorActions(res, () => loadNotebooks(true)));
      return;
    }
    let switched = contextChanged;
    const currentKey = buildNotebookCacheKey(state.settings);
    if (res.contextKey && res.contextKey !== currentKey) {
      const fresh = await getSettings();
      if (seq !== state.loadSeq || state.busy) return;
      if (buildNotebookCacheKey(fresh) !== res.contextKey) {
        syncGlobalCombobox();
        renderQueue();
        updateSubmitState();
        showStatus('warn', '账号或模式已变更，请刷新笔记本列表后再导入。', [
          createBtnAction('刷新', () => loadNotebooks(true)),
        ]);
        return;
      }
      switched = applySettingsContext(fresh) || switched;
      await checkNotebookPermissions();
      if (seq !== state.loadSeq || state.busy) return;
    }
    state.notebooks = res.notebooks || [];
    if (!isOfficialApiMode(state.settings) && res.accountEmail) engineBadgeEl.textContent = res.accountEmail;
    if (state.notebooks.length === 0 && state.globalTarget.mode === 'existing') {
      globalCombobox.setSelection({ mode: 'new', newNotebookTitle: state.items[0]?.stem || '新建笔记本' });
    } else if (state.globalTarget.mode === 'existing' && !state.notebooks.some((n) => n.id === state.globalTarget.notebookId)) {
      const hasLast = state.settings?.lastNotebookId && state.notebooks.some((n) => n.id === state.settings.lastNotebookId);
      globalCombobox.setSelection({ mode: 'existing', notebookId: hasLast ? state.settings.lastNotebookId : state.notebooks[0]?.id || '' });
    }
    syncGlobalCombobox();
    if (state.targetMode === 'per-file' || switched) renderQueue();
    updateSubmitState();
  } catch (err) {
    if (seq !== state.loadSeq || state.busy) return;
    state.notebooksLoading = false;
    syncGlobalCombobox();
    updateSubmitState();
    showStatus('error', err?.message || '获取笔记本列表失败', [createBtnAction('重试', () => loadNotebooks(true))]);
  }
}

function getActionableItems() {
  return state.items.filter((i) => i.status === 'pending' || i.status === 'error');
}

function updateSubmitState() {
  const hasItems = state.items.length > 0;
  queueCardEl.classList.toggle('hidden', !hasItems);
  queueTitleEl.textContent = `已选 ${state.items.length} 个文件`;
  refreshBtnEl.disabled = state.busy || state.notebooksLoading;
  clearBtnEl.disabled = state.busy;
  modeSingleBtnEl.disabled = state.busy;
  modePerFileBtnEl.disabled = state.busy;
  const pendingItems = state.items.filter((i) => i.status === 'pending');
  const failedItems = state.items.filter((i) => i.status === 'error');
  const actionable = pendingItems.length + failedItems.length;
  const canSingleTarget = state.globalTarget.mode === 'new' || Boolean(state.globalTarget.notebookId);
  const targetReady = state.targetMode === 'per-file' || canSingleTarget;
  submitBtnEl.disabled = state.busy || state.notebooksLoading || actionable === 0 || !targetReady;
  if (state.busy) submitBtnEl.textContent = '上传中...';
  else if (actionable === 0 && hasItems) submitBtnEl.textContent = '全部已导入';
  else if (pendingItems.length === 0 && failedItems.length > 0) submitBtnEl.textContent = `重试失败项 (${failedItems.length})`;
  else submitBtnEl.textContent = `导入 ${actionable} 个文件`;
}

function setTargetMode(mode) {
  if (state.busy) return;
  const isPerFile = mode === 'per-file';
  state.targetMode = isPerFile ? 'per-file' : 'single';
  closeActiveRowPicker();
  modeSingleBtnEl.classList.toggle('active', !isPerFile);
  modePerFileBtnEl.classList.toggle('active', isPerFile);
  modeSingleBtnEl.setAttribute('aria-selected', String(!isPerFile));
  modePerFileBtnEl.setAttribute('aria-selected', String(isPerFile));
  globalComboSlotEl.classList.toggle('hidden', isPerFile);
  perFileHintEl.classList.toggle('hidden', !isPerFile);
  renderQueue();
  updateSubmitState();
}

function renderStatusLabel(status) {
  if (status === 'uploading') return '上传中…';
  if (status === 'success') return '已导入';
  if (status === 'error') return '失败';
  return '待导入';
}

function mountRowPicker(item, containerEl) {
  const picker = globalThis.__GNC_NOTEBOOK_COMBOBOX__.createNotebookCombobox({
    onChange(sel) {
      if (sel.mode === 'existing' && sel.notebookId) {
        item.targetOverride = {
          kind: 'existing',
          notebookId: sel.notebookId,
          notebookTitle: sel.notebookTitle || sel.notebookId,
        };
        item.resolvedNotebookId = '';
        item.resolvedNotebookTitle = '';
      } else if (sel.mode === 'new') {
        item.targetOverride = null;
        if (sel.newNotebookTitle) item.customNewTitle = sel.newNotebookTitle;
        item.resolvedNotebookId = '';
        item.resolvedNotebookTitle = '';
      }
      closeActiveRowPicker();
      renderQueue();
    },
  });
  picker.setDefaultNewTitle(item.customNewTitle || item.stem);
  picker.setNotebooks(state.notebooks, {
    lastNotebookId: state.settings?.lastNotebookId || '',
    loading: state.notebooksLoading,
  });
  if (item.targetOverride?.kind === 'existing' && item.targetOverride.notebookId) {
    picker.setSelection({
      mode: 'existing',
      notebookId: item.targetOverride.notebookId,
    });
  }
  state.activeRowPicker = picker;
  containerEl.appendChild(picker.el);
}

function toggleRowPicker(itemId) {
  if (state.activePickerItemId === itemId) closeActiveRowPicker();
  else state.activePickerItemId = itemId;
  renderQueue();
}

function renderQueue() {
  clearEl(queueListEl);
  const canPickExisting = state.notebooks.length > 0;
  for (const item of state.items) {
    const li = createEl('li', 'file-row');
    li.dataset.itemId = String(item.id);
    const head = createEl('div', 'file-row-head');
    const info = createEl('div', 'file-row-info');
    const nameEl = createEl('span', 'file-row-name', item.filename);
    nameEl.title = item.filename;
    info.append(nameEl, createEl('span', 'file-row-size', formatFileSize(item.size)));
    const removeBtn = createBtnAction('×', () => {
      if (state.activePickerItemId === item.id) closeActiveRowPicker();
      state.items = state.items.filter((x) => x.id !== item.id);
      renderQueue();
      updateSubmitState();
    }, 'file-row-remove');
    removeBtn.setAttribute('aria-label', `移除 ${item.filename}`);
    removeBtn.disabled = state.busy;
    head.append(info, createEl('span', `file-row-status ${item.status}`, renderStatusLabel(item.status)), removeBtn);
    li.appendChild(head);

    if (state.targetMode === 'per-file' && item.status !== 'success') {
      const targetRow = createEl('div', 'file-row-target');
      const locked = state.busy;
      if (item.targetOverride?.kind === 'existing' && item.targetOverride.notebookId) {
        const title = item.targetOverride.notebookTitle || item.targetOverride.notebookId;
        const pill = createEl('span', 'file-row-existing-pill', `→ 📓 ${title}`);
        pill.title = title;
        targetRow.appendChild(pill);
        if (canPickExisting) {
          const btn = createBtnAction('改选', () => toggleRowPicker(item.id), 'btn-mini file-row-action-btn');
          btn.disabled = locked;
          targetRow.appendChild(btn);
        }
        const resetBtn = createBtnAction('恢复新建', () => {
          item.targetOverride = null;
          item.resolvedNotebookId = '';
          item.resolvedNotebookTitle = '';
          if (state.activePickerItemId === item.id) closeActiveRowPicker();
          renderQueue();
        }, 'btn-mini file-row-action-btn');
        resetBtn.disabled = locked;
        targetRow.appendChild(resetBtn);
      } else {
        const titleInput = createEl('input', 'text-input file-row-title-input');
        titleInput.type = 'text';
        titleInput.value = item.customNewTitle;
        titleInput.placeholder = item.stem;
        titleInput.disabled = locked || Boolean(item.resolvedNotebookId);
        titleInput.addEventListener('input', () => { item.customNewTitle = titleInput.value; });
        targetRow.appendChild(titleInput);
        if (canPickExisting) {
          const pickBtn = createBtnAction('选已有', () => toggleRowPicker(item.id), 'btn-mini file-row-action-btn');
          pickBtn.disabled = locked;
          targetRow.appendChild(pickBtn);
        }
      }
      li.appendChild(targetRow);
      if (state.activePickerItemId === item.id && !locked) {
        const pickerWrap = createEl('div', 'file-row-picker-wrap');
        mountRowPicker(item, pickerWrap);
        li.appendChild(pickerWrap);
      }
    }
    if (item.status === 'error' && item.errorMessage) {
      li.appendChild(createEl('div', 'file-row-error', item.errorMessage));
    }
    queueListEl.appendChild(li);
  }
}

function addFiles(fileList) {
  const skipped = [];
  let added = 0;
  for (const file of Array.from(fileList || [])) {
    const check = validateLocalFile(file);
    if (!check.ok) {
      skipped.push(`${check.filename}：${check.reason}`);
      continue;
    }
    const duplicate = state.items.some(
      (x) =>
        x.filename === check.filename &&
        x.size === check.size &&
        x.lastModified === (file.lastModified || 0)
    );
    if (duplicate) continue;

    state.items.push({
      id: state.nextItemId++,
      file,
      filename: check.filename,
      stem: check.stem,
      mimeType: check.mimeType,
      size: check.size,
      lastModified: file.lastModified || 0,
      customNewTitle: check.stem,
      targetOverride: null,
      resolvedNotebookId: '',
      resolvedNotebookTitle: '',
      status: 'pending',
      errorMessage: '',
    });
    added += 1;
  }

  if (skipped.length > 0) {
    skipNoticeEl.textContent = `已跳过 ${skipped.length} 个不支持的文件：\n${skipped.join('\n')}`;
    skipNoticeEl.classList.remove('hidden');
  } else if (added > 0) {
    skipNoticeEl.classList.add('hidden');
  }

  if (added > 0) {
    if (state.items.length === added || (state.globalTarget.mode === 'new' && !state.globalTarget.newNotebookTitle)) {
      globalCombobox.setDefaultNewTitle(state.items[0].stem);
    }
    renderQueue();
    updateSubmitState();
  }
}

function applyHintFilename(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return;
  hintTextEl.textContent = `当前打开的本地文件：${clean} — 请将其拖入下方区域或点击选择。`;
  hintBannerEl.classList.remove('hidden');
}

async function handleImport() {
  const batchItems = getActionableItems();
  if (state.busy || state.notebooksLoading || batchItems.length === 0) return;

  state.busy = true;
  closeActiveRowPicker();
  renderQueue();
  updateSubmitState();

  const importSettings = { ...state.settings };
  const batchMode = state.targetMode;
  const capturedTarget = { ...state.globalTarget };
  const capturedTitleKey =
    capturedTarget.mode === 'new'
      ? normalizeNotebookTitleKey(capturedTarget.newNotebookTitle || batchItems[0]?.stem || '新建笔记本')
      : '';
  const cachedCreatedId =
    batchMode === 'single' && capturedTitleKey && state.singleCreatedNotebook?.titleKey === capturedTitleKey
      ? state.singleCreatedNotebook.id
      : '';

  let batchResult;
  let deferredRefresh = false;
  try {
    const hasPerm = await checkNotebookPermissions();
    if (!hasPerm) {
      showStatus('error', 'Firefox 尚未授予站点访问权限，请先点击「授权」后再上传。', [
        createBtnAction('授权', () => requestNotebookPermissions()),
      ]);
      return;
    }

    const batchAuthContext = isOfficialApiMode(importSettings)
      ? await getValidAuthContext(importSettings)
      : undefined;
    const seedItems = state.items.filter(
      (i) => i.status === 'success' && i.resolvedNotebookId && i.targetOverride?.kind !== 'existing'
    );
    showStatus('info', `正在导入 ${batchItems.length} 个文件...`);
    batchResult = await runLocalFileImportBatch({
      items: batchItems,
      seedItems,
      targetMode: batchMode,
      globalTarget: { ...capturedTarget, createdNotebookId: cachedCreatedId },
      createNotebook: (title) => createNotebookByMode(title, importSettings, { authContext: batchAuthContext }),
      uploadFile: async (notebookId, item) => {
        const buffer = await item.file.arrayBuffer();
        return uploadFileSourceByMode(notebookId, item.filename, buffer, importSettings, {
          mimeType: item.mimeType,
          authContext: batchAuthContext,
          waitForActive: false,
        });
      },
      onNotebookCreated(created) {
        if (batchMode === 'single' && capturedTitleKey) {
          state.singleCreatedNotebook = { titleKey: capturedTitleKey, id: created.id, title: created.title };
        }
        prependNotebookLocal(created);
      },
      onItemUpdate(id, update) {
        const target = state.items.find((x) => x.id === id);
        if (!target) return;
        target.status = update.status || target.status;
        if (typeof update.errorMessage === 'string') target.errorMessage = update.errorMessage;
        else if (update.status === 'uploading' || update.status === 'success') target.errorMessage = '';
        if (update.resolvedNotebookId) target.resolvedNotebookId = update.resolvedNotebookId;
        if (update.resolvedNotebookTitle) target.resolvedNotebookTitle = update.resolvedNotebookTitle;
        renderQueue();
      },
    });
  } catch (err) {
    showStatus(
      'error',
      err?.message || '导入失败',
      buildErrorActions({ errorCode: err?.code || '', errorMessage: err?.message || '' }, handleImport)
    );
    return;
  } finally {
    state.busy = false;
    if (state.pendingSettingsRefresh) {
      state.pendingSettingsRefresh = false;
      deferredRefresh = true;
      loadNotebooks(false);
    }
    renderQueue();
    updateSubmitState();
  }

  if (!batchResult) return;
  if (
    !deferredRefresh &&
    batchResult.lastNotebookId &&
    state.settings &&
    buildNotebookCacheKey(state.settings) === buildNotebookCacheKey(importSettings)
  ) {
    state.settings.lastNotebookId = batchResult.lastNotebookId;
    state.settings.lastNotebookTitle = batchResult.lastNotebookTitle || batchResult.lastNotebookId;
  }
  if (batchResult.createdNotebooks.length > 0 || batchResult.lastNotebookId) {
    ext.runtime
      .sendMessage({
        action: 'RECORD_LOCAL_IMPORT',
        apiMode: importSettings.apiMode,
        gcpProjectId: importSettings.gcpProjectId,
        originAccountIndex: importSettings.googleAccountIndex,
        createdNotebooks: batchResult.createdNotebooks,
        lastNotebookId: batchResult.lastNotebookId,
        lastNotebookTitle: batchResult.lastNotebookTitle,
      })
      .catch(() => {});
  }
  if (!deferredRefresh) {
    const currentTitleKey =
      state.globalTarget.mode === 'new'
        ? normalizeNotebookTitleKey(state.globalTarget.newNotebookTitle || batchItems[0]?.stem || '新建笔记本')
        : '';
    if (
      batchMode === 'single' &&
      batchResult.failedCount === 0 &&
      capturedTitleKey &&
      state.singleCreatedNotebook?.titleKey === capturedTitleKey &&
      currentTitleKey === capturedTitleKey
    ) {
      globalCombobox.setSelection({ mode: 'existing', notebookId: state.singleCreatedNotebook.id });
      state.singleCreatedNotebook = null;
    }
    syncGlobalCombobox();
    updateSubmitState();
  }

  if (batchResult.succeeded > 0 && batchResult.failedCount === 0) {
    const actions = batchResult.lastNotebookUrl ? [createLinkAction(batchResult.lastNotebookUrl)] : [];
    const suffix = batchMode === 'per-file' && batchResult.createdNotebooks.length > 0
      ? `（新建 ${batchResult.createdNotebooks.length} 个笔记本）` : '';
    showStatus('success', `已导入 ${batchResult.succeeded} 个文件${suffix}，后台解析中`, actions);
  } else if (batchResult.succeeded > 0) {
    const actions = batchResult.lastNotebookUrl ? [createLinkAction(batchResult.lastNotebookUrl)] : [];
    actions.push(createBtnAction('重试失败项', handleImport));
    showStatus('warn', `已导入 ${batchResult.succeeded}/${batchResult.total} 个文件，失败 ${batchResult.failedCount} 个`, actions);
  } else {
    showStatus('error', batchResult.lastError?.errorMessage || '导入失败', buildErrorActions(batchResult.lastError, handleImport));
  }
}

async function init() {
  state.settings = await getSettings();
  syncHeader();
  applyHintFilename(new URLSearchParams(window.location.search).get('hint'));
  ext.runtime?.onMessage?.addListener((msg) => {
    if (msg?.type === 'GNC_LOCAL_FILE_HINT') applyHintFilename(msg.hintFilename);
  });
  ext.storage?.onChanged?.addListener((changes, area) => {
    if (area !== 'local' || !changes?.[STORAGE_KEY]?.newValue) return;
    const next = changes[STORAGE_KEY].newValue;
    if (!state.settings || buildNotebookCacheKey(next) === buildNotebookCacheKey(state.settings)) return;
    if (state.busy) {
      state.pendingSettingsRefresh = true;
      return;
    }
    loadNotebooks(false);
  });

  globalCombobox.setSelection({ mode: 'existing', notebookId: state.settings.lastNotebookId || '' });
  await checkNotebookPermissions();
  await loadNotebooks(false);
  updateSubmitState();

  grantPermBtnEl.addEventListener('click', requestNotebookPermissions);
  refreshBtnEl.addEventListener('click', () => { hideStatus(); loadNotebooks(true); });
  modeSingleBtnEl.addEventListener('click', () => setTargetMode('single'));
  modePerFileBtnEl.addEventListener('click', () => setTargetMode('per-file'));
  submitBtnEl.addEventListener('click', handleImport);
  clearBtnEl.addEventListener('click', () => {
    if (state.busy) return;
    closeActiveRowPicker();
    state.items = [];
    state.singleCreatedNotebook = null;
    skipNoticeEl.classList.add('hidden');
    hideStatus();
    renderQueue();
    updateSubmitState();
  });

  dropzoneEl.addEventListener('click', (e) => { if (e.target !== fileInputEl) fileInputEl.click(); });
  dropzoneEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInputEl.click(); }
  });
  for (const evt of ['dragenter', 'dragover']) {
    dropzoneEl.addEventListener(evt, (e) => { e.preventDefault(); dropzoneEl.classList.add('is-dragover'); });
  }
  dropzoneEl.addEventListener('dragleave', (e) => {
    if (!dropzoneEl.contains(e.relatedTarget)) dropzoneEl.classList.remove('is-dragover');
  });
  dropzoneEl.addEventListener('drop', (e) => {
    e.preventDefault();
    dropzoneEl.classList.remove('is-dragover');
    if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
  });
  fileInputEl.addEventListener('change', () => {
    if (fileInputEl.files?.length) addFiles(fileInputEl.files);
    fileInputEl.value = '';
  });
}

init();

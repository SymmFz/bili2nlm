/**
 * Popup「剪藏」Tab 逻辑模块
 * - 识别当前标签页类型（普通网页 / YouTube / B 站 / 不支持）
 * - 支持 URL / 网页正文（Markdown）切换并记住上次选择
 * - 支持已有/新建笔记本导入、手动粘贴文本与批量 URL 导入
 */
import { openLocalFileImporter } from '../utils/context-menus.js';
import { parseLocalFileUrl } from '../utils/local-files.js';
import { getNotebookHomeUrlForSettings } from '../utils/notebook-provider.js';
import { getAccountEmailMap } from '../utils/storage.js';
import { classifyUrl, parseBatchUrls } from '../utils/web-clipper.js';

const ext = globalThis.browser ?? globalThis.chrome;

export function initClipTab({
  getCachedSettings,
  persistSettings,
  onNeedSettings,
  onRequestPermission,
  onAccountEmailsUpdated,
  autoLoadNotebooks = true,
}) {
  const pageBadgeEl = document.getElementById('clip-page-badge');
  const engineBadgeEl = document.getElementById('clip-engine-badge');
  const pageTitleEl = document.getElementById('clip-page-title');
  const pageUrlEl = document.getElementById('clip-page-url');
  const webModeRowEl = document.getElementById('clip-web-mode-row');
  const modeUrlBtn = document.getElementById('clip-mode-url');
  const modeArticleBtn = document.getElementById('clip-mode-article');

  const refreshBtn = document.getElementById('clip-refresh-btn');
  const comboboxSlotEl = document.getElementById('clip-notebook-combobox-slot');
  const submitBtn = document.getElementById('clip-submit-btn');
  const localFilesBtn = document.getElementById('clip-local-files-btn');

  const statusBoxEl = document.getElementById('clip-status-box');
  const statusIconEl = document.getElementById('clip-status-icon');
  const statusTextEl = document.getElementById('clip-status-text');
  const statusActionsEl = document.getElementById('clip-status-actions');

  const manualDetailsEl = document.getElementById('manual-clip-details');
  const manualTabTextBtn = document.getElementById('manual-tab-text');
  const manualTabBatchBtn = document.getElementById('manual-tab-batch');
  const manualTextPane = document.getElementById('manual-text-pane');
  const manualBatchPane = document.getElementById('manual-batch-pane');
  const manualTextTitleEl = document.getElementById('manual-text-title');
  const manualTextBodyEl = document.getElementById('manual-text-body');
  const manualTextSubmitBtn = document.getElementById('manual-text-submit');
  const manualBatchUrlsEl = document.getElementById('manual-batch-urls');
  const manualBatchHintEl = document.getElementById('manual-batch-hint');
  const manualBatchSubmitBtn = document.getElementById('manual-batch-submit');

  const state = {
    tabId: null,
    pageKind: 'unsupported',
    pageTitle: '',
    pageUrl: '',
    localFileHint: '',
    webClipMode: 'url',
    targetMode: 'existing',
    notebooks: [],
    notebooksLoaded: false,
    notebooksLoading: false,
    selectedNotebookId: '',
    newNotebookTitle: '',
    accountEmail: null,
    busy: false,
  };

  const combobox = globalThis.__GNC_NOTEBOOK_COMBOBOX__.createNotebookCombobox({
    onChange(sel) {
      state.targetMode = sel.mode;
      state.selectedNotebookId = sel.notebookId;
      state.newNotebookTitle = sel.newNotebookTitle;
      renderWebMode();
      updateSubmitDisabled();
    },
    onSubmit() {
      if (!submitBtn.disabled) {
        handleCurrentPageImport();
      }
    },
  });
  comboboxSlotEl.appendChild(combobox.el);

  function createSmallSvg(kind, size = 14) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'ui-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const specs = {
      external: [
        ['path', { d: 'M15 3h6v6' }],
        ['path', { d: 'M10 14 21 3' }],
        ['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }],
      ],
      info: [
        ['circle', { cx: '12', cy: '12', r: '9' }],
        ['path', { d: 'M12 16v-4M12 8h.01' }],
      ],
      success: [
        ['circle', { cx: '12', cy: '12', r: '9' }],
        ['path', { d: 'm9 12 2 2 4-4' }],
      ],
      warn: [
        ['circle', { cx: '12', cy: '12', r: '9' }],
        ['path', { d: 'M12 8v4M12 16h.01' }],
      ],
      error: [
        ['circle', { cx: '12', cy: '12', r: '9' }],
        ['path', { d: 'm15 9-6 6M9 9l6 6' }],
      ],
    };
    for (const [tag, attrs] of specs[kind] || specs.info) {
      const node = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      svg.appendChild(node);
    }
    return svg;
  }

  function clearEl(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function showStatus(phase, message, actions = []) {
    statusBoxEl.className = `clip-status ${phase}`;
    if (statusIconEl) {
      clearEl(statusIconEl);
      statusIconEl.appendChild(createSmallSvg(phase, 14));
    }
    statusTextEl.textContent = message;
    clearEl(statusActionsEl);
    for (const act of actions) {
      statusActionsEl.appendChild(act);
    }
    statusBoxEl.classList.remove('hidden');
  }

  function hideStatus() {
    statusBoxEl.classList.add('hidden');
  }

  function createLinkAction(url, text = '打开笔记本') {
    const a = document.createElement('a');
    a.className = 'clip-link';
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    const label = document.createElement('span');
    label.textContent = String(text || '打开笔记本').replace(/\s*↗$/, '');
    a.appendChild(label);
    a.appendChild(createSmallSvg('external', 12));
    return a;
  }

  function createBtnAction(text, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-mini';
    btn.textContent = text;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function buildErrorActions(res, retryFn) {
    const settings = getCachedSettings();
    const isOfficial = settings?.apiMode === 'official';
    const code = res?.errorCode || '';
    const actions = [];

    if (code === 'PERMISSION_REQUIRED') {
      actions.push(createBtnAction('授权', () => onRequestPermission?.()));
    } else if (!isOfficial && (code === 'AUTH_REQUIRED' || code === 'PAGE_DRIFT')) {
      const loginUrl = res?.notebookHomeUrl || getNotebookHomeUrlForSettings(settings);
      actions.push(createLinkAction(loginUrl, '登录 Gemini Notebook ↗'));
    } else if (
      code === 'CONFIG_REQUIRED' ||
      code === 'PERMISSION_DENIED' ||
      (isOfficial && code === 'AUTH_REQUIRED')
    ) {
      actions.push(createBtnAction('前往设置', () => onNeedSettings?.()));
    }
    if (retryFn) {
      actions.push(createBtnAction('重试', retryFn));
    }
    return actions;
  }

  function renderWebMode() {
    const isWeb = state.pageKind === 'web';
    const isLocalFile = state.pageKind === 'local_file';
    webModeRowEl.classList.toggle('hidden', !isWeb);
    modeUrlBtn.classList.toggle('active', state.webClipMode === 'url');
    modeArticleBtn.classList.toggle('active', state.webClipMode === 'article');
    submitBtn.classList.toggle('hidden', state.pageKind === 'unsupported');
    if (localFilesBtn) {
      localFilesBtn.classList.toggle('hidden', isLocalFile);
    }
    const actionPrefix = state.targetMode === 'new' ? '新建并导入' : '导入';
    if (isLocalFile) {
      submitBtn.textContent = '选择本地文件导入';
    } else if (state.pageKind === 'youtube') {
      submitBtn.textContent = state.busy ? '导入中...' : `${actionPrefix} YouTube 视频`;
    } else if (state.pageKind === 'bilibili') {
      submitBtn.textContent = state.busy ? '导入中...' : `${actionPrefix} B 站视频`;
    } else if (state.pageKind === 'web') {
      submitBtn.textContent = state.busy
        ? '导入中...'
        : state.webClipMode === 'article'
          ? `${actionPrefix}网页正文`
          : `${actionPrefix}网页链接`;
    }
  }

  function renderNotebooks() {
    const settings = getCachedSettings();
    combobox.setNotebooks(state.notebooks, {
      lastNotebookId: settings?.lastNotebookId || '',
      loading: state.notebooksLoading,
    });
    const sel = combobox.getSelection();
    state.targetMode = sel.mode;
    state.selectedNotebookId = sel.notebookId;
    if (sel.mode === 'new' && sel.newNotebookTitle) {
      state.newNotebookTitle = sel.newNotebookTitle;
    }
    renderWebMode();
  }

  function updateSubmitDisabled() {
    const canPickTarget = state.targetMode === 'new' || Boolean(state.selectedNotebookId);
    const isLocalFile = state.pageKind === 'local_file';
    submitBtn.disabled = isLocalFile
      ? state.busy
      : state.busy || state.pageKind === 'unsupported' || !canPickTarget;
    if (localFilesBtn) localFilesBtn.disabled = state.busy;
    manualTextSubmitBtn.disabled = state.busy || !canPickTarget;
    manualBatchSubmitBtn.disabled = state.busy || !canPickTarget;
  }

  function syncEngineBadge(settings) {
    if (settings.apiMode === 'official') {
      engineBadgeEl.textContent = settings.gcpProjectId || '官方 API';
      engineBadgeEl.title = settings.gcpProjectId ? `官方 API · ${settings.gcpProjectId}` : '官方 API';
    } else if (state.accountEmail) {
      engineBadgeEl.textContent = state.accountEmail;
      engineBadgeEl.title = `账号 #${settings.googleAccountIndex ?? 0} (${state.accountEmail})`;
    } else {
      const label = `账号 #${settings.googleAccountIndex ?? 0}`;
      engineBadgeEl.textContent = label;
      engineBadgeEl.title = label;
    }
  }

  async function loadNotebooks(forceRefresh = false) {
    state.notebooksLoading = true;
    refreshBtn.disabled = true;
    if (statusBoxEl.classList.contains('error')) {
      hideStatus();
    }
    renderNotebooks();
    updateSubmitDisabled();

    const res = await ext.runtime.sendMessage({ action: 'LIST_NOTEBOOKS', forceRefresh });
    state.notebooksLoading = false;
    refreshBtn.disabled = false;

    if (!res?.ok) {
      state.notebooksLoaded = false;
      renderNotebooks();
      updateSubmitDisabled();
      getAccountEmailMap().then((m) => onAccountEmailsUpdated?.(m)).catch(() => {});
      showStatus('error', res?.errorMessage || '获取笔记本列表失败', buildErrorActions(res, () => loadNotebooks(true)));
      return;
    }

    state.notebooksLoaded = true;
    state.notebooks = res.notebooks || [];
    state.accountEmail = res.accountEmail || null;
    const settings = getCachedSettings();
    syncEngineBadge(settings);
    getAccountEmailMap().then((m) => onAccountEmailsUpdated?.(m)).catch(() => {});

    if (res.accountFallbackToDefault && state.accountEmail) {
      showStatus('warn', `当前浏览器仅登录 1 个 Google 账号，已自动回退至 ${state.accountEmail}`);
    } else if (!state.busy && !statusBoxEl.dataset.jobStatus) {
      hideStatus();
    }

    if (state.notebooks.length === 0) {
      state.targetMode = 'new';
      state.selectedNotebookId = '';
      combobox.setSelection({
        mode: 'new',
        newNotebookTitle: state.pageTitle || '新建笔记本',
      });
    } else {
      const hasCurrent = state.notebooks.some((n) => n.id === state.selectedNotebookId);
      if (!hasCurrent) {
        const hasLast = settings.lastNotebookId && state.notebooks.some((n) => n.id === settings.lastNotebookId);
        state.selectedNotebookId = hasLast ? settings.lastNotebookId : state.notebooks[0]?.id || '';
      }
    }
    renderNotebooks();
    updateSubmitDisabled();
  }

  function getTargetParams(fallbackTitle) {
    const sel = combobox.getSelection();
    return {
      mode: sel.mode,
      notebookId: sel.notebookId,
      notebookTitle: sel.notebookTitle,
      newNotebookTitle: sel.newNotebookTitle || fallbackTitle || '新建笔记本',
    };
  }

  function recordCreatedNotebook(created) {
    if (!created?.id) return;
    state.notebooks = [
      { id: created.id, title: created.title, emoji: '📓', sourceCount: null },
      ...state.notebooks.filter((n) => n.id !== created.id),
    ];
    state.selectedNotebookId = created.id;
    state.targetMode = 'existing';
    combobox.setSelection({ mode: 'existing', notebookId: created.id });
    renderNotebooks();
    updateSubmitDisabled();
  }

  function showJobStatus(phase, message, actions = [], isJob = false) {
    statusBoxEl.dataset.jobStatus = isJob ? '1' : '';
    showStatus(phase, message, actions);
  }

  function applyBackgroundJob(job) {
    if (!job) return;
    if (job.status === 'running') {
      state.busy = true;
      renderWebMode();
      updateSubmitDisabled();
      const label = job.targetLabel ? `到「${job.targetLabel}」` : '';
      showJobStatus('info', `正在导入${label}...`, [], true);
      return;
    }
    state.busy = false;
    renderWebMode();
    updateSubmitDisabled();
    const res = job.result;
    if (!res) return;
    if (res.needsFallback) {
      showJobStatus('warn', '该 B 站视频暂无文字字幕，可到视频页上传音频或重新导入简介。', [], true);
      return;
    }
    if (!res.ok) {
      showJobStatus('error', res.errorMessage || '导入失败', buildErrorActions(res, handleCurrentPageImport), true);
      return;
    }
    recordCreatedNotebook(res.createdNotebook);
    const msg = res.fallbackUsed
      ? '链接不可抓取，已改传正文'
      : typeof res.succeeded === 'number' && typeof res.total === 'number'
        ? `已导入 ${res.succeeded}/${res.total} 条${res.failed?.length ? `，失败 ${res.failed.length} 条` : ''}`
        : res.apiMode === 'official' && res.sourceState === 'PROCESSING'
          ? '已提交，后台索引中'
          : '已导入';
    showJobStatus('success', msg, res.notebookUrl ? [createLinkAction(res.notebookUrl)] : [], true);
  }

  let popupPort = null;
  try {
    popupPort = ext.runtime.connect?.({ name: 'gnc-popup' }) || null;
    popupPort?.onMessage?.addListener((msg) => {
      if (msg?.type === 'IMPORT_JOB_UPDATE' && msg.job) {
        if (msg.job.tabId === state.tabId || msg.job.tabId === null) {
          applyBackgroundJob(msg.job);
        }
      }
    });
  } catch {
    popupPort = null;
  }

  async function detectActiveTab() {
    try {
      const tabs = await ext.tabs.query({ active: true, currentWindow: true });
      const tab = tabs?.[0];
      state.tabId = tab?.id ?? null;
      state.pageUrl = tab?.url || '';
      state.pageTitle = tab?.title || state.pageUrl || '未知页面';
    } catch {
      state.tabId = null;
      state.pageUrl = '';
      state.pageTitle = '无法读取当前标签页';
    }

    if (typeof state.tabId === 'number') {
      try {
        popupPort?.postMessage({ type: 'REGISTER_POPUP', tabId: state.tabId });
      } catch {
        // 忽略端口断开
      }
      ext.runtime
        .sendMessage({ action: 'GET_IMPORT_JOB', tabId: state.tabId })
        .then((res) => {
          if (res?.ok && res.job) {
            applyBackgroundJob(res.job);
          }
        })
        .catch(() => {});
    }

    const classified = classifyUrl(state.pageUrl);
    const localFile = classified.kind === 'unsupported' ? parseLocalFileUrl(state.pageUrl) : null;
    state.localFileHint = localFile?.filename || '';
    state.pageKind = localFile ? 'local_file' : classified.kind;
    pageTitleEl.textContent = localFile ? localFile.filename : state.pageTitle;
    pageUrlEl.textContent = localFile
      ? '受 Firefox 安全限制，请在新标签页选择或拖入上传'
      : state.pageUrl || '仅支持 http/https 网页';
    combobox.setDefaultNewTitle(localFile ? localFile.stem : state.pageTitle);

    pageBadgeEl.className = 'page-badge';
    if (state.pageKind === 'local_file') {
      pageBadgeEl.textContent = '本地文件';
    } else if (state.pageKind === 'youtube') {
      pageBadgeEl.textContent = 'YouTube';
    } else if (state.pageKind === 'bilibili') {
      pageBadgeEl.textContent = 'B 站';
    } else if (state.pageKind === 'web') {
      pageBadgeEl.textContent = '网页';
    } else {
      pageBadgeEl.textContent = '不可剪藏';
      pageBadgeEl.classList.add('warn');
      manualDetailsEl.open = true;
    }
    renderWebMode();
    updateSubmitDisabled();
  }

  async function launchLocalFileImporter() {
    await openLocalFileImporter(ext, { hintFilename: state.localFileHint || '' });
    window.close();
  }

  async function handleCurrentPageImport() {
    if (state.pageKind === 'local_file') {
      await launchLocalFileImporter();
      return;
    }
    if (state.pageKind === 'unsupported' || state.busy) return;
    state.busy = true;
    renderWebMode();
    updateSubmitDisabled();
    showJobStatus('info', '正在处理并导入...', [], true);

    const target = getTargetParams(state.pageTitle);
    let res;

    try {
      if (state.pageKind === 'bilibili') {
        const settings = getCachedSettings();
        res = await ext.runtime.sendMessage({
          action: 'IMPORT_BILIBILI_VIDEO',
          ...target,
          tabId: state.tabId,
          trackJob: true,
          url: state.pageUrl,
          includeTimestamps: settings.includeTimestamps,
          includeAiSummary: settings.includeAiSummary,
        });
        if (res?.needsFallback) {
          state.busy = false;
          renderWebMode();
          updateSubmitDisabled();
          showJobStatus(
            'warn',
            '该 B 站视频暂无文字字幕，可导入视频简介/AI总结或到视频页上传音频。',
            [
              createBtnAction('仅导入简介与 AI 总结', async () => {
                state.busy = true;
                updateSubmitDisabled();
                const fb = await ext.runtime.sendMessage({
                  action: 'UPLOAD_TO_NOTEBOOKLM',
                  ...target,
                  sourceTitle: res.sourceTitle,
                  content: res.fallbackContent,
                });
                state.busy = false;
                updateSubmitDisabled();
                if (!fb?.ok) {
                  showJobStatus('error', fb?.errorMessage || '导入失败', buildErrorActions(fb), true);
                  return;
                }
                recordCreatedNotebook(fb.createdNotebook);
                showJobStatus(
                  'success',
                  '已导入',
                  fb.notebookUrl ? [createLinkAction(fb.notebookUrl)] : [],
                  true
                );
              }),
            ],
            true
          );
          return;
        }
      } else if (state.pageKind === 'web' && state.webClipMode === 'article') {
        res = await ext.runtime.sendMessage({
          action: 'IMPORT_CLIPPED_TEXT',
          ...target,
          tabId: state.tabId,
          trackJob: true,
          extractFromTab: true,
          title: state.pageTitle,
          url: state.pageUrl,
        });
      } else {
        const classified = classifyUrl(state.pageUrl);
        res = await ext.runtime.sendMessage({
          action: 'IMPORT_URL',
          ...target,
          tabId: state.tabId,
          trackJob: true,
          url: classified.normalizedUrl || state.pageUrl,
          title: state.pageTitle,
        });
      }

      if (!res?.ok) {
        showJobStatus('error', res?.errorMessage || '导入失败', buildErrorActions(res, handleCurrentPageImport), true);
      } else {
        recordCreatedNotebook(res.createdNotebook);
        const msg = res.fallbackUsed
          ? '链接不可抓取，已改传正文'
          : res.apiMode === 'official' && res.sourceState === 'PROCESSING'
            ? '已提交，后台索引中'
            : '已导入';
        showJobStatus('success', msg, res.notebookUrl ? [createLinkAction(res.notebookUrl)] : [], true);
      }
    } catch (err) {
      showJobStatus('error', err?.message || '导入失败', [], true);
    } finally {
      state.busy = false;
      renderWebMode();
      updateSubmitDisabled();
    }
  }

  modeUrlBtn.addEventListener('click', () => {
    state.webClipMode = 'url';
    renderWebMode();
    persistSettings({ webClipMode: 'url' });
  });
  modeArticleBtn.addEventListener('click', () => {
    state.webClipMode = 'article';
    renderWebMode();
    persistSettings({ webClipMode: 'article' });
  });
  refreshBtn.addEventListener('click', () => {
    hideStatus();
    loadNotebooks(true);
  });
  submitBtn.addEventListener('click', handleCurrentPageImport);
  localFilesBtn?.addEventListener('click', launchLocalFileImporter);

  manualTabTextBtn.addEventListener('click', () => {
    manualTabTextBtn.classList.add('active');
    manualTabBatchBtn.classList.remove('active');
    manualTextPane.classList.remove('hidden');
    manualBatchPane.classList.add('hidden');
  });
  manualTabBatchBtn.addEventListener('click', () => {
    manualTabBatchBtn.classList.add('active');
    manualTabTextBtn.classList.remove('active');
    manualBatchPane.classList.remove('hidden');
    manualTextPane.classList.add('hidden');
  });

  manualBatchUrlsEl.addEventListener('input', () => {
    const raw = manualBatchUrlsEl.value.trim();
    if (!raw) {
      manualBatchHintEl.textContent = '';
      manualBatchHintEl.classList.add('hidden');
      return;
    }
    const parsed = parseBatchUrls(raw);
    const invHint = parsed.invalid.length > 0 ? `，忽略 ${parsed.invalid.length} 条无效行` : '';
    manualBatchHintEl.textContent = `已识别 ${parsed.valid.length} 条有效链接${invHint}`;
    manualBatchHintEl.classList.remove('hidden');
  });

  manualTextSubmitBtn.addEventListener('click', async () => {
    const body = manualTextBodyEl.value.trim();
    if (!body) {
      showStatus('error', '请先粘贴要导入的文本内容。');
      return;
    }
    const title = manualTextTitleEl.value.trim() || '手动剪藏笔记';
    state.busy = true;
    manualTextSubmitBtn.textContent = '导入中...';
    updateSubmitDisabled();
    showStatus('info', '正在导入文本笔记...');
    let importedOk = false;
    try {
      const res = await ext.runtime.sendMessage({
        action: 'IMPORT_CLIPPED_TEXT',
        ...getTargetParams(title),
        tabId: state.tabId,
        trackJob: true,
        title,
        bodyMarkdown: body,
      });
      if (!res?.ok) {
        showStatus('error', res?.errorMessage || '导入文本失败', buildErrorActions(res));
        return;
      }
      manualTextBodyEl.value = '';
      manualTextTitleEl.value = '';
      importedOk = true;
      recordCreatedNotebook(res.createdNotebook);
      showStatus('success', '已导入文本笔记', res.notebookUrl ? [createLinkAction(res.notebookUrl)] : []);
    } finally {
      state.busy = false;
      manualTextSubmitBtn.textContent = '导入文本笔记';
      updateSubmitDisabled();
      if (importedOk) consumePendingLocalSelection();
    }
  });

  manualBatchSubmitBtn.addEventListener('click', async () => {
    const raw = manualBatchUrlsEl.value.trim();
    if (!parseBatchUrls(raw).valid.length) {
      showStatus('error', '请输入至少一条有效的 http/https 链接。');
      return;
    }
    state.busy = true;
    manualBatchSubmitBtn.textContent = '导入中...';
    updateSubmitDisabled();
    showStatus('info', '正在批量导入链接...');
    try {
      const res = await ext.runtime.sendMessage({
        action: 'IMPORT_BATCH_URLS',
        ...getTargetParams('批量网页导入'),
        tabId: state.tabId,
        trackJob: true,
        urls: raw,
      });
      if (!res?.ok) {
        showStatus('error', res?.errorMessage || '批量导入失败', buildErrorActions(res));
        return;
      }
      recordCreatedNotebook(res.createdNotebook);
      const failHint = res.failed?.length > 0 ? `，失败 ${res.failed.length} 条` : '';
      showStatus(
        'success',
        `已导入 ${res.succeeded}/${res.total} 条${failHint}`,
        res.notebookUrl ? [createLinkAction(res.notebookUrl)] : []
      );
    } finally {
      state.busy = false;
      manualBatchSubmitBtn.textContent = '批量导入链接';
      updateSubmitDisabled();
    }
  });

  let consumingSelection = false;
  async function consumePendingLocalSelection() {
    if (
      consumingSelection ||
      state.busy ||
      document.visibilityState === 'hidden' ||
      manualTextBodyEl.value.trim() ||
      !ext?.runtime?.sendMessage
    ) {
      return;
    }
    consumingSelection = true;
    try {
      const res = await ext.runtime.sendMessage({ action: 'CONSUME_PENDING_SELECTION' });
      const pending = res?.ok ? res.pending : null;
      if (!pending?.selectionText) return;
      manualDetailsEl.open = true;
      manualTabTextBtn.click();
      manualTextTitleEl.value = String(pending.title || '本地文件摘录').trim();
      manualTextBodyEl.value = String(pending.selectionText || '');
      showJobStatus('info', '已填入选中文本，选择目标笔记本后点击「导入文本笔记」。', [], true);
    } catch {
      // 忽略消息通道异常
    } finally {
      consumingSelection = false;
    }
  }

  const initialSettings = getCachedSettings();
  state.webClipMode = initialSettings.webClipMode === 'article' ? 'article' : 'url';
  state.targetMode = 'existing';
  combobox.setSelection({
    mode: state.targetMode,
    notebookId: initialSettings.lastNotebookId || '',
  });
  syncEngineBadge(initialSettings);
  detectActiveTab();
  consumePendingLocalSelection();
  window.addEventListener('focus', () => consumePendingLocalSelection());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') consumePendingLocalSelection();
  });
  ext.runtime?.onMessage?.addListener((msg) => {
    if (msg?.type === 'GNC_PENDING_LOCAL_SELECTION' && document.visibilityState !== 'hidden') {
      consumePendingLocalSelection();
    }
  });
  if (autoLoadNotebooks) {
    loadNotebooks(false);
  }

  return {
    onSettingsUpdated(nextSettings, { reloadNotebooks = false } = {}) {
      if (reloadNotebooks) {
        state.notebooksLoaded = false;
        state.selectedNotebookId = '';
        state.accountEmail = null;
        syncEngineBadge(nextSettings);
        loadNotebooks(true);
      } else {
        syncEngineBadge(nextSettings);
      }
    },
  };
}

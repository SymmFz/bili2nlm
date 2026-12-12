/**
 * Popup「剪藏」Tab 逻辑模块
 * - 识别当前标签页类型（普通网页 / YouTube / B 站 / 不支持）
 * - 支持 URL / 网页正文（Markdown）切换并记住上次选择
 * - 支持已有/新建笔记本导入、手动粘贴文本与批量 URL 导入
 */
import { classifyUrl, parseBatchUrls } from '../utils/web-clipper.js';

const ext = globalThis.browser ?? globalThis.chrome;

export function initClipTab({
  getCachedSettings,
  persistSettings,
  onNeedSettings,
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
  const targetExistingBtn = document.getElementById('clip-target-existing');
  const targetNewBtn = document.getElementById('clip-target-new');
  const existingGroupEl = document.getElementById('clip-existing-group');
  const newGroupEl = document.getElementById('clip-new-group');
  const filterInput = document.getElementById('clip-notebook-filter');
  const notebookSelect = document.getElementById('clip-notebook-select');
  const newTitleInput = document.getElementById('clip-new-title');
  const submitBtn = document.getElementById('clip-submit-btn');

  const statusBoxEl = document.getElementById('clip-status-box');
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
    webClipMode: 'url',
    targetMode: 'existing',
    notebooks: [],
    notebooksLoaded: false,
    notebooksLoading: false,
    selectedNotebookId: '',
    busy: false,
  };

  function clearEl(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function showStatus(phase, message, actions = []) {
    statusBoxEl.className = `clip-status ${phase}`;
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

  function createLinkAction(url, text = '打开笔记本 ↗') {
    const a = document.createElement('a');
    a.className = 'clip-link';
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = text;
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

  function renderWebMode() {
    const isWeb = state.pageKind === 'web';
    webModeRowEl.classList.toggle('hidden', !isWeb);
    modeUrlBtn.classList.toggle('active', state.webClipMode === 'url');
    modeArticleBtn.classList.toggle('active', state.webClipMode === 'article');
    if (state.pageKind === 'youtube') {
      submitBtn.textContent = state.busy ? '导入中...' : '导入 YouTube 视频';
    } else if (state.pageKind === 'bilibili') {
      submitBtn.textContent = state.busy ? '导入中...' : '导入 B 站视频字幕';
    } else if (state.pageKind === 'web') {
      submitBtn.textContent = state.busy
        ? '导入中...'
        : state.webClipMode === 'article'
          ? '剪藏网页正文'
          : '导入网页链接';
    } else {
      submitBtn.textContent = '当前页面不支持直接剪藏';
    }
  }

  function renderTargetMode() {
    const isExisting = state.targetMode === 'existing';
    targetExistingBtn.classList.toggle('active', isExisting);
    targetNewBtn.classList.toggle('active', !isExisting);
    existingGroupEl.classList.toggle('hidden', !isExisting);
    newGroupEl.classList.toggle('hidden', isExisting);
  }

  function renderNotebooks() {
    const kw = filterInput.value.trim().toLowerCase();
    const list = kw ? state.notebooks.filter((n) => n.title.toLowerCase().includes(kw)) : state.notebooks;
    clearEl(notebookSelect);

    if (state.notebooksLoading) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '正在加载笔记本列表...';
      notebookSelect.appendChild(opt);
      notebookSelect.disabled = true;
      return;
    }

    if (list.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = state.notebooks.length === 0 ? '暂无笔记本（请切换新建）' : '无匹配笔记本';
      notebookSelect.appendChild(opt);
      notebookSelect.disabled = true;
      return;
    }

    notebookSelect.disabled = false;
    let hasSelected = false;
    for (const nb of list) {
      const opt = document.createElement('option');
      opt.value = nb.id;
      opt.textContent = `${nb.emoji} ${nb.title}`;
      if (nb.id === state.selectedNotebookId) {
        opt.selected = true;
        hasSelected = true;
      }
      notebookSelect.appendChild(opt);
    }
    if (!hasSelected && list[0]) {
      state.selectedNotebookId = list[0].id;
      notebookSelect.value = list[0].id;
    }
  }

  function updateSubmitDisabled() {
    const canPickTarget = state.targetMode === 'new' || Boolean(state.selectedNotebookId);
    submitBtn.disabled = state.busy || state.pageKind === 'unsupported' || !canPickTarget;
    manualTextSubmitBtn.disabled = state.busy || !canPickTarget;
    manualBatchSubmitBtn.disabled = state.busy || !canPickTarget;
  }

  function syncEngineBadge(settings) {
    if (settings.apiMode === 'official') {
      engineBadgeEl.textContent = settings.gcpProjectId ? `官方 API · ${settings.gcpProjectId}` : '官方 API';
    } else {
      engineBadgeEl.textContent = `账号 #${settings.googleAccountIndex ?? 0}`;
    }
  }

  async function loadNotebooks(forceRefresh = false) {
    state.notebooksLoading = true;
    renderNotebooks();
    updateSubmitDisabled();

    const res = await ext.runtime.sendMessage({ action: 'LIST_NOTEBOOKS', forceRefresh });
    state.notebooksLoading = false;

    if (!res?.ok) {
      state.notebooksLoaded = false;
      renderNotebooks();
      updateSubmitDisabled();
      const actions = [];
      if (res?.errorCode === 'PERMISSION_REQUIRED' || res?.errorCode === 'CONFIG_REQUIRED' || res?.errorCode === 'AUTH_REQUIRED') {
        actions.push(createBtnAction('前往设置', () => onNeedSettings?.()));
      }
      actions.push(createBtnAction('重试', () => loadNotebooks(true)));
      showStatus('error', res?.errorMessage || '获取笔记本列表失败', actions);
      return;
    }

    state.notebooksLoaded = true;
    state.notebooks = res.notebooks || [];
    const settings = getCachedSettings();
    const hasCurrent = state.notebooks.some((n) => n.id === state.selectedNotebookId);
    if (!hasCurrent) {
      const hasLast = settings.lastNotebookId && state.notebooks.some((n) => n.id === settings.lastNotebookId);
      state.selectedNotebookId = hasLast ? settings.lastNotebookId : state.notebooks[0]?.id || '';
    }
    renderNotebooks();
    updateSubmitDisabled();
  }

  function getTargetParams(fallbackTitle) {
    const nb = state.notebooks.find((n) => n.id === state.selectedNotebookId);
    return {
      mode: state.targetMode,
      notebookId: state.selectedNotebookId,
      notebookTitle: nb?.title || '',
      newNotebookTitle: newTitleInput.value.trim() || fallbackTitle || '新建笔记本',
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
    renderTargetMode();
    renderNotebooks();
    updateSubmitDisabled();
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

    const classified = classifyUrl(state.pageUrl);
    state.pageKind = classified.kind;
    pageTitleEl.textContent = state.pageTitle;
    pageUrlEl.textContent = state.pageUrl || '仅支持 http/https 网页；可使用下方手动输入';
    newTitleInput.value = state.pageTitle;

    pageBadgeEl.className = 'page-badge';
    if (state.pageKind === 'youtube') {
      pageBadgeEl.textContent = 'YouTube 视频';
    } else if (state.pageKind === 'bilibili') {
      pageBadgeEl.textContent = 'B 站视频';
    } else if (state.pageKind === 'web') {
      pageBadgeEl.textContent = '普通网页';
    } else {
      pageBadgeEl.textContent = '不支持当前页';
      pageBadgeEl.classList.add('warn');
      manualDetailsEl.open = true;
    }
    renderWebMode();
    updateSubmitDisabled();
  }

  async function handleCurrentPageImport() {
    if (state.pageKind === 'unsupported' || state.busy) return;
    state.busy = true;
    renderWebMode();
    updateSubmitDisabled();
    showStatus('info', '正在处理并导入...');

    const target = getTargetParams(state.pageTitle);
    let res;

    try {
      if (state.pageKind === 'bilibili') {
        const settings = getCachedSettings();
        const extRes = await ext.runtime.sendMessage({
          action: 'EXTRACT_SUBTITLE',
          url: state.pageUrl,
          includeTimestamps: settings.includeTimestamps,
          includeAiSummary: settings.includeAiSummary,
        });
        if (!extRes?.ok) {
          throw new Error(extRes?.errorMessage || '提取 B 站字幕失败');
        }
        if (!extRes.hasSubtitle) {
          state.busy = false;
          renderWebMode();
          updateSubmitDisabled();
          showStatus('warn', '该 B 站视频暂无文字字幕，可导入视频简介/AI总结或到视频页上传音频。', [
            createBtnAction('仅导入简介与 AI 总结', async () => {
              state.busy = true;
              updateSubmitDisabled();
              const fb = await ext.runtime.sendMessage({
                action: 'UPLOAD_TO_NOTEBOOKLM',
                ...target,
                sourceTitle: extRes.sourceTitle,
                content: extRes.fallbackContent,
              });
              state.busy = false;
              updateSubmitDisabled();
              if (!fb?.ok) {
                showStatus('error', fb?.errorMessage || '导入失败');
                return;
              }
              recordCreatedNotebook(fb.createdNotebook);
              showStatus('success', `导入成功！（来源：${fb.sourceTitle}）`, [
                fb.notebookUrl ? createLinkAction(fb.notebookUrl) : null,
              ].filter(Boolean));
            }),
          ]);
          return;
        }
        res = await ext.runtime.sendMessage({
          action: 'UPLOAD_TO_NOTEBOOKLM',
          ...target,
          sourceTitle: extRes.sourceTitle,
          content: extRes.content,
        });
      } else if (state.pageKind === 'web' && state.webClipMode === 'article') {
        const artRes = await ext.runtime.sendMessage({
          action: 'EXTRACT_TAB_ARTICLE',
          tabId: state.tabId,
        });
        if (!artRes?.ok) {
          throw new Error(artRes?.errorMessage || '提取网页正文失败');
        }
        res = await ext.runtime.sendMessage({
          action: 'IMPORT_CLIPPED_TEXT',
          ...target,
          title: artRes.article.title || state.pageTitle,
          url: artRes.article.url || state.pageUrl,
          bodyMarkdown: artRes.article.markdown || '',
        });
      } else {
        const classified = classifyUrl(state.pageUrl);
        res = await ext.runtime.sendMessage({
          action: 'IMPORT_URL',
          ...target,
          tabId: state.tabId,
          url: classified.normalizedUrl || state.pageUrl,
          title: state.pageTitle,
        });
      }

      if (!res?.ok) {
        showStatus('error', res?.errorMessage || '导入失败');
      } else {
        recordCreatedNotebook(res.createdNotebook);
        const prefix = res.fallbackUsed
          ? '原链接不受支持，已自动以 Markdown 正文导入！'
          : '导入成功！';
        showStatus(
          'success',
          `${prefix}（来源：${res.sourceTitle || state.pageTitle}）`,
          res.notebookUrl ? [createLinkAction(res.notebookUrl)] : []
        );
      }
    } catch (err) {
      showStatus('error', err?.message || '导入失败');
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
  targetExistingBtn.addEventListener('click', () => {
    state.targetMode = 'existing';
    renderTargetMode();
    updateSubmitDisabled();
  });
  targetNewBtn.addEventListener('click', () => {
    state.targetMode = 'new';
    renderTargetMode();
    updateSubmitDisabled();
  });
  filterInput.addEventListener('input', renderNotebooks);
  notebookSelect.addEventListener('change', (e) => {
    state.selectedNotebookId = e.target.value;
    updateSubmitDisabled();
  });
  refreshBtn.addEventListener('click', () => {
    hideStatus();
    loadNotebooks(true);
  });
  submitBtn.addEventListener('click', handleCurrentPageImport);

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
    const parsed = parseBatchUrls(manualBatchUrlsEl.value);
    const invHint = parsed.invalid.length > 0 ? `（忽略 ${parsed.invalid.length} 条无效行）` : '';
    manualBatchHintEl.textContent = `已识别 ${parsed.valid.length} 条有效链接${invHint}`;
  });

  manualTextSubmitBtn.addEventListener('click', async () => {
    const body = manualTextBodyEl.value.trim();
    if (!body) {
      showStatus('error', '请先粘贴要导入的文本内容。');
      return;
    }
    const title = manualTextTitleEl.value.trim() || '手动剪藏笔记';
    state.busy = true;
    updateSubmitDisabled();
    showStatus('info', '正在导入手动文本笔记...');
    const res = await ext.runtime.sendMessage({
      action: 'IMPORT_CLIPPED_TEXT',
      ...getTargetParams(title),
      title,
      bodyMarkdown: body,
    });
    state.busy = false;
    updateSubmitDisabled();
    if (!res?.ok) {
      showStatus('error', res?.errorMessage || '导入文本失败');
      return;
    }
    manualTextBodyEl.value = '';
    recordCreatedNotebook(res.createdNotebook);
    showStatus('success', `已导入文本笔记（${res.sourceTitle}）`, res.notebookUrl ? [createLinkAction(res.notebookUrl)] : []);
  });

  manualBatchSubmitBtn.addEventListener('click', async () => {
    const raw = manualBatchUrlsEl.value.trim();
    if (!parseBatchUrls(raw).valid.length) {
      showStatus('error', '请输入至少一条有效的 http/https 链接。');
      return;
    }
    state.busy = true;
    updateSubmitDisabled();
    showStatus('info', '正在批量导入 URL...');
    const res = await ext.runtime.sendMessage({
      action: 'IMPORT_BATCH_URLS',
      ...getTargetParams('批量网页导入'),
      urls: raw,
    });
    state.busy = false;
    updateSubmitDisabled();
    if (!res?.ok) {
      showStatus('error', res?.errorMessage || '批量导入失败');
      return;
    }
    recordCreatedNotebook(res.createdNotebook);
    const failHint = res.failed?.length > 0 ? `，失败 ${res.failed.length} 条` : '';
    showStatus(
      'success',
      `批量导入完成：成功 ${res.succeeded}/${res.total} 条${failHint}`,
      res.notebookUrl ? [createLinkAction(res.notebookUrl)] : []
    );
  });

  const initialSettings = getCachedSettings();
  state.webClipMode = initialSettings.webClipMode === 'article' ? 'article' : 'url';
  state.targetMode = initialSettings.defaultTargetMode === 'new' ? 'new' : 'existing';
  syncEngineBadge(initialSettings);
  renderTargetMode();
  detectActiveTab();
  if (autoLoadNotebooks) {
    loadNotebooks(false);
  }

  return {
    onSettingsUpdated(nextSettings, { reloadNotebooks = false } = {}) {
      syncEngineBadge(nextSettings);
      if (reloadNotebooks) {
        state.notebooksLoaded = false;
        state.selectedNotebookId = '';
        loadNotebooks(true);
      }
    },
  };
}

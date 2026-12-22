/**
 * Popup 主逻辑（剪藏 Tab + 设置 Tab）
 * - 剪藏：识别当前标签页类型（网页 / YouTube / B 站 / 本地文件 / 不支持），支持 URL 与正文切换、
 *   已有/新建笔记本导入、手动粘贴文本与批量 URL 导入
 * - 设置：管理字幕/AI 总结/图标模式、双引擎切换（Cookie RPC / 官方 API）与 OAuth/Token 授权
 */
import { openLocalFileImporter } from '../utils/context-menus.js';
import { parseLocalFileUrl } from '../utils/local-files.js';
import {
  ALL_HOST_ORIGINS,
  getNotebookHomeUrlForSettings,
  isOfficialApiMode,
} from '../utils/notebook-provider.js';
import { getAuthStatusSummary, getOAuthRedirectUri } from '../utils/official-auth.js';
import {
  consumeLastOAuthError,
  getAccountEmailMap,
  getSettings,
  mergeSettingsPatch,
  normalizeAccountIndex,
  normalizeApiMode,
  saveSettings,
} from '../utils/storage.js';
import { classifyUrl, parseBatchUrls } from '../utils/web-clipper.js';
import {
  buildErrorActions,
  createBtnAction,
  createLinkAction,
  renderStatusBox,
} from '../ui/extension-ui.js';

const ext = globalThis.browser ?? globalThis.chrome;
const $ = (id) => document.getElementById(id);

// 顶部导航与权限横幅
const tabClipBtn = $('tab-clip-btn');
const tabSettingsBtn = $('tab-settings-btn');
const panelClipEl = $('panel-clip');
const panelSettingsEl = $('panel-settings');
const permissionBannerEl = $('permission-banner');
const grantPermBtnEl = $('grant-perm-btn');
const saveStatusEl = $('save-status');
const openNlmLinkEl = $('open-nlm-link');

// 剪藏 Tab 元素
const pageBadgeEl = $('clip-page-badge');
const engineBadgeEl = $('clip-engine-badge');
const pageTitleEl = $('clip-page-title');
const pageUrlEl = $('clip-page-url');
const webModeRowEl = $('clip-web-mode-row');
const modeUrlBtn = $('clip-mode-url');
const modeArticleBtn = $('clip-mode-article');
const refreshBtn = $('clip-refresh-btn');
const comboboxSlotEl = $('clip-notebook-combobox-slot');
const submitBtn = $('clip-submit-btn');
const localFilesBtn = $('clip-local-files-btn');
const statusBoxEl = $('clip-status-box');
const statusIconEl = $('clip-status-icon');
const statusTextEl = $('clip-status-text');
const statusActionsEl = $('clip-status-actions');
const manualDetailsEl = $('manual-clip-details');
const manualTabTextBtn = $('manual-tab-text');
const manualTabBatchBtn = $('manual-tab-batch');
const manualTextPane = $('manual-text-pane');
const manualBatchPane = $('manual-batch-pane');
const manualTextTitleEl = $('manual-text-title');
const manualTextBodyEl = $('manual-text-body');
const manualTextSubmitBtn = $('manual-text-submit');
const manualBatchUrlsEl = $('manual-batch-urls');
const manualBatchHintEl = $('manual-batch-hint');
const manualBatchSubmitBtn = $('manual-batch-submit');

// 设置 Tab 元素
const includeTimestampsEl = $('include-timestamps');
const includeAiSummaryEl = $('include-ai-summary');
const compactTriggerEl = $('compact-trigger');
const autoFallbackUrlMdEl = $('auto-fallback-url-md');
const apiModeEl = $('api-mode');
const legacyConfigGroupEl = $('legacy-config-group');
const officialConfigGroupEl = $('official-config-group');
const accountIndexEl = $('account-index');
const officialAuthStatusEl = $('official-auth-status');
const officialAuthFeedbackEl = $('official-auth-feedback');
const gcpProjectIdEl = $('gcp-project-id');
const oauthClientIdEl = $('oauth-client-id');
const oauthLoginBtnEl = $('oauth-login-btn');
const oauthLogoutBtnEl = $('oauth-logout-btn');
const waitSourceActiveEl = $('wait-source-active');
const oauthRedirectUriEl = $('oauth-redirect-uri');
const officialSetupGuideEl = $('official-setup-guide');
const copyRedirectBtnEl = $('copy-redirect-btn');
const manualTokenInputEl = $('manual-token-input');
const saveManualTokenBtnEl = $('save-manual-token-btn');

const statusEls = {
  boxEl: statusBoxEl,
  iconEl: statusIconEl,
  textEl: statusTextEl,
  actionsEl: statusActionsEl,
};

let saveTimer = null;
let inputSaveTimer = null;
let cachedSettings = null;
let needReloadClipNotebooks = false;
let popupPort = null;
let consumingSelection = false;

const clipState = {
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
    clipState.targetMode = sel.mode;
    clipState.selectedNotebookId = sel.notebookId;
    clipState.newNotebookTitle = sel.newNotebookTitle;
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

// ---------------------------------------------------------------------------
// 公共反馈、Tab 切换与设置持久化
// ---------------------------------------------------------------------------

function switchMainTab(tabName) {
  const isSettings = tabName === 'settings';
  tabClipBtn.classList.toggle('active', !isSettings);
  tabSettingsBtn.classList.toggle('active', isSettings);
  tabClipBtn.setAttribute('aria-selected', String(!isSettings));
  tabSettingsBtn.setAttribute('aria-selected', String(isSettings));
  panelClipEl.classList.toggle('hidden', isSettings);
  panelSettingsEl.classList.toggle('hidden', !isSettings);

  if (!isSettings && needReloadClipNotebooks) {
    needReloadClipNotebooks = false;
    onClipSettingsUpdated(cachedSettings, { reloadNotebooks: true });
  }
}

function showSavedFeedback(text = '已保存') {
  saveStatusEl.textContent = text;
  saveStatusEl.classList.add('visible');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveStatusEl.classList.remove('visible');
  }, 1600);
}

function showAuthFeedback(message = '') {
  if (!message) {
    officialAuthFeedbackEl.textContent = '';
    officialAuthFeedbackEl.classList.add('hidden');
    return;
  }
  officialAuthFeedbackEl.textContent = message;
  officialAuthFeedbackEl.classList.remove('hidden');
}

function updateModeVisibility(settings) {
  const official = isOfficialApiMode(settings);
  legacyConfigGroupEl.classList.toggle('hidden', official);
  officialConfigGroupEl.classList.toggle('hidden', !official);
  openNlmLinkEl.href = getNotebookHomeUrlForSettings(settings);
}

function renderAccountIndexOptions(emailMap = {}) {
  for (const opt of accountIndexEl.options) {
    const idx = Number(opt.value);
    const email = emailMap[String(idx)];
    if (email) {
      opt.textContent = `账号 #${idx}（${email}）`;
    } else {
      opt.textContent = idx === 0 ? '账号 #0（默认）' : `账号 #${idx}`;
    }
  }
}

function renderAuthStatus(authStatus) {
  officialAuthStatusEl.className = 'auth-status-pill';
  const showLogout = Boolean(authStatus?.authenticated || authStatus?.expired);
  oauthLogoutBtnEl.classList.toggle('hidden', !showLogout);
  if (officialSetupGuideEl) {
    officialSetupGuideEl.open = !authStatus?.authenticated;
  }

  if (!authStatus?.configured) {
    officialAuthStatusEl.classList.add('idle');
    officialAuthStatusEl.textContent = '未配置 Project ID';
    return;
  }
  if (authStatus.authenticated) {
    officialAuthStatusEl.classList.add('ok');
    const sourceLabel = authStatus.authSource === 'manual' ? '手动 Token' : 'OAuth';
    const ttlHint = authStatus.remainingMinutes > 0 ? ` · 约 ${authStatus.remainingMinutes} 分钟` : '';
    officialAuthStatusEl.textContent = `已授权 (${sourceLabel}${ttlHint})`;
    return;
  }
  if (authStatus.expired) {
    officialAuthStatusEl.classList.add('warn');
    officialAuthStatusEl.textContent = '令牌已过期，请重新授权';
    return;
  }
  officialAuthStatusEl.classList.add('idle');
  officialAuthStatusEl.textContent = '未授权';
}

async function refreshPermissionBanner() {
  if (!ext?.permissions?.contains) return true;
  try {
    const granted = await ext.permissions.contains({ origins: ALL_HOST_ORIGINS });
    permissionBannerEl.classList.toggle('hidden', Boolean(granted));
    return Boolean(granted);
  } catch {
    permissionBannerEl.classList.add('hidden');
    return true;
  }
}

async function requestAllHostPermissions() {
  if (!ext?.permissions?.request) return false;
  try {
    await ext.permissions.request({ origins: ALL_HOST_ORIGINS });
    const granted = await refreshPermissionBanner();
    if (granted) {
      onClipSettingsUpdated(cachedSettings, { reloadNotebooks: true });
    }
    return granted;
  } catch (err) {
    console.error('[GNC popup] permission request failed', err);
    return false;
  }
}

async function persistChange(partial, { reloadClipNotebooks = false } = {}) {
  let saved = null;
  let authStatus = null;
  try {
    const res = await ext.runtime.sendMessage({ action: 'SAVE_SETTINGS', settings: partial });
    if (res?.ok && res.settings) {
      saved = res.settings;
      authStatus = res.authStatus || null;
    }
  } catch {
    // 后台休眠或未唤醒时回退本地合并保存
  }
  if (!saved) {
    const base = cachedSettings || (await getSettings());
    const { next } = mergeSettingsPatch(base, partial);
    saved = await saveSettings(next);
  }
  cachedSettings = saved;
  updateModeVisibility(saved);
  if (!authStatus) {
    authStatus = await getAuthStatusSummary(saved);
  }
  renderAuthStatus(authStatus);
  showSavedFeedback();
  if (reloadClipNotebooks) {
    needReloadClipNotebooks = true;
  }
  onClipSettingsUpdated(saved, { reloadNotebooks: false });
  return saved;
}

function scheduleTextPersist() {
  clearTimeout(inputSaveTimer);
  inputSaveTimer = setTimeout(() => {
    persistChange({
      gcpProjectId: gcpProjectIdEl.value.trim(),
      oauthClientId: oauthClientIdEl.value.trim(),
    });
  }, 300);
}

// ---------------------------------------------------------------------------
// 剪藏 Tab 逻辑
// ---------------------------------------------------------------------------

function showClipStatus(phase, message, actions = []) {
  renderStatusBox(statusEls, phase, message, actions);
}

function hideClipStatus() {
  statusBoxEl.classList.add('hidden');
}

function showJobStatus(phase, message, actions = [], isJob = false) {
  statusBoxEl.dataset.jobStatus = isJob ? '1' : '';
  showClipStatus(phase, message, actions);
}

function buildClipErrorActions(res, retryFn) {
  return buildErrorActions({
    errInfo: res,
    settings: cachedSettings,
    onRequestPermission: requestAllHostPermissions,
    onOpenSettings: () => switchMainTab('settings'),
    retryFn,
  });
}

function renderWebMode() {
  const isWeb = clipState.pageKind === 'web';
  const isLocalFile = clipState.pageKind === 'local_file';
  webModeRowEl.classList.toggle('hidden', !isWeb);
  modeUrlBtn.classList.toggle('active', clipState.webClipMode === 'url');
  modeArticleBtn.classList.toggle('active', clipState.webClipMode === 'article');
  submitBtn.classList.toggle('hidden', clipState.pageKind === 'unsupported');
  if (localFilesBtn) {
    localFilesBtn.classList.toggle('hidden', isLocalFile);
  }
  const actionPrefix = clipState.targetMode === 'new' ? '新建并导入' : '导入';
  if (isLocalFile) {
    submitBtn.textContent = '选择本地文件导入';
  } else if (clipState.pageKind === 'youtube') {
    submitBtn.textContent = clipState.busy ? '导入中...' : `${actionPrefix} YouTube 视频`;
  } else if (clipState.pageKind === 'bilibili') {
    submitBtn.textContent = clipState.busy ? '导入中...' : `${actionPrefix} B 站视频`;
  } else if (clipState.pageKind === 'web') {
    submitBtn.textContent = clipState.busy
      ? '导入中...'
      : clipState.webClipMode === 'article'
        ? `${actionPrefix}网页正文`
        : `${actionPrefix}网页链接`;
  }
}

function renderNotebooks() {
  combobox.setNotebooks(clipState.notebooks, {
    lastNotebookId: cachedSettings?.lastNotebookId || '',
    loading: clipState.notebooksLoading,
  });
  const sel = combobox.getSelection();
  clipState.targetMode = sel.mode;
  clipState.selectedNotebookId = sel.notebookId;
  if (sel.mode === 'new' && sel.newNotebookTitle) {
    clipState.newNotebookTitle = sel.newNotebookTitle;
  }
  renderWebMode();
}

function updateSubmitDisabled() {
  const canPickTarget = clipState.targetMode === 'new' || Boolean(clipState.selectedNotebookId);
  const isLocalFile = clipState.pageKind === 'local_file';
  submitBtn.disabled = isLocalFile
    ? clipState.busy
    : clipState.busy || clipState.pageKind === 'unsupported' || !canPickTarget;
  if (localFilesBtn) {
    localFilesBtn.disabled = clipState.busy;
  }
  manualTextSubmitBtn.disabled = clipState.busy || !canPickTarget;
  manualBatchSubmitBtn.disabled = clipState.busy || !canPickTarget;
}

function syncEngineBadge(settings) {
  if (isOfficialApiMode(settings)) {
    engineBadgeEl.textContent = settings.gcpProjectId || '官方 API';
    engineBadgeEl.title = settings.gcpProjectId ? `官方 API · ${settings.gcpProjectId}` : '官方 API';
  } else if (clipState.accountEmail) {
    engineBadgeEl.textContent = clipState.accountEmail;
    engineBadgeEl.title = `账号 #${settings.googleAccountIndex ?? 0} (${clipState.accountEmail})`;
  } else {
    const label = `账号 #${settings.googleAccountIndex ?? 0}`;
    engineBadgeEl.textContent = label;
    engineBadgeEl.title = label;
  }
}

function onClipSettingsUpdated(nextSettings, { reloadNotebooks = false } = {}) {
  if (!nextSettings) return;
  if (reloadNotebooks) {
    clipState.notebooksLoaded = false;
    clipState.selectedNotebookId = '';
    clipState.accountEmail = null;
    syncEngineBadge(nextSettings);
    loadNotebooks(true);
  } else {
    syncEngineBadge(nextSettings);
  }
}

async function loadNotebooks(forceRefresh = false) {
  clipState.notebooksLoading = true;
  refreshBtn.disabled = true;
  if (statusBoxEl.classList.contains('error')) {
    hideClipStatus();
  }
  renderNotebooks();
  updateSubmitDisabled();

  const res = await ext.runtime.sendMessage({ action: 'LIST_NOTEBOOKS', forceRefresh });
  clipState.notebooksLoading = false;
  refreshBtn.disabled = false;

  if (!res?.ok) {
    clipState.notebooksLoaded = false;
    renderNotebooks();
    updateSubmitDisabled();
    getAccountEmailMap().then(renderAccountIndexOptions).catch(() => {});
    showClipStatus(
      'error',
      res?.errorMessage || '获取笔记本列表失败',
      buildClipErrorActions(res, () => loadNotebooks(true))
    );
    return;
  }

  clipState.notebooksLoaded = true;
  clipState.notebooks = res.notebooks || [];
  clipState.accountEmail = res.accountEmail || null;
  syncEngineBadge(cachedSettings);
  getAccountEmailMap().then(renderAccountIndexOptions).catch(() => {});

  if (res.accountFallbackToDefault && clipState.accountEmail) {
    showClipStatus('warn', `当前浏览器仅登录 1 个 Google 账号，已自动回退至 ${clipState.accountEmail}`);
  } else if (!clipState.busy && !statusBoxEl.dataset.jobStatus) {
    hideClipStatus();
  }

  if (clipState.notebooks.length === 0) {
    clipState.targetMode = 'new';
    clipState.selectedNotebookId = '';
    combobox.setSelection({
      mode: 'new',
      newNotebookTitle: clipState.pageTitle || '新建笔记本',
    });
  } else {
    const hasCurrent = clipState.notebooks.some((n) => n.id === clipState.selectedNotebookId);
    if (!hasCurrent) {
      const lastId = cachedSettings.lastNotebookId;
      const hasLast = lastId && clipState.notebooks.some((n) => n.id === lastId);
      clipState.selectedNotebookId = hasLast ? lastId : clipState.notebooks[0]?.id || '';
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
  clipState.notebooks = [
    { id: created.id, title: created.title, emoji: '📓', sourceCount: null },
    ...clipState.notebooks.filter((n) => n.id !== created.id),
  ];
  clipState.selectedNotebookId = created.id;
  clipState.targetMode = 'existing';
  combobox.setSelection({ mode: 'existing', notebookId: created.id });
  renderNotebooks();
  updateSubmitDisabled();
}

function applyBackgroundJob(job) {
  if (!job) return;
  if (job.status === 'running') {
    clipState.busy = true;
    renderWebMode();
    updateSubmitDisabled();
    const label = job.targetLabel ? `到「${job.targetLabel}」` : '';
    showJobStatus('info', `正在导入${label}...`, [], true);
    return;
  }
  clipState.busy = false;
  renderWebMode();
  updateSubmitDisabled();
  const res = job.result;
  if (!res) return;
  if (res.needsFallback) {
    showJobStatus('warn', '该 B 站视频暂无文字字幕，可到视频页上传音频或重新导入简介。', [], true);
    return;
  }
  if (!res.ok) {
    showJobStatus(
      'error',
      res.errorMessage || '导入失败',
      buildClipErrorActions(res, handleCurrentPageImport),
      true
    );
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

function connectPopupPort() {
  try {
    popupPort = ext.runtime.connect?.({ name: 'gnc-popup' }) || null;
    popupPort?.onMessage?.addListener((msg) => {
      if (msg?.type === 'IMPORT_JOB_UPDATE' && msg.job) {
        if (msg.job.tabId === clipState.tabId || msg.job.tabId === null) {
          applyBackgroundJob(msg.job);
        }
      }
    });
  } catch {
    popupPort = null;
  }
}

async function detectActiveTab() {
  try {
    const tabs = await ext.tabs.query({ active: true, currentWindow: true });
    const tab = tabs?.[0];
    clipState.tabId = tab?.id ?? null;
    clipState.pageUrl = tab?.url || '';
    clipState.pageTitle = tab?.title || clipState.pageUrl || '未知页面';
  } catch {
    clipState.tabId = null;
    clipState.pageUrl = '';
    clipState.pageTitle = '无法读取当前标签页';
  }

  if (typeof clipState.tabId === 'number') {
    try {
      popupPort?.postMessage({ type: 'REGISTER_POPUP', tabId: clipState.tabId });
    } catch {
      // 忽略端口断开
    }
    ext.runtime
      .sendMessage({ action: 'GET_IMPORT_JOB', tabId: clipState.tabId })
      .then((res) => {
        if (res?.ok && res.job) {
          applyBackgroundJob(res.job);
        }
      })
      .catch(() => {});
  }

  const classified = classifyUrl(clipState.pageUrl);
  const localFile = classified.kind === 'unsupported' ? parseLocalFileUrl(clipState.pageUrl) : null;
  clipState.localFileHint = localFile?.filename || '';
  clipState.pageKind = localFile ? 'local_file' : classified.kind;
  pageTitleEl.textContent = localFile ? localFile.filename : clipState.pageTitle;
  pageUrlEl.textContent = localFile
    ? '受 Firefox 安全限制，请在新标签页选择或拖入上传'
    : clipState.pageUrl || '仅支持 http/https 网页';
  combobox.setDefaultNewTitle(localFile ? localFile.stem : clipState.pageTitle);

  pageBadgeEl.className = 'page-badge';
  if (clipState.pageKind === 'local_file') {
    pageBadgeEl.textContent = '本地文件';
  } else if (clipState.pageKind === 'youtube') {
    pageBadgeEl.textContent = 'YouTube';
  } else if (clipState.pageKind === 'bilibili') {
    pageBadgeEl.textContent = 'B 站';
  } else if (clipState.pageKind === 'web') {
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
  await openLocalFileImporter(ext, { hintFilename: clipState.localFileHint || '' });
  window.close();
}

async function handleCurrentPageImport() {
  if (clipState.pageKind === 'local_file') {
    await launchLocalFileImporter();
    return;
  }
  if (clipState.pageKind === 'unsupported' || clipState.busy) return;
  clipState.busy = true;
  renderWebMode();
  updateSubmitDisabled();
  showJobStatus('info', '正在处理并导入...', [], true);

  const target = getTargetParams(clipState.pageTitle);
  let res;

  try {
    if (clipState.pageKind === 'bilibili') {
      res = await ext.runtime.sendMessage({
        action: 'IMPORT_BILIBILI_VIDEO',
        ...target,
        tabId: clipState.tabId,
        trackJob: true,
        url: clipState.pageUrl,
        includeTimestamps: cachedSettings.includeTimestamps,
        includeAiSummary: cachedSettings.includeAiSummary,
      });
      if (res?.needsFallback) {
        clipState.busy = false;
        renderWebMode();
        updateSubmitDisabled();
        showJobStatus(
          'warn',
          '该 B 站视频暂无文字字幕，可导入视频简介/AI总结或到视频页上传音频。',
          [
            createBtnAction('仅导入简介与 AI 总结', async () => {
              clipState.busy = true;
              updateSubmitDisabled();
              const fb = await ext.runtime.sendMessage({
                action: 'UPLOAD_TO_NOTEBOOKLM',
                ...target,
                sourceTitle: res.sourceTitle,
                content: res.fallbackContent,
              });
              clipState.busy = false;
              updateSubmitDisabled();
              if (!fb?.ok) {
                showJobStatus('error', fb?.errorMessage || '导入失败', buildClipErrorActions(fb), true);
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
    } else if (clipState.pageKind === 'web' && clipState.webClipMode === 'article') {
      res = await ext.runtime.sendMessage({
        action: 'IMPORT_CLIPPED_TEXT',
        ...target,
        tabId: clipState.tabId,
        trackJob: true,
        extractFromTab: true,
        title: clipState.pageTitle,
        url: clipState.pageUrl,
      });
    } else {
      const classified = classifyUrl(clipState.pageUrl);
      res = await ext.runtime.sendMessage({
        action: 'IMPORT_URL',
        ...target,
        tabId: clipState.tabId,
        trackJob: true,
        url: classified.normalizedUrl || clipState.pageUrl,
        title: clipState.pageTitle,
      });
    }

    if (!res?.ok) {
      showJobStatus(
        'error',
        res?.errorMessage || '导入失败',
        buildClipErrorActions(res, handleCurrentPageImport),
        true
      );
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
    clipState.busy = false;
    renderWebMode();
    updateSubmitDisabled();
  }
}

async function consumePendingLocalSelection() {
  if (
    consumingSelection ||
    clipState.busy ||
    document.visibilityState === 'hidden' ||
    !ext?.storage?.local ||
    manualTextBodyEl.value.trim()
  ) {
    return;
  }
  consumingSelection = true;
  try {
    const res = await ext.storage.local.get('gnc_pending_selection');
    const pending = res?.gnc_pending_selection;
    if (!pending?.selectionText) return;
    if (clipState.busy || manualTextBodyEl.value.trim()) return;
    await ext.storage.local.remove('gnc_pending_selection');
    if (pending.createdAt && Date.now() - pending.createdAt > 60 * 1000) return;
    manualDetailsEl.open = true;
    manualTabTextBtn.click();
    manualTextTitleEl.value = String(pending.title || '本地文件摘录').trim();
    manualTextBodyEl.value = String(pending.selectionText || '');
    showJobStatus('info', '已填入选中文本，选择目标笔记本后点击「导入文本笔记」。', [], true);
  } catch {
    // 忽略存储读取异常
  } finally {
    consumingSelection = false;
  }
}

function bindClipEvents() {
  modeUrlBtn.addEventListener('click', () => {
    clipState.webClipMode = 'url';
    renderWebMode();
    persistChange({ webClipMode: 'url' });
  });
  modeArticleBtn.addEventListener('click', () => {
    clipState.webClipMode = 'article';
    renderWebMode();
    persistChange({ webClipMode: 'article' });
  });
  refreshBtn.addEventListener('click', () => {
    hideClipStatus();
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
      showClipStatus('error', '请先粘贴要导入的文本内容。');
      return;
    }
    const title = manualTextTitleEl.value.trim() || '手动剪藏笔记';
    clipState.busy = true;
    manualTextSubmitBtn.textContent = '导入中...';
    updateSubmitDisabled();
    showClipStatus('info', '正在导入文本笔记...');
    try {
      const res = await ext.runtime.sendMessage({
        action: 'IMPORT_CLIPPED_TEXT',
        ...getTargetParams(title),
        tabId: clipState.tabId,
        trackJob: true,
        title,
        bodyMarkdown: body,
      });
      if (!res?.ok) {
        showClipStatus('error', res?.errorMessage || '导入文本失败', buildClipErrorActions(res));
        return;
      }
      manualTextBodyEl.value = '';
      manualTextTitleEl.value = '';
      recordCreatedNotebook(res.createdNotebook);
      showClipStatus(
        'success',
        '已导入文本笔记',
        res.notebookUrl ? [createLinkAction(res.notebookUrl)] : []
      );
    } finally {
      clipState.busy = false;
      manualTextSubmitBtn.textContent = '导入文本笔记';
      updateSubmitDisabled();
    }
  });

  manualBatchSubmitBtn.addEventListener('click', async () => {
    const raw = manualBatchUrlsEl.value.trim();
    if (!parseBatchUrls(raw).valid.length) {
      showClipStatus('error', '请输入至少一条有效的 http/https 链接。');
      return;
    }
    clipState.busy = true;
    manualBatchSubmitBtn.textContent = '导入中...';
    updateSubmitDisabled();
    showClipStatus('info', '正在批量导入链接...');
    try {
      const res = await ext.runtime.sendMessage({
        action: 'IMPORT_BATCH_URLS',
        ...getTargetParams('批量网页导入'),
        tabId: clipState.tabId,
        trackJob: true,
        urls: raw,
      });
      if (!res?.ok) {
        showClipStatus('error', res?.errorMessage || '批量导入失败', buildClipErrorActions(res));
        return;
      }
      recordCreatedNotebook(res.createdNotebook);
      const failHint = res.failed?.length > 0 ? `，失败 ${res.failed.length} 条` : '';
      showClipStatus(
        'success',
        `已导入 ${res.succeeded}/${res.total} 条${failHint}`,
        res.notebookUrl ? [createLinkAction(res.notebookUrl)] : []
      );
    } finally {
      clipState.busy = false;
      manualBatchSubmitBtn.textContent = '批量导入链接';
      updateSubmitDisabled();
    }
  });

  window.addEventListener('focus', () => consumePendingLocalSelection());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      consumePendingLocalSelection();
    }
  });
}

// ---------------------------------------------------------------------------
// 初始化与设置事件绑定
// ---------------------------------------------------------------------------

function bindSettingsEvents() {
  tabClipBtn.addEventListener('click', () => switchMainTab('clip'));
  tabSettingsBtn.addEventListener('click', () => switchMainTab('settings'));

  includeTimestampsEl.addEventListener('change', () => {
    persistChange({ includeTimestamps: Boolean(includeTimestampsEl.checked) });
  });
  includeAiSummaryEl.addEventListener('change', () => {
    persistChange({ includeAiSummary: Boolean(includeAiSummaryEl.checked) });
  });
  compactTriggerEl.addEventListener('change', () => {
    persistChange({ compactTrigger: Boolean(compactTriggerEl.checked) });
  });
  autoFallbackUrlMdEl.addEventListener('change', () => {
    persistChange({ autoFallbackUrlToMarkdown: Boolean(autoFallbackUrlMdEl.checked) });
  });
  apiModeEl.addEventListener('change', () => {
    showAuthFeedback('');
    persistChange({ apiMode: normalizeApiMode(apiModeEl.value) }, { reloadClipNotebooks: true });
  });
  accountIndexEl.addEventListener('change', () => {
    persistChange(
      { googleAccountIndex: normalizeAccountIndex(accountIndexEl.value) },
      { reloadClipNotebooks: true }
    );
  });
  waitSourceActiveEl.addEventListener('change', () => {
    persistChange({ waitForSourceActive: Boolean(waitSourceActiveEl.checked) });
  });

  gcpProjectIdEl.addEventListener('input', scheduleTextPersist);
  oauthClientIdEl.addEventListener('input', scheduleTextPersist);

  oauthLoginBtnEl.addEventListener('click', async () => {
    showAuthFeedback('');
    const projectId = gcpProjectIdEl.value.trim();
    const clientId = oauthClientIdEl.value.trim();
    if (!projectId) {
      showAuthFeedback('请先填写 Google Cloud Project ID。');
      return;
    }
    if (!clientId) {
      showAuthFeedback('请先填写 OAuth Client ID，或展开下方使用手动 Token。');
      return;
    }
    oauthLoginBtnEl.disabled = true;
    oauthLoginBtnEl.textContent = '授权中...';
    try {
      const res = await ext.runtime.sendMessage({
        action: 'START_OFFICIAL_OAUTH',
        gcpProjectId: projectId,
        oauthClientId: clientId,
      });
      if (!res?.ok) {
        showAuthFeedback(res?.errorMessage || 'Google OAuth 授权失败，请重试。');
        return;
      }
      renderAuthStatus(res.authStatus);
      needReloadClipNotebooks = true;
      showSavedFeedback('Google 账号已授权');
    } catch (err) {
      showAuthFeedback(err?.message || '发起 Google 授权失败');
    } finally {
      oauthLoginBtnEl.disabled = false;
      oauthLoginBtnEl.textContent = '连接 Google 账号';
    }
  });

  oauthLogoutBtnEl.addEventListener('click', async () => {
    showAuthFeedback('');
    try {
      const res = await ext.runtime.sendMessage({ action: 'SIGN_OUT_OFFICIAL' });
      if (res?.ok) {
        renderAuthStatus(res.authStatus);
        needReloadClipNotebooks = true;
        showSavedFeedback('已退出授权');
      }
    } catch (err) {
      showAuthFeedback(err?.message || '退出授权失败');
    }
  });

  copyRedirectBtnEl.addEventListener('click', async () => {
    const uri = oauthRedirectUriEl.value;
    if (!uri || !uri.startsWith('http')) return;
    try {
      await navigator.clipboard.writeText(uri);
      showSavedFeedback('已复制 Redirect URI');
    } catch {
      oauthRedirectUriEl.select();
    }
  });

  saveManualTokenBtnEl.addEventListener('click', async () => {
    showAuthFeedback('');
    const projectId = gcpProjectIdEl.value.trim();
    const token = manualTokenInputEl.value.trim();
    if (!projectId) {
      showAuthFeedback('请先填写 Google Cloud Project ID。');
      return;
    }
    if (!token) {
      showAuthFeedback('请输入 Bearer Token。');
      return;
    }
    try {
      const res = await ext.runtime.sendMessage({
        action: 'SAVE_MANUAL_TOKEN',
        gcpProjectId: projectId,
        accessToken: token,
      });
      if (!res?.ok) {
        showAuthFeedback(res?.errorMessage || '保存手动 Token 失败');
        return;
      }
      manualTokenInputEl.value = '';
      renderAuthStatus(res.authStatus);
      needReloadClipNotebooks = true;
      showSavedFeedback('手动 Token 已保存');
    } catch (err) {
      showAuthFeedback(err?.message || '保存手动 Token 失败');
    }
  });

  grantPermBtnEl.addEventListener('click', requestAllHostPermissions);
}

async function init() {
  const settings = await getSettings();
  cachedSettings = settings;

  includeTimestampsEl.checked = settings.includeTimestamps;
  includeAiSummaryEl.checked = settings.includeAiSummary;
  compactTriggerEl.checked = settings.compactTrigger;
  autoFallbackUrlMdEl.checked = settings.autoFallbackUrlToMarkdown;
  apiModeEl.value = settings.apiMode;
  accountIndexEl.value = String(settings.googleAccountIndex);
  gcpProjectIdEl.value = settings.gcpProjectId;
  oauthClientIdEl.value = settings.oauthClientId;
  waitSourceActiveEl.checked = settings.waitForSourceActive;
  oauthRedirectUriEl.value = getOAuthRedirectUri() || '需先授予 identity 权限后查看';

  updateModeVisibility(settings);
  renderAccountIndexOptions(await getAccountEmailMap());
  renderAuthStatus(await getAuthStatusSummary(settings));
  await refreshPermissionBanner();

  let openSettingsInitially = false;
  if (ext?.storage?.local) {
    const flagRes = await ext.storage.local.get('gnc_open_settings_once');
    if (flagRes?.gnc_open_settings_once) {
      await ext.storage.local.remove('gnc_open_settings_once');
      openSettingsInitially = true;
    }
  }
  const lastOAuthError = await consumeLastOAuthError();
  if (lastOAuthError) {
    showAuthFeedback(lastOAuthError);
    if (isOfficialApiMode(settings)) {
      openSettingsInitially = true;
    }
  }

  connectPopupPort();
  clipState.webClipMode = settings.webClipMode === 'article' ? 'article' : 'url';
  clipState.targetMode = 'existing';
  combobox.setSelection({
    mode: clipState.targetMode,
    notebookId: settings.lastNotebookId || '',
  });
  syncEngineBadge(settings);
  bindClipEvents();
  bindSettingsEvents();

  detectActiveTab();
  consumePendingLocalSelection();

  if (openSettingsInitially) {
    needReloadClipNotebooks = true;
    switchMainTab('settings');
  } else {
    loadNotebooks(false);
  }
}

init();

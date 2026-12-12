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
import { initClipTab } from './popup-clip.js';

const ext = globalThis.browser ?? globalThis.chrome;

const tabClipBtn = document.getElementById('tab-clip-btn');
const tabSettingsBtn = document.getElementById('tab-settings-btn');
const panelClipEl = document.getElementById('panel-clip');
const panelSettingsEl = document.getElementById('panel-settings');

const includeTimestampsEl = document.getElementById('include-timestamps');
const includeAiSummaryEl = document.getElementById('include-ai-summary');
const compactTriggerEl = document.getElementById('compact-trigger');
const autoFallbackUrlMdEl = document.getElementById('auto-fallback-url-md');
const apiModeEl = document.getElementById('api-mode');
const legacyConfigGroupEl = document.getElementById('legacy-config-group');
const officialConfigGroupEl = document.getElementById('official-config-group');
const accountIndexEl = document.getElementById('account-index');

const officialAuthStatusEl = document.getElementById('official-auth-status');
const officialAuthFeedbackEl = document.getElementById('official-auth-feedback');
const gcpProjectIdEl = document.getElementById('gcp-project-id');
const oauthClientIdEl = document.getElementById('oauth-client-id');
const oauthLoginBtnEl = document.getElementById('oauth-login-btn');
const oauthLogoutBtnEl = document.getElementById('oauth-logout-btn');
const waitSourceActiveEl = document.getElementById('wait-source-active');
const oauthRedirectUriEl = document.getElementById('oauth-redirect-uri');
const officialSetupGuideEl = document.getElementById('official-setup-guide');
const copyRedirectBtnEl = document.getElementById('copy-redirect-btn');
const manualTokenInputEl = document.getElementById('manual-token-input');
const saveManualTokenBtnEl = document.getElementById('save-manual-token-btn');

const saveStatusEl = document.getElementById('save-status');
const openNlmLinkEl = document.getElementById('open-nlm-link');
const permissionBannerEl = document.getElementById('permission-banner');
const grantPermBtnEl = document.getElementById('grant-perm-btn');

let saveTimer = null;
let inputSaveTimer = null;
let cachedSettings = null;
let clipTabCtrl = null;
let needReloadClipNotebooks = false;

function switchMainTab(tabName) {
  const isSettings = tabName === 'settings';
  tabClipBtn.classList.toggle('active', !isSettings);
  tabSettingsBtn.classList.toggle('active', isSettings);
  tabClipBtn.setAttribute('aria-selected', String(!isSettings));
  tabSettingsBtn.setAttribute('aria-selected', String(isSettings));
  panelClipEl.classList.toggle('hidden', isSettings);
  panelSettingsEl.classList.toggle('hidden', !isSettings);

  if (!isSettings && needReloadClipNotebooks && clipTabCtrl) {
    needReloadClipNotebooks = false;
    clipTabCtrl.onSettingsUpdated(cachedSettings, { reloadNotebooks: true });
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
      clipTabCtrl?.onSettingsUpdated(cachedSettings, { reloadNotebooks: true });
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
  clipTabCtrl?.onSettingsUpdated(saved, { reloadNotebooks: false });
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

  clipTabCtrl = initClipTab({
    getCachedSettings: () => cachedSettings,
    persistSettings: (partial) => persistChange(partial),
    onNeedSettings: () => switchMainTab('settings'),
    onRequestPermission: requestAllHostPermissions,
    onAccountEmailsUpdated: renderAccountIndexOptions,
    autoLoadNotebooks: !openSettingsInitially,
  });

  if (openSettingsInitially) {
    needReloadClipNotebooks = true;
    switchMainTab('settings');
  }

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

init();

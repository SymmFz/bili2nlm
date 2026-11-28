import { NOTEBOOKLM_DEFAULT_ORIGIN } from '../utils/rpc-config.js';
import {
  buildNotebookHomeUrl,
  getSettings,
  normalizeAccountIndex,
  saveSettings,
} from '../utils/storage.js';

const ext = globalThis.browser ?? globalThis.chrome;

const REQUIRED_ORIGINS = [
  '*://*.bilibili.com/*',
  '*://*.hdslb.com/*',
  '*://*.bilivideo.com/*',
  '*://*.bilivideo.cn/*',
  '*://*.akamaized.net/*',
  'https://notebooklm.google.com/*',
  'https://notebook.google.com/*',
];

const includeTimestampsEl = document.getElementById('include-timestamps');
const includeAiSummaryEl = document.getElementById('include-ai-summary');
const accountIndexEl = document.getElementById('account-index');
const defaultModeEl = document.getElementById('default-mode');
const saveStatusEl = document.getElementById('save-status');
const openNlmLinkEl = document.getElementById('open-nlm-link');
const permissionBannerEl = document.getElementById('permission-banner');
const grantPermBtnEl = document.getElementById('grant-perm-btn');

let saveTimer = null;

function showSavedFeedback() {
  saveStatusEl.classList.add('visible');
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveStatusEl.classList.remove('visible');
  }, 1500);
}

function updateNlmLink(accountIndex) {
  openNlmLinkEl.href = buildNotebookHomeUrl(NOTEBOOKLM_DEFAULT_ORIGIN, accountIndex);
}

async function refreshPermissionBanner() {
  if (!ext?.permissions?.contains) return;
  try {
    const granted = await ext.permissions.contains({ origins: REQUIRED_ORIGINS });
    permissionBannerEl.classList.toggle('hidden', Boolean(granted));
  } catch {
    permissionBannerEl.classList.add('hidden');
  }
}

async function persistChange(partial) {
  const saved = await saveSettings(partial);
  updateNlmLink(saved.googleAccountIndex);
  try {
    await ext.runtime.sendMessage({ action: 'SAVE_SETTINGS', settings: saved });
  } catch {
    // 后台休眠或未唤醒时忽略通知错误，storage 已持久化
  }
  showSavedFeedback();
}

async function init() {
  const settings = await getSettings();
  includeTimestampsEl.checked = settings.includeTimestamps;
  includeAiSummaryEl.checked = settings.includeAiSummary;
  accountIndexEl.value = String(settings.googleAccountIndex);
  defaultModeEl.value = settings.defaultTargetMode;
  updateNlmLink(settings.googleAccountIndex);

  await refreshPermissionBanner();

  includeTimestampsEl.addEventListener('change', () => {
    persistChange({ includeTimestamps: Boolean(includeTimestampsEl.checked) });
  });

  includeAiSummaryEl.addEventListener('change', () => {
    persistChange({ includeAiSummary: Boolean(includeAiSummaryEl.checked) });
  });

  accountIndexEl.addEventListener('change', () => {
    persistChange({
      googleAccountIndex: normalizeAccountIndex(accountIndexEl.value),
    });
  });

  defaultModeEl.addEventListener('change', () => {
    persistChange({
      defaultTargetMode: defaultModeEl.value === 'new' ? 'new' : 'existing',
    });
  });

  grantPermBtnEl.addEventListener('click', async () => {
    if (!ext?.permissions?.request) return;
    try {
      await ext.permissions.request({ origins: REQUIRED_ORIGINS });
      await refreshPermissionBanner();
    } catch (err) {
      console.error('[Bili2NLM popup] permission request failed', err);
    }
  });
}

init();

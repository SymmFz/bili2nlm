/**
 * Bili2NLM 用户偏好存储与多账号 URL 构建模块
 */

const ext = globalThis.browser ?? globalThis.chrome;

export const STORAGE_KEY = 'bili2nlm_settings';
export const ACCOUNT_EMAILS_KEY = 'gnc_account_emails';
export const LAST_OAUTH_ERROR_KEY = 'gnc_last_oauth_error';

export const DEFAULT_SETTINGS = Object.freeze({
  apiMode: 'legacy',
  includeTimestamps: true,
  includeAiSummary: true,
  compactTrigger: false,
  googleAccountIndex: 0,
  defaultTargetMode: 'existing',
  gcpProjectId: '',
  oauthClientId: '',
  waitForSourceActive: true,
  autoFallbackUrlToMarkdown: true,
  webClipMode: 'url',
  lastNotebookId: '',
  lastNotebookTitle: '',
});

/**
 * 将账号槽位索引规范化为 0..9 整数
 * @param {unknown} value
 * @returns {number}
 */
export function normalizeAccountIndex(value) {
  const num = Number.parseInt(String(value ?? 0), 10);
  if (!Number.isFinite(num) || num < 0) return 0;
  if (num > 9) return 9;
  return num;
}

/**
 * 规范化接口模式（仅允许 'official' | 'legacy'，默认 'legacy'）
 * @param {unknown} value
 * @returns {'official' | 'legacy'}
 */
export function normalizeApiMode(value) {
  return value === 'official' ? 'official' : 'legacy';
}

/**
 * 规范化设置对象
 * @param {Record<string, unknown>} raw
 */
export function normalizeSettings(raw = {}) {
  return {
    apiMode: normalizeApiMode(raw.apiMode),
    includeTimestamps:
      typeof raw.includeTimestamps === 'boolean'
        ? raw.includeTimestamps
        : DEFAULT_SETTINGS.includeTimestamps,
    includeAiSummary:
      typeof raw.includeAiSummary === 'boolean'
        ? raw.includeAiSummary
        : DEFAULT_SETTINGS.includeAiSummary,
    compactTrigger:
      typeof raw.compactTrigger === 'boolean'
        ? raw.compactTrigger
        : DEFAULT_SETTINGS.compactTrigger,
    googleAccountIndex: normalizeAccountIndex(raw.googleAccountIndex),
    defaultTargetMode:
      raw.defaultTargetMode === 'new' ? 'new' : DEFAULT_SETTINGS.defaultTargetMode,
    gcpProjectId: typeof raw.gcpProjectId === 'string' ? raw.gcpProjectId.trim() : '',
    oauthClientId: typeof raw.oauthClientId === 'string' ? raw.oauthClientId.trim() : '',
    waitForSourceActive:
      typeof raw.waitForSourceActive === 'boolean'
        ? raw.waitForSourceActive
        : DEFAULT_SETTINGS.waitForSourceActive,
    autoFallbackUrlToMarkdown:
      typeof raw.autoFallbackUrlToMarkdown === 'boolean'
        ? raw.autoFallbackUrlToMarkdown
        : DEFAULT_SETTINGS.autoFallbackUrlToMarkdown,
    webClipMode: raw.webClipMode === 'article' ? 'article' : DEFAULT_SETTINGS.webClipMode,
    lastNotebookId: typeof raw.lastNotebookId === 'string' ? raw.lastNotebookId.trim() : '',
    lastNotebookTitle:
      typeof raw.lastNotebookTitle === 'string' ? raw.lastNotebookTitle.trim() : '',
  };
}

/**
 * 合并设置补丁，并在切换账号槽位或 API 引擎时清理最近笔记本记录
 * @param {Record<string, unknown>} prev
 * @param {Record<string, unknown>} [patch]
 */
export function mergeSettingsPatch(prev, patch = {}) {
  const prevNorm = normalizeSettings(prev || {});
  const nextNorm = normalizeSettings({ ...prevNorm, ...(patch || {}) });
  const accountSwitched =
    prevNorm.googleAccountIndex !== nextNorm.googleAccountIndex ||
    prevNorm.apiMode !== nextNorm.apiMode;

  if (accountSwitched) {
    nextNorm.lastNotebookId = '';
    nextNorm.lastNotebookTitle = '';
  }

  return {
    next: nextNorm,
    accountSwitched,
    menuTitleChanged:
      prevNorm.lastNotebookTitle !== nextNorm.lastNotebookTitle || accountSwitched,
  };
}

/**
 * 读取当前持久化设置
 * @returns {Promise<ReturnType<typeof normalizeSettings>>}
 */
export async function getSettings() {
  if (!ext?.storage?.local) {
    return { ...DEFAULT_SETTINGS };
  }
  const result = await ext.storage.local.get(STORAGE_KEY);
  return normalizeSettings(result?.[STORAGE_KEY] || {});
}

let settingsWriteLock = Promise.resolve();

function withSettingsLock(fn) {
  const run = settingsWriteLock.then(fn, fn);
  settingsWriteLock = run.catch(() => {});
  return run;
}

/**
 * 保存并合并设置（串行化读改写，支持传入对象补丁或 updater 函数）
 * @param {Partial<typeof DEFAULT_SETTINGS> | ((current: typeof DEFAULT_SETTINGS) => Partial<typeof DEFAULT_SETTINGS>)} partial
 * @returns {Promise<typeof DEFAULT_SETTINGS>}
 */
export function saveSettings(partial) {
  return withSettingsLock(async () => {
    const current = await getSettings();
    const patch = typeof partial === 'function' ? partial(current) : partial;
    const next = normalizeSettings({ ...current, ...patch });
    if (ext?.storage?.local) {
      await ext.storage.local.set({ [STORAGE_KEY]: next });
    }
    return next;
  });
}

/**
 * 仅在当前持久化设置仍满足 shouldApply(current) 时原子写入补丁
 * @param {Partial<typeof DEFAULT_SETTINGS> | ((current: typeof DEFAULT_SETTINGS) => Partial<typeof DEFAULT_SETTINGS>)} partial
 * @param {(current: typeof DEFAULT_SETTINGS) => boolean} shouldApply
 * @returns {Promise<{ applied: boolean, settings: typeof DEFAULT_SETTINGS }>}
 */
export function saveSettingsIf(partial, shouldApply) {
  return withSettingsLock(async () => {
    const current = await getSettings();
    if (typeof shouldApply === 'function' && !shouldApply(current)) {
      return { applied: false, settings: current };
    }
    const patch = typeof partial === 'function' ? partial(current) : partial;
    const next = normalizeSettings({ ...current, ...patch });
    if (ext?.storage?.local) {
      await ext.storage.local.set({ [STORAGE_KEY]: next });
    }
    return { applied: true, settings: next };
  });
}

/**
 * 根据账号槽位构建 NotebookLM 首页 URL
 * 槽位 0 -> `${origin}/`
 * 槽位 N -> `${origin}/?authuser=${N}`
 * @param {string} origin
 * @param {number} accountIndex
 * @returns {string}
 */
export function buildNotebookHomeUrl(origin, accountIndex = 0) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const idx = normalizeAccountIndex(accountIndex);
  return idx > 0 ? `${cleanOrigin}/?authuser=${idx}` : `${cleanOrigin}/`;
}

/**
 * 根据账号槽位和笔记本 ID 构建直达 URL
 * @param {string} origin
 * @param {number} accountIndex
 * @param {string} notebookId
 * @returns {string}
 */
export function buildNotebookDirectUrl(origin, accountIndex = 0, notebookId) {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const idx = normalizeAccountIndex(accountIndex);
  const safeId = encodeURIComponent(String(notebookId || ''));
  return idx > 0
    ? `${cleanOrigin}/notebook/${safeId}?authuser=${idx}`
    : `${cleanOrigin}/notebook/${safeId}`;
}

export async function getAccountEmailMap() {
  if (!ext?.storage?.local) return {};
  const res = await ext.storage.local.get(ACCOUNT_EMAILS_KEY);
  const raw = res?.[ACCOUNT_EMAILS_KEY];
  return raw && typeof raw === 'object' ? { ...raw } : {};
}

export async function saveAccountEmail(accountIndex, email) {
  if (!ext?.storage?.local) return {};
  const key = String(normalizeAccountIndex(accountIndex));
  const map = await getAccountEmailMap();
  const clean = typeof email === 'string' ? email.trim() : '';
  if (clean) {
    map[key] = clean;
  } else {
    delete map[key];
  }
  await ext.storage.local.set({ [ACCOUNT_EMAILS_KEY]: map });
  return map;
}

export async function saveLastOAuthError(message) {
  if (!ext?.storage?.local) return;
  const clean = typeof message === 'string' ? message.trim() : '';
  if (clean) {
    await ext.storage.local.set({ [LAST_OAUTH_ERROR_KEY]: clean });
  } else {
    await ext.storage.local.remove(LAST_OAUTH_ERROR_KEY);
  }
}

export async function consumeLastOAuthError() {
  if (!ext?.storage?.local) return '';
  const res = await ext.storage.local.get(LAST_OAUTH_ERROR_KEY);
  const msg = typeof res?.[LAST_OAUTH_ERROR_KEY] === 'string' ? res[LAST_OAUTH_ERROR_KEY] : '';
  if (msg) {
    await ext.storage.local.remove(LAST_OAUTH_ERROR_KEY);
  }
  return msg;
}

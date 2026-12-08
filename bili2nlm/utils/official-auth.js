/**
 * Google 官方 Gemini Notebook API OAuth 2.0 认证与本地令牌管理模块（BYO-GCP 零后端方案）
 * - 通过 browser.identity.launchWebAuthFlow 发起隐式/令牌授权（scope: notebook）
 * - 支持手动粘贴 gcloud Bearer Token 进行快速验证
 * - 所有令牌仅存于本地 browser.storage.local，不经过任何第三方服务器
 */

import { NotebookLMError } from './notebooklm.js';

const ext = globalThis.browser ?? globalThis.chrome;

export const OFFICIAL_AUTH_STORAGE_KEY = 'bili2nlm_official_auth';
export const OFFICIAL_OAUTH_SCOPE = 'https://www.googleapis.com/auth/notebook';
const GOOGLE_OAUTH_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const EXPIRY_SKEW_MS = 60 * 1000;

/**
 * 获取当前扩展的 OAuth Redirect URI
 * @returns {string}
 */
export function getOAuthRedirectUri() {
  try {
    return ext?.identity?.getRedirectURL?.() || '';
  } catch {
    return '';
  }
}

/**
 * 生成随机 CSRF state 字符串
 * @returns {string}
 */
function createOAuthState() {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 规范化存储中的认证记录
 * @param {Record<string, unknown> | null | undefined} raw
 */
function normalizeAuthRecord(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const accessToken = typeof raw.accessToken === 'string' ? raw.accessToken.trim() : '';
  if (!accessToken) return null;
  const expiresAt = Number(raw.expiresAt || 0);
  const updatedAt = Number(raw.updatedAt || 0);
  return {
    accessToken,
    expiresAt: Number.isFinite(expiresAt) && expiresAt > 0 ? expiresAt : 0,
    authSource: raw.authSource === 'manual' ? 'manual' : 'oauth',
    clientId: typeof raw.clientId === 'string' ? raw.clientId.trim() : '',
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : 0,
  };
}

/**
 * 读取本地存储的官方 API 授权令牌
 * @returns {Promise<ReturnType<typeof normalizeAuthRecord>>}
 */
export async function getStoredAuth() {
  if (!ext?.storage?.local) {
    return null;
  }
  const result = await ext.storage.local.get(OFFICIAL_AUTH_STORAGE_KEY);
  return normalizeAuthRecord(result?.[OFFICIAL_AUTH_STORAGE_KEY]);
}

async function saveStoredAuth(record) {
  const normalized = normalizeAuthRecord(record);
  if (!normalized) return null;
  if (ext?.storage?.local) {
    await ext.storage.local.set({ [OFFICIAL_AUTH_STORAGE_KEY]: normalized });
  }
  return normalized;
}

/**
 * 清空本地存储的官方 API 授权令牌
 */
export async function clearOfficialAuth() {
  if (ext?.storage?.local?.remove) {
    await ext.storage.local.remove(OFFICIAL_AUTH_STORAGE_KEY);
  }
}

/**
 * 判断存储的令牌是否处于有效期内
 * @param {ReturnType<typeof normalizeAuthRecord>} authRecord
 * @param {number} [nowMs]
 * @returns {boolean}
 */
export function isAuthRecordValid(authRecord, nowMs = Date.now()) {
  if (!authRecord?.accessToken) return false;
  if (!authRecord.expiresAt) return true;
  return nowMs < authRecord.expiresAt;
}

/**
 * 生成用于前端展示的认证状态摘要
 * @param {{ gcpProjectId?: string, oauthClientId?: string }} [settings]
 */
export async function getAuthStatusSummary(settings = {}) {
  const projectId = String(settings?.gcpProjectId || '').trim();
  const hasClientId = Boolean(String(settings?.oauthClientId || '').trim());
  const record = await getStoredAuth();
  const now = Date.now();
  const hasToken = Boolean(record?.accessToken);
  const expired = hasToken && record.expiresAt > 0 && now >= record.expiresAt;
  const authenticated = hasToken && !expired;
  const remainingMinutes =
    authenticated && record.expiresAt > 0
      ? Math.max(1, Math.ceil((record.expiresAt - now) / 60000))
      : 0;

  return {
    configured: Boolean(projectId),
    authenticated,
    expired,
    authSource: record?.authSource || null,
    expiresAt: record?.expiresAt || 0,
    remainingMinutes,
    projectId,
    hasClientId,
  };
}

/**
 * 保存手动粘贴的 Bearer Token（如 gcloud auth application-default print-access-token）
 * @param {{ accessToken: string, projectId?: string, ttlSeconds?: number }} params
 */
export async function saveManualToken({ accessToken, projectId = '', ttlSeconds = 3300 }) {
  const cleaned = String(accessToken || '')
    .replace(/^Bearer\s+/i, '')
    .trim();
  if (!cleaned) {
    throw new NotebookLMError('CONFIG_REQUIRED', '请输入有效的 Bearer Token');
  }

  const now = Date.now();
  const ttlMs = Math.max(60, Number(ttlSeconds) || 3300) * 1000;
  await saveStoredAuth({
    accessToken: cleaned,
    expiresAt: now + ttlMs,
    authSource: 'manual',
    clientId: '',
    updatedAt: now,
  });

  return getAuthStatusSummary({ gcpProjectId: projectId });
}

/**
 * 解析 Google OAuth 回调 URL 的 Hash 片段并校验 CSRF state
 * @param {string} redirectedUrl
 * @param {string} expectedState
 */
export function parseOAuthRedirectUrl(redirectedUrl, expectedState) {
  let url;
  try {
    url = new URL(redirectedUrl);
  } catch {
    throw new NotebookLMError('AUTH_REQUIRED', 'OAuth 回调地址格式无效');
  }

  const fragment = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash;
  const params = new URLSearchParams(fragment || url.search);

  const oauthError = params.get('error');
  if (oauthError) {
    const desc = params.get('error_description') || oauthError;
    throw new NotebookLMError('AUTH_REQUIRED', `Google 授权失败：${desc}`, { oauthError });
  }

  const returnedState = params.get('state') || '';
  if (!expectedState || returnedState !== expectedState) {
    throw new NotebookLMError('AUTH_REQUIRED', 'OAuth 状态校验（state）失败，请重试授权');
  }

  const accessToken = (params.get('access_token') || '').trim();
  if (!accessToken) {
    throw new NotebookLMError('AUTH_REQUIRED', 'OAuth 回调未返回 access_token');
  }

  const expiresInSec = Number.parseInt(params.get('expires_in') || '3600', 10);
  const validSec = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 3600;
  const now = Date.now();
  const expiresAt = now + Math.max(60 * 1000, validSec * 1000 - EXPIRY_SKEW_MS);

  return {
    accessToken,
    expiresAt,
    updatedAt: now,
  };
}

/**
 * 发起 Firefox browser.identity.launchWebAuthFlow Google OAuth 登录
 * @param {{ clientId: string, interactive?: boolean }} options
 */
export async function startOAuthLogin({ clientId, interactive = true }) {
  const cleanClientId = String(clientId || '').trim();
  if (!cleanClientId) {
    throw new NotebookLMError(
      'CONFIG_REQUIRED',
      '请先填写 Google OAuth Client ID 后再发起授权'
    );
  }
  if (!ext?.identity?.launchWebAuthFlow) {
    throw new NotebookLMError(
      'CONFIG_REQUIRED',
      '当前浏览器环境不支持 identity.launchWebAuthFlow，请确认已授予 identity 权限'
    );
  }

  const redirectUri = getOAuthRedirectUri();
  if (!redirectUri) {
    throw new NotebookLMError('CONFIG_REQUIRED', '无法获取扩展 OAuth Redirect URI');
  }

  const state = createOAuthState();
  const authQuery = new URLSearchParams({
    client_id: cleanClientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: OFFICIAL_OAUTH_SCOPE,
    include_granted_scopes: 'true',
    state,
    prompt: interactive ? 'select_account consent' : 'none',
  });

  const authUrl = `${GOOGLE_OAUTH_AUTH_ENDPOINT}?${authQuery.toString()}`;
  let redirectedUrl;
  try {
    redirectedUrl = await ext.identity.launchWebAuthFlow({
      url: authUrl,
      interactive: Boolean(interactive),
    });
  } catch (err) {
    const msg = err?.message || String(err);
    throw new NotebookLMError('AUTH_REQUIRED', `Google OAuth 授权未完成：${msg}`);
  }

  const parsed = parseOAuthRedirectUrl(redirectedUrl, state);
  return saveStoredAuth({
    ...parsed,
    authSource: 'oauth',
    clientId: cleanClientId,
  });
}

/**
 * 获取当前可用于调用官方 Gemini Notebook API 的认证上下文
 * 若 OAuth 令牌过期，会按需尝试一次静默刷新；否则抛出 CONFIG_REQUIRED / AUTH_REQUIRED
 *
 * @param {{ gcpProjectId?: string, oauthClientId?: string }} settings
 * @param {{ allowSilentRefresh?: boolean }} [options]
 * @returns {Promise<{ accessToken: string, projectId: string, authSource: 'oauth' | 'manual', expiresAt: number }>}
 */
export async function getValidAuthContext(settings, { allowSilentRefresh = true } = {}) {
  const projectId = String(settings?.gcpProjectId || '').trim();
  if (!projectId) {
    throw new NotebookLMError(
      'CONFIG_REQUIRED',
      '请先在 Gemini Notebook Clipper 设置中填写 Google Cloud Project ID，并在该项目中启用 notebook.googleapis.com。'
    );
  }

  const stored = await getStoredAuth();
  if (isAuthRecordValid(stored)) {
    return {
      accessToken: stored.accessToken,
      projectId,
      authSource: stored.authSource,
      expiresAt: stored.expiresAt,
    };
  }

  const clientId = String(settings?.oauthClientId || stored?.clientId || '').trim();
  if (allowSilentRefresh && stored?.authSource === 'oauth' && clientId) {
    try {
      const refreshed = await startOAuthLogin({ clientId, interactive: false });
      if (refreshed?.accessToken) {
        return {
          accessToken: refreshed.accessToken,
          projectId,
          authSource: refreshed.authSource,
          expiresAt: refreshed.expiresAt,
        };
      }
    } catch {
      // 静默刷新失败则回落到提示用户重新登录
    }
  }

  throw new NotebookLMError(
    'AUTH_REQUIRED',
    '官方 Gemini Notebook API 尚未授权或访问令牌已过期，请打开扩展设置页重新授权。'
  );
}

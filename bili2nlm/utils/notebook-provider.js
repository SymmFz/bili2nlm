/**
 * Google NotebookLM 双引擎统一适配层
 * - 根据 settings.apiMode ('legacy' | 'official') 分发请求到旧版 Cookie RPC 或官方 Gemini Notebook API
 * - 统一管理各模式所需的 Host Permissions 与首页链接
 */

import {
  addTextSource as addLegacyTextSource,
  createNotebook as createLegacyNotebook,
  listNotebooks as listLegacyNotebooks,
  uploadAudioSource as uploadLegacyAudioSource,
} from './notebooklm.js';
import {
  OFFICIAL_WEB_ORIGIN,
  addTextSource as addOfficialTextSource,
  createNotebook as createOfficialNotebook,
  listNotebooks as listOfficialNotebooks,
  uploadAudioSource as uploadOfficialAudioSource,
} from './official-notebook.js';
import { NOTEBOOKLM_DEFAULT_ORIGIN } from './rpc-config.js';
import { buildNotebookHomeUrl, normalizeAccountIndex } from './storage.js';

export const BILIBILI_CORE_ORIGINS = [
  '*://*.bilibili.com/*',
  '*://*.hdslb.com/*',
];

export const LEGACY_NOTEBOOK_ORIGINS = [
  'https://notebooklm.google.com/*',
  'https://notebook.google.com/*',
];

export const OFFICIAL_API_ORIGINS = [
  'https://notebook.googleapis.com/*',
];

export const AUDIO_CDN_ORIGINS = [
  '*://*.bilivideo.com/*',
  '*://*.bilivideo.cn/*',
  '*://*.akamaized.net/*',
];

export const ALL_HOST_ORIGINS = [
  ...BILIBILI_CORE_ORIGINS,
  ...LEGACY_NOTEBOOK_ORIGINS,
  ...OFFICIAL_API_ORIGINS,
  ...AUDIO_CDN_ORIGINS,
];

/**
 * 判断当前是否启用了官方 Gemini Notebook API 模式
 * @param {{ apiMode?: string } | null | undefined} settings
 * @returns {boolean}
 */
export function isOfficialApiMode(settings) {
  return settings?.apiMode === 'official';
}

/**
 * 返回当前模式所需的最低站点权限集合
 * @param {{ apiMode?: string }} settings
 * @param {{ includeAudioCdn?: boolean }} [options]
 * @returns {string[]}
 */
export function getRequiredOriginsForSettings(
  settings,
  { includeAudioCdn = false } = {}
) {
  const notebookOrigins = isOfficialApiMode(settings)
    ? OFFICIAL_API_ORIGINS
    : LEGACY_NOTEBOOK_ORIGINS;
  return includeAudioCdn
    ? [...BILIBILI_CORE_ORIGINS, ...notebookOrigins, ...AUDIO_CDN_ORIGINS]
    : [...BILIBILI_CORE_ORIGINS, ...notebookOrigins];
}

/**
 * 获取当前模式下的 NotebookLM 首页 URL
 * @param {{ apiMode?: string, googleAccountIndex?: number }} settings
 * @param {number} [accountIndexOverride]
 * @returns {string}
 */
export function getNotebookHomeUrlForSettings(settings, accountIndexOverride) {
  if (isOfficialApiMode(settings)) {
    return `${OFFICIAL_WEB_ORIGIN}/`;
  }
  const accountIndex =
    typeof accountIndexOverride === 'number'
      ? normalizeAccountIndex(accountIndexOverride)
      : normalizeAccountIndex(settings?.googleAccountIndex);
  return buildNotebookHomeUrl(NOTEBOOKLM_DEFAULT_ORIGIN, accountIndex);
}

/**
 * 按当前模式列出笔记本
 */
export async function listNotebooksByMode(settings, options = {}) {
  if (isOfficialApiMode(settings)) {
    return listOfficialNotebooks(settings, {
      fetchFn: options.fetchFn,
      authContext: options.authContext,
      pageSize: options.pageSize,
      maxPages: options.maxPages,
      sleepFn: options.sleepFn,
    });
  }

  const accountIndex =
    typeof options.accountIndex === 'number'
      ? normalizeAccountIndex(options.accountIndex)
      : normalizeAccountIndex(settings?.googleAccountIndex);

  const result = await listLegacyNotebooks(accountIndex, {
    forceRefresh: Boolean(options.forceRefresh),
    fetchFn: options.fetchFn,
  });

  return {
    ...result,
    apiMode: 'legacy',
  };
}

/**
 * 按当前模式新建笔记本
 */
export async function createNotebookByMode(title, settings, options = {}) {
  if (isOfficialApiMode(settings)) {
    return createOfficialNotebook(title, settings, {
      fetchFn: options.fetchFn,
      authContext: options.authContext,
      sleepFn: options.sleepFn,
    });
  }

  const accountIndex =
    typeof options.accountIndex === 'number'
      ? normalizeAccountIndex(options.accountIndex)
      : normalizeAccountIndex(settings?.googleAccountIndex);

  return createLegacyNotebook(title, accountIndex, {
    fetchFn: options.fetchFn,
  });
}

/**
 * 按当前模式写入文本 / Markdown 来源
 */
export async function addTextSourceByMode(
  notebookId,
  sourceTitle,
  content,
  settings,
  options = {}
) {
  if (isOfficialApiMode(settings)) {
    return addOfficialTextSource(notebookId, sourceTitle, content, settings, {
      fetchFn: options.fetchFn,
      authContext: options.authContext,
      waitForActive: options.waitForActive,
      pollOptions: options.pollOptions,
      sleepFn: options.sleepFn,
    });
  }

  const accountIndex =
    typeof options.accountIndex === 'number'
      ? normalizeAccountIndex(options.accountIndex)
      : normalizeAccountIndex(settings?.googleAccountIndex);

  const result = await addLegacyTextSource(
    notebookId,
    sourceTitle,
    content,
    accountIndex,
    { fetchFn: options.fetchFn }
  );

  return {
    ...result,
    sourceState: 'ACTIVE',
  };
}

/**
 * 按当前模式上传音频来源
 */
export async function uploadAudioSourceByMode(
  notebookId,
  sourceTitle,
  audioBuffer,
  settings,
  options = {}
) {
  if (isOfficialApiMode(settings)) {
    return uploadOfficialAudioSource(notebookId, sourceTitle, audioBuffer, settings, {
      mimeType: options.mimeType,
      fetchFn: options.fetchFn,
      authContext: options.authContext,
      waitForActive: options.waitForActive,
      pollOptions: options.pollOptions,
      sleepFn: options.sleepFn,
    });
  }

  const accountIndex =
    typeof options.accountIndex === 'number'
      ? normalizeAccountIndex(options.accountIndex)
      : normalizeAccountIndex(settings?.googleAccountIndex);

  const result = await uploadLegacyAudioSource(
    notebookId,
    sourceTitle,
    audioBuffer,
    {
      mimeType: options.mimeType,
      accountIndex,
      fetchFn: options.fetchFn,
    }
  );

  return {
    ...result,
    sourceState: 'PROCESSING',
  };
}

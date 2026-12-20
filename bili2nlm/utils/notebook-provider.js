/**
 * Google NotebookLM 双引擎统一适配层
 * - 根据 settings.apiMode ('legacy' | 'official') 分发请求到旧版 Cookie RPC 或官方 Gemini Notebook API
 * - 统一管理各模式所需的 Host Permissions 与首页链接
 */

import {
  NotebookLMError,
  addTextSource as addLegacyTextSource,
  addUrlSource as addLegacyUrlSource,
  createNotebook as createLegacyNotebook,
  deleteSource as deleteLegacySource,
  getSourceStatus as getLegacySourceStatus,
  listNotebooks as listLegacyNotebooks,
  uploadAudioSource as uploadLegacyAudioSource,
  uploadFileSource as uploadLegacyFileSource,
} from './notebooklm.js';
import {
  OFFICIAL_WEB_ORIGIN,
  addTextSource as addOfficialTextSource,
  addUrlSource as addOfficialUrlSource,
  createNotebook as createOfficialNotebook,
  deleteSource as deleteOfficialSource,
  listNotebooks as listOfficialNotebooks,
  uploadAudioSource as uploadOfficialAudioSource,
  uploadFileSource as uploadOfficialFileSource,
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

export const YOUTUBE_ORIGINS = [
  '*://*.youtube.com/*',
];

export const ALL_HOST_ORIGINS = [
  ...BILIBILI_CORE_ORIGINS,
  ...YOUTUBE_ORIGINS,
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
export function getNotebookOriginsForSettings(settings) {
  return isOfficialApiMode(settings) ? OFFICIAL_API_ORIGINS : LEGACY_NOTEBOOK_ORIGINS;
}

export function getRequiredOriginsForSettings(
  settings,
  { includeAudioCdn = false } = {}
) {
  const notebookOrigins = getNotebookOriginsForSettings(settings);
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
 * 按当前模式写入网页或 YouTube URL 来源
 */
export async function addUrlSourceByMode(notebookId, url, settings, options = {}) {
  const displayName = options.displayName || options.sourceTitle || '';
  if (isOfficialApiMode(settings)) {
    return addOfficialUrlSource(notebookId, url, settings, {
      displayName,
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

  const result = await addLegacyUrlSource(notebookId, url, accountIndex, {
    sourceTitle: displayName,
    fetchFn: options.fetchFn,
  });

  let sourceState = 'ACTIVE';
  if (options.waitForActive && !result.isYouTube && result.sourceId) {
    const sleepFn = options.sleepFn || ((ms) => new Promise((r) => setTimeout(r, ms)));
    const intervalMs = options.pollOptions?.intervalMs ?? 1500;
    const maxAttempts = options.pollOptions?.maxAttempts ?? 10;
    sourceState = 'PROCESSING';
    for (let i = 0; i < maxAttempts; i++) {
      if (intervalMs > 0) await sleepFn(intervalMs);
      const st = await getLegacySourceStatus(notebookId, result.sourceId, accountIndex, {
        fetchFn: options.fetchFn,
      }).catch(() => 'UNKNOWN');
      if (st === 'ACTIVE') {
        sourceState = 'ACTIVE';
        break;
      }
      if (st === 'FAILED') {
        throw new NotebookLMError(
          'SOURCE_FAILED',
          'NotebookLM 不支持抓取该网页链接（来源处理失败）',
          { sourceId: result.sourceId }
        );
      }
    }
  }

  return {
    ...result,
    sourceState,
  };
}

/**
 * 按当前模式删除指定来源（用于 URL 回退前清理失败条目）
 */
export async function deleteSourceByMode(notebookId, sourceId, settings, options = {}) {
  if (!notebookId || !sourceId) return false;
  if (isOfficialApiMode(settings)) {
    return deleteOfficialSource(notebookId, sourceId, settings, {
      fetchFn: options.fetchFn,
      authContext: options.authContext,
      sleepFn: options.sleepFn,
    });
  }
  const accountIndex =
    typeof options.accountIndex === 'number'
      ? normalizeAccountIndex(options.accountIndex)
      : normalizeAccountIndex(settings?.googleAccountIndex);
  return deleteLegacySource(notebookId, sourceId, accountIndex, {
    fetchFn: options.fetchFn,
  });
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

/**
 * 按当前模式上传通用本地文件来源
 */
export async function uploadFileSourceByMode(
  notebookId,
  filename,
  fileBuffer,
  settings,
  options = {}
) {
  if (isOfficialApiMode(settings)) {
    return uploadOfficialFileSource(notebookId, filename, fileBuffer, settings, {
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

  const result = await uploadLegacyFileSource(notebookId, filename, fileBuffer, {
    mimeType: options.mimeType,
    accountIndex,
    fetchFn: options.fetchFn,
  });

  return {
    ...result,
    sourceState: 'PROCESSING',
  };
}

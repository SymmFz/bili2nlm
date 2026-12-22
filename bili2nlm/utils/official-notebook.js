/**
 * Google 官方 Gemini Notebook API (https://notebook.googleapis.com/v1) 客户端
 * - 严格使用标准 REST 与 Upload API，携带 Bearer Token 与 x-goog-user-project
 * - 支持笔记本分页列举、新建、Markdown 文本导入、音频直传/断点上传与状态轮询
 * - 支持测试注入 fetchFn 与 authContext
 */

import { NotebookLMError } from './notebooklm.js';
import { clearOfficialAuth, getValidAuthContext } from './official-auth.js';
import { classifyUrl } from './web-clipper.js';

export const OFFICIAL_API_BASE = 'https://notebook.googleapis.com/v1';
export const OFFICIAL_UPLOAD_BASE = 'https://notebook.googleapis.com/upload/v1';
export const OFFICIAL_WEB_ORIGIN = 'https://notebooklm.google.com';

export const SIMPLE_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;
export const OFFICIAL_MAX_UPLOAD_BYTES = 200 * 1024 * 1024;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 从资源名 `notebooks/{id}` 中提取笔记本 ID
 * @param {string} resourceName
 * @returns {string}
 */
export function extractNotebookId(resourceName) {
  const raw = String(resourceName || '').trim();
  if (!raw) return '';
  return raw.startsWith('notebooks/') ? raw.slice('notebooks/'.length) : raw;
}

/**
 * 构建官方 API 模式下的笔记本网页直达链接
 * @param {string} notebookId
 * @returns {string}
 */
export function buildOfficialNotebookUrl(notebookId) {
  const cleanId = extractNotebookId(notebookId);
  return `${OFFICIAL_WEB_ORIGIN}/notebook/${encodeURIComponent(cleanId)}`;
}

/**
 * 构造官方请求所需的认证请求头
 * @param {{ accessToken: string, projectId: string }} authCtx
 * @param {Record<string, string>} [extra]
 */
export function buildAuthHeaders(authCtx, extra = {}) {
  return {
    Authorization: `Bearer ${authCtx.accessToken}`,
    'x-goog-user-project': authCtx.projectId,
    ...extra,
  };
}

async function resolveAuthContext(settings, overrideAuthContext) {
  if (overrideAuthContext?.accessToken && overrideAuthContext?.projectId) {
    return overrideAuthContext;
  }
  return getValidAuthContext(settings);
}

async function parseJsonSafe(resp) {
  const text = await resp.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { rawText: text };
  }
}

function extractGoogleErrorMessage(payload, status) {
  const msg = payload?.error?.message || payload?.message || payload?.rawText || '';
  return msg ? String(msg).trim() : `HTTP ${status}`;
}

/**
 * 带超时、429 指数退避重试与标准错误映射的官方 API 请求器
 */
async function fetchOfficialWithRetry(
  fetchFn,
  url,
  options,
  {
    timeoutMs = 25000,
    timeoutMessage = '官方 Gemini Notebook API 请求超时，请检查网络连接后重试',
    maxRateLimitRetries = 2,
    sleepFn = defaultSleep,
    clearAuthOn401 = true,
  } = {}
) {
  let attempt = 0;

  while (true) {
    let resp;

    try {
      resp = await fetchFn(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new NotebookLMError('TIMEOUT', timeoutMessage);
      }
      throw new NotebookLMError(
        'NETWORK_ERROR',
        `官方 API 网络请求失败（${url}）：${err?.message || String(err)}`
      );
    }

    if (resp.status === 429 && attempt < maxRateLimitRetries) {
      const jitter = Math.floor(Math.random() * 250);
      const delayMs = 1000 * 2 ** attempt + jitter;
      attempt += 1;
      await sleepFn(delayMs);
      continue;
    }

    if (resp.ok) {
      return resp;
    }

    const errPayload = await parseJsonSafe(resp);
    const detailMsg = extractGoogleErrorMessage(errPayload, resp.status);

    if (resp.status === 401) {
      if (clearAuthOn401) {
        await clearOfficialAuth().catch(() => {});
      }
      throw new NotebookLMError(
        'AUTH_REQUIRED',
        'Google 访问令牌无效或已过期，请打开扩展设置页重新授权。',
        { status: 401, detail: detailMsg }
      );
    }

    if (resp.status === 403) {
      throw new NotebookLMError(
        'PERMISSION_DENIED',
        `官方 Gemini Notebook API 拒绝访问（403：${detailMsg}）。请确认：1) 使用个人 Google 账号（Public Preview 暂不支持 Google Workspace 账号）；2) 已在 GCP 项目中启用 notebook.googleapis.com；3) 授权包含 notebook Scope。`,
        { status: 403, detail: detailMsg }
      );
    }

    if (resp.status === 429) {
      throw new NotebookLMError(
        'RATE_LIMITED',
        '官方 Gemini Notebook API 触发限流（HTTP 429），请稍后重试。',
        { status: 429, detail: detailMsg }
      );
    }

    throw new NotebookLMError(
      'API_ERROR',
      `官方 Gemini Notebook API 请求失败（HTTP ${resp.status}：${detailMsg}）`,
      { status: resp.status, detail: detailMsg }
    );
  }
}

/**
 * 列出官方 API 可访问的全部笔记本（支持分页拉取）
 * @param {Record<string, unknown>} settings
 * @param {{ fetchFn?: typeof fetch, authContext?: { accessToken: string, projectId: string }, pageSize?: number, maxPages?: number, sleepFn?: (ms: number) => Promise<void> }} [options]
 */
export async function listNotebooks(
  settings,
  { fetchFn = fetch, authContext, pageSize = 100, maxPages = 10, sleepFn = defaultSleep } = {}
) {
  const authCtx = await resolveAuthContext(settings, authContext);
  const clearAuthOn401 = !authContext;
  const notebooks = [];
  let pageToken = '';
  let pageCount = 0;

  do {
    const qs = new URLSearchParams({ pageSize: String(pageSize) });
    if (pageToken) {
      qs.set('pageToken', pageToken);
    }

    const resp = await fetchOfficialWithRetry(
      fetchFn,
      `${OFFICIAL_API_BASE}/notebooks?${qs.toString()}`,
      {
        method: 'GET',
        headers: buildAuthHeaders(authCtx, { Accept: 'application/json' }),
      },
      { sleepFn, clearAuthOn401 }
    );

    const data = await parseJsonSafe(resp);
    const items = Array.isArray(data?.notebooks) ? data.notebooks : [];

    for (const nb of items) {
      const id = extractNotebookId(nb?.name);
      if (!id) continue;
      const rawTitle = nb?.displayName ?? nb?.display_name ?? '';
      const createTime = nb?.createTime ?? nb?.create_time ?? null;
      notebooks.push({
        id,
        name: nb.name,
        title: typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : '未命名笔记本',
        emoji: '📓',
        sourceCount: null,
        createTime,
      });
    }

    pageToken = data?.nextPageToken ?? data?.next_page_token ?? '';
    pageCount += 1;
  } while (pageToken && pageCount < maxPages);

  return {
    notebooks,
    apiMode: 'official',
    projectId: authCtx.projectId,
    accountEmail: null,
    origin: OFFICIAL_WEB_ORIGIN,
  };
}

/**
 * 通过官方 API 新建笔记本
 * @param {string} title
 * @param {Record<string, unknown>} settings
 * @param {{ fetchFn?: typeof fetch, authContext?: { accessToken: string, projectId: string }, sleepFn?: (ms: number) => Promise<void> }} [options]
 */
export async function createNotebook(
  title,
  settings,
  { fetchFn = fetch, authContext, sleepFn = defaultSleep } = {}
) {
  const authCtx = await resolveAuthContext(settings, authContext);
  const cleanTitle = String(title || '').trim().slice(0, 500) || 'B站视频笔记';

  const resp = await fetchOfficialWithRetry(
    fetchFn,
    `${OFFICIAL_API_BASE}/notebooks`,
    {
      method: 'POST',
      headers: buildAuthHeaders(authCtx, {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify({ display_name: cleanTitle }),
    },
    { sleepFn, clearAuthOn401: !authContext }
  );

  const data = await parseJsonSafe(resp);
  const id = extractNotebookId(data?.name);
  if (!id) {
    throw new NotebookLMError(
      'API_ERROR',
      '官方 API 新建笔记本成功但未返回有效资源名称（name）'
    );
  }

  return {
    id,
    name: data.name,
    title: String(data?.displayName ?? data?.display_name ?? cleanTitle).trim() || cleanTitle,
    origin: OFFICIAL_WEB_ORIGIN,
    url: buildOfficialNotebookUrl(id),
  };
}

/**
 * 轮询单个 Source 资源状态直至 ACTIVE（超限不抛异常，返回 timedOut: true）
 * @param {string} sourceName
 * @param {{ accessToken: string, projectId: string }} authCtx
 * @param {{ fetchFn?: typeof fetch, intervalMs?: number, maxAttempts?: number, sleepFn?: (ms: number) => Promise<void>, clearAuthOn401?: boolean }} [options]
 */
export async function pollSourceUntilActive(
  sourceName,
  authCtx,
  {
    fetchFn = fetch,
    intervalMs = 2000,
    maxAttempts = 15,
    sleepFn = defaultSleep,
    clearAuthOn401 = true,
  } = {}
) {
  const cleanName = String(sourceName || '').replace(/^\/+/, '');
  if (!cleanName) {
    return { state: 'UNKNOWN', source: null, timedOut: false };
  }

  let lastData = null;
  let lastState = 'PROCESSING';

  for (let i = 0; i < maxAttempts; i++) {
    const resp = await fetchOfficialWithRetry(
      fetchFn,
      `${OFFICIAL_API_BASE}/${cleanName}`,
      {
        method: 'GET',
        headers: buildAuthHeaders(authCtx, { Accept: 'application/json' }),
      },
      { sleepFn, clearAuthOn401 }
    );

    const data = await parseJsonSafe(resp);
    lastData = data;
    const state = String(data?.state || '').toUpperCase();
    if (state) {
      lastState = state;
    }

    if (state === 'ACTIVE') {
      return { state: 'ACTIVE', source: data, timedOut: false };
    }

    if (state === 'FAILED' || state === 'ERROR') {
      const failedSourceId = cleanName.split('/').pop() || null;
      throw new NotebookLMError(
        'SOURCE_FAILED',
        `官方 API 处理来源失败（state=${state}）`,
        { source: data, sourceId: failedSourceId }
      );
    }

    if (i < maxAttempts - 1 && intervalMs > 0) {
      await sleepFn(intervalMs);
    }
  }

  return { state: lastState, source: lastData, timedOut: true };
}

async function resolveFinalSourceState(sourceData, authCtx, settings, options = {}) {
  const initialState = String(sourceData?.state || 'PROCESSING').toUpperCase();
  const shouldWait =
    typeof options.waitForActive === 'boolean'
      ? options.waitForActive
      : settings?.waitForSourceActive !== false;

  if (!shouldWait || !sourceData?.name || initialState === 'ACTIVE') {
    return {
      sourceState: initialState || 'ACTIVE',
      timedOut: false,
    };
  }

  const pollRes = await pollSourceUntilActive(sourceData.name, authCtx, {
    fetchFn: options.fetchFn || fetch,
    sleepFn: options.sleepFn || defaultSleep,
    clearAuthOn401: options.clearAuthOn401,
    ...(options.pollOptions || {}),
  });

  return {
    sourceState: pollRes.state,
    timedOut: pollRes.timedOut,
  };
}

/**
 * 通过官方 API 向指定笔记本写入 Markdown 文本来源
 * @param {string} notebookId
 * @param {string} sourceTitle
 * @param {string} content
 * @param {Record<string, unknown>} settings
 * @param {{ fetchFn?: typeof fetch, authContext?: { accessToken: string, projectId: string }, waitForActive?: boolean, pollOptions?: Record<string, unknown>, sleepFn?: (ms: number) => Promise<void> }} [options]
 */
export async function addTextSource(
  notebookId,
  sourceTitle,
  content,
  settings,
  { fetchFn = fetch, authContext, waitForActive, pollOptions, sleepFn = defaultSleep } = {}
) {
  const cleanNotebookId = extractNotebookId(notebookId);
  if (!cleanNotebookId) {
    throw new NotebookLMError('API_ERROR', '缺少目标笔记本 ID');
  }

  const cleanTitle = String(sourceTitle || '').trim() || 'B站视频字幕';
  const cleanContent = String(content || '').trim();
  if (!cleanContent) {
    throw new NotebookLMError('API_ERROR', '待写入的来源正文为空');
  }

  const authCtx = await resolveAuthContext(settings, authContext);
  const clearAuthOn401 = !authContext;

  const resp = await fetchOfficialWithRetry(
    fetchFn,
    `${OFFICIAL_API_BASE}/notebooks/${encodeURIComponent(cleanNotebookId)}/sources`,
    {
      method: 'POST',
      headers: buildAuthHeaders(authCtx, {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify({
        display_name: cleanTitle,
        mime_type: 'text/markdown',
        text_content: {
          content: cleanContent,
        },
      }),
    },
    { sleepFn, clearAuthOn401 }
  );

  const data = await parseJsonSafe(resp);
  const sourceName = data?.name || '';
  const sourceId = sourceName ? sourceName.split('/').pop() : null;
  const { sourceState } = await resolveFinalSourceState(data, authCtx, settings, {
    fetchFn,
    waitForActive,
    pollOptions,
    sleepFn,
    clearAuthOn401,
  });

  return {
    notebookId: cleanNotebookId,
    sourceId,
    sourceName,
    sourceTitle: cleanTitle,
    sourceState,
    origin: OFFICIAL_WEB_ORIGIN,
    url: buildOfficialNotebookUrl(cleanNotebookId),
  };
}

/**
 * 通过官方 API 向指定笔记本添加网页或 YouTube URL 来源（web_content）
 * @param {string} notebookId
 * @param {string} rawUrl
 * @param {Record<string, unknown>} settings
 * @param {{ displayName?: string, fetchFn?: typeof fetch, authContext?: { accessToken: string, projectId: string }, waitForActive?: boolean, pollOptions?: Record<string, unknown>, sleepFn?: (ms: number) => Promise<void> }} [options]
 */
export async function addUrlSource(
  notebookId,
  rawUrl,
  settings,
  {
    displayName = '',
    fetchFn = fetch,
    authContext,
    waitForActive,
    pollOptions,
    sleepFn = defaultSleep,
  } = {}
) {
  const cleanNotebookId = extractNotebookId(notebookId);
  if (!cleanNotebookId) {
    throw new NotebookLMError('API_ERROR', '缺少目标笔记本 ID');
  }

  const classified = classifyUrl(rawUrl);
  if (classified.kind === 'unsupported') {
    throw new NotebookLMError('API_ERROR', '不支持的链接格式，仅支持 http/https 链接');
  }

  const targetUrl = classified.normalizedUrl;
  const cleanDisplayName = String(displayName || '').trim();
  const body = { web_content: { url: targetUrl } };
  if (cleanDisplayName) {
    body.display_name = cleanDisplayName;
  }

  const authCtx = await resolveAuthContext(settings, authContext);
  const clearAuthOn401 = !authContext;

  const resp = await fetchOfficialWithRetry(
    fetchFn,
    `${OFFICIAL_API_BASE}/notebooks/${encodeURIComponent(cleanNotebookId)}/sources`,
    {
      method: 'POST',
      headers: buildAuthHeaders(authCtx, {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      }),
      body: JSON.stringify(body),
    },
    { sleepFn, clearAuthOn401 }
  );

  const data = await parseJsonSafe(resp);
  const sourceName = data?.name || '';
  const sourceId = sourceName ? sourceName.split('/').pop() : null;
  const { sourceState } = await resolveFinalSourceState(data, authCtx, settings, {
    fetchFn,
    waitForActive,
    pollOptions,
    sleepFn,
    clearAuthOn401,
  });

  return {
    notebookId: cleanNotebookId,
    sourceId,
    sourceName,
    sourceTitle: String(data?.displayName ?? data?.display_name ?? (cleanDisplayName || targetUrl)).trim(),
    sourceUrl: targetUrl,
    isYouTube: classified.kind === 'youtube',
    sourceState,
    origin: OFFICIAL_WEB_ORIGIN,
    url: buildOfficialNotebookUrl(cleanNotebookId),
  };
}

/**
 * 通过官方 API 删除指定来源（用于 URL 回退前清理失败条目）
 */
export async function deleteSource(
  notebookId,
  sourceId,
  settings,
  { fetchFn = fetch, authContext, sleepFn = defaultSleep } = {}
) {
  const cleanNotebookId = extractNotebookId(notebookId);
  const cleanSourceId = String(sourceId || '').trim().split('/').pop();
  if (!cleanNotebookId || !cleanSourceId) return false;
  const authCtx = await resolveAuthContext(settings, authContext);
  await fetchOfficialWithRetry(
    fetchFn,
    `${OFFICIAL_API_BASE}/notebooks/${encodeURIComponent(cleanNotebookId)}/sources/${encodeURIComponent(cleanSourceId)}`,
    {
      method: 'DELETE',
      headers: buildAuthHeaders(authCtx, { Accept: 'application/json' }),
    },
    { sleepFn, clearAuthOn401: !authContext }
  );
  return true;
}

/**
 * 通过官方 Upload API 上传本地文件来源（<=15 MiB 单步直传，>15 MiB 两步 resumable 上传）
 * @param {string} notebookId
 * @param {string} sourceTitle
 * @param {ArrayBuffer | Uint8Array} fileBuffer
 * @param {Record<string, unknown>} settings
 * @param {{ mimeType?: string, fetchFn?: typeof fetch, authContext?: { accessToken: string, projectId: string }, waitForActive?: boolean, pollOptions?: Record<string, unknown>, sleepFn?: (ms: number) => Promise<void> }} [options]
 */
export async function uploadFileSource(
  notebookId,
  sourceTitle,
  fileBuffer,
  settings,
  {
    mimeType = 'application/octet-stream',
    fetchFn = fetch,
    authContext,
    waitForActive,
    pollOptions,
    sleepFn = defaultSleep,
  } = {}
) {
  const cleanNotebookId = extractNotebookId(notebookId);
  if (!cleanNotebookId) {
    throw new NotebookLMError('API_ERROR', '缺少目标笔记本 ID');
  }

  const byteLength = fileBuffer?.byteLength || 0;
  if (!byteLength) {
    throw new NotebookLMError('API_ERROR', '文件数据为空，无法上传至官方 API');
  }
  if (byteLength > OFFICIAL_MAX_UPLOAD_BYTES) {
    throw new NotebookLMError(
      'API_ERROR',
      `文件超过官方单文件 200 MiB 上限（当前 ${(byteLength / 1024 / 1024).toFixed(1)} MB）`
    );
  }

  const cleanTitle = String(sourceTitle || '').trim() || '本地文件';
  const authCtx = await resolveAuthContext(settings, authContext);
  const clearAuthOn401 = !authContext;
  const uploadBasePath = `${OFFICIAL_UPLOAD_BASE}/notebooks/${encodeURIComponent(cleanNotebookId)}/sources:upload`;

  let sourceData;

  if (byteLength <= SIMPLE_UPLOAD_MAX_BYTES) {
    const qs = new URLSearchParams({
      uploadType: 'media',
      'source.displayName': cleanTitle,
    });
    const resp = await fetchOfficialWithRetry(
      fetchFn,
      `${uploadBasePath}?${qs.toString()}`,
      {
        method: 'POST',
        headers: buildAuthHeaders(authCtx, {
          'Content-Type': mimeType,
          Accept: 'application/json',
        }),
        body: fileBuffer,
      },
      {
        timeoutMs: 120000,
        timeoutMessage: '上传文件至官方 API 超时（请检查网络连接）',
        sleepFn,
        clearAuthOn401,
      }
    );
    sourceData = await parseJsonSafe(resp);
  } else {
    // 第一步：初始化断点续传会话获取 X-Goog-Upload-URL
    const startResp = await fetchOfficialWithRetry(
      fetchFn,
      uploadBasePath,
      {
        method: 'POST',
        headers: buildAuthHeaders(authCtx, {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Goog-Upload-Protocol': 'resumable',
          'X-Goog-Upload-Command': 'start',
          'X-Goog-Upload-Header-Content-Length': String(byteLength),
          'X-Goog-Upload-Header-Content-Type': mimeType,
        }),
        body: JSON.stringify({
          source: {
            display_name: cleanTitle,
          },
        }),
      },
      {
        timeoutMs: 30000,
        timeoutMessage: '初始化官方文件上传会话超时',
        sleepFn,
        clearAuthOn401,
      }
    );

    const uploadUrl = startResp.headers.get('x-goog-upload-url');
    if (!uploadUrl) {
      throw new NotebookLMError(
        'API_ERROR',
        '官方上传初始化响应缺少 X-Goog-Upload-URL 头'
      );
    }

    // 第二步：直接向预签名 uploadUrl 提交文件二进制（不附带 Authorization 头）
    const finalizeResp = await fetchOfficialWithRetry(
      fetchFn,
      uploadUrl,
      {
        method: 'POST',
        headers: {
          'Content-Type': mimeType,
          Accept: 'application/json',
          'X-Goog-Upload-Command': 'upload, finalize',
          'X-Goog-Upload-Offset': '0',
        },
        body: fileBuffer,
      },
      {
        timeoutMs: 120000,
        timeoutMessage: '上传文件字节到官方 API 超时（文件可能较大或网络波动）',
        sleepFn,
        clearAuthOn401,
      }
    );
    sourceData = await parseJsonSafe(finalizeResp);
  }

  const sourceName = sourceData?.name || '';
  const sourceId = sourceName ? sourceName.split('/').pop() : null;
  const { sourceState } = await resolveFinalSourceState(sourceData, authCtx, settings, {
    fetchFn,
    waitForActive,
    pollOptions,
    sleepFn,
    clearAuthOn401,
  });

  return {
    notebookId: cleanNotebookId,
    sourceId,
    sourceName,
    sourceTitle: cleanTitle,
    sourceState,
    origin: OFFICIAL_WEB_ORIGIN,
    url: buildOfficialNotebookUrl(cleanNotebookId),
  };
}

/**
 * 通过官方 Upload API 上传纯音频来源（兼容既有调用方）
 */
export async function uploadAudioSource(
  notebookId,
  sourceTitle,
  audioBuffer,
  settings,
  options = {}
) {
  return uploadFileSource(
    notebookId,
    String(sourceTitle || '').trim() || 'B站视频音频',
    audioBuffer,
    settings,
    {
      ...options,
      mimeType: options.mimeType || 'audio/mp4',
    }
  );
}

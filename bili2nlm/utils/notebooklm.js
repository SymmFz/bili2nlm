/**
 * Google NotebookLM 逆向 batchexecute RPC 客户端
 * - 自动提取 SNlM0e (CSRF) 与 FdrFJe (f.sid)
 * - 兼容 notebooklm.google.com 与 notebook.google.com 双域名重定向
 * - 支持 Google 多账号槽位（u/0, u/1, u/2...）
 * - 支持 Token 失效时自动刷新并重试一次
 */

import {
  BATCHEXECUTE_PATH,
  DEFAULT_HL,
  NOTEBOOKLM_ALLOWED_ORIGINS,
  NOTEBOOKLM_DEFAULT_ORIGIN,
  RPC_IDS,
  TOKEN_KEYS,
  UPLOAD_PATH,
  buildAddTextSourceParams,
  buildAddUrlSourceParams,
  buildAddYouTubeSourceParams,
  buildCreateNotebookParams,
  buildDeleteSourceParams,
  buildGetNotebookParams,
  buildListNotebooksParams,
  buildRegisterFileSourceParams,
  findLegacySourceStatus,
} from './rpc-config.js';
import {
  buildNotebookDirectUrl,
  buildNotebookHomeUrl,
  normalizeAccountIndex,
} from './storage.js';
import { MAX_LOCAL_FILE_BYTES, sanitizeUploadFilename } from './local-files.js';
import { classifyUrl } from './web-clipper.js';

export class NotebookLMError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'NotebookLMError';
    this.code = code;
    this.details = details;
  }
}

const TOKEN_CACHE_TTL_MS = 20 * 60 * 1000;
const tokenCache = new Map();

/**
 * 清空指定账号或全部账号的 Token 缓存
 * @param {number} [accountIndex]
 */
export function clearTokenCache(accountIndex) {
  if (typeof accountIndex === 'number') {
    tokenCache.delete(normalizeAccountIndex(accountIndex));
  } else {
    tokenCache.clear();
  }
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodeHtmlEntities(str) {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\\u003d/gi, '=')
    .replace(/\\u0026/gi, '&');
}

/**
 * 从 NotebookLM 首页 HTML 的 WIZ_global_data 中容错提取字段
 * 兼容双引号、单引号与 HTML 转义引号
 * @param {string} html
 * @param {string} key
 * @returns {string | null}
 */
export function extractWizField(html, key) {
  if (!html || typeof html !== 'string') return null;
  const k = escapeRegExp(key);
  const patterns = [
    new RegExp(`"${k}"\\s*:\\s*"([^"\\\\]*(?:\\\\.[^"\\\\]*)*)"`),
    new RegExp(`'${k}'\\s*:\\s*'([^'\\\\]*(?:\\\\.[^'\\\\]*)*)'`),
    new RegExp(`&quot;${k}&quot;\\s*:\\s*&quot;([^&]*)&quot;`),
  ];

  for (const regex of patterns) {
    const match = html.match(regex);
    if (match && match[1]) {
      return decodeHtmlEntities(match[1]);
    }
  }
  return null;
}

function isGoogleLoginUrl(urlStr) {
  if (!urlStr) return false;
  try {
    const u = new URL(urlStr);
    return (
      u.hostname === 'accounts.google.com' ||
      u.pathname.includes('/ServiceLogin') ||
      u.pathname.includes('/signin')
    );
  } catch {
    return false;
  }
}

function resolveAllowedOrigin(finalUrl) {
  try {
    const origin = new URL(finalUrl).origin;
    if (NOTEBOOKLM_ALLOWED_ORIGINS.includes(origin)) {
      return origin;
    }
  } catch {
    // 忽略解析异常，回退默认域名
  }
  return NOTEBOOKLM_DEFAULT_ORIGIN;
}

async function fetchWithTimeout(fetchFn, url, options, timeoutMs, timeoutMessage) {
  try {
    return await fetchFn(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new NotebookLMError('TIMEOUT', timeoutMessage);
    }
    throw new NotebookLMError(
      'NETWORK_ERROR',
      `网络请求失败（${url}）：${err?.message || String(err)}`
    );
  }
}

/**
 * 拉取并解析 NotebookLM 页面中的动态凭证（SNlM0e / FdrFJe / cfb2h / oPEP7c）
 * @param {number} [accountIndex]
 * @param {{ forceRefresh?: boolean, fetchFn?: typeof fetch }} [options]
 */
export async function fetchSessionTokens(
  accountIndex = 0,
  { forceRefresh = false, fetchFn = fetch } = {}
) {
  const idx = normalizeAccountIndex(accountIndex);
  const now = Date.now();
  const cached = tokenCache.get(idx);
  if (!forceRefresh && cached && now - cached.fetchedAt < TOKEN_CACHE_TTL_MS) {
    return cached;
  }

  const homeUrl = buildNotebookHomeUrl(NOTEBOOKLM_DEFAULT_ORIGIN, idx);
  const resp = await fetchWithTimeout(
    fetchFn,
    homeUrl,
    {
      method: 'GET',
      credentials: 'include',
      redirect: 'follow',
    },
    20000,
    '连接 NotebookLM 首页超时，请检查网络或代理设置'
  );

  if (isGoogleLoginUrl(resp.url)) {
    throw new NotebookLMError('AUTH_REQUIRED', `Google 账号槽位 #${idx} 未登录，请先在 Firefox 中登录 NotebookLM`);
  }

  const html = await resp.text();
  if (!resp.ok) {
    throw new NotebookLMError('NETWORK_ERROR', `访问 NotebookLM 失败（HTTP ${resp.status}）`, {
      status: resp.status,
      url: resp.url,
    });
  }

  const csrfToken = extractWizField(html, TOKEN_KEYS.CSRF);
  const sessionId = extractWizField(html, TOKEN_KEYS.SESSION_ID);
  const buildLabel = extractWizField(html, TOKEN_KEYS.BUILD_LABEL);
  const accountEmail = extractWizField(html, TOKEN_KEYS.ACCOUNT_EMAIL);

  if (!csrfToken || !sessionId) {
    if (
      isGoogleLoginUrl(resp.url) ||
      html.includes('accounts.google.com/ServiceLogin') ||
      html.includes('accounts.google.com/v3/signin')
    ) {
      throw new NotebookLMError('AUTH_REQUIRED', `Google 账号槽位 #${idx} 未登录或登录已过期，请先登录 NotebookLM`);
    }
    throw new NotebookLMError(
      'PAGE_DRIFT',
      '未能从 NotebookLM 页面提取 SNlM0e / FdrFJe 凭证（可能尚未登录或页面结构已变更）',
      { finalUrl: resp.url }
    );
  }

  const tokens = {
    accountIndex: idx,
    origin: resolveAllowedOrigin(resp.url),
    csrfToken,
    sessionId,
    buildLabel: buildLabel || null,
    accountEmail: accountEmail || null,
    fetchedAt: now,
  };

  tokenCache.set(idx, tokens);
  return tokens;
}

/**
 * 编码 batchexecute POST 表单体 (`f.req=...&at=...&`)
 * @param {string} rpcId
 * @param {unknown[]} params
 * @param {string} csrfToken
 * @returns {string}
 */
export function encodeBatchExecuteBody(rpcId, params, csrfToken) {
  const envelope = [[[rpcId, JSON.stringify(params), null, 'generic']]];
  return (
    `f.req=${encodeURIComponent(JSON.stringify(envelope))}` +
    `&at=${encodeURIComponent(csrfToken)}&`
  );
}

function collectJsonChunks(text) {
  const cleaned = String(text || '')
    .replace(/^\)\]\}'\s*/, '')
    .trim();

  if (!cleaned) return [];

  const chunks = [];
  const lines = cleaned.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // rt=c 分块格式：字节长度行 + JSON 数组行
    if (/^\d+$/.test(line) && i + 1 < lines.length) {
      const nextLine = lines[i + 1].trim();
      if (nextLine.startsWith('[')) {
        try {
          chunks.push(JSON.parse(nextLine));
          i += 1;
          continue;
        } catch {
          // 继续尝试其他解析方式
        }
      }
    }

    if (line.startsWith('[')) {
      try {
        chunks.push(JSON.parse(line));
      } catch {
        // 忽略非完整 JSON 行
      }
    }
  }

  return chunks;
}

function findWrbFrame(node, rpcId) {
  if (!Array.isArray(node)) return null;
  if (node[0] === 'wrb.fr' && node[1] === rpcId) {
    return node;
  }
  for (const child of node) {
    if (Array.isArray(child)) {
      const found = findWrbFrame(child, rpcId);
      if (found) return found;
    }
  }
  return null;
}

/**
 * 解码 Google batchexecute `rt=c` 响应流并提取指定 rpcId 的结果
 * @param {string} rawText
 * @param {string} rpcId
 * @returns {unknown}
 */
export function decodeBatchExecuteResponse(rawText, rpcId) {
  const chunks = collectJsonChunks(rawText);
  if (chunks.length === 0) {
    throw new NotebookLMError('PARSE_ERROR', `NotebookLM 响应格式异常（RPC ${rpcId} 未返回有效 JSON 分块）`);
  }

  let targetFrame = null;
  for (const chunk of chunks) {
    const frame = findWrbFrame(chunk, rpcId);
    if (frame) {
      targetFrame = frame;
      break;
    }
  }

  if (!targetFrame) {
    throw new NotebookLMError('RPC_ERROR', `NotebookLM 未返回预期 RPC (${rpcId}) 帧，可能 RPC ID 已变更`, { rpcId });
  }

  const errorBlock = targetFrame[5];
  const payloadRaw = targetFrame[2];

  if (payloadRaw === null || payloadRaw === undefined) {
    const statusCode = Array.isArray(errorBlock) ? errorBlock[0] : errorBlock;
    if (statusCode === 16 || statusCode === 401 || statusCode === 403) {
      throw new NotebookLMError('AUTH_REQUIRED', 'NotebookLM 登录会话已失效，请重新登录 Google 账号', {
        rpcId,
        statusCode,
      });
    }
    throw new NotebookLMError('RPC_ERROR', `NotebookLM RPC (${rpcId}) 执行失败（状态码：${JSON.stringify(errorBlock)}）`, {
      rpcId,
      errorBlock,
    });
  }

  if (typeof payloadRaw === 'string') {
    try {
      return JSON.parse(payloadRaw);
    } catch (err) {
      throw new NotebookLMError('PARSE_ERROR', `解析 NotebookLM RPC (${rpcId}) 内层 JSON 失败：${err.message}`);
    }
  }

  return payloadRaw;
}

/**
 * 执行一次 NotebookLM batchexecute RPC 调用（400/401/403 或凭证失效自动刷新重试一次）
 * @param {string} rpcId
 * @param {unknown[]} params
 * @param {{ accountIndex?: number, sourcePath?: string, fetchFn?: typeof fetch }} [options]
 */
export async function callRpc(
  rpcId,
  params,
  { accountIndex = 0, sourcePath = '/', fetchFn = fetch } = {}
) {
  const idx = normalizeAccountIndex(accountIndex);
  let tokens = await fetchSessionTokens(idx, { fetchFn });
  let retried = false;

  while (true) {
    const qs = new URLSearchParams({
      rpcids: rpcId,
      'source-path': sourcePath,
      'f.sid': tokens.sessionId,
      hl: DEFAULT_HL,
      rt: 'c',
    });
    if (tokens.buildLabel) {
      qs.set('bl', tokens.buildLabel);
    }
    if (idx > 0) {
      qs.set('authuser', String(idx));
    }

    const endpoint = `${tokens.origin}${BATCHEXECUTE_PATH}?${qs.toString()}`;
    const body = encodeBatchExecuteBody(rpcId, params, tokens.csrfToken);

    const resp = await fetchWithTimeout(
      fetchFn,
      endpoint,
      {
        method: 'POST',
        credentials: 'include',
        redirect: 'follow',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          Accept: '*/*',
        },
        body,
      },
      25000,
      'NotebookLM 请求超时，请检查网络连接后重试'
    );

    if (isGoogleLoginUrl(resp.url)) {
      clearTokenCache(idx);
      throw new NotebookLMError(
        'AUTH_REQUIRED',
        `Google 账号槽位 #${idx} 登录已失效，请重新登录`
      );
    }

    if ((resp.status === 400 || resp.status === 401 || resp.status === 403) && !retried) {
      retried = true;
      clearTokenCache(idx);
      tokens = await fetchSessionTokens(idx, { forceRefresh: true, fetchFn });
      continue;
    }

    if (!resp.ok) {
      throw new NotebookLMError(
        'RPC_ERROR',
        `NotebookLM 接口请求失败（HTTP ${resp.status}，RPC ${rpcId}）`,
        { status: resp.status, rpcId }
      );
    }

    const rawText = await resp.text();
    try {
      const data = decodeBatchExecuteResponse(rawText, rpcId);
      return { data, tokens };
    } catch (err) {
      if (err instanceof NotebookLMError && err.code === 'AUTH_REQUIRED' && !retried) {
        retried = true;
        clearTokenCache(idx);
        tokens = await fetchSessionTokens(idx, { forceRefresh: true, fetchFn });
        continue;
      }
      throw err;
    }
  }
}

/**
 * 获取当前账号下的全部笔记本列表
 * @param {number} [accountIndex]
 * @param {{ forceRefresh?: boolean, fetchFn?: typeof fetch }} [options]
 */
export async function listNotebooks(
  accountIndex = 0,
  { forceRefresh = false, fetchFn = fetch } = {}
) {
  const idx = normalizeAccountIndex(accountIndex);
  if (forceRefresh) {
    clearTokenCache(idx);
  }

  const { data, tokens } = await callRpc(
    RPC_IDS.LIST_NOTEBOOKS,
    buildListNotebooksParams(),
    { accountIndex: idx, sourcePath: '/', fetchFn }
  );

  const rows = Array.isArray(data?.[0]) ? data[0] : [];
  const notebooks = rows
    .filter((row) => Array.isArray(row) && typeof row[2] === 'string' && row[2].length > 0)
    .map((row) => ({
      id: row[2],
      title: typeof row[0] === 'string' && row[0].trim() ? row[0].trim() : '未命名笔记本',
      emoji: typeof row[3] === 'string' && row[3] ? row[3] : '📓',
      sourceCount: Array.isArray(row[1]) ? row[1].length : 0,
    }));

  return {
    notebooks,
    accountIndex: idx,
    accountEmail: tokens.accountEmail,
    origin: tokens.origin,
  };
}

/**
 * 新建 NotebookLM 笔记本
 * @param {string} title
 * @param {number} [accountIndex]
 * @param {{ fetchFn?: typeof fetch }} [options]
 */
export async function createNotebook(title, accountIndex = 0, { fetchFn = fetch } = {}) {
  const idx = normalizeAccountIndex(accountIndex);
  const cleanTitle = String(title || '').trim() || 'B站视频笔记';

  const { data, tokens } = await callRpc(
    RPC_IDS.CREATE_NOTEBOOK,
    buildCreateNotebookParams(cleanTitle),
    { accountIndex: idx, sourcePath: '/', fetchFn }
  );

  const notebookId = typeof data?.[2] === 'string' ? data[2] : null;
  if (!notebookId) {
    throw new NotebookLMError(
      'RPC_ERROR',
      '新建笔记本失败：响应中未返回有效的笔记本 ID（可能 CREATE_NOTEBOOK 结构已变化）'
    );
  }

  return {
    id: notebookId,
    title: cleanTitle,
    origin: tokens.origin,
    url: buildNotebookDirectUrl(tokens.origin, idx, notebookId),
  };
}

/** 向指定笔记本添加粘贴文本来源 */
export async function addTextSource(notebookId, sourceTitle, content, accountIndex = 0, { fetchFn = fetch } = {}) {
  const idx = normalizeAccountIndex(accountIndex);
  if (!notebookId) throw new NotebookLMError('RPC_ERROR', '缺少目标笔记本 ID');
  const cleanTitle = String(sourceTitle || '').trim() || 'B站视频字幕';
  const cleanContent = String(content || '').trim();
  if (!cleanContent) throw new NotebookLMError('RPC_ERROR', '待写入的来源正文为空');

  const { tokens } = await callRpc(
    RPC_IDS.ADD_SOURCE,
    buildAddTextSourceParams(notebookId, cleanTitle, cleanContent),
    { accountIndex: idx, sourcePath: `/notebook/${notebookId}`, fetchFn }
  );
  return {
    notebookId,
    sourceTitle: cleanTitle,
    origin: tokens.origin,
    url: buildNotebookDirectUrl(tokens.origin, idx, notebookId),
  };
}

/** 向指定笔记本添加网页或 YouTube URL 来源 */
export async function addUrlSource(notebookId, rawUrl, accountIndex = 0, { sourceTitle = '', fetchFn = fetch } = {}) {
  const idx = normalizeAccountIndex(accountIndex);
  if (!notebookId) throw new NotebookLMError('RPC_ERROR', '缺少目标笔记本 ID');
  const classified = classifyUrl(rawUrl);
  if (classified.kind === 'unsupported') {
    throw new NotebookLMError('RPC_ERROR', '不支持的链接格式，仅支持 http/https 链接');
  }
  const isYouTube = classified.kind === 'youtube';
  const targetUrl = classified.normalizedUrl;
  const params = isYouTube
    ? buildAddYouTubeSourceParams(notebookId, targetUrl)
    : buildAddUrlSourceParams(notebookId, targetUrl);

  const { data, tokens } = await callRpc(RPC_IDS.ADD_SOURCE, params, {
    accountIndex: idx,
    sourcePath: `/notebook/${notebookId}`,
    fetchFn,
  });
  return {
    notebookId,
    sourceId: extractRegisteredSourceId(data, targetUrl),
    sourceTitle: String(sourceTitle || '').trim() || targetUrl,
    sourceUrl: targetUrl,
    isYouTube,
    origin: tokens.origin,
    url: buildNotebookDirectUrl(tokens.origin, idx, notebookId),
  };
}

export async function getSourceStatus(notebookId, sourceId, accountIndex = 0, { fetchFn = fetch } = {}) {
  if (!notebookId || !sourceId) return 'UNKNOWN';
  const { data } = await callRpc(RPC_IDS.GET_NOTEBOOK, buildGetNotebookParams(notebookId), {
    accountIndex: normalizeAccountIndex(accountIndex),
    sourcePath: `/notebook/${notebookId}`,
    fetchFn,
  });
  return findLegacySourceStatus(data, sourceId);
}

export async function deleteSource(notebookId, sourceId, accountIndex = 0, { fetchFn = fetch } = {}) {
  if (!notebookId || !sourceId) return false;
  await callRpc(RPC_IDS.DELETE_SOURCE, buildDeleteSourceParams(sourceId), {
    accountIndex: normalizeAccountIndex(accountIndex),
    sourcePath: `/notebook/${notebookId}`,
    fetchFn,
  });
  return true;
}

/**
 * 从 ADD_SOURCE_FILE (`o4cbdc`) 响应结构中安全提取已注册的 SOURCE_ID
 * @param {unknown} result
 * @param {string} [filename]
 * @returns {string | null}
 */
export function extractRegisteredSourceId(result, filename = '') {
  if (!result) return null;

  let cur = result;
  while (Array.isArray(cur) && cur.length === 1) {
    cur = cur[0];
  }
  if (typeof cur === 'string' && cur.trim() && cur !== filename) {
    return cur.trim();
  }

  const candidates = [];
  const walk = (node, depth = 0) => {
    if (depth > 8 || node === null || node === undefined) return;
    if (typeof node === 'string') {
      const s = node.trim();
      if (s && s !== filename && /^[A-Za-z0-9_-]{8,}$/.test(s)) {
        candidates.push(s);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, depth + 1);
      }
    }
  };
  walk(result);

  const uuidHit = candidates.find((c) =>
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(c)
  );
  return uuidHit || candidates[0] || null;
}

function sanitizeAudioFilename(sourceTitle, mimeType = 'audio/mp4') {
  const base = String(sourceTitle || 'B站视频音频')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const cleanBase = base || 'B站视频音频';
  const ext = String(mimeType).includes('mpeg') ? '.mp3' : '.m4a';
  return cleanBase.toLowerCase().endsWith(ext) ? cleanBase : `${cleanBase}${ext}`;
}

/**
 * 通过 3 步 Scotty 可断点上传协议将本地文件直接导入 NotebookLM
 * 1) RPC `o4cbdc` 注册文件并取得 SOURCE_ID
 * 2) POST `/upload/_/` (`x-goog-upload-command: start`) 获取 `x-goog-upload-url`
 * 3) POST `uploadUrl` (`x-goog-upload-command: upload, finalize`) 上传文件字节
 *
 * @param {string} notebookId
 * @param {string} sourceFilename
 * @param {ArrayBuffer | Uint8Array} fileBuffer
 * @param {{ mimeType?: string, accountIndex?: number, fetchFn?: typeof fetch }} [options]
 */
export async function uploadFileSource(
  notebookId,
  sourceFilename,
  fileBuffer,
  { mimeType = 'application/octet-stream', accountIndex = 0, fetchFn = fetch, maxFilenameLength = 120 } = {}
) {
  const idx = normalizeAccountIndex(accountIndex);
  if (!notebookId) throw new NotebookLMError('RPC_ERROR', '缺少目标笔记本 ID');
  const byteLength = fileBuffer?.byteLength || 0;
  if (!byteLength) {
    throw new NotebookLMError('RPC_ERROR', '文件数据为空，无法上传至 NotebookLM');
  }
  if (byteLength > MAX_LOCAL_FILE_BYTES) {
    throw new NotebookLMError(
      'RPC_ERROR',
      `文件超过单文件 200 MiB 上限（当前 ${(byteLength / 1024 / 1024).toFixed(1)} MB）`
    );
  }
  const filename = sanitizeUploadFilename(sourceFilename, maxFilenameLength);

  // 1. 预注册文件来源获取 SOURCE_ID
  const { data: regData, tokens } = await callRpc(
    RPC_IDS.ADD_SOURCE_FILE,
    buildRegisterFileSourceParams(filename, notebookId),
    { accountIndex: idx, sourcePath: `/notebook/${notebookId}`, fetchFn }
  );
  const sourceId = extractRegisteredSourceId(regData, filename);
  if (!sourceId) {
    throw new NotebookLMError('RPC_ERROR', '预注册文件来源失败：未能从 ADD_SOURCE_FILE 响应中解析出 SOURCE_ID');
  }

  // 2. 初始化 Scotty 可断点上传会话
  const startUrl = `${tokens.origin}${UPLOAD_PATH}?authuser=${idx}`;
  const startResp = await fetchWithTimeout(
    fetchFn,
    startUrl,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: '*/*',
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'x-goog-authuser': String(idx),
        'x-goog-upload-command': 'start',
        'x-goog-upload-header-content-length': String(byteLength),
        'x-goog-upload-header-content-type': mimeType,
        'x-goog-upload-protocol': 'resumable',
      },
      body: JSON.stringify({ PROJECT_ID: notebookId, SOURCE_NAME: filename, SOURCE_ID: sourceId }),
    },
    30000,
    '初始化 NotebookLM 文件上传会话超时'
  );
  if (!startResp.ok) {
    throw new NotebookLMError('RPC_ERROR', `初始化 NotebookLM 文件上传失败（HTTP ${startResp.status}）`);
  }
  const uploadUrl = startResp.headers.get('x-goog-upload-url');
  if (!uploadUrl) {
    throw new NotebookLMError('RPC_ERROR', 'NotebookLM 上传初始化响应缺少 x-goog-upload-url 头');
  }

  // 3. 提交文件二进制并结束会话
  const finalizeResp = await fetchWithTimeout(
    fetchFn,
    uploadUrl,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        Accept: '*/*',
        'Content-Type': 'application/x-www-form-urlencoded;charset=utf-8',
        'x-goog-authuser': String(idx),
        'x-goog-upload-command': 'upload, finalize',
        'x-goog-upload-offset': '0',
      },
      body: fileBuffer,
    },
    120000,
    '上传文件至 NotebookLM 超时（文件可能较大或网络波动）'
  );
  if (!finalizeResp.ok) {
    throw new NotebookLMError('RPC_ERROR', `上传文件字节到 NotebookLM 失败（HTTP ${finalizeResp.status}）`);
  }

  return {
    notebookId,
    sourceId,
    sourceTitle: filename,
    origin: tokens.origin,
    url: buildNotebookDirectUrl(tokens.origin, idx, notebookId),
  };
}

/** 上传纯音频来源（兼容既有调用方） */
export async function uploadAudioSource(notebookId, sourceTitle, audioBuffer, options = {}) {
  const mimeType = options.mimeType || 'audio/mp4';
  return uploadFileSource(notebookId, sanitizeAudioFilename(sourceTitle, mimeType), audioBuffer, {
    mimeType,
    accountIndex: options.accountIndex,
    fetchFn: options.fetchFn,
    maxFilenameLength: 124,
  });
}

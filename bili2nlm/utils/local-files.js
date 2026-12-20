/**
 * 本地文件校验、文件名处理、file:// 路径解析与批量导入调度（零 DOM 依赖）
 */

export const MAX_LOCAL_FILE_BYTES = 200 * 1024 * 1024;

/**
 * 旧版 Cookie RPC 与官方 Gemini Notebook API 均原生支持的稳定文件类型交集
 */
export const LOCAL_FILE_TYPES = Object.freeze({
  pdf: { mimeType: 'application/pdf', category: 'document' },
  docx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    category: 'document',
  },
  pptx: {
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    category: 'document',
  },
  txt: { mimeType: 'text/plain', category: 'document' },
  md: { mimeType: 'text/markdown', category: 'document' },
  markdown: { mimeType: 'text/markdown', category: 'document' },
  csv: { mimeType: 'text/csv', category: 'document' },
  epub: { mimeType: 'application/epub+zip', category: 'document' },
  mp3: { mimeType: 'audio/mpeg', category: 'audio' },
  wav: { mimeType: 'audio/wav', category: 'audio' },
  m4a: { mimeType: 'audio/mp4', category: 'audio' },
  aac: { mimeType: 'audio/aac', category: 'audio' },
  ogg: { mimeType: 'audio/ogg', category: 'audio' },
  opus: { mimeType: 'audio/opus', category: 'audio' },
  png: { mimeType: 'image/png', category: 'image' },
  jpg: { mimeType: 'image/jpeg', category: 'image' },
  jpeg: { mimeType: 'image/jpeg', category: 'image' },
  webp: { mimeType: 'image/webp', category: 'image' },
  gif: { mimeType: 'image/gif', category: 'image' },
  bmp: { mimeType: 'image/bmp', category: 'image' },
  tif: { mimeType: 'image/tiff', category: 'image' },
  tiff: { mimeType: 'image/tiff', category: 'image' },
  avif: { mimeType: 'image/avif', category: 'image' },
  heic: { mimeType: 'image/heic', category: 'image' },
  heif: { mimeType: 'image/heif', category: 'image' },
});

export const LOCAL_FILE_ACCEPT = Object.keys(LOCAL_FILE_TYPES)
  .map((ext) => `.${ext}`)
  .join(',');

const MIME_TO_EXT = new Map();
for (const [ext, info] of Object.entries(LOCAL_FILE_TYPES)) {
  if (!MIME_TO_EXT.has(info.mimeType)) {
    MIME_TO_EXT.set(info.mimeType, ext);
  }
}

function getFileExtension(filename) {
  const name = String(filename || '').trim();
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx <= 0 || dotIdx === name.length - 1) return '';
  return name.slice(dotIdx + 1).toLowerCase();
}

/**
 * 去除文件末尾扩展名作为默认笔记本标题（保留 dotfiles 如 `.gitignore`）
 * @param {string} filename
 * @returns {string}
 */
export function extractFilenameStem(filename) {
  const clean = String(filename || '').trim();
  if (!clean) return '本地文件';
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < clean.length - 1) {
    const stem = clean.slice(0, dotIdx).trim();
    if (stem) return stem;
  }
  return clean;
}

/**
 * 清洗待上传文件名（保留合法扩展名，超长时优先保留扩展名）
 * @param {string} rawName
 * @param {string} [fallbackExt]
 * @returns {string}
 */
export function sanitizeUploadFilename(rawName, fallbackExt = '', maxLength = 120) {
  const cleaned = String(rawName || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const normalizedFallback = fallbackExt
    ? (fallbackExt.startsWith('.') ? fallbackExt : `.${fallbackExt}`).toLowerCase()
    : '';
  const base = cleaned || '本地文件';
  const currentExt = getFileExtension(base);
  const fullExt = currentExt ? `.${currentExt}` : normalizedFallback;
  const withExt =
    !currentExt && normalizedFallback && !base.toLowerCase().endsWith(normalizedFallback)
      ? `${base}${normalizedFallback}`
      : base;

  if (withExt.length <= maxLength) return withExt;
  if (fullExt && fullExt.length < 20) {
    const stemMax = maxLength - fullExt.length;
    const stem = withExt.slice(0, withExt.length - fullExt.length).slice(0, stemMax).trim();
    return `${stem || 'file'}${fullExt}`;
  }
  return withExt.slice(0, maxLength);
}

/**
 * 格式化文件体积
 * @param {number} bytes
 * @returns {string}
 */
export function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${Math.max(0, Math.round(n))} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 标准化笔记本标题用于大小写不敏感去重
 * @param {string} title
 * @returns {string}
 */
export function normalizeNotebookTitleKey(title) {
  return String(title || '').trim().toLowerCase();
}

/**
 * 校验单个本地文件是否支持导入
 * @param {{ name?: string, size?: number, type?: string }} file
 */
export function validateLocalFile(file) {
  const rawName = String(file?.name || '').trim();
  const filename = rawName || '未命名文件';
  const size = Number(file?.size ?? 0);

  let ext = getFileExtension(rawName);
  let spec = ext && Object.hasOwn(LOCAL_FILE_TYPES, ext) ? LOCAL_FILE_TYPES[ext] : null;
  if (!ext && file?.type) {
    const normalizedMime = String(file.type).split(';')[0].trim().toLowerCase();
    const mappedExt = MIME_TO_EXT.get(normalizedMime);
    if (mappedExt) {
      ext = mappedExt;
      spec = LOCAL_FILE_TYPES[mappedExt];
    }
  }

  if (!spec) {
    return {
      ok: false,
      filename,
      reason: ext ? `暂不支持 .${ext} 格式` : '无法识别的文件类型',
    };
  }
  if (!Number.isFinite(size) || size <= 0) {
    return {
      ok: false,
      filename,
      reason: '文件为空（0 B）',
    };
  }
  if (size > MAX_LOCAL_FILE_BYTES) {
    return {
      ok: false,
      filename,
      reason: `超过 200 MiB 上限（当前 ${formatFileSize(size)}）`,
    };
  }

  return {
    ok: true,
    filename: rawName || `file.${ext}`,
    stem: extractFilenameStem(rawName || `file.${ext}`),
    ext,
    mimeType: spec.mimeType,
    category: spec.category,
    size,
  };
}

/**
 * 解析 Firefox `file://` 标签页 URL，提取可读文件名
 * @param {string} urlStr
 * @returns {{ isLocalFile: true, filename: string, stem: string, url: string } | null}
 */
export function parseLocalFileUrl(urlStr) {
  const raw = String(urlStr || '').trim();
  if (!raw) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'file:') return null;
  if (parsed.pathname.endsWith('/')) return null;

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  const lastRaw = segments[segments.length - 1];
  let filename = lastRaw;
  try {
    filename = decodeURIComponent(lastRaw);
  } catch {
    // 保留原始片段
  }
  filename = filename.trim();
  if (!filename) return null;

  return {
    isLocalFile: true,
    filename,
    stem: extractFilenameStem(filename),
    url: parsed.href,
  };
}

function serializeBatchError(err) {
  return {
    errorCode: err?.code || 'UNKNOWN_ERROR',
    errorMessage: err?.message || String(err),
    details: err?.details || {},
  };
}

function assertUploadNotFailed(res) {
  const state = String(res?.sourceState || '').toUpperCase();
  if (state === 'FAILED' || state === 'ERROR') {
    const err = new Error(`来源处理失败（state=${state}）`);
    err.code = 'SOURCE_FAILED';
    err.details = { sourceId: res?.sourceId || null };
    throw err;
  }
}

/**
 * 按「导入同一笔记本」或「每文件新建笔记本（支持单行覆盖与同名去重）」执行批量上传
 *
 * @param {{
 *   items: Array<Record<string, any>>,
 *   targetMode: 'single' | 'per-file',
 *   globalTarget?: { mode?: 'existing' | 'new', notebookId?: string, notebookTitle?: string, newNotebookTitle?: string, createdNotebookId?: string },
 *   createNotebook: (title: string) => Promise<{ id: string, title: string, url?: string }>,
 *   uploadFile: (notebookId: string, item: Record<string, any>) => Promise<{ url?: string, notebookId?: string, sourceState?: string }>,
 *   onItemUpdate?: (id: string, update: Record<string, any>) => void,
 *   onNotebookCreated?: (nb: { id: string, title: string, url?: string }) => void,
 * }} params
 */
export async function runLocalFileImportBatch({
  items = [],
  targetMode = 'single',
  globalTarget = {},
  createNotebook,
  uploadFile,
  onItemUpdate,
  onNotebookCreated,
} = {}) {
  const createdNotebooks = [];
  const createdByTitleKey = new Map();
  const failedByTitleKey = new Map();
  const results = [];

  let succeeded = 0;
  let failedCount = 0;
  let lastNotebookId = '';
  let lastNotebookTitle = '';
  let lastNotebookUrl = '';
  let lastError = null;

  const rememberCreated = (nb, key) => {
    createdNotebooks.push(nb);
    if (key) createdByTitleKey.set(key, nb);
    onNotebookCreated?.(nb);
  };

  if (targetMode === 'single') {
    let targetId = '';
    let targetTitle = '';
    let targetUrl = '';

    if (globalTarget.mode === 'new') {
      if (globalTarget.createdNotebookId) {
        targetId = globalTarget.createdNotebookId;
        targetTitle = String(globalTarget.newNotebookTitle || '').trim() || targetId;
      } else {
        const title =
          String(globalTarget.newNotebookTitle || '').trim() ||
          items[0]?.stem ||
          '新建笔记本';
        try {
          const created = await createNotebook(title);
          targetId = created.id;
          targetTitle = created.title || title;
          targetUrl = created.url || '';
          rememberCreated(created, normalizeNotebookTitleKey(title));
        } catch (err) {
          const serialized = serializeBatchError(err);
          for (const item of items) {
            failedCount += 1;
            onItemUpdate?.(item.id, { status: 'error', ...serialized });
            results.push({ id: item.id, ok: false, ...serialized });
          }
          return {
            ok: false,
            total: items.length,
            succeeded: 0,
            failedCount,
            lastNotebookId: '',
            lastNotebookTitle: '',
            lastNotebookUrl: '',
            createdNotebooks,
            lastError: serialized,
            results,
          };
        }
      }
    } else {
      targetId = String(globalTarget.notebookId || '').trim();
      targetTitle = String(globalTarget.notebookTitle || '').trim() || targetId;
      if (!targetId) {
        const serialized = { errorCode: 'VALIDATION', errorMessage: '请先选择目标笔记本。', details: {} };
        for (const item of items) {
          failedCount += 1;
          onItemUpdate?.(item.id, { status: 'error', ...serialized });
          results.push({ id: item.id, ok: false, ...serialized });
        }
        return {
          ok: false,
          total: items.length,
          succeeded: 0,
          failedCount,
          lastNotebookId: '',
          lastNotebookTitle: '',
          lastNotebookUrl: '',
          createdNotebooks,
          lastError: serialized,
          results,
        };
      }
    }

    lastNotebookId = targetId;
    lastNotebookTitle = targetTitle;
    lastNotebookUrl = targetUrl;

    for (const item of items) {
      onItemUpdate?.(item.id, { status: 'uploading', notebookId: targetId, notebookTitle: targetTitle });
      try {
        const res = await uploadFile(targetId, item);
        assertUploadNotFailed(res);
        succeeded += 1;
        lastNotebookId = targetId;
        lastNotebookTitle = targetTitle;
        if (res?.url) lastNotebookUrl = res.url;
        const update = {
          status: 'success',
          notebookId: targetId,
          notebookTitle: targetTitle,
          notebookUrl: res?.url || targetUrl,
          sourceState: res?.sourceState || 'PROCESSING',
        };
        onItemUpdate?.(item.id, update);
        results.push({ id: item.id, ok: true, ...update });
      } catch (err) {
        failedCount += 1;
        const serialized = serializeBatchError(err);
        lastError = serialized;
        onItemUpdate?.(item.id, {
          status: 'error',
          notebookId: targetId,
          notebookTitle: targetTitle,
          ...serialized,
        });
        results.push({ id: item.id, ok: false, notebookId: targetId, notebookTitle: targetTitle, ...serialized });
      }
    }

    return {
      ok: succeeded > 0,
      total: items.length,
      succeeded,
      failedCount,
      lastNotebookId,
      lastNotebookTitle,
      lastNotebookUrl,
      createdNotebooks,
      lastError,
      results,
    };
  }

  // per-file 模式（支持单行覆盖已有笔记本、同名标题去重复用及重试复用已建笔记本）
  for (const item of items) {
    if (item.resolvedNotebookId && item.targetOverride?.kind !== 'existing') {
      const title = String(item.customNewTitle || '').trim() || item.stem || '本地文件';
      const key = normalizeNotebookTitleKey(title);
      if (key && !createdByTitleKey.has(key)) {
        createdByTitleKey.set(key, {
          id: item.resolvedNotebookId,
          title: item.resolvedNotebookTitle || title,
          url: '',
        });
      }
    }
  }

  for (const item of items) {
    let targetId = '';
    let targetTitle = '';
    let targetUrl = '';

    if (item.resolvedNotebookId) {
      targetId = item.resolvedNotebookId;
      targetTitle = item.resolvedNotebookTitle || targetId;
    } else if (item.targetOverride?.kind === 'existing' && item.targetOverride.notebookId) {
      targetId = item.targetOverride.notebookId;
      targetTitle = String(item.targetOverride.notebookTitle || '').trim() || targetId;
    } else {
      const title = String(item.customNewTitle || '').trim() || item.stem || '本地文件';
      const key = normalizeNotebookTitleKey(title);
      if (createdByTitleKey.has(key)) {
        const cached = createdByTitleKey.get(key);
        targetId = cached.id;
        targetTitle = cached.title || title;
        targetUrl = cached.url || '';
      } else if (failedByTitleKey.has(key)) {
        failedCount += 1;
        const serialized = failedByTitleKey.get(key);
        lastError = serialized;
        onItemUpdate?.(item.id, { status: 'error', ...serialized });
        results.push({ id: item.id, ok: false, ...serialized });
        continue;
      } else {
        onItemUpdate?.(item.id, { status: 'uploading', notebookTitle: title });
        try {
          const created = await createNotebook(title);
          targetId = created.id;
          targetTitle = created.title || title;
          targetUrl = created.url || '';
          rememberCreated(created, key);
        } catch (err) {
          failedCount += 1;
          const serialized = serializeBatchError(err);
          failedByTitleKey.set(key, serialized);
          lastError = serialized;
          onItemUpdate?.(item.id, { status: 'error', ...serialized });
          results.push({ id: item.id, ok: false, ...serialized });
          continue;
        }
      }
      item.resolvedNotebookId = targetId;
      item.resolvedNotebookTitle = targetTitle;
    }

    onItemUpdate?.(item.id, {
      status: 'uploading',
      notebookId: targetId,
      notebookTitle: targetTitle,
      resolvedNotebookId: targetId,
      resolvedNotebookTitle: targetTitle,
    });

    try {
      const res = await uploadFile(targetId, item);
      assertUploadNotFailed(res);
      succeeded += 1;
      lastNotebookId = targetId;
      lastNotebookTitle = targetTitle;
      if (res?.url) lastNotebookUrl = res.url;
      const update = {
        status: 'success',
        notebookId: targetId,
        notebookTitle: targetTitle,
        notebookUrl: res?.url || targetUrl,
        resolvedNotebookId: targetId,
        resolvedNotebookTitle: targetTitle,
        sourceState: res?.sourceState || 'PROCESSING',
      };
      onItemUpdate?.(item.id, update);
      results.push({ id: item.id, ok: true, ...update });
    } catch (err) {
      failedCount += 1;
      const serialized = serializeBatchError(err);
      lastError = serialized;
      onItemUpdate?.(item.id, {
        status: 'error',
        notebookId: targetId,
        notebookTitle: targetTitle,
        resolvedNotebookId: targetId,
        resolvedNotebookTitle: targetTitle,
        ...serialized,
      });
      results.push({
        id: item.id,
        ok: false,
        notebookId: targetId,
        notebookTitle: targetTitle,
        ...serialized,
      });
    }
  }

  return {
    ok: succeeded > 0,
    total: items.length,
    succeeded,
    failedCount,
    lastNotebookId,
    lastNotebookTitle,
    lastNotebookUrl,
    createdNotebooks,
    lastError,
    results,
  };
}

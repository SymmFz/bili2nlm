/**
 * 网页与视频 URL 分类、批量解析、正文清洗与右键路由纯逻辑模块
 */

export const CONTEXT_MENU_IDS = Object.freeze({
  ROOT: 'gnc-root',
  QUICK_PAGE_URL: 'gnc-quick-page-url',
  QUICK_PAGE_ARTICLE: 'gnc-quick-page-article',
  PICK_PAGE: 'gnc-pick-page',
  QUICK_SELECTION: 'gnc-quick-selection',
  PICK_SELECTION: 'gnc-pick-selection',
  QUICK_LINK: 'gnc-quick-link',
  PICK_LINK: 'gnc-pick-link',
  LOCAL_ROOT: 'gnc-local-root',
  LOCAL_FILE_IMPORT: 'gnc-local-file-import',
  LOCAL_FILE_SELECTION: 'gnc-local-file-selection',
});

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
]);

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;
const BILIBILI_VIDEO_PATH_RE = /^\/video\/(BV[0-9A-Za-z]+|av\d+)/i;

function extractYouTubeVideoId(url) {
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return '';

  if (host === 'youtu.be') {
    const seg = url.pathname.replace(/^\/+/, '').split('/')[0] || '';
    return YOUTUBE_ID_RE.test(seg) ? seg : '';
  }

  if (url.pathname === '/watch') {
    const v = url.searchParams.get('v') || '';
    return YOUTUBE_ID_RE.test(v) ? v : '';
  }

  const pathMatch = url.pathname.match(/^\/(?:shorts|live)\/([A-Za-z0-9_-]{6,20})(?:\/|$)/);
  return pathMatch ? pathMatch[1] : '';
}

/**
 * 识别 URL 类型并规范化链接
 * @param {string} urlStr
 * @returns {{ kind: 'youtube' | 'bilibili' | 'web' | 'unsupported', normalizedUrl: string, videoId?: string }}
 */
export function classifyUrl(urlStr) {
  const raw = String(urlStr || '').trim();
  if (!raw) {
    return { kind: 'unsupported', normalizedUrl: '' };
  }

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return { kind: 'unsupported', normalizedUrl: '' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { kind: 'unsupported', normalizedUrl: '' };
  }

  const ytId = extractYouTubeVideoId(parsed);
  if (ytId) {
    return {
      kind: 'youtube',
      videoId: ytId,
      normalizedUrl: `https://www.youtube.com/watch?v=${ytId}`,
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    (host === 'bilibili.com' || host.endsWith('.bilibili.com')) &&
    BILIBILI_VIDEO_PATH_RE.test(parsed.pathname)
  ) {
    return {
      kind: 'bilibili',
      normalizedUrl: parsed.href,
    };
  }

  return {
    kind: 'web',
    normalizedUrl: parsed.href,
  };
}

/**
 * 判断 URL 是否为 YouTube 视频页
 * @param {string} urlStr
 * @returns {boolean}
 */
export function isYouTubeVideoUrl(urlStr) {
  return classifyUrl(urlStr).kind === 'youtube';
}

/**
 * 解析并去重多行批量 URL 输入
 * @param {string} rawText
 * @returns {{ valid: Array<{ url: string, normalizedUrl: string, kind: string }>, invalid: string[] }}
 */
export function parseBatchUrls(rawText) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const valid = [];
  const invalid = [];
  const seen = new Set();

  for (const line of lines) {
    const classified = classifyUrl(line);
    if (classified.kind === 'unsupported') {
      invalid.push(line);
      continue;
    }
    if (seen.has(classified.normalizedUrl)) {
      continue;
    }
    seen.add(classified.normalizedUrl);
    valid.push({
      url: line,
      normalizedUrl: classified.normalizedUrl,
      kind: classified.kind,
    });
  }

  return { valid, invalid };
}

/**
 * 清洗提取的网页正文或选中文本
 * @param {string} rawText
 * @returns {string}
 */
export function cleanExtractedMarkdown(rawText) {
  return String(rawText || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 将网页正文或选中文本格式化为导入文档
 * @param {{ title?: string, url?: string, bodyMarkdown?: string, selectionText?: string, targetFormat?: 'plain' | 'markdown' }} params
 * @returns {string}
 */
export function formatClippedPageDocument({
  title = '',
  url = '',
  bodyMarkdown = '',
  selectionText = '',
  targetFormat = 'plain',
} = {}) {
  const isSelection = Boolean(String(selectionText || '').trim());
  const cleanedBody = cleanExtractedMarkdown(isSelection ? selectionText : bodyMarkdown);
  const cleanTitle = String(title || '').trim() || (isSelection ? '选中文本剪藏' : '网页剪藏');
  const cleanUrl = String(url || '').trim();

  const metaLines = [];
  if (cleanUrl) {
    metaLines.push(`- **来源链接**：${cleanUrl}`);
  }
  if (isSelection) {
    metaLines.push('- **剪藏类型**：选中文本');
  }

  if (targetFormat === 'markdown') {
    const metaBlock = metaLines.length > 0 ? `${metaLines.join('\n')}\n\n` : '';
    return `# ${cleanTitle}\n\n${metaBlock}---\n\n${cleanedBody}\n`;
  }

  const headerBlocks = [`# ${cleanTitle}`, ...metaLines, '---'];
  const bodyLines = cleanedBody
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  return `${headerBlocks.join('\n\n')}\n\n${bodyLines.join('\n\n')}\n`;
}

/**
 * 截断过长标签文本
 * @param {string} text
 * @param {number} [maxLen]
 * @returns {string}
 */
export function truncateLabel(text, maxLen = 18) {
  const clean = String(text || '').trim();
  if (!clean || clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`;
}

const MENU_ROUTE_MAP = new Map([
  [CONTEXT_MENU_IDS.QUICK_PAGE_URL, { sourceType: 'page_url', requestedMode: 'quick' }],
  [CONTEXT_MENU_IDS.QUICK_PAGE_ARTICLE, { sourceType: 'page_article', requestedMode: 'quick' }],
  [CONTEXT_MENU_IDS.PICK_PAGE, { sourceType: 'page_url', requestedMode: 'picker' }],
  [CONTEXT_MENU_IDS.QUICK_SELECTION, { sourceType: 'selection', requestedMode: 'quick' }],
  [CONTEXT_MENU_IDS.PICK_SELECTION, { sourceType: 'selection', requestedMode: 'picker' }],
  [CONTEXT_MENU_IDS.QUICK_LINK, { sourceType: 'link', requestedMode: 'quick' }],
  [CONTEXT_MENU_IDS.PICK_LINK, { sourceType: 'link', requestedMode: 'picker' }],
  [CONTEXT_MENU_IDS.LOCAL_FILE_IMPORT, { sourceType: 'local_file_import', requestedMode: 'file_importer' }],
  [CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION, { sourceType: 'local_selection', requestedMode: 'quick' }],
]);

/**
 * 解析右键菜单点击路由（首次无上次笔记本记录时快速项自动回退选本浮层）
 * @param {{ menuItemId: string, lastNotebookId?: string }} params
 * @returns {{ mode: 'quick' | 'picker' | 'file_importer', sourceType: string, fallbackToPicker: boolean } | null}
 */
export function resolveContextMenuRoute({ menuItemId, lastNotebookId = '' } = {}) {
  const entry = MENU_ROUTE_MAP.get(menuItemId);
  if (!entry) return null;

  const hasLastNotebook = Boolean(String(lastNotebookId || '').trim());
  if (entry.requestedMode === 'quick' && !hasLastNotebook) {
    return {
      mode: 'picker',
      sourceType: entry.sourceType,
      fallbackToPicker: true,
    };
  }

  return {
    mode: entry.requestedMode,
    sourceType: entry.sourceType,
    fallbackToPicker: false,
  };
}

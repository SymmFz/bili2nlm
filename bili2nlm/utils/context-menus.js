/**
 * 右键双路径菜单注册、动态标题刷新与按需脚本注入调度模块
 */

import { buildNotebookCacheKey } from './import-jobs.js';
import { parseLocalFileUrl } from './local-files.js';
import { getNotebookHomeUrlForSettings } from './notebook-provider.js';
import {
  CONTEXT_MENU_IDS,
  classifyUrl,
  resolveContextMenuRoute,
  truncateLabel,
} from './web-clipper.js';

const PAGE_EXTRACTOR_FILES = [
  'vendor/defuddle.full.js',
  'ui/page-extractor.js',
];

const PAGE_CLIPPER_FILES = [
  'ui/overlay-styles.js',
  'ui/notebook-combobox.js',
  'ui/clipper-ui.js',
  ...PAGE_EXTRACTOR_FILES,
  'ui/page-clipper.js',
];

export const PENDING_SELECTION_STORAGE_KEY = 'gnc_pending_selections';
export const PENDING_SELECTION_TTL_MS = 60 * 1000;
const MAX_PENDING_SELECTIONS = 5;

let menuSyncQueue = Promise.resolve();
let pendingSelectionLock = Promise.resolve();
let badgeResetTimer = null;

function withPendingSelectionLock(fn) {
  const run = pendingSelectionLock.then(fn, fn);
  pendingSelectionLock = run.catch(() => {});
  return run;
}

function readValidPendingSelections(rawList, now) {
  if (!Array.isArray(rawList)) return [];
  return rawList.filter(
    (entry) =>
      entry &&
      typeof entry.selectionText === 'string' &&
      entry.selectionText.length > 0 &&
      (!entry.createdAt || now - entry.createdAt <= PENDING_SELECTION_TTL_MS)
  );
}

/**
 * 将本地文件选中文本草稿串行追加至 FIFO 队列（自动淘汰过期项并限制容量）
 */
export function enqueuePendingSelection(ext, { title, selectionText }, now = Date.now()) {
  if (!ext?.storage?.local || !selectionText) return Promise.resolve(null);
  return withPendingSelectionLock(async () => {
    const res = await ext.storage.local.get(PENDING_SELECTION_STORAGE_KEY);
    const list = readValidPendingSelections(res?.[PENDING_SELECTION_STORAGE_KEY], now);
    const entry = {
      id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
      title: String(title || '本地文件摘录'),
      selectionText: String(selectionText),
      createdAt: now,
    };
    const next = [...list, entry].slice(-MAX_PENDING_SELECTIONS);
    await ext.storage.local.set({ [PENDING_SELECTION_STORAGE_KEY]: next });
    return entry;
  });
}

/**
 * 从 FIFO 队列串行取出最早的有效本地文件选中文本草稿
 */
export function dequeuePendingSelection(ext, now = Date.now()) {
  if (!ext?.storage?.local) return Promise.resolve(null);
  return withPendingSelectionLock(async () => {
    const res = await ext.storage.local.get(PENDING_SELECTION_STORAGE_KEY);
    const list = readValidPendingSelections(res?.[PENDING_SELECTION_STORAGE_KEY], now);
    const next = list.shift() || null;
    if (list.length > 0) {
      await ext.storage.local.set({ [PENDING_SELECTION_STORAGE_KEY]: list });
    } else if (ext.storage.local.remove) {
      await ext.storage.local.remove(PENDING_SELECTION_STORAGE_KEY);
    } else {
      await ext.storage.local.set({ [PENDING_SELECTION_STORAGE_KEY]: [] });
    }
    return next;
  });
}

/**
 * 打开或复用独立本地文件导入标签页（零额外权限）
 * @param {any} ext
 * @param {{ hintFilename?: string }} [options]
 */
export async function openLocalFileImporter(ext, { hintFilename = '' } = {}) {
  const baseUrl = ext?.runtime?.getURL?.('files/files.html');
  if (!baseUrl) return null;
  const cleanHint = String(hintFilename || '').trim();
  const targetUrl = cleanHint ? `${baseUrl}?hint=${encodeURIComponent(cleanHint)}` : baseUrl;

  try {
    const existingTabs = (await ext?.tabs?.query?.({ url: `${baseUrl}*` })) || [];
    const existing = existingTabs.find((t) => typeof t?.id === 'number');
    if (existing) {
      await ext.tabs.update(existing.id, { active: true });
      if (typeof existing.windowId === 'number') {
        await ext.windows?.update?.(existing.windowId, { focused: true }).catch(() => {});
      }
      if (cleanHint) {
        Promise.resolve(
          ext.tabs?.sendMessage?.(existing.id, {
            type: 'GNC_LOCAL_FILE_HINT',
            hintFilename: cleanHint,
          })
        ).catch(() => {});
      }
      return existing;
    }
  } catch {
    // 无 matching 查询权限或环境不支持时直接新建标签页
  }
  return ext?.tabs?.create?.({ url: targetUrl }) ?? null;
}

function flashActionBadge(ext, text, color) {
  if (!ext?.action?.setBadgeText) return;
  try {
    clearTimeout(badgeResetTimer);
    Promise.resolve(ext.action.setBadgeBackgroundColor?.({ color })).catch(() => {});
    Promise.resolve(ext.action.setBadgeText({ text })).catch(() => {});
    badgeResetTimer = setTimeout(() => {
      Promise.resolve(ext.action.setBadgeText({ text: '' })).catch(() => {});
    }, 3000);
  } catch {
    // 忽略徽标 API 异常
  }
}

/**
 * 构建双路径右键菜单配置列表（动态显示上次使用的笔记本名称）
 * @param {string} [lastNotebookTitle]
 */
export function buildContextMenuSpecs(lastNotebookTitle = '') {
  const cleanTitle = truncateLabel(lastNotebookTitle, 14);
  const suffix = cleanTitle ? ` →「${cleanTitle}」` : '…';

  return [
    {
      id: CONTEXT_MENU_IDS.ROOT,
      title: '发送到 Gemini Notebook',
      contexts: ['page', 'selection', 'link'],
      documentUrlPatterns: ['http://*/*', 'https://*/*'],
    },
    {
      id: CONTEXT_MENU_IDS.QUICK_PAGE_URL,
      parentId: CONTEXT_MENU_IDS.ROOT,
      title: `导入网页链接${suffix}`,
      contexts: ['page'],
    },
    {
      id: CONTEXT_MENU_IDS.QUICK_PAGE_ARTICLE,
      parentId: CONTEXT_MENU_IDS.ROOT,
      title: `导入网页正文${suffix}`,
      contexts: ['page'],
    },
    {
      id: CONTEXT_MENU_IDS.PICK_PAGE,
      parentId: CONTEXT_MENU_IDS.ROOT,
      title: '选择笔记本…',
      contexts: ['page'],
    },
    {
      id: CONTEXT_MENU_IDS.QUICK_SELECTION,
      parentId: CONTEXT_MENU_IDS.ROOT,
      title: `导入选中文本${suffix}`,
      contexts: ['selection'],
    },
    {
      id: CONTEXT_MENU_IDS.PICK_SELECTION,
      parentId: CONTEXT_MENU_IDS.ROOT,
      title: '选择笔记本…',
      contexts: ['selection'],
    },
    {
      id: CONTEXT_MENU_IDS.QUICK_LINK,
      parentId: CONTEXT_MENU_IDS.ROOT,
      title: `导入此链接${suffix}`,
      contexts: ['link'],
      targetUrlPatterns: ['http://*/*', 'https://*/*'],
    },
    {
      id: CONTEXT_MENU_IDS.PICK_LINK,
      parentId: CONTEXT_MENU_IDS.ROOT,
      title: '选择笔记本…',
      contexts: ['link'],
      targetUrlPatterns: ['http://*/*', 'https://*/*'],
    },
    {
      id: CONTEXT_MENU_IDS.LOCAL_ROOT,
      title: '发送到 Gemini Notebook',
      contexts: ['page', 'selection'],
      documentUrlPatterns: ['file:///*'],
    },
    {
      id: CONTEXT_MENU_IDS.LOCAL_FILE_IMPORT,
      parentId: CONTEXT_MENU_IDS.LOCAL_ROOT,
      title: '导入本地文件…',
      contexts: ['page'],
    },
    {
      id: CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION,
      parentId: CONTEXT_MENU_IDS.LOCAL_ROOT,
      title: `导入选中文本${suffix}`,
      contexts: ['selection'],
    },
  ];
}

function createMenuItem(ext, spec) {
  return new Promise((resolve) => {
    try {
      const res = ext.contextMenus.create(spec, () => {
        void ext.runtime?.lastError;
        resolve();
      });
      if (res && typeof res.then === 'function') {
        res.then(resolve, resolve);
      }
    } catch {
      resolve();
    }
  });
}

/**
 * 串行重建右键菜单，避免并发注册产生重复 ID 冲突
 * @param {any} ext
 * @param {string} [lastNotebookTitle]
 */
export function syncContextMenus(ext, lastNotebookTitle = '') {
  if (!ext?.contextMenus) return Promise.resolve();
  menuSyncQueue = menuSyncQueue
    .then(async () => {
      await ext.contextMenus.removeAll();
      for (const spec of buildContextMenuSpecs(lastNotebookTitle)) {
        await createMenuItem(ext, spec);
      }
    })
    .catch(() => {});
  return menuSyncQueue;
}

/**
 * 在指定标签页按需注入并提取网页正文与选区
 * @param {any} ext
 * @param {number} tabId
 */
export async function extractPageFromTab(ext, tabId) {
  if (!ext?.scripting?.executeScript || typeof tabId !== 'number') {
    throw new Error('当前页面不支持脚本注入');
  }
  const results = await ext.scripting.executeScript({
    target: { tabId },
    files: PAGE_EXTRACTOR_FILES,
  });
  const extracted = results?.[0]?.result;
  if (!extracted) {
    throw new Error('未能提取到当前网页正文');
  }
  return extracted;
}

/**
 * 在指定标签页注入公共剪藏浮层并派发指令（OPEN_PICKER / TOAST）
 */
export async function dispatchToTabClipper(ext, tabId, command) {
  if (!ext?.scripting?.executeScript || typeof tabId !== 'number') return;
  try {
    const probe = await ext.scripting.executeScript({
      target: { tabId },
      func: (cmd) => {
        if (!globalThis.__GNC_PAGE_CLIPPER__) return false;
        globalThis.__GNC_PAGE_CLIPPER__.handleCommand(cmd);
        return true;
      },
      args: [command],
    });
    if (probe?.[0]?.result) return;

    await ext.scripting.executeScript({
      target: { tabId },
      files: PAGE_CLIPPER_FILES,
    });
    await ext.scripting.executeScript({
      target: { tabId },
      func: (cmd) => {
        globalThis.__GNC_PAGE_CLIPPER__?.handleCommand(cmd);
      },
      args: [command],
    });
  } catch (err) {
    console.warn('[GNC contextMenu] script inject skipped:', err?.message || err);
  }
}

/**
 * 处理右键菜单点击（双路径：快速静默导入 + Toast，或弹出选本浮层）
 */
export async function handleContextMenuClick(ext, info, tab, { getSettings, importUrl, importClippedText }) {
  const settings = await getSettings();
  const route = resolveContextMenuRoute({
    menuItemId: info?.menuItemId,
    lastNotebookId: settings.lastNotebookId,
  });
  if (!route || !tab?.id) return;

  const pageUrl = info.pageUrl || tab.url || '';
  const pageTitle = tab.title || pageUrl;

  if (route.sourceType === 'local_file_import') {
    const localFile = parseLocalFileUrl(pageUrl);
    await openLocalFileImporter(ext, { hintFilename: localFile?.filename || '' });
    return;
  }

  if (route.sourceType === 'local_selection') {
    const localFile = parseLocalFileUrl(pageUrl);
    const title = localFile?.filename || pageTitle || '本地文件摘录';
    const selectionText = info.selectionText || '';
    if (route.mode === 'picker') {
      await enqueuePendingSelection(ext, { title, selectionText }).catch(() => {});
      try {
        if (ext?.action?.openPopup) {
          await ext.action.openPopup();
          return;
        }
      } catch {
        // 回退打开扩展弹窗页（Clip Tab）以保留选中文本
      }
      if (ext?.runtime?.openOptionsPage) {
        await ext.runtime.openOptionsPage().catch(() => {});
        ext.runtime.sendMessage?.({ type: 'GNC_PENDING_LOCAL_SELECTION' })?.catch?.(() => {});
      }
      return;
    }
    try {
      const res = await importClippedText({
        title,
        url: '',
        selectionText,
        mode: 'existing',
        notebookId: settings.lastNotebookId,
        notebookTitle: settings.lastNotebookTitle,
        expectedContextKey: buildNotebookCacheKey(settings),
      });
      flashActionBadge(ext, res?.ok ? '✓' : '!', res?.ok ? '#137333' : '#b3261e');
    } catch {
      flashActionBadge(ext, '!', '#b3261e');
    }
    return;
  }

  if (route.mode === 'picker') {
    let sourceType = 'page';
    let targetUrl = pageUrl;
    let isYouTube = false;

    if (route.sourceType === 'selection') {
      sourceType = 'selection';
    } else if (route.sourceType === 'link') {
      sourceType = 'link';
      targetUrl = info.linkUrl || pageUrl;
      isYouTube = classifyUrl(targetUrl).kind === 'youtube';
    } else {
      isYouTube = classifyUrl(pageUrl).kind === 'youtube';
    }

    await dispatchToTabClipper(ext, tab.id, {
      type: 'OPEN_PICKER',
      sourceType,
      title: pageTitle,
      pageUrl,
      url: targetUrl,
      isYouTube,
      selectionText: info.selectionText || '',
      initialClipMode: route.sourceType === 'page_article' ? 'article' : settings.webClipMode,
      isFallbackFromQuick: route.fallbackToPicker,
    });
    return;
  }

  const targetNotebookLabel = truncateLabel(settings.lastNotebookTitle, 16) || '上次笔记本';
  await dispatchToTabClipper(ext, tab.id, {
    type: 'TOAST',
    phase: 'info',
    message: `正在导入到「${targetNotebookLabel}」...`,
  });

  try {
    let res;
    if (route.sourceType === 'selection') {
      res = await importClippedText({
        title: pageTitle,
        url: pageUrl,
        selectionText: info.selectionText || '',
        mode: 'existing',
        notebookId: settings.lastNotebookId,
        notebookTitle: settings.lastNotebookTitle,
      });
    } else if (route.sourceType === 'page_article') {
      const article = await extractPageFromTab(ext, tab.id);
      res = await importClippedText({
        title: article.title || pageTitle,
        url: article.url || pageUrl,
        bodyMarkdown: article.markdown || '',
        mode: 'existing',
        notebookId: settings.lastNotebookId,
        notebookTitle: settings.lastNotebookTitle,
      });
    } else {
      const isLink = route.sourceType === 'link';
      const targetUrl = isLink ? info.linkUrl || pageUrl : pageUrl;
      res = await importUrl({
        url: targetUrl,
        title: isLink ? '' : pageTitle,
        tabId: isLink ? undefined : tab.id,
        allowFallback: !isLink,
        notifyTabToast: !isLink,
        mode: 'existing',
        notebookId: settings.lastNotebookId,
        notebookTitle: settings.lastNotebookTitle,
      });
    }

    if (!res?.ok) {
      const code = res?.errorCode || '';
      const isOfficial = settings.apiMode === 'official';
      const toastPayload = {
        type: 'TOAST',
        phase: 'error',
        message: res?.errorMessage || '导入 Gemini Notebook 失败',
      };
      if (!isOfficial && (code === 'AUTH_REQUIRED' || code === 'PAGE_DRIFT')) {
        toastPayload.actionLabel = '登录 ↗';
        toastPayload.actionUrl = res?.notebookHomeUrl || getNotebookHomeUrlForSettings(settings);
      } else if (
        code === 'PERMISSION_REQUIRED' ||
        code === 'CONFIG_REQUIRED' ||
        code === 'PERMISSION_DENIED' ||
        (isOfficial && code === 'AUTH_REQUIRED')
      ) {
        toastPayload.actionLabel = '前往设置';
        toastPayload.actionCommand = 'OPEN_OPTIONS';
      }
      await dispatchToTabClipper(ext, tab.id, toastPayload);
      return;
    }

    await dispatchToTabClipper(ext, tab.id, {
      type: 'TOAST',
      phase: 'success',
      message: res.fallbackUsed
        ? `链接不可抓取，已改传正文至「${targetNotebookLabel}」`
        : `已导入「${targetNotebookLabel}」`,
      notebookUrl: res.notebookUrl || '',
    });
  } catch (err) {
    await dispatchToTabClipper(ext, tab.id, {
      type: 'TOAST',
      phase: 'error',
      message: err?.message || '导入 Gemini Notebook 失败',
    });
  }
}

/**
 * 右键双路径菜单注册、动态标题刷新与按需脚本注入调度模块
 */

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

let menuSyncQueue = Promise.resolve();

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

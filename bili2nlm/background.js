/**
 * Bili2NLM 非持久化后台脚本（Firefox MV3 Event Page, ES Module）
 * 统一调度 B 站字幕提取、Markdown 格式化与 Google NotebookLM RPC 请求。
 */

import { extractVideoSubtitle, fetchVideoMetadata } from './utils/bilibili.js';
import {
  buildSourceTitle,
  formatMetadataFallbackDocument,
  formatSubtitleDocument,
} from './utils/formatter.js';
import {
  NotebookLMError,
  addTextSource,
  clearTokenCache,
  createNotebook,
  listNotebooks,
} from './utils/notebooklm.js';
import {
  buildNotebookHomeUrl,
  getSettings,
  normalizeAccountIndex,
  saveSettings,
} from './utils/storage.js';
import { NOTEBOOKLM_DEFAULT_ORIGIN } from './utils/rpc-config.js';

const ext = globalThis.browser ?? globalThis.chrome;

export const REQUIRED_HOST_ORIGINS = [
  '*://*.bilibili.com/*',
  '*://*.hdslb.com/*',
  'https://notebooklm.google.com/*',
  'https://notebook.google.com/*',
];

async function checkHostPermissions() {
  if (!ext?.permissions?.contains) {
    return { granted: true, missingOrigins: [] };
  }
  const missingOrigins = [];
  for (const origin of REQUIRED_HOST_ORIGINS) {
    try {
      const has = await ext.permissions.contains({ origins: [origin] });
      if (!has) missingOrigins.push(origin);
    } catch {
      // 忽略单个 pattern 校验异常
    }
  }
  return {
    granted: missingOrigins.length === 0,
    missingOrigins,
  };
}

function serializeError(err) {
  if (err instanceof NotebookLMError) {
    return {
      ok: false,
      errorCode: err.code,
      errorMessage: err.message,
      details: err.details || {},
    };
  }
  return {
    ok: false,
    errorCode: 'UNKNOWN_ERROR',
    errorMessage: err?.message || String(err),
    details: {},
  };
}

async function ensureHostPermissionsOrError() {
  const permissions = await checkHostPermissions();
  if (permissions.granted) return null;
  return {
    ok: false,
    errorCode: 'PERMISSION_REQUIRED',
    errorMessage:
      'Firefox 尚未授予站点访问权限，请点击浏览器右上角 Bili2NLM 扩展图标，点击「立即授权站点权限」后再重试。',
    details: { missingOrigins: permissions.missingOrigins },
  };
}

async function handleMessage(message) {
  const action = message?.action;

  switch (action) {
    case 'GET_SETTINGS': {
      const [settings, permissions] = await Promise.all([
        getSettings(),
        checkHostPermissions(),
      ]);
      return {
        ok: true,
        settings,
        permissions,
        notebookHomeUrl: buildNotebookHomeUrl(
          NOTEBOOKLM_DEFAULT_ORIGIN,
          settings.googleAccountIndex
        ),
      };
    }

    case 'SAVE_SETTINGS': {
      const prev = await getSettings();
      const next = await saveSettings(message?.settings || {});
      if (prev.googleAccountIndex !== next.googleAccountIndex) {
        clearTokenCache();
      }
      return {
        ok: true,
        settings: next,
        notebookHomeUrl: buildNotebookHomeUrl(
          NOTEBOOKLM_DEFAULT_ORIGIN,
          next.googleAccountIndex
        ),
      };
    }

    case 'CHECK_PERMISSIONS': {
      const permissions = await checkHostPermissions();
      return { ok: true, permissions };
    }

    case 'OPEN_OPTIONS': {
      if (ext?.runtime?.openOptionsPage) {
        await ext.runtime.openOptionsPage();
      }
      return { ok: true };
    }

    case 'GET_VIDEO_INFO': {
      const permErr = await ensureHostPermissionsOrError();
      if (permErr) return permErr;
      const video = await fetchVideoMetadata(message.url);
      return {
        ok: true,
        video,
        defaultSourceTitle: buildSourceTitle(video),
      };
    }

    case 'LIST_NOTEBOOKS': {
      const permErr = await ensureHostPermissionsOrError();
      if (permErr) return permErr;
      const settings = await getSettings();
      const accountIndex =
        typeof message.accountIndex === 'number'
          ? normalizeAccountIndex(message.accountIndex)
          : settings.googleAccountIndex;

      const result = await listNotebooks(accountIndex, {
        forceRefresh: Boolean(message.forceRefresh),
      });

      return {
        ok: true,
        ...result,
        notebookHomeUrl: buildNotebookHomeUrl(result.origin, accountIndex),
      };
    }

    case 'EXTRACT_SUBTITLE': {
      const permErr = await ensureHostPermissionsOrError();
      if (permErr) return permErr;
      const settings = await getSettings();
      const includeTimestamps =
        typeof message.includeTimestamps === 'boolean'
          ? message.includeTimestamps
          : settings.includeTimestamps;

      const extracted = await extractVideoSubtitle(message.url);
      const sourceTitle = buildSourceTitle(extracted.video);
      const fallbackContent = formatMetadataFallbackDocument(extracted.video);

      if (!extracted.hasSubtitle) {
        return {
          ok: true,
          hasSubtitle: false,
          needLogin: extracted.needLogin,
          isLogin: extracted.isLogin,
          video: extracted.video,
          sourceTitle,
          fallbackContent,
        };
      }

      const content = formatSubtitleDocument(
        extracted.video,
        extracted.track,
        extracted.body,
        { includeTimestamps }
      );

      return {
        ok: true,
        hasSubtitle: true,
        needLogin: extracted.needLogin,
        isLogin: extracted.isLogin,
        video: extracted.video,
        sourceTitle,
        content,
        fallbackContent,
        subtitleLang: extracted.track?.lan_doc || extracted.track?.lan || '默认字幕',
        lineCount: extracted.body.length,
        includeTimestamps,
      };
    }

    case 'UPLOAD_TO_NOTEBOOKLM': {
      const permErr = await ensureHostPermissionsOrError();
      if (permErr) return permErr;
      const settings = await getSettings();
      const accountIndex =
        typeof message.accountIndex === 'number'
          ? normalizeAccountIndex(message.accountIndex)
          : settings.googleAccountIndex;

      let targetNotebookId = message.notebookId;
      let createdNotebook = null;

      if (message.mode === 'new') {
        const newTitle =
          String(message.newNotebookTitle || '').trim() ||
          String(message.sourceTitle || '').trim() ||
          'B站视频笔记';
        createdNotebook = await createNotebook(newTitle, accountIndex);
        targetNotebookId = createdNotebook.id;
      }

      const uploadResult = await addTextSource(
        targetNotebookId,
        message.sourceTitle,
        message.content,
        accountIndex
      );

      return {
        ok: true,
        notebookId: uploadResult.notebookId,
        notebookUrl: uploadResult.url,
        sourceTitle: uploadResult.sourceTitle,
        createdNotebook,
      };
    }

    default:
      return {
        ok: false,
        errorCode: 'UNKNOWN_ACTION',
        errorMessage: `未知后台指令：${String(action)}`,
      };
  }
}

ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleMessage(message)
    .then((res) => sendResponse(res))
    .catch((err) => {
      console.error('[Bili2NLM background]', message?.action, err);
      sendResponse(serializeError(err));
    });
  return true;
});

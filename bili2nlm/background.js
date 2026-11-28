/**
 * Bili2NLM 非持久化后台脚本（Firefox MV3 Event Page, ES Module）
 * 统一调度 B 站字幕/AI总结/纯音频提取与 Google NotebookLM RPC / 上传请求。
 */

import {
  downloadAudioBuffer,
  extractVideoSubtitle,
  fetchLowestAudioStream,
  fetchVideoMetadata,
} from './utils/bilibili.js';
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
  uploadAudioSource,
} from './utils/notebooklm.js';
import { NOTEBOOKLM_DEFAULT_ORIGIN } from './utils/rpc-config.js';
import {
  buildNotebookHomeUrl,
  getSettings,
  normalizeAccountIndex,
  saveSettings,
} from './utils/storage.js';

const ext = globalThis.browser ?? globalThis.chrome;

export const CORE_HOST_ORIGINS = [
  '*://*.bilibili.com/*',
  '*://*.hdslb.com/*',
  'https://notebooklm.google.com/*',
  'https://notebook.google.com/*',
];

export const AUDIO_CDN_ORIGINS = [
  '*://*.bilivideo.com/*',
  '*://*.bilivideo.cn/*',
  '*://*.akamaized.net/*',
];

export const ALL_HOST_ORIGINS = [...CORE_HOST_ORIGINS, ...AUDIO_CDN_ORIGINS];

async function checkHostPermissions(origins = CORE_HOST_ORIGINS) {
  if (!ext?.permissions?.contains) {
    return { granted: true, missingOrigins: [] };
  }
  const missingOrigins = [];
  for (const origin of origins) {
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

async function ensureHostPermissionsOrError(origins = CORE_HOST_ORIGINS, hintPrefix = '') {
  const permissions = await checkHostPermissions(origins);
  if (permissions.granted) return null;
  const label = hintPrefix || 'Firefox 尚未授予站点访问权限';
  return {
    ok: false,
    errorCode: 'PERMISSION_REQUIRED',
    errorMessage: `${label}，请点击浏览器右上角 Bili2NLM 扩展图标，点击「立即授权站点权限」后再重试。`,
    details: { missingOrigins: permissions.missingOrigins },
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

async function handleMessage(message) {
  const action = message?.action;

  switch (action) {
    case 'GET_SETTINGS': {
      const [settings, corePerms, allPerms] = await Promise.all([
        getSettings(),
        checkHostPermissions(CORE_HOST_ORIGINS),
        checkHostPermissions(ALL_HOST_ORIGINS),
      ]);
      return {
        ok: true,
        settings,
        permissions: corePerms,
        allPermissions: allPerms,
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
      const permissions = await checkHostPermissions(ALL_HOST_ORIGINS);
      return { ok: true, permissions };
    }

    case 'OPEN_OPTIONS': {
      if (ext?.runtime?.openOptionsPage) {
        await ext.runtime.openOptionsPage();
      }
      return { ok: true };
    }

    case 'GET_VIDEO_INFO': {
      const permErr = await ensureHostPermissionsOrError(CORE_HOST_ORIGINS);
      if (permErr) return permErr;
      const video = await fetchVideoMetadata(message.url);
      return {
        ok: true,
        video,
        defaultSourceTitle: buildSourceTitle(video),
      };
    }

    case 'LIST_NOTEBOOKS': {
      const permErr = await ensureHostPermissionsOrError(CORE_HOST_ORIGINS);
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
      const permErr = await ensureHostPermissionsOrError(CORE_HOST_ORIGINS);
      if (permErr) return permErr;
      const settings = await getSettings();
      const includeTimestamps =
        typeof message.includeTimestamps === 'boolean'
          ? message.includeTimestamps
          : settings.includeTimestamps;
      const includeAiSummary =
        typeof message.includeAiSummary === 'boolean'
          ? message.includeAiSummary
          : settings.includeAiSummary;

      const extracted = await extractVideoSubtitle(message.url, { includeAiSummary });
      const sourceTitle = buildSourceTitle(extracted.video);
      const aiSummary = includeAiSummary ? extracted.aiSummary : null;
      const aiSummaryAvailable = Boolean(aiSummary?.available);
      const fallbackContent = formatMetadataFallbackDocument(extracted.video, {
        aiSummary,
      });

      if (!extracted.hasSubtitle) {
        return {
          ok: true,
          hasSubtitle: false,
          subtitleSource: extracted.subtitleSource,
          aiSummaryAvailable,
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
        { includeTimestamps, aiSummary }
      );

      return {
        ok: true,
        hasSubtitle: true,
        subtitleSource: extracted.subtitleSource,
        aiSummaryAvailable,
        needLogin: extracted.needLogin,
        isLogin: extracted.isLogin,
        video: extracted.video,
        sourceTitle,
        content,
        fallbackContent,
        subtitleLang: extracted.track?.lan_doc || extracted.track?.lan || '默认字幕',
        lineCount: extracted.body.length,
        includeTimestamps,
        includeAiSummary,
      };
    }

    case 'UPLOAD_TO_NOTEBOOKLM': {
      const permErr = await ensureHostPermissionsOrError(CORE_HOST_ORIGINS);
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

    case 'UPLOAD_AUDIO_FALLBACK': {
      const permErr = await ensureHostPermissionsOrError(
        ALL_HOST_ORIGINS,
        '上传 B 站纯音频需要授予视频音频 CDN 域名访问权限'
      );
      if (permErr) return permErr;

      const settings = await getSettings();
      const accountIndex =
        typeof message.accountIndex === 'number'
          ? normalizeAccountIndex(message.accountIndex)
          : settings.googleAccountIndex;

      const video = message.video?.bvid
        ? message.video
        : await fetchVideoMetadata(message.url);
      const sourceTitle =
        String(message.sourceTitle || '').trim() || buildSourceTitle(video);

      const audioStream = await fetchLowestAudioStream(video);
      const audioData = await downloadAudioBuffer(audioStream);

      let targetNotebookId = message.notebookId;
      let createdNotebook = null;
      if (message.mode === 'new') {
        const newTitle =
          String(message.newNotebookTitle || '').trim() ||
          video.title ||
          sourceTitle;
        createdNotebook = await createNotebook(newTitle, accountIndex);
        targetNotebookId = createdNotebook.id;
      }

      const uploadResult = await uploadAudioSource(
        targetNotebookId,
        sourceTitle,
        audioData.buffer,
        {
          mimeType: audioData.mimeType,
          accountIndex,
        }
      );

      return {
        ok: true,
        notebookId: uploadResult.notebookId,
        notebookUrl: uploadResult.url,
        sourceTitle: uploadResult.sourceTitle,
        byteLength: audioData.byteLength,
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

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
  ALL_HOST_ORIGINS,
  addTextSourceByMode,
  addUrlSourceByMode,
  createNotebookByMode,
  getNotebookHomeUrlForSettings,
  getNotebookOriginsForSettings,
  getRequiredOriginsForSettings,
  isOfficialApiMode,
  listNotebooksByMode,
  uploadAudioSourceByMode,
} from './utils/notebook-provider.js';
import { NotebookLMError, clearTokenCache } from './utils/notebooklm.js';
import {
  clearOfficialAuth,
  getAuthStatusSummary,
  getOAuthRedirectUri,
  saveManualToken,
  startOAuthLogin,
} from './utils/official-auth.js';
import {
  getSettings,
  normalizeAccountIndex,
  saveSettings,
} from './utils/storage.js';
import { formatClippedPageDocument } from './utils/web-clipper.js';

const ext = globalThis.browser ?? globalThis.chrome;

async function checkHostPermissions(origins) {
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

async function ensureHostPermissionsOrError(origins, hintPrefix = '') {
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

async function resolveTargetNotebook(message, settings, accountIndex, fallbackNewTitle = '新建笔记本') {
  if (message.mode === 'new') {
    const newTitle =
      String(message.newNotebookTitle || '').trim() ||
      String(message.sourceTitle || '').trim() ||
      fallbackNewTitle;
    const createdNotebook = await createNotebookByMode(newTitle, settings, { accountIndex });
    return {
      notebookId: createdNotebook.id,
      notebookTitle: createdNotebook.title,
      createdNotebook,
    };
  }
  return {
    notebookId: message.notebookId,
    notebookTitle: String(message.notebookTitle || '').trim(),
    createdNotebook: null,
  };
}

async function recordLastNotebook(notebookId, notebookTitle) {
  const cleanId = String(notebookId || '').trim();
  const cleanTitle = String(notebookTitle || '').trim();
  if (!cleanId) return;
  await saveSettings({
    lastNotebookId: cleanId,
    lastNotebookTitle: cleanTitle || cleanId,
  });
}

async function handleMessage(message) {
  const action = message?.action;

  switch (action) {
    case 'GET_SETTINGS': {
      const settings = await getSettings();
      const [corePerms, allPerms, authStatus] = await Promise.all([
        checkHostPermissions(getRequiredOriginsForSettings(settings)),
        checkHostPermissions(ALL_HOST_ORIGINS),
        getAuthStatusSummary(settings),
      ]);
      return {
        ok: true,
        settings,
        permissions: corePerms,
        allPermissions: allPerms,
        notebookHomeUrl: getNotebookHomeUrlForSettings(settings),
        authStatus,
        redirectUri: getOAuthRedirectUri(),
      };
    }

    case 'SAVE_SETTINGS': {
      const prev = await getSettings();
      const next = await saveSettings(message?.settings || {});
      if (prev.googleAccountIndex !== next.googleAccountIndex) {
        clearTokenCache();
      }
      const [corePerms, authStatus] = await Promise.all([
        checkHostPermissions(getRequiredOriginsForSettings(next)),
        getAuthStatusSummary(next),
      ]);
      return {
        ok: true,
        settings: next,
        permissions: corePerms,
        notebookHomeUrl: getNotebookHomeUrlForSettings(next),
        authStatus,
      };
    }

    case 'GET_OFFICIAL_AUTH_STATUS': {
      const settings = await getSettings();
      const authStatus = await getAuthStatusSummary(settings);
      return {
        ok: true,
        authStatus,
        redirectUri: getOAuthRedirectUri(),
      };
    }

    case 'START_OFFICIAL_OAUTH': {
      const patch = {};
      if (typeof message?.gcpProjectId === 'string') {
        patch.gcpProjectId = message.gcpProjectId;
      }
      if (typeof message?.oauthClientId === 'string') {
        patch.oauthClientId = message.oauthClientId;
      }
      const settings = Object.keys(patch).length > 0 ? await saveSettings(patch) : await getSettings();
      await startOAuthLogin({ clientId: settings.oauthClientId, interactive: true });
      const authStatus = await getAuthStatusSummary(settings);
      return {
        ok: true,
        settings,
        authStatus,
      };
    }

    case 'SAVE_MANUAL_TOKEN': {
      const patch = {};
      if (typeof message?.gcpProjectId === 'string') {
        patch.gcpProjectId = message.gcpProjectId;
      }
      const settings = Object.keys(patch).length > 0 ? await saveSettings(patch) : await getSettings();
      const authStatus = await saveManualToken({
        accessToken: message?.accessToken,
        projectId: settings.gcpProjectId,
      });
      return {
        ok: true,
        settings,
        authStatus,
      };
    }

    case 'SIGN_OUT_OFFICIAL': {
      await clearOfficialAuth();
      const settings = await getSettings();
      const authStatus = await getAuthStatusSummary(settings);
      return {
        ok: true,
        authStatus,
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
      const settings = await getSettings();
      const permErr = await ensureHostPermissionsOrError(getRequiredOriginsForSettings(settings));
      if (permErr) return permErr;
      const video = await fetchVideoMetadata(message.url);
      return {
        ok: true,
        video,
        defaultSourceTitle: buildSourceTitle(video),
      };
    }

    case 'LIST_NOTEBOOKS': {
      const settings = await getSettings();
      const permErr = await ensureHostPermissionsOrError(getNotebookOriginsForSettings(settings));
      if (permErr) return permErr;
      const accountIndex =
        typeof message.accountIndex === 'number'
          ? normalizeAccountIndex(message.accountIndex)
          : settings.googleAccountIndex;

      const result = await listNotebooksByMode(settings, {
        accountIndex,
        forceRefresh: Boolean(message.forceRefresh),
      });

      return {
        ok: true,
        ...result,
        notebookHomeUrl: getNotebookHomeUrlForSettings(settings, accountIndex),
      };
    }

    case 'EXTRACT_SUBTITLE': {
      const settings = await getSettings();
      const permErr = await ensureHostPermissionsOrError(getRequiredOriginsForSettings(settings));
      if (permErr) return permErr;
      const includeTimestamps =
        typeof message.includeTimestamps === 'boolean'
          ? message.includeTimestamps
          : settings.includeTimestamps;
      const includeAiSummary =
        typeof message.includeAiSummary === 'boolean'
          ? message.includeAiSummary
          : settings.includeAiSummary;
      const targetFormat = isOfficialApiMode(settings) ? 'markdown' : 'plain';

      const extracted = await extractVideoSubtitle(message.url, { includeAiSummary });
      const sourceTitle = buildSourceTitle(extracted.video);
      const aiSummary = includeAiSummary ? extracted.aiSummary : null;
      const aiSummaryAvailable = Boolean(aiSummary?.available);
      const fallbackContent = formatMetadataFallbackDocument(extracted.video, {
        aiSummary,
        targetFormat,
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
        { includeTimestamps, aiSummary, targetFormat }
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
      const settings = await getSettings();
      const permErr = await ensureHostPermissionsOrError(getNotebookOriginsForSettings(settings));
      if (permErr) return permErr;
      const accountIndex =
        typeof message.accountIndex === 'number'
          ? normalizeAccountIndex(message.accountIndex)
          : settings.googleAccountIndex;

      const target = await resolveTargetNotebook(message, settings, accountIndex, 'B站视频笔记');

      const uploadResult = await addTextSourceByMode(
        target.notebookId,
        message.sourceTitle,
        message.content,
        settings,
        { accountIndex }
      );
      await recordLastNotebook(uploadResult.notebookId, target.notebookTitle);

      return {
        ok: true,
        apiMode: settings.apiMode,
        notebookId: uploadResult.notebookId,
        notebookUrl: uploadResult.url,
        sourceTitle: uploadResult.sourceTitle,
        sourceState: uploadResult.sourceState || 'ACTIVE',
        createdNotebook: target.createdNotebook,
      };
    }

    case 'IMPORT_URL': {
      const settings = await getSettings();
      const permErr = await ensureHostPermissionsOrError(getNotebookOriginsForSettings(settings));
      if (permErr) return permErr;
      const accountIndex =
        typeof message.accountIndex === 'number'
          ? normalizeAccountIndex(message.accountIndex)
          : settings.googleAccountIndex;

      const fallbackTitle = String(message.title || message.url || '网页剪藏').trim();
      const target = await resolveTargetNotebook(
        { ...message, sourceTitle: fallbackTitle },
        settings,
        accountIndex,
        fallbackTitle
      );

      const uploadResult = await addUrlSourceByMode(
        target.notebookId,
        message.url,
        settings,
        {
          displayName: String(message.title || '').trim(),
          accountIndex,
        }
      );
      await recordLastNotebook(uploadResult.notebookId, target.notebookTitle);

      return {
        ok: true,
        apiMode: settings.apiMode,
        notebookId: uploadResult.notebookId,
        notebookUrl: uploadResult.url,
        sourceTitle: uploadResult.sourceTitle,
        sourceUrl: uploadResult.sourceUrl,
        isYouTube: uploadResult.isYouTube,
        sourceState: uploadResult.sourceState || 'ACTIVE',
        createdNotebook: target.createdNotebook,
      };
    }

    case 'IMPORT_CLIPPED_TEXT': {
      const settings = await getSettings();
      const permErr = await ensureHostPermissionsOrError(getNotebookOriginsForSettings(settings));
      if (permErr) return permErr;
      const accountIndex =
        typeof message.accountIndex === 'number'
          ? normalizeAccountIndex(message.accountIndex)
          : settings.googleAccountIndex;

      const targetFormat = isOfficialApiMode(settings) ? 'markdown' : 'plain';
      const sourceTitle =
        String(message.sourceTitle || message.title || '').trim() || '网页剪藏';
      const content =
        typeof message.content === 'string' && message.content.trim()
          ? message.content.trim()
          : formatClippedPageDocument({
              title: sourceTitle,
              url: message.url || '',
              bodyMarkdown: message.bodyMarkdown || '',
              selectionText: message.selectionText || '',
              targetFormat,
            });

      const target = await resolveTargetNotebook(
        { ...message, sourceTitle },
        settings,
        accountIndex,
        sourceTitle
      );

      const uploadResult = await addTextSourceByMode(
        target.notebookId,
        sourceTitle,
        content,
        settings,
        { accountIndex }
      );
      await recordLastNotebook(uploadResult.notebookId, target.notebookTitle);

      return {
        ok: true,
        apiMode: settings.apiMode,
        notebookId: uploadResult.notebookId,
        notebookUrl: uploadResult.url,
        sourceTitle: uploadResult.sourceTitle,
        sourceState: uploadResult.sourceState || 'ACTIVE',
        createdNotebook: target.createdNotebook,
      };
    }

    case 'UPLOAD_AUDIO_FALLBACK': {
      const settings = await getSettings();
      const permErr = await ensureHostPermissionsOrError(
        getRequiredOriginsForSettings(settings, { includeAudioCdn: true }),
        '上传 B 站纯音频需要授予视频音频 CDN 域名访问权限'
      );
      if (permErr) return permErr;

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
      let targetNotebookTitle = String(message.notebookTitle || '').trim();
      let createdNotebook = null;
      if (message.mode === 'new') {
        const newTitle =
          String(message.newNotebookTitle || '').trim() ||
          video.title ||
          sourceTitle;
        createdNotebook = await createNotebookByMode(newTitle, settings, { accountIndex });
        targetNotebookId = createdNotebook.id;
        targetNotebookTitle = createdNotebook.title;
      }

      const uploadResult = await uploadAudioSourceByMode(
        targetNotebookId,
        sourceTitle,
        audioData.buffer,
        settings,
        {
          mimeType: audioData.mimeType,
          accountIndex,
        }
      );
      await recordLastNotebook(uploadResult.notebookId, targetNotebookTitle);

      return {
        ok: true,
        apiMode: settings.apiMode,
        notebookId: uploadResult.notebookId,
        notebookUrl: uploadResult.url,
        sourceTitle: uploadResult.sourceTitle,
        sourceState: uploadResult.sourceState || 'PROCESSING',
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

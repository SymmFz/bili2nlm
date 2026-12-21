/**
 * Bili2NLM 非持久化后台脚本（Firefox MV3 Event Page, ES Module）
 * 统一调度 B 站字幕/AI总结/纯音频提取与 Google NotebookLM RPC / 上传请求。
 */

import { downloadAudioBuffer, extractVideoSubtitle, fetchLowestAudioStream, fetchVideoMetadata } from './utils/bilibili.js';
import { buildSourceTitle, formatMetadataFallbackDocument, formatSubtitleDocument } from './utils/formatter.js';
import {
  ALL_HOST_ORIGINS,
  addTextSourceByMode,
  addUrlSourceByMode,
  createNotebookByMode,
  deleteSourceByMode,
  getNotebookHomeUrlForSettings,
  getNotebookOriginsForSettings,
  getRequiredOriginsForSettings,
  isOfficialApiMode,
  listNotebooksByMode,
  uploadAudioSourceByMode,
} from './utils/notebook-provider.js';
import { NotebookLMError, clearTokenCache } from './utils/notebooklm.js';
import { clearOfficialAuth, getAuthStatusSummary, getOAuthRedirectUri, saveManualToken, startOAuthLogin } from './utils/official-auth.js';
import { dequeuePendingSelection, dispatchToTabClipper, extractPageFromTab, handleContextMenuClick, syncContextMenus } from './utils/context-menus.js';
import { getSettings, mergeSettingsPatch, normalizeAccountIndex, saveAccountEmail, saveLastOAuthError, saveSettings, saveSettingsIf } from './utils/storage.js';
import { buildNotebookCacheKey, createBackgroundJobCoordinator, createNotebookListCache } from './utils/import-jobs.js';
import { classifyUrl, formatClippedPageDocument, parseBatchUrls } from './utils/web-clipper.js';

const ext = globalThis.browser ?? globalThis.chrome;
const notebookListCache = createNotebookListCache();
const jobCoordinator = createBackgroundJobCoordinator({
  getSettings,
  dispatchToast: (tabId, toast) => dispatchToTabClipper(ext, tabId, toast),
  serializeError,
});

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
    errorMessage: `${label}，请点击扩展弹窗顶部的「授权」按钮后再重试。`,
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
    notebookListCache.prependNotebook(buildNotebookCacheKey(settings, accountIndex), createdNotebook);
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

function isSenderPage(sender, relPath) {
  const url = ext?.runtime?.getURL?.(relPath) || '';
  const s = typeof sender?.url === 'string' ? sender.url : '';
  return !url || s === url || s.startsWith(`${url}?`) || s.startsWith(`${url}#`);
}

async function recordLastNotebook(notebookId, notebookTitle, expectedContextKey = '') {
  const cleanId = String(notebookId || '').trim();
  if (!cleanId) return;
  const resolvedTitle = String(notebookTitle || '').trim() || cleanId;
  const { applied } = await saveSettingsIf(
    { lastNotebookId: cleanId, lastNotebookTitle: resolvedTitle },
    (cur) => !expectedContextKey || buildNotebookCacheKey(cur) === expectedContextKey
  );
  if (applied) await syncContextMenus(ext, resolvedTitle);
}

async function prepareContext(message, originsSelector = getNotebookOriginsForSettings, hintPrefix = '') {
  const settings = await getSettings();
  const permErr = await ensureHostPermissionsOrError(originsSelector(settings), hintPrefix);
  const accountIndex =
    typeof message?.accountIndex === 'number'
      ? normalizeAccountIndex(message.accountIndex)
      : settings.googleAccountIndex;
  return { settings, accountIndex, permErr };
}

async function extractBilibiliDoc(message, settings) {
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
  const fallbackContent = formatMetadataFallbackDocument(extracted.video, { aiSummary, targetFormat });
  const content = extracted.hasSubtitle
    ? formatSubtitleDocument(extracted.video, extracted.track, extracted.body, {
        includeTimestamps,
        aiSummary,
        targetFormat,
      })
    : '';
  return {
    extracted,
    sourceTitle,
    aiSummaryAvailable: Boolean(aiSummary?.available),
    fallbackContent,
    content,
    includeTimestamps,
    includeAiSummary,
  };
}

function formatUploadResult(settings, uploadResult, createdNotebook, extra = {}) {
  return {
    ok: true,
    apiMode: settings.apiMode,
    notebookId: uploadResult.notebookId,
    notebookUrl: uploadResult.url,
    sourceTitle: uploadResult.sourceTitle,
    sourceState: uploadResult.sourceState || 'ACTIVE',
    createdNotebook,
    ...extra,
  };
}

async function handleMessage(message, sender = null) {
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
      let accountSwitched = false;
      let menuTitleChanged = false;
      const saved = await saveSettings((prev) => {
        const res = mergeSettingsPatch(prev, message?.settings || {});
        accountSwitched = res.accountSwitched;
        menuTitleChanged = res.menuTitleChanged;
        return res.next;
      });
      if (accountSwitched) { clearTokenCache(); notebookListCache.clear(); }
      if (menuTitleChanged) await syncContextMenus(ext, saved.lastNotebookTitle);
      const [corePerms, authStatus] = await Promise.all([
        checkHostPermissions(getRequiredOriginsForSettings(saved)),
        getAuthStatusSummary(saved),
      ]);
      return {
        ok: true,
        settings: saved,
        permissions: corePerms,
        notebookHomeUrl: getNotebookHomeUrlForSettings(saved),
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
      try {
        await startOAuthLogin({ clientId: settings.oauthClientId, interactive: true });
        await saveLastOAuthError('');
        notebookListCache.clear();
      } catch (err) {
        await saveLastOAuthError(err?.message || 'Google OAuth 授权失败，请重试。');
        throw err;
      }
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
      notebookListCache.clear();
      return {
        ok: true,
        settings,
        authStatus,
      };
    }

    case 'SIGN_OUT_OFFICIAL': {
      await clearOfficialAuth();
      notebookListCache.clear();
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
      if (ext?.storage?.local) {
        await ext.storage.local.set({ gnc_open_settings_once: true });
      }
      if (ext?.runtime?.openOptionsPage) {
        await ext.runtime.openOptionsPage();
      }
      return { ok: true };
    }

    case 'GET_IMPORT_JOB': {
      const tabId = typeof message.tabId === 'number' ? message.tabId : null;
      return { ok: true, job: jobCoordinator.getTabJob(tabId) };
    }

    case 'RECORD_LOCAL_IMPORT': {
      if (!isSenderPage(sender, 'files/files.html')) {
        return { ok: false, errorCode: 'FORBIDDEN', errorMessage: '仅本地文件导入页可记录导入结果。' };
      }
      if (message.apiMode !== 'official' && message.apiMode !== 'legacy') {
        return { ok: false, errorCode: 'VALIDATION', errorMessage: '缺少导入上下文。' };
      }
      const settings = await getSettings();
      const currentKey = buildNotebookCacheKey(settings);
      const originKey = buildNotebookCacheKey(
        { apiMode: message.apiMode, gcpProjectId: message.gcpProjectId },
        message.originAccountIndex
      );
      if (originKey === currentKey) {
        const createdList = Array.isArray(message.createdNotebooks) ? message.createdNotebooks : [];
        for (const nb of createdList) notebookListCache.prependNotebook(currentKey, nb);
        await recordLastNotebook(message.lastNotebookId, message.lastNotebookTitle, originKey);
      }
      return { ok: true };
    }

    case 'CONSUME_PENDING_SELECTION':
      if (!isSenderPage(sender, 'popup/popup.html')) {
        return { ok: false, errorCode: 'FORBIDDEN', errorMessage: '仅扩展弹窗或设置页可读取选中文本。' };
      }
      return { ok: true, pending: await dequeuePendingSelection(ext) };

    case 'EXTRACT_TAB_ARTICLE': {
      try {
        const article = await extractPageFromTab(ext, message.tabId);
        return { ok: true, article };
      } catch (err) {
        return {
          ok: false,
          errorCode: 'SCRIPT_INJECT_FAILED',
          errorMessage: err?.message || '无法从当前页面提取正文，请改用「网页链接（URL）」模式。',
        };
      }
    }

    case 'IMPORT_BATCH_URLS': {
      return jobCoordinator.runTracked(message, sender, async () => {
        const { settings, accountIndex, permErr } = await prepareContext(message);
        if (permErr) return permErr;

        const parsed = parseBatchUrls(message.urls || '');
        if (parsed.valid.length === 0) {
          return {
            ok: false,
            errorCode: 'VALIDATION',
            errorMessage: '未识别到有效的 http/https 链接，请每行输入一个完整链接。',
          };
        }

        const target = await resolveTargetNotebook(
          { ...message, sourceTitle: `批量网页导入 (${parsed.valid.length})` },
          settings,
          accountIndex,
          `批量网页导入 (${parsed.valid.length})`
        );

        let succeeded = 0;
        const failed = [];
        let lastUrl = '';

        for (const item of parsed.valid) {
          try {
            const res = await addUrlSourceByMode(target.notebookId, item.normalizedUrl, settings, {
              accountIndex,
              waitForActive: false,
            });
            succeeded += 1;
            lastUrl = res.url || lastUrl;
          } catch (err) {
            failed.push({
              url: item.url,
              errorMessage: err?.message || '导入失败',
            });
          }
        }

        if (succeeded > 0) {
          await recordLastNotebook(target.notebookId, target.notebookTitle);
        }

        return {
          ok: succeeded > 0,
          apiMode: settings.apiMode,
          total: parsed.valid.length,
          succeeded,
          invalidCount: parsed.invalid.length,
          failed,
          notebookId: target.notebookId,
          notebookUrl: lastUrl || getNotebookHomeUrlForSettings(settings, accountIndex),
          createdNotebook: target.createdNotebook,
          errorMessage: succeeded === 0 ? failed[0]?.errorMessage || '批量导入失败' : '',
        };
      });
    }

    case 'GET_VIDEO_INFO': {
      const { permErr } = await prepareContext(message, getRequiredOriginsForSettings);
      if (permErr) return permErr;
      const video = await fetchVideoMetadata(message.url);
      return { ok: true, video, defaultSourceTitle: buildSourceTitle(video) };
    }

    case 'LIST_NOTEBOOKS': {
      const { settings, accountIndex, permErr } = await prepareContext(message);
      if (permErr) return permErr;
      const cacheKey = buildNotebookCacheKey(settings, accountIndex);
      if (!message.forceRefresh) {
        const cached = notebookListCache.get(cacheKey);
        if (cached) return cached;
      }

      let result;
      try {
        result = await listNotebooksByMode(settings, {
          accountIndex,
          forceRefresh: Boolean(message.forceRefresh),
        });
      } catch (err) {
        if (!isOfficialApiMode(settings) && err?.code === 'AUTH_REQUIRED') {
          await saveAccountEmail(accountIndex, '');
        }
        throw err;
      }
      let accountFallbackToDefault = false;
      if (!isOfficialApiMode(settings) && result.accountEmail) {
        const emailMap = await saveAccountEmail(accountIndex, result.accountEmail);
        accountFallbackToDefault = Boolean(
          accountIndex > 0 && emailMap['0'] && emailMap['0'] === result.accountEmail
        );
      }
      const payload = {
        ok: true,
        ...result,
        contextKey: cacheKey,
        accountFallbackToDefault,
        notebookHomeUrl: getNotebookHomeUrlForSettings(settings, accountIndex),
      };
      notebookListCache.set(cacheKey, payload);
      return payload;
    }

    case 'EXTRACT_SUBTITLE': {
      const { settings, permErr } = await prepareContext(message, getRequiredOriginsForSettings);
      if (permErr) return permErr;
      const doc = await extractBilibiliDoc(message, settings);
      const base = {
        ok: true,
        hasSubtitle: doc.extracted.hasSubtitle,
        subtitleSource: doc.extracted.subtitleSource,
        aiSummaryAvailable: doc.aiSummaryAvailable,
        needLogin: doc.extracted.needLogin,
        isLogin: doc.extracted.isLogin,
        video: doc.extracted.video,
        sourceTitle: doc.sourceTitle,
        fallbackContent: doc.fallbackContent,
      };
      if (!doc.extracted.hasSubtitle) return base;
      return {
        ...base,
        content: doc.content,
        subtitleLang: doc.extracted.track?.lan_doc || doc.extracted.track?.lan || '默认字幕',
        lineCount: doc.extracted.body.length,
        includeTimestamps: doc.includeTimestamps,
        includeAiSummary: doc.includeAiSummary,
      };
    }

    case 'UPLOAD_TO_NOTEBOOKLM': {
      const { settings, accountIndex, permErr } = await prepareContext(message);
      if (permErr) return permErr;
      const target = await resolveTargetNotebook(message, settings, accountIndex, 'B站视频笔记');
      const uploadResult = await addTextSourceByMode(
        target.notebookId,
        message.sourceTitle,
        message.content,
        settings,
        { accountIndex }
      );
      await recordLastNotebook(uploadResult.notebookId, target.notebookTitle);
      return formatUploadResult(settings, uploadResult, target.createdNotebook);
    }

    case 'IMPORT_BILIBILI_VIDEO': {
      return jobCoordinator.runTracked(message, sender, async () => {
        const { settings, accountIndex, permErr } = await prepareContext(
          message,
          getRequiredOriginsForSettings
        );
        if (permErr) return permErr;
        const doc = await extractBilibiliDoc(message, settings);
        if (!doc.extracted.hasSubtitle) {
          return {
            ok: true,
            needsFallback: true,
            sourceTitle: doc.sourceTitle,
            fallbackContent: doc.fallbackContent,
          };
        }
        const target = await resolveTargetNotebook(
          { ...message, sourceTitle: doc.sourceTitle },
          settings,
          accountIndex,
          doc.sourceTitle
        );
        const uploadResult = await addTextSourceByMode(
          target.notebookId,
          doc.sourceTitle,
          doc.content,
          settings,
          { accountIndex }
        );
        await recordLastNotebook(uploadResult.notebookId, target.notebookTitle);
        return formatUploadResult(settings, uploadResult, target.createdNotebook);
      });
    }

    case 'IMPORT_URL': {
      return jobCoordinator.runTracked(message, sender, async () => {
        const { settings, accountIndex, permErr } = await prepareContext(message);
        if (permErr) return permErr;

        const classified = classifyUrl(message.url);
        const isYouTube = classified.kind === 'youtube';
        const fallbackTabId =
          typeof message.tabId === 'number'
            ? message.tabId
            : typeof sender?.tab?.id === 'number'
              ? sender.tab.id
              : null;
        const canAutoFallback = Boolean(
          settings.autoFallbackUrlToMarkdown &&
            typeof fallbackTabId === 'number' &&
            !isYouTube &&
            message.allowFallback !== false
        );

        const fallbackTitle = String(message.title || message.url || '网页剪藏').trim();
        const target = await resolveTargetNotebook(
          { ...message, sourceTitle: fallbackTitle },
          settings,
          accountIndex,
          fallbackTitle
        );

        try {
          const uploadResult = await addUrlSourceByMode(
            target.notebookId,
            message.url,
            settings,
            {
              displayName: String(message.title || '').trim(),
              accountIndex,
              waitForActive: canAutoFallback ? true : undefined,
            }
          );
          await recordLastNotebook(uploadResult.notebookId, target.notebookTitle);
          return formatUploadResult(settings, uploadResult, target.createdNotebook, {
            sourceUrl: uploadResult.sourceUrl,
            isYouTube: uploadResult.isYouTube,
            fallbackUsed: false,
          });
        } catch (err) {
          const eligibleCode =
            err?.code === 'SOURCE_FAILED' || err?.code === 'RPC_ERROR' || err?.code === 'API_ERROR';
          if (!canAutoFallback || !eligibleCode) {
            throw err;
          }
          const failedSourceId = err?.details?.sourceId;
          if (failedSourceId) {
            await deleteSourceByMode(target.notebookId, failedSourceId, settings, { accountIndex }).catch(
              () => {}
            );
          }
          if (message.notifyTabToast) {
            await dispatchToTabClipper(ext, fallbackTabId, {
              type: 'TOAST',
              phase: 'info',
              message: '原链接不受支持，正在自动改用 Markdown 正文导入...',
            });
          }
          const article = await extractPageFromTab(ext, fallbackTabId);
          const targetFormat = isOfficialApiMode(settings) ? 'markdown' : 'plain';
          const mdTitle = String(article.title || fallbackTitle).trim() || '网页剪藏';
          const mdContent = formatClippedPageDocument({
            title: mdTitle,
            url: article.url || message.url || '',
            bodyMarkdown: article.markdown || '',
            targetFormat,
          });
          const mdUpload = await addTextSourceByMode(
            target.notebookId,
            mdTitle,
            mdContent,
            settings,
            { accountIndex }
          );
          await recordLastNotebook(mdUpload.notebookId, target.notebookTitle);
          return formatUploadResult(settings, mdUpload, target.createdNotebook, {
            sourceUrl: article.url || message.url,
            isYouTube: false,
            fallbackUsed: true,
            fallbackReason: err?.message || '原链接不受支持',
          });
        }
      });
    }

    case 'IMPORT_CLIPPED_TEXT': {
      return jobCoordinator.runTracked(message, sender, async () => {
        const { settings, accountIndex, permErr } = await prepareContext(message);
        if (permErr) return permErr;
        if (message.expectedContextKey && buildNotebookCacheKey(settings, accountIndex) !== message.expectedContextKey) {
          return { ok: false, errorCode: 'CONTEXT_CHANGED', errorMessage: '账号或模式已变更，请重试剪藏。' };
        }

        let extractedArticle = null;
        if (message.extractFromTab && typeof message.tabId === 'number') {
          extractedArticle = await extractPageFromTab(ext, message.tabId);
        }

        const targetFormat = isOfficialApiMode(settings) ? 'markdown' : 'plain';
        const sourceTitle =
          String(extractedArticle?.title || message.sourceTitle || message.title || '').trim() ||
          '网页剪藏';
        const content =
          typeof message.content === 'string' && message.content.trim()
            ? message.content.trim()
            : formatClippedPageDocument({
                title: sourceTitle,
                url: extractedArticle?.url || message.url || '',
                bodyMarkdown: extractedArticle?.markdown || message.bodyMarkdown || '',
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
        return formatUploadResult(settings, uploadResult, target.createdNotebook);
      });
    }

    case 'UPLOAD_AUDIO_FALLBACK': {
      const { settings, accountIndex, permErr } = await prepareContext(
        message,
        (s) => getRequiredOriginsForSettings(s, { includeAudioCdn: true }),
        '上传 B 站纯音频需要授予视频音频 CDN 域名访问权限'
      );
      if (permErr) return permErr;

      const video = message.video?.bvid
        ? message.video
        : await fetchVideoMetadata(message.url);
      const sourceTitle =
        String(message.sourceTitle || '').trim() || buildSourceTitle(video);

      const audioStream = await fetchLowestAudioStream(video);
      const audioData = await downloadAudioBuffer(audioStream);

      const target = await resolveTargetNotebook(
        { ...message, sourceTitle: video.title || sourceTitle },
        settings,
        accountIndex,
        sourceTitle
      );

      const uploadResult = await uploadAudioSourceByMode(
        target.notebookId,
        sourceTitle,
        audioData.buffer,
        settings,
        {
          mimeType: audioData.mimeType,
          accountIndex,
        }
      );
      await recordLastNotebook(uploadResult.notebookId, target.notebookTitle);
      return formatUploadResult(settings, uploadResult, target.createdNotebook, {
        sourceState: uploadResult.sourceState || 'PROCESSING',
        byteLength: audioData.byteLength,
      });
    }

    default:
      return {
        ok: false,
        errorCode: 'UNKNOWN_ACTION',
        errorMessage: `未知后台指令：${String(action)}`,
      };
  }
}

ext.runtime.onConnect?.addListener((port) => {
  jobCoordinator.handlePopupPort(port);
});

ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((res) => sendResponse(res))
    .catch((err) => {
      console.error('[GNC background]', message?.action, err);
      sendResponse(serializeError(err));
    });
  return true;
});

const initMenusFromStorage = () =>
  getSettings().then((s) => syncContextMenus(ext, s.lastNotebookTitle)).catch(() => {});

ext.runtime.onInstalled?.addListener(initMenusFromStorage);
ext.runtime.onStartup?.addListener(initMenusFromStorage);

ext.contextMenus?.onClicked?.addListener((info, tab) => {
  handleContextMenuClick(ext, info, tab, {
    getSettings,
    importUrl: (payload) => handleMessage({ action: 'IMPORT_URL', ...payload }),
    importClippedText: (payload) => handleMessage({ action: 'IMPORT_CLIPPED_TEXT', ...payload }),
  }).catch((err) => {
    console.error('[GNC contextMenu]', err);
  });
});

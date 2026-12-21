/**
 * B 站视频页注入与交互脚本（Content Script）
 * 依赖 ui/overlay-styles.js 与 ui/clipper-ui.js
 * - 在 B 站播放页工具栏注入「导入 Gemini Notebook」按钮与轻量面板
 * - 完整保留字幕、官方 AI 总结、低码率音频兜底与元数据兜底
 */
(() => {
  if (window.__BILI2NLM_INITIALIZED__) return;
  window.__BILI2NLM_INITIALIZED__ = true;

  const ext = globalThis.browser ?? globalThis.chrome;
  const styles = globalThis.__GNC_OVERLAY_STYLES__;
  const uiLib = globalThis.__GNC_CLIPPER_UI__;
  const HOST_ID = 'bili2nlm-host';

  const state = {
    currentUrl: location.href,
    panelOpen: false,
    includeTimestamps: true,
    includeAiSummary: true,
    compactTrigger: false,
    lastUsedAiSummary: false,
    videoInfo: null,
    defaultSourceTitle: '',
    pendingFallback: null,
  };

  let hostEl = null;
  let triggerCtrl = null;
  let panelCtrl = null;
  let positioner = null;
  let tsCheckbox = null;
  let aiCheckbox = null;
  let mountScheduled = false;
  let lastCheckedUrl = location.href;

  async function sendBgMessage(payload) {
    try {
      const res = await ext.runtime.sendMessage(payload);
      if (!res || typeof res !== 'object') {
        return {
          ok: false,
          errorCode: 'BG_DISCONNECTED',
          errorMessage: '扩展后台未返回响应（可能因耗时过长或扩展已重载），请点击重试。',
        };
      }
      return res;
    } catch (err) {
      return {
        ok: false,
        errorCode: 'BG_DISCONNECTED',
        errorMessage: `与扩展后台通信中断（${err?.message || '连接已断开'}），请点击重试。`,
      };
    }
  }

  function parseVideoKey(urlStr) {
    try {
      const u = new URL(urlStr);
      const bv = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/i)?.[1] || '';
      const av = u.pathname.match(/\/video\/av(\d+)/i)?.[1] || '';
      const p = u.searchParams.get('p') || '1';
      return `${bv || av}#p=${p}`;
    } catch {
      return urlStr;
    }
  }

  function getPageTitleFallback() {
    const h1 = document.querySelector('h1.video-title, .video-info-title h1, h1');
    const text = h1?.textContent?.trim();
    if (text) return text;
    return document.title.replace(/_哔哩哔哩_bilibili$/, '').trim() || 'B站视频';
  }

  function syncThemeClass() {
    if (!hostEl) return;
    hostEl.classList.toggle('bili2nlm-dark', styles.detectDarkMode(['#arc_toolbar_report']));
  }

  function schedulePositionPanel() {
    positioner?.schedule();
  }

  function syncSubtitleDisplay() {
    if (!panelCtrl) return;
    if (state.videoInfo) {
      const pTag = state.videoInfo.isMultiPart
        ? ` [P${state.videoInfo.pageNumber}/${state.videoInfo.pages.length}]`
        : '';
      panelCtrl.setSubtitle(`${state.videoInfo.title}${pTag}`);
    } else {
      panelCtrl.setSubtitle(getPageTitleFallback());
    }
  }

  function syncOptionsDisplay() {
    if (tsCheckbox) tsCheckbox.checked = state.includeTimestamps;
    if (aiCheckbox) aiCheckbox.checked = state.includeAiSummary;
  }

  async function initContextData() {
    const settingsRes = await sendBgMessage({ action: 'GET_SETTINGS' });
    if (settingsRes?.ok && settingsRes.settings) {
      panelCtrl.applySettings(settingsRes);
      state.includeTimestamps = settingsRes.settings.includeTimestamps;
      state.includeAiSummary = settingsRes.settings.includeAiSummary !== false;
      state.compactTrigger = Boolean(settingsRes.settings.compactTrigger);
      triggerCtrl.setCompact(state.compactTrigger);
      syncOptionsDisplay();
    }

    if (!state.videoInfo) {
      const videoRes = await sendBgMessage({ action: 'GET_VIDEO_INFO', url: state.currentUrl });
      if (videoRes?.ok && videoRes.video) {
        state.videoInfo = videoRes.video;
        state.defaultSourceTitle = videoRes.defaultSourceTitle;
        panelCtrl.setNewTitleDefault(videoRes.video.title);
      } else {
        panelCtrl.setNewTitleDefault(getPageTitleFallback());
      }
      syncSubtitleDisplay();
    }
    schedulePositionPanel();
  }

  async function uploadContent(sourceTitle, content, submitParams) {
    const isOfficial = panelCtrl.state.apiMode === 'official';
    panelCtrl.setBusy(
      true,
      isOfficial ? '正在通过官方 API 导入并等待索引...' : '正在连接 Gemini Notebook...'
    );
    triggerCtrl.startProgress(Math.max(0, 52), 92, { factor: 0.08, intervalMs: 240 });
    schedulePositionPanel();

    const uploadRes = await sendBgMessage({
      action: 'UPLOAD_TO_NOTEBOOKLM',
      mode: submitParams.mode,
      notebookId: submitParams.notebookId,
      notebookTitle: submitParams.notebookTitle,
      newNotebookTitle: submitParams.newNotebookTitle || sourceTitle,
      sourceTitle,
      content,
    });

    if (!uploadRes?.ok) {
      panelCtrl.setError(
        uploadRes?.errorMessage || '导入 Gemini Notebook 失败',
        uploadRes?.errorCode || 'RPC_ERROR',
        handleImport
      );
      triggerCtrl.resetProgress(true);
      schedulePositionPanel();
      return;
    }

    if (uploadRes.createdNotebook) {
      panelCtrl.addCreatedNotebook(uploadRes.createdNotebook);
    }

    const isProcessing = uploadRes.apiMode === 'official' && uploadRes.sourceState === 'PROCESSING';
    const msg = isProcessing
      ? '已提交，后台索引中'
      : state.lastUsedAiSummary
        ? '已导入 · 含 AI 总结'
        : '已导入';
    panelCtrl.setSuccess(msg, uploadRes.notebookUrl || '');
    triggerCtrl.completeProgress();
    schedulePositionPanel();
  }

  async function handleFallbackImport() {
    if (!state.pendingFallback) return;
    await uploadContent(
      state.pendingFallback.sourceTitle,
      state.pendingFallback.fallbackContent,
      panelCtrl.getSubmitParams()
    );
  }

  async function handleAudioFallbackImport() {
    const submitParams = panelCtrl.getSubmitParams();
    if (submitParams.mode === 'existing' && !submitParams.notebookId) {
      panelCtrl.setError('请先选择或新建一个笔记本。', 'VALIDATION');
      return;
    }

    panelCtrl.setBusy(true, '正在获取并上传视频音频...');
    triggerCtrl.startProgress(15, 90, { factor: 0.045, intervalMs: 260 });
    schedulePositionPanel();

    const sourceTitle =
      state.pendingFallback?.sourceTitle || state.defaultSourceTitle || getPageTitleFallback();
    const newNotebookTitle =
      submitParams.newNotebookTitle || state.videoInfo?.title || sourceTitle;

    const audioRes = await sendBgMessage({
      action: 'UPLOAD_AUDIO_FALLBACK',
      url: state.currentUrl,
      video: state.pendingFallback?.video || state.videoInfo,
      mode: submitParams.mode,
      notebookId: submitParams.notebookId,
      notebookTitle: submitParams.notebookTitle,
      newNotebookTitle,
      sourceTitle,
    });

    if (!audioRes?.ok) {
      panelCtrl.setError(
        audioRes?.errorMessage || '上传音频至 Gemini Notebook 失败',
        audioRes?.errorCode || 'RPC_ERROR',
        handleAudioFallbackImport
      );
      triggerCtrl.resetProgress(true);
      schedulePositionPanel();
      return;
    }

    if (audioRes.createdNotebook) {
      panelCtrl.addCreatedNotebook(audioRes.createdNotebook);
    }

    const sizeMb = audioRes.byteLength ? `（${(audioRes.byteLength / 1024 / 1024).toFixed(1)} MB）` : '';
    const progressHint =
      audioRes.apiMode === 'official' && audioRes.sourceState === 'ACTIVE'
        ? '已转写入库'
        : '后台转写中';
    panelCtrl.setSuccess(`音频已上传${sizeMb}，${progressHint}`, audioRes.notebookUrl || '');
    triggerCtrl.completeProgress();
    schedulePositionPanel();
  }

  async function handleImport() {
    const submitParams = panelCtrl.getSubmitParams();
    if (submitParams.mode === 'existing' && !submitParams.notebookId) {
      panelCtrl.setError('请先选择或新建一个笔记本。', 'VALIDATION');
      return;
    }

    state.pendingFallback = null;
    state.lastUsedAiSummary = false;
    panelCtrl.setBusy(true, '正在提取视频字幕...');
    triggerCtrl.startProgress(12, 42, { factor: 0.09, intervalMs: 220 });
    schedulePositionPanel();

    const extractRes = await sendBgMessage({
      action: 'EXTRACT_SUBTITLE',
      url: state.currentUrl,
      includeTimestamps: state.includeTimestamps,
      includeAiSummary: state.includeAiSummary,
    });

    if (!extractRes?.ok) {
      panelCtrl.setError(
        extractRes?.errorMessage || '提取 B 站字幕失败',
        extractRes?.errorCode || 'EXTRACT_ERROR',
        handleImport
      );
      triggerCtrl.resetProgress(true);
      schedulePositionPanel();
      return;
    }

    if (extractRes.video) {
      state.videoInfo = extractRes.video;
      state.defaultSourceTitle = extractRes.sourceTitle;
      syncSubtitleDisplay();
    }

    state.lastUsedAiSummary = Boolean(extractRes.aiSummaryAvailable);

    if (!extractRes.hasSubtitle) {
      state.pendingFallback = {
        sourceTitle: extractRes.sourceTitle,
        fallbackContent: extractRes.fallbackContent,
        aiSummaryAvailable: Boolean(extractRes.aiSummaryAvailable),
        video: extractRes.video,
      };
      triggerCtrl.resetProgress(false);
      const warnMsg = extractRes.needLogin
        ? '该视频暂无字幕，请先登录 B 站或选择以下方式：'
        : '该视频暂无字幕，可选择以下方式导入：';
      panelCtrl.setWarn(warnMsg, [
        {
          label: '上传音频自动转写',
          onClick: handleAudioFallbackImport,
        },
        {
          label: extractRes.aiSummaryAvailable
            ? '仅导入简介与 AI 总结'
            : '仅导入简介与分 P 目录',
          onClick: handleFallbackImport,
        },
      ]);
      schedulePositionPanel();
      return;
    }

    await uploadContent(extractRes.sourceTitle, extractRes.content, submitParams);
  }

  function buildBilibiliOptionsSlot() {
    function createOptionChip(labelText, checked) {
      const label = document.createElement('label');
      label.className = 'checkbox-label';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = checked;
      const check = document.createElement('span');
      check.className = 'checkbox-check';
      check.setAttribute('aria-hidden', 'true');
      check.appendChild(styles.createIcon('check', 12));
      const text = document.createElement('span');
      text.textContent = labelText;
      label.appendChild(input);
      label.appendChild(check);
      label.appendChild(text);
      return { label, input };
    }

    const ts = createOptionChip('保留时间戳', true);
    tsCheckbox = ts.input;
    const ai = createOptionChip('附带 AI 总结', true);
    aiCheckbox = ai.input;

    panelCtrl.optionsSlot.classList.remove('hidden');
    panelCtrl.optionsSlot.appendChild(ts.label);
    panelCtrl.optionsSlot.appendChild(ai.label);

    tsCheckbox.addEventListener('change', (e) => {
      state.includeTimestamps = Boolean(e.target.checked);
      syncOptionsDisplay();
    });
    aiCheckbox.addEventListener('change', (e) => {
      state.includeAiSummary = Boolean(e.target.checked);
    });
  }

  function createShadowUI() {
    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    syncThemeClass();

    const shadowRoot = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = styles.OVERLAY_CSS;
    shadowRoot.appendChild(style);

    triggerCtrl = uiLib.createTriggerButton({
      label: '导入 Notebook',
      title: '导入 Gemini Notebook',
      variant: 'default',
    });
    panelCtrl = uiLib.createNotebookPanel({
      brandName: 'Gemini Notebook',
      subtitle: getPageTitleFallback(),
      onSubmit: handleImport,
      onRefresh: async () => {
        await initContextData();
        await panelCtrl.loadNotebooks(true);
        schedulePositionPanel();
      },
      onToggle: async (isOpen) => {
        state.panelOpen = isOpen;
        triggerCtrl.setActive(isOpen);
        if (!isOpen) return;
        positioner?.update();
        await initContextData();
        if (!panelCtrl.state.notebooksLoaded && !panelCtrl.state.notebooksLoading) {
          await panelCtrl.loadNotebooks(false);
          schedulePositionPanel();
        }
      },
    });
    buildBilibiliOptionsSlot();

    triggerCtrl.el.popoverTargetElement = panelCtrl.el;
    triggerCtrl.el.popoverTargetAction = 'toggle';
    positioner = uiLib.createPanelPositioner(triggerCtrl.el, panelCtrl.el);

    shadowRoot.appendChild(triggerCtrl.el);
    shadowRoot.appendChild(panelCtrl.el);
  }

  function findMountTarget() {
    const selectors = [
      '#arc_toolbar_report .video-toolbar-left .video-toolbar-left-main',
      '#arc_toolbar_report .video-toolbar-left',
      '#arc_toolbar_report .video-toolbar-right',
      '.video-toolbar-container .video-toolbar-left',
      '.video-info-title',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function ensureMounted(allowFloating = false) {
    if (!location.pathname.startsWith('/video/')) {
      if (hostEl && hostEl.isConnected) hostEl.remove();
      return;
    }
    if (!hostEl) {
      createShadowUI();
    } else {
      syncThemeClass();
    }

    const target = findMountTarget();
    if (target) {
      hostEl.classList.remove('bili2nlm-floating');
      if (hostEl.parentElement !== target) {
        target.appendChild(hostEl);
      }
      syncThemeClass();
      return;
    }

    if (allowFloating && document.body) {
      hostEl.classList.add('bili2nlm-floating');
      if (!hostEl.isConnected) {
        document.body.appendChild(hostEl);
      }
      syncThemeClass();
    }
  }

  function scheduleMountCheck(allowFloating = false) {
    if (mountScheduled) return;
    mountScheduled = true;
    requestAnimationFrame(() => {
      mountScheduled = false;
      ensureMounted(allowFloating);
    });
  }

  function onUrlMaybeChanged() {
    const nowUrl = location.href;
    if (nowUrl === lastCheckedUrl) return;
    const prevKey = parseVideoKey(lastCheckedUrl);
    const nextKey = parseVideoKey(nowUrl);
    lastCheckedUrl = nowUrl;
    state.currentUrl = nowUrl;

    if (prevKey !== nextKey) {
      state.videoInfo = null;
      state.defaultSourceTitle = '';
      state.pendingFallback = null;
      triggerCtrl?.resetProgress(false);
      panelCtrl?.clearStatus();
      panelCtrl?.setNewTitleDefault('');
      syncSubtitleDisplay();
      if (state.panelOpen) {
        initContextData();
      }
    }
    scheduleMountCheck(false);
  }

  function startObservers() {
    window.addEventListener('popstate', onUrlMaybeChanged);
    window.addEventListener('hashchange', onUrlMaybeChanged);
    const observer = new MutationObserver(() => {
      onUrlMaybeChanged();
      if (location.pathname.startsWith('/video/') && (!hostEl || !hostEl.isConnected)) {
        scheduleMountCheck(false);
      }
    });
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true });
    }
    setInterval(onUrlMaybeChanged, 600);

    const themeObserver = new MutationObserver(() => syncThemeClass());
    const attrFilter = ['class', 'style', 'data-darkreader-scheme', 'lab-style'];
    if (document.documentElement) {
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: attrFilter });
    }
    if (document.body) {
      themeObserver.observe(document.body, { attributes: true, attributeFilter: attrFilter });
    }
    window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener('change', syncThemeClass);

    ext?.storage?.onChanged?.addListener((changes, areaName) => {
      if (areaName && areaName !== 'local') return;
      const next = changes?.bili2nlm_settings?.newValue;
      if (!next || typeof next !== 'object') return;
      state.compactTrigger = Boolean(next.compactTrigger);
      triggerCtrl?.setCompact(state.compactTrigger);
    });
  }

  ensureMounted(false);
  sendBgMessage({ action: 'GET_SETTINGS' })
    .then((res) => {
      if (!res?.ok || !res.settings) return;
      state.compactTrigger = Boolean(res.settings.compactTrigger);
      triggerCtrl?.setCompact(state.compactTrigger);
      panelCtrl?.applySettings(res);
    })
    .catch(() => {});
  setTimeout(() => {
    ensureMounted(true);
    syncThemeClass();
  }, 5000);
  startObservers();
})();

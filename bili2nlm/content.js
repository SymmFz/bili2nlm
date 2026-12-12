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
  let tsCheckbox = null;
  let formatHint = null;
  let aiCheckbox = null;
  let mountScheduled = false;
  let positionScheduled = false;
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

  function positionPanel() {
    if (!panelCtrl || !triggerCtrl || !state.panelOpen) return;
    const rect = triggerCtrl.el.getBoundingClientRect();
    const prevMaxHeight = panelCtrl.el.style.maxHeight;
    panelCtrl.el.style.maxHeight = 'none';
    const panelWidth = panelCtrl.el.offsetWidth || 376;
    const panelHeight = Math.max(panelCtrl.el.scrollHeight || 0, panelCtrl.el.offsetHeight || 0, 320);
    panelCtrl.el.style.maxHeight = prevMaxHeight;

    const pos = styles.computePanelPosition({
      triggerRect: rect,
      panelWidth,
      panelHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });

    panelCtrl.el.style.left = `${pos.left}px`;
    panelCtrl.el.style.top = `${pos.top}px`;
    panelCtrl.el.style.bottom = 'auto';
    panelCtrl.el.style.maxHeight = `${pos.maxHeight}px`;
  }

  function schedulePositionPanel() {
    if (!state.panelOpen || positionScheduled) return;
    positionScheduled = true;
    requestAnimationFrame(() => {
      positionScheduled = false;
      positionPanel();
    });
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
    if (formatHint) {
      formatHint.textContent = state.includeTimestamps ? '[MM:SS] / [HH:MM:SS]' : '纯段落无时间戳';
    }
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

    const aiTag = state.lastUsedAiSummary ? '含官方 AI 总结 · ' : '';
    const stateHint =
      uploadRes.apiMode === 'official' && uploadRes.sourceState === 'PROCESSING'
        ? '已提交，正在后台索引 · '
        : '';
    panelCtrl.setSuccess(
      `导入成功！（${stateHint}${aiTag}来源：${uploadRes.sourceTitle}）`,
      uploadRes.notebookUrl || ''
    );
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
      panelCtrl.setError('请先选择一个目标笔记本，或切换至「新建笔记本」。', 'VALIDATION');
      return;
    }

    const isOfficial = panelCtrl.state.apiMode === 'official';
    panelCtrl.setBusy(
      true,
      isOfficial
        ? '正在下载 B 站低码率音频并上传至官方 API（请稍候）...'
        : '正在下载 B 站低码率音频并上传至 Gemini Notebook（请稍候）...'
    );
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

    const sizeMb = audioRes.byteLength ? `${(audioRes.byteLength / 1024 / 1024).toFixed(1)} MB` : '';
    const progressHint =
      audioRes.apiMode === 'official' && audioRes.sourceState === 'ACTIVE'
        ? '已完成转写并入库'
        : 'Gemini Notebook 正在后台自动转写';
    panelCtrl.setSuccess(
      `音频已上传${sizeMb ? `（${sizeMb}）` : ''}！${progressHint}（来源：${audioRes.sourceTitle}）`,
      audioRes.notebookUrl || ''
    );
    triggerCtrl.completeProgress();
    schedulePositionPanel();
  }

  async function handleImport() {
    const submitParams = panelCtrl.getSubmitParams();
    if (submitParams.mode === 'existing' && !submitParams.notebookId) {
      panelCtrl.setError('请先选择一个目标笔记本，或切换至「新建笔记本」。', 'VALIDATION');
      return;
    }

    state.pendingFallback = null;
    state.lastUsedAiSummary = false;
    panelCtrl.setBusy(true, '正在提取 B 站字幕与 AI 总结...');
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
        ? '未检测到可用文字字幕（请先登录 B 站解锁字幕，或使用下方免费兜底方案）。'
        : '未检测到文字字幕（该视频无 CC/AI 字幕，可使用下方免费兜底方案）。';
      panelCtrl.setWarn(warnMsg, [
        {
          label: '上传视频音频由 Gemini Notebook 自动转写（免费）',
          onClick: handleAudioFallbackImport,
        },
        {
          label: extractRes.aiSummaryAvailable
            ? '仅导入视频信息与官方 AI 总结'
            : '仅导入视频标题、UP主、简介与分P目录',
          onClick: handleFallbackImport,
        },
      ]);
      schedulePositionPanel();
      return;
    }

    await uploadContent(extractRes.sourceTitle, extractRes.content, submitParams);
  }

  function buildBilibiliOptionsSlot() {
    const optionsRow = document.createElement('div');
    optionsRow.className = 'options-row';
    const tsLabel = document.createElement('label');
    tsLabel.className = 'checkbox-label';
    tsCheckbox = document.createElement('input');
    tsCheckbox.type = 'checkbox';
    tsCheckbox.checked = true;
    const tsSpan = document.createElement('span');
    tsSpan.textContent = '保留时间戳';
    tsLabel.appendChild(tsCheckbox);
    tsLabel.appendChild(tsSpan);
    formatHint = document.createElement('span');
    formatHint.className = 'hint-text';
    formatHint.textContent = '[MM:SS] / [HH:MM:SS]';
    optionsRow.appendChild(tsLabel);
    optionsRow.appendChild(formatHint);

    const aiRow = document.createElement('div');
    aiRow.className = 'options-row';
    const aiLabel = document.createElement('label');
    aiLabel.className = 'checkbox-label';
    aiCheckbox = document.createElement('input');
    aiCheckbox.type = 'checkbox';
    aiCheckbox.checked = true;
    const aiSpan = document.createElement('span');
    aiSpan.textContent = '附带 B 站官方 AI 总结';
    aiLabel.appendChild(aiCheckbox);
    aiLabel.appendChild(aiSpan);
    const aiHint = document.createElement('span');
    aiHint.className = 'hint-text';
    aiHint.textContent = '摘要 + 分段大纲';
    aiRow.appendChild(aiLabel);
    aiRow.appendChild(aiHint);

    panelCtrl.optionsSlot.classList.remove('hidden');
    panelCtrl.optionsSlot.appendChild(optionsRow);
    panelCtrl.optionsSlot.appendChild(aiRow);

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

    triggerCtrl = uiLib.createTriggerButton({ label: '导入 Gemini Notebook', variant: 'default' });
    panelCtrl = uiLib.createNotebookPanel({
      brandName: 'Gemini Notebook Clipper',
      subtitle: getPageTitleFallback(),
      onSubmit: handleImport,
      onRefresh: async () => {
        await initContextData();
        await panelCtrl.loadNotebooks(true);
        schedulePositionPanel();
      },
      onClose: () => {
        state.panelOpen = false;
        triggerCtrl.setActive(false);
      },
    });
    buildBilibiliOptionsSlot();

    shadowRoot.appendChild(triggerCtrl.el);
    shadowRoot.appendChild(panelCtrl.el);

    triggerCtrl.el.addEventListener('click', async (e) => {
      e.stopPropagation();
      state.panelOpen = !state.panelOpen;
      triggerCtrl.setActive(state.panelOpen);
      panelCtrl.setOpen(state.panelOpen);
      if (state.panelOpen) {
        positionPanel();
        await initContextData();
        if (!panelCtrl.state.notebooksLoaded && !panelCtrl.state.notebooksLoading) {
          await panelCtrl.loadNotebooks(false);
          schedulePositionPanel();
        }
      }
    });

    document.addEventListener('click', (e) => {
      if (!state.panelOpen) return;
      if (!e.composedPath().includes(hostEl)) {
        state.panelOpen = false;
        triggerCtrl.setActive(false);
        panelCtrl.setOpen(false);
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.panelOpen) {
        state.panelOpen = false;
        triggerCtrl.setActive(false);
        panelCtrl.setOpen(false);
      }
    });
    window.addEventListener('resize', schedulePositionPanel);
    window.addEventListener('scroll', schedulePositionPanel, { passive: true });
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

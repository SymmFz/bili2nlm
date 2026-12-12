/**
 * YouTube 视频页注入与交互脚本（Content Script）
 * 依赖 ui/overlay-styles.js 与 ui/clipper-ui.js
 * - 在视频操作栏（点赞/分享旁）注入「导入 Gemini Notebook」按钮与轻量选本浮层
 * - 兼容 YouTube SPA 切视频与紧凑图标模式
 */
(() => {
  if (window.__GNC_YOUTUBE_INITIALIZED__) return;
  window.__GNC_YOUTUBE_INITIALIZED__ = true;

  const ext = globalThis.browser ?? globalThis.chrome;
  const styles = globalThis.__GNC_OVERLAY_STYLES__;
  const uiLib = globalThis.__GNC_CLIPPER_UI__;
  const HOST_ID = 'gnc-youtube-host';

  let hostEl = null;
  let triggerCtrl = null;
  let panelCtrl = null;
  let panelOpen = false;
  let compactTrigger = false;
  let mountScheduled = false;
  let positionScheduled = false;
  let lastVideoId = '';
  let lastUrl = location.href;

  function getYouTubeVideoId(urlStr = location.href) {
    try {
      const u = new URL(urlStr);
      if (u.pathname === '/watch') {
        const v = u.searchParams.get('v') || '';
        return /^[A-Za-z0-9_-]{6,20}$/.test(v) ? v : '';
      }
      const m = u.pathname.match(/^\/(?:shorts|live)\/([A-Za-z0-9_-]{6,20})(?:\/|$)/);
      return m ? m[1] : '';
    } catch {
      return '';
    }
  }

  function getYouTubeTitle() {
    const selectors = [
      'ytd-watch-metadata h1 yt-formatted-string',
      'h1.ytd-watch-metadata',
      '#title h1 yt-formatted-string',
    ];
    for (const sel of selectors) {
      const text = document.querySelector(sel)?.textContent?.trim();
      if (text) return text;
    }
    return document.title.replace(/\s*-\s*YouTube$/, '').trim() || 'YouTube 视频';
  }

  function syncThemeClass() {
    if (!hostEl) return;
    hostEl.classList.toggle('bili2nlm-dark', styles.detectDarkMode(['ytd-app', '#masthead-container']));
  }

  function positionPanel() {
    if (!panelCtrl || !triggerCtrl || !panelOpen) return;
    const rect = triggerCtrl.el.getBoundingClientRect();
    const prevMaxHeight = panelCtrl.el.style.maxHeight;
    panelCtrl.el.style.maxHeight = 'none';
    const panelWidth = panelCtrl.el.offsetWidth || 376;
    const panelHeight = Math.max(panelCtrl.el.scrollHeight || 0, panelCtrl.el.offsetHeight || 0, 300);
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
    if (!panelOpen || positionScheduled) return;
    positionScheduled = true;
    requestAnimationFrame(() => {
      positionScheduled = false;
      positionPanel();
    });
  }

  async function initContextData() {
    const settingsRes = await ext.runtime.sendMessage({ action: 'GET_SETTINGS' });
    if (settingsRes?.ok && settingsRes.settings) {
      panelCtrl.applySettings(settingsRes);
      compactTrigger = Boolean(settingsRes.settings.compactTrigger);
      triggerCtrl.setCompact(compactTrigger);
    }
    const title = getYouTubeTitle();
    panelCtrl.setSubtitle(title);
    if (!panelCtrl.state.newNotebookTitle) {
      panelCtrl.setNewTitleDefault(title);
    }
    schedulePositionPanel();
  }

  async function handleImport(submitParams) {
    const videoId = getYouTubeVideoId(location.href);
    if (!videoId) return;
    if (submitParams.mode === 'existing' && !submitParams.notebookId) {
      panelCtrl.setError('请先选择一个目标笔记本，或切换至「新建笔记本」。', 'VALIDATION');
      return;
    }

    const title = getYouTubeTitle();
    const cleanUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const isOfficial = panelCtrl.state.apiMode === 'official';
    panelCtrl.setBusy(
      true,
      isOfficial ? '正在通过官方 API 导入 YouTube 视频...' : '正在导入 YouTube 视频到 Gemini Notebook...'
    );
    triggerCtrl.startProgress(20, 90, { factor: 0.08, intervalMs: 240 });
    schedulePositionPanel();

    let res;
    try {
      res = await ext.runtime.sendMessage({
        action: 'IMPORT_URL',
        url: cleanUrl,
        title,
        mode: submitParams.mode,
        notebookId: submitParams.notebookId,
        notebookTitle: submitParams.notebookTitle,
        newNotebookTitle: submitParams.newNotebookTitle || title,
      });
    } catch (err) {
      res = {
        ok: false,
        errorCode: 'BG_DISCONNECTED',
        errorMessage: `与扩展后台通信中断（${err?.message || '连接已断开'}），请点击重试。`,
      };
    }

    if (!res?.ok) {
      panelCtrl.setError(
        res?.errorMessage || '导入 YouTube 视频失败',
        res?.errorCode || 'RPC_ERROR',
        () => handleImport(panelCtrl.getSubmitParams())
      );
      triggerCtrl.resetProgress(true);
      schedulePositionPanel();
      return;
    }

    if (res.createdNotebook) {
      panelCtrl.addCreatedNotebook(res.createdNotebook);
    }
    const stateHint =
      res.apiMode === 'official' && res.sourceState === 'PROCESSING'
        ? '已提交，正在后台索引 · '
        : '';
    panelCtrl.setSuccess(
      `导入成功！（${stateHint}来源：${res.sourceTitle || title}）`,
      res.notebookUrl || ''
    );
    triggerCtrl.completeProgress();
    schedulePositionPanel();
  }

  function createShadowUI() {
    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    syncThemeClass();

    const shadowRoot = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = styles.OVERLAY_CSS;
    shadowRoot.appendChild(style);

    triggerCtrl = uiLib.createTriggerButton({ label: '导入 Gemini Notebook', variant: 'youtube' });
    panelCtrl = uiLib.createNotebookPanel({
      brandName: 'Gemini Notebook Clipper',
      subtitle: getYouTubeTitle(),
      onSubmit: handleImport,
      onRefresh: async () => {
        await initContextData();
        await panelCtrl.loadNotebooks(true);
        schedulePositionPanel();
      },
      onClose: () => {
        panelOpen = false;
        triggerCtrl.setActive(false);
      },
    });

    shadowRoot.appendChild(triggerCtrl.el);
    shadowRoot.appendChild(panelCtrl.el);

    triggerCtrl.el.addEventListener('click', async (e) => {
      e.stopPropagation();
      panelOpen = !panelOpen;
      triggerCtrl.setActive(panelOpen);
      panelCtrl.setOpen(panelOpen);
      if (panelOpen) {
        positionPanel();
        await initContextData();
        if (!panelCtrl.state.notebooksLoaded && !panelCtrl.state.notebooksLoading) {
          await panelCtrl.loadNotebooks(false);
          schedulePositionPanel();
        }
      }
    });

    document.addEventListener('click', (e) => {
      if (!panelOpen) return;
      if (!e.composedPath().includes(hostEl)) {
        panelOpen = false;
        triggerCtrl.setActive(false);
        panelCtrl.setOpen(false);
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && panelOpen) {
        panelOpen = false;
        triggerCtrl.setActive(false);
        panelCtrl.setOpen(false);
      }
    });
    window.addEventListener('resize', schedulePositionPanel);
    window.addEventListener('scroll', schedulePositionPanel, { passive: true });
  }

  function findMountTarget() {
    const selectors = [
      'ytd-watch-metadata #actions #top-level-buttons-computed',
      '#above-the-fold #actions #top-level-buttons-computed',
      'ytd-watch-metadata #actions ytd-menu-renderer',
      '#above-the-fold #actions',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) return el;
    }
    return null;
  }

  function ensureMounted(allowFloating = false) {
    const videoId = getYouTubeVideoId(location.href);
    if (!videoId) {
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
    const nextVideoId = getYouTubeVideoId(nowUrl);
    if (nowUrl === lastUrl && nextVideoId === lastVideoId) return;
    lastUrl = nowUrl;

    if (nextVideoId !== lastVideoId) {
      lastVideoId = nextVideoId;
      triggerCtrl?.resetProgress(false);
      panelCtrl?.clearStatus();
      if (nextVideoId) {
        const title = getYouTubeTitle();
        panelCtrl?.setSubtitle(title);
        panelCtrl?.setNewTitleDefault(title);
        if (panelOpen) {
          initContextData();
        }
      }
    }
    scheduleMountCheck(false);
  }

  lastVideoId = getYouTubeVideoId(location.href);
  ensureMounted(false);
  ext.runtime
    .sendMessage({ action: 'GET_SETTINGS' })
    .then((res) => {
      if (!res?.ok || !res.settings) return;
      compactTrigger = Boolean(res.settings.compactTrigger);
      triggerCtrl?.setCompact(compactTrigger);
      panelCtrl?.applySettings(res);
    })
    .catch(() => {});

  setTimeout(() => {
    ensureMounted(true);
    syncThemeClass();
  }, 5000);

  window.addEventListener('yt-navigate-finish', () => setTimeout(onUrlMaybeChanged, 120));
  window.addEventListener('popstate', onUrlMaybeChanged);
  setInterval(onUrlMaybeChanged, 800);

  const observer = new MutationObserver(() => {
    if (getYouTubeVideoId(location.href) && (!hostEl || !hostEl.isConnected)) {
      scheduleMountCheck(false);
    }
  });
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  const themeObserver = new MutationObserver(() => syncThemeClass());
  if (document.documentElement) {
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['dark', 'class', 'style', 'data-darkreader-scheme'],
    });
  }
  window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener('change', syncThemeClass);

  ext?.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName && areaName !== 'local') return;
    const next = changes?.bili2nlm_settings?.newValue;
    if (!next || typeof next !== 'object') return;
    compactTrigger = Boolean(next.compactTrigger);
    triggerCtrl?.setCompact(compactTrigger);
  });
})();

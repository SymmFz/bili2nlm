/**
 * Bili2NLM 页面注入与交互脚本（Content Script）
 * - 使用 Shadow DOM 隔离样式，在 B 站播放页工具栏注入「导入 NotebookLM」按钮与轻量面板
 * - 监听 B 站 SPA 路由与分 P 变化，实时同步上下文
 */

(() => {
  if (window.__BILI2NLM_INITIALIZED__) return;
  window.__BILI2NLM_INITIALIZED__ = true;

  const ext = globalThis.browser ?? globalThis.chrome;
  const HOST_ID = 'bili2nlm-host';

  const state = {
    currentUrl: location.href,
    panelOpen: false,
    notebooksLoaded: false,
    notebooksLoading: false,
    notebooks: [],
    selectedNotebookId: '',
    searchFilter: '',
    mode: 'existing', // 'existing' | 'new'
    apiMode: 'legacy', // 'legacy' | 'official'
    gcpProjectId: '',
    includeTimestamps: true,
    includeAiSummary: true,
    compactTrigger: false,
    lastUsedAiSummary: false,
    accountIndex: 0,
    accountEmail: null,
    notebookHomeUrl: 'https://notebook.google.com/',
    videoInfo: null,
    defaultSourceTitle: '',
    newNotebookTitle: '',
    statusPhase: 'idle', // 'idle' | 'extracting' | 'no_subtitle' | 'connecting' | 'success' | 'error'
    statusMessage: '',
    errorCode: '',
    needBiliLogin: false,
    pendingFallback: null, // { sourceTitle, fallbackContent }
    resultNotebookUrl: '',
    permissionMissing: false,
    progress: 0,
    progressMode: 'idle', // 'idle' | 'progress' | 'success' | 'error'
  };

  let hostEl = null;
  let shadowRoot = null;
  let ui = null;
  let mountScheduled = false;
  let positionScheduled = false;
  let lastCheckedUrl = location.href;
  let progressTickTimer = null;
  let progressResetTimer = null;

  function sendBgMessage(payload) {
    return ext.runtime.sendMessage(payload);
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

  function createSvgIcon(size = 16) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');

    const rect = document.createElementNS(ns, 'rect');
    rect.setAttribute('x', '4');
    rect.setAttribute('y', '3');
    rect.setAttribute('width', '16');
    rect.setAttribute('height', '18');
    rect.setAttribute('rx', '3');
    rect.setAttribute('stroke', 'currentColor');
    rect.setAttribute('stroke-width', '2');

    const line1 = document.createElementNS(ns, 'path');
    line1.setAttribute('d', 'M8 8h8M8 12h8M8 16h5');
    line1.setAttribute('stroke', 'currentColor');
    line1.setAttribute('stroke-width', '2');
    line1.setAttribute('stroke-linecap', 'round');

    svg.appendChild(rect);
    svg.appendChild(line1);
    return svg;
  }

  function parseRgbColor(colorStr) {
    if (!colorStr || typeof colorStr !== 'string') return null;
    const match = colorStr.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!match) return null;
    const alpha = match[4] === undefined ? 1 : Number(match[4]);
    if (!Number.isFinite(alpha) || alpha <= 0.1) return null;
    return {
      r: Number(match[1]),
      g: Number(match[2]),
      b: Number(match[3]),
    };
  }

  function detectDarkMode() {
    const htmlEl = document.documentElement;
    const bodyEl = document.body;

    if (
      htmlEl?.getAttribute('data-darkreader-scheme') === 'dark' ||
      htmlEl?.classList.contains('dark') ||
      htmlEl?.classList.contains('theme-dark') ||
      bodyEl?.classList.contains('dark') ||
      bodyEl?.classList.contains('integrated-dark') ||
      document.cookie.includes('theme_style=dark')
    ) {
      return true;
    }

    const candidates = [
      document.querySelector('#arc_toolbar_report'),
      document.querySelector('#app'),
      bodyEl,
      htmlEl,
    ].filter(Boolean);

    for (const el of candidates) {
      const bg = parseRgbColor(getComputedStyle(el).backgroundColor);
      if (bg) {
        const luminance = 0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b;
        return luminance < 120;
      }
    }

    return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)')?.matches);
  }

  function syncThemeClass() {
    if (!hostEl) return;
    hostEl.classList.toggle('bili2nlm-dark', detectDarkMode());
  }

  function buildStyles() {
    const style = document.createElement('style');
    style.textContent = `
      :host {
        color-scheme: light;
        --b2n-btn-bg: var(--graph_bg_thin, rgba(0, 0, 0, 0.04));
        --b2n-btn-bg-hover: rgba(251, 114, 153, 0.1);
        --b2n-btn-border: var(--line_regular, rgba(0, 0, 0, 0.1));
        --b2n-btn-text: var(--text1, #18191c);
        --b2n-btn-hover-text: var(--brand_pink, #fb7299);
        --b2n-btn-hover-border: rgba(251, 114, 153, 0.55);
        --b2n-btn-active-border: #4285f4;
        --b2n-btn-active-text: #1a73e8;
        --b2n-accent: var(--brand_pink, #fb7299);

        --b2n-surface: #ffffff;
        --b2n-surface-muted: #f6f7f8;
        --b2n-surface-subtle: #f8f9fa;
        --b2n-border: #e3e5e7;
        --b2n-border-soft: #f1f2f3;
        --b2n-input-bg: #ffffff;
        --b2n-input-border: #d9dce0;
        --b2n-text: #18191c;
        --b2n-text-secondary: #4e5359;
        --b2n-text-muted: #61666d;
        --b2n-text-hint: #797f87;
        --b2n-shadow: 0 14px 36px rgba(15, 23, 42, 0.18);

        --b2n-badge-bg: #e8f0fe;
        --b2n-badge-text: #1a73e8;
        --b2n-sec-btn-bg: #eef4ff;
        --b2n-sec-btn-bg-hover: #e1ecff;
        --b2n-sec-btn-border: #4285f4;
        --b2n-sec-btn-text: #1a73e8;

        --b2n-info-bg: #eef4ff;
        --b2n-info-border: #c6dafc;
        --b2n-info-text: #1967d2;
        --b2n-success-bg: #e6f4ea;
        --b2n-success-border: #b7dfc1;
        --b2n-success-text: #137333;
        --b2n-warn-bg: #fef7e0;
        --b2n-warn-border: #f7dc8d;
        --b2n-warn-text: #8a5300;
        --b2n-error-bg: #fce8e6;
        --b2n-error-border: #f4c7c3;
        --b2n-error-text: #b3261e;

        --b2n-prog-fill-start: rgba(52, 168, 83, 0.18);
        --b2n-prog-fill-end: rgba(30, 142, 62, 0.36);
        --b2n-prog-border: rgba(30, 142, 62, 0.58);
        --b2n-prog-text: #137333;
        --b2n-prog-ring: #1e8e3e;
        --b2n-prog-ring-track: rgba(30, 142, 62, 0.18);
        --b2n-prog-err: #d93025;
        --b2n-prog-err-fill: rgba(217, 48, 37, 0.18);

        display: inline-flex;
        align-items: center;
        vertical-align: middle;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
        color: var(--b2n-text);
        line-height: 1.4;
      }
      :host(.bili2nlm-dark) {
        color-scheme: dark;
        --b2n-btn-bg: rgba(255, 255, 255, 0.08);
        --b2n-btn-bg-hover: rgba(251, 114, 153, 0.16);
        --b2n-btn-border: rgba(255, 255, 255, 0.14);
        --b2n-btn-text: #e7e9ec;
        --b2n-btn-hover-text: #ff8fb1;
        --b2n-btn-hover-border: rgba(255, 143, 177, 0.55);
        --b2n-btn-active-border: #6ba5ff;
        --b2n-btn-active-text: #8ab4f8;
        --b2n-accent: #ff8fb1;

        --b2n-surface: #1c1e22;
        --b2n-surface-muted: #262930;
        --b2n-surface-subtle: #23262d;
        --b2n-border: rgba(255, 255, 255, 0.12);
        --b2n-border-soft: rgba(255, 255, 255, 0.08);
        --b2n-input-bg: #262930;
        --b2n-input-border: rgba(255, 255, 255, 0.16);
        --b2n-text: #e7e9ec;
        --b2n-text-secondary: #c4c9d1;
        --b2n-text-muted: #9ea4ad;
        --b2n-text-hint: #878d96;
        --b2n-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);

        --b2n-badge-bg: rgba(138, 180, 248, 0.16);
        --b2n-badge-text: #8ab4f8;
        --b2n-sec-btn-bg: rgba(138, 180, 248, 0.14);
        --b2n-sec-btn-bg-hover: rgba(138, 180, 248, 0.22);
        --b2n-sec-btn-border: rgba(138, 180, 248, 0.55);
        --b2n-sec-btn-text: #8ab4f8;

        --b2n-info-bg: rgba(138, 180, 248, 0.14);
        --b2n-info-border: rgba(138, 180, 248, 0.32);
        --b2n-info-text: #9bc1ff;
        --b2n-success-bg: rgba(129, 201, 149, 0.14);
        --b2n-success-border: rgba(129, 201, 149, 0.34);
        --b2n-success-text: #81c995;
        --b2n-warn-bg: rgba(253, 214, 99, 0.14);
        --b2n-warn-border: rgba(253, 214, 99, 0.34);
        --b2n-warn-text: #fdd663;
        --b2n-error-bg: rgba(242, 139, 130, 0.14);
        --b2n-error-border: rgba(242, 139, 130, 0.34);
        --b2n-error-text: #f28b82;

        --b2n-prog-fill-start: rgba(129, 201, 149, 0.16);
        --b2n-prog-fill-end: rgba(76, 175, 80, 0.38);
        --b2n-prog-border: rgba(129, 201, 149, 0.58);
        --b2n-prog-text: #81c995;
        --b2n-prog-ring: #81c995;
        --b2n-prog-ring-track: rgba(129, 201, 149, 0.22);
        --b2n-prog-err: #f28b82;
        --b2n-prog-err-fill: rgba(242, 139, 130, 0.20);
      }
      :host(.bili2nlm-floating) {
        position: fixed;
        right: 20px;
        bottom: 24px;
        z-index: 99998;
      }
      *, *::before, *::after {
        box-sizing: border-box;
      }
      .trigger-btn {
        position: relative;
        overflow: hidden;
        isolation: isolate;
        --b2n-progress: 0;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 30px;
        padding: 0 11px;
        border: 1px solid var(--b2n-btn-border);
        border-radius: 6px;
        background: var(--b2n-btn-bg);
        color: var(--b2n-btn-text);
        font-size: 13px;
        font-weight: 500;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
        margin-left: 8px;
      }
      :host(.bili2nlm-floating) .trigger-btn {
        margin-left: 0;
        height: 38px;
        padding: 0 14px;
        border-radius: 999px;
        background: var(--b2n-surface);
        box-shadow: var(--b2n-shadow);
      }
      .trigger-btn:hover {
        border-color: var(--b2n-btn-hover-border);
        color: var(--b2n-btn-hover-text);
        background: var(--b2n-btn-bg-hover);
      }
      .trigger-btn.active {
        border-color: var(--b2n-btn-active-border);
        color: var(--b2n-btn-active-text);
      }
      .trigger-btn.is-progress,
      .trigger-btn.is-done {
        border-color: var(--b2n-prog-border);
        color: var(--b2n-prog-text);
      }
      .trigger-btn.is-error {
        border-color: var(--b2n-prog-err);
        color: var(--b2n-prog-err);
      }
      .trigger-btn.compact {
        overflow: visible;
        width: 30px;
        height: 30px;
        padding: 0;
        gap: 0;
        justify-content: center;
        border-radius: 50%;
      }
      :host(.bili2nlm-floating) .trigger-btn.compact {
        width: 40px;
        height: 40px;
        padding: 0;
        border-radius: 50%;
      }
      .trigger-btn.compact.is-progress,
      .trigger-btn.compact.is-done,
      .trigger-btn.compact.is-error {
        border-color: transparent;
      }
      .trigger-btn.compact .trigger-label,
      .trigger-btn.compact .trigger-progress-fill {
        display: none;
      }
      .trigger-progress-fill {
        position: absolute;
        inset: 0;
        z-index: 0;
        pointer-events: none;
        background: linear-gradient(90deg, var(--b2n-prog-fill-start), var(--b2n-prog-fill-end));
        transform-origin: left center;
        transform: scaleX(calc(var(--b2n-progress, 0) / 100));
        opacity: 0;
        transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.32s ease;
      }
      .trigger-btn.is-progress .trigger-progress-fill,
      .trigger-btn.is-done .trigger-progress-fill {
        opacity: 1;
      }
      .trigger-btn.is-error .trigger-progress-fill {
        opacity: 1;
        background: var(--b2n-prog-err-fill);
      }
      .trigger-progress-ring {
        display: none;
        position: absolute;
        inset: -1px;
        width: calc(100% + 2px);
        height: calc(100% + 2px);
        pointer-events: none;
        transform: rotate(-90deg);
        opacity: 0;
        transition: opacity 0.28s ease;
      }
      .trigger-btn.compact.is-progress .trigger-progress-ring,
      .trigger-btn.compact.is-done .trigger-progress-ring,
      .trigger-btn.compact.is-error .trigger-progress-ring {
        display: block;
        opacity: 1;
      }
      .ring-track {
        fill: none;
        stroke: var(--b2n-prog-ring-track);
        stroke-width: 2.6;
      }
      .ring-arc {
        fill: none;
        stroke: var(--b2n-prog-ring);
        stroke-width: 2.6;
        stroke-linecap: round;
        stroke-dasharray: 97.389;
        stroke-dashoffset: calc(97.389 * (1 - var(--b2n-progress, 0) / 100));
        transition: stroke-dashoffset 0.28s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.2s ease;
      }
      .trigger-btn.is-error .ring-arc {
        stroke: var(--b2n-prog-err);
      }
      .trigger-icon,
      .trigger-label {
        position: relative;
        z-index: 1;
      }
      .trigger-icon {
        display: inline-flex;
        color: var(--b2n-accent);
      }
      .panel {
        position: fixed;
        z-index: 2147483640;
        width: 376px;
        max-width: calc(100vw - 24px);
        max-height: calc(100vh - 24px);
        overflow-y: auto;
        overscroll-behavior: contain;
        background: var(--b2n-surface);
        border: 1px solid var(--b2n-border);
        border-radius: 12px;
        box-shadow: var(--b2n-shadow);
        padding: 14px;
        display: none;
        flex-direction: column;
        gap: 11px;
        color: var(--b2n-text);
        font-size: 13px;
      }
      .panel.open {
        display: flex;
      }
      .panel-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
        border-bottom: 1px solid var(--b2n-border-soft);
        padding-bottom: 9px;
      }
      .panel-title-wrap {
        min-width: 0;
        flex: 1;
      }
      .panel-brand {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: 14px;
        font-weight: 600;
        color: var(--b2n-text);
      }
      .account-badge {
        font-size: 11px;
        font-weight: 500;
        color: var(--b2n-badge-text);
        background: var(--b2n-badge-bg);
        padding: 1px 6px;
        border-radius: 999px;
      }
      .video-subtitle {
        margin-top: 3px;
        font-size: 12px;
        color: var(--b2n-text-muted);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .header-actions {
        display: flex;
        align-items: center;
        gap: 4px;
      }
      .icon-btn {
        border: none;
        background: transparent;
        color: var(--b2n-text-muted);
        width: 26px;
        height: 26px;
        border-radius: 6px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 14px;
      }
      .icon-btn:hover {
        background: var(--b2n-surface-muted);
        color: var(--b2n-text);
      }
      .tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 6px;
        background: var(--b2n-surface-muted);
        padding: 3px;
        border-radius: 8px;
      }
      .tab-btn {
        border: none;
        background: transparent;
        padding: 6px 8px;
        border-radius: 6px;
        font-size: 12px;
        font-weight: 500;
        color: var(--b2n-text-muted);
        cursor: pointer;
      }
      .tab-btn.active {
        background: var(--b2n-surface);
        color: var(--b2n-text);
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12);
      }
      .section {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .field-label {
        font-size: 12px;
        font-weight: 500;
        color: var(--b2n-text-secondary);
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .input, .select {
        width: 100%;
        height: 34px;
        padding: 0 10px;
        border: 1px solid var(--b2n-input-border);
        border-radius: 7px;
        font-size: 13px;
        color: var(--b2n-text);
        background: var(--b2n-input-bg);
        outline: none;
      }
      .input::placeholder {
        color: var(--b2n-text-hint);
      }
      .input:focus, .select:focus {
        border-color: #4285f4;
        box-shadow: 0 0 0 2px rgba(66, 133, 244, 0.18);
      }
      .options-group {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .options-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 6px 8px;
        background: var(--b2n-surface-subtle);
        border: 1px solid var(--b2n-border-soft);
        border-radius: 7px;
        font-size: 12px;
      }
      .checkbox-label {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        cursor: pointer;
        user-select: none;
        color: var(--b2n-text);
      }
      .checkbox-label input[type="checkbox"] {
        accent-color: #fb7299;
        cursor: pointer;
      }
      .hint-text {
        font-size: 11px;
        color: var(--b2n-text-hint);
      }
      .primary-btn {
        width: 100%;
        height: 36px;
        border: none;
        border-radius: 8px;
        background: linear-gradient(135deg, #fb7299, #4285f4);
        color: #ffffff;
        font-size: 13px;
        font-weight: 600;
        cursor: pointer;
        transition: opacity 0.15s ease;
      }
      .primary-btn:hover:not(:disabled) {
        opacity: 0.92;
      }
      .primary-btn:disabled {
        opacity: 0.55;
        cursor: not-allowed;
      }
      .secondary-btn {
        width: 100%;
        min-height: 34px;
        padding: 6px 10px;
        border: 1px solid var(--b2n-sec-btn-border);
        border-radius: 7px;
        background: var(--b2n-sec-btn-bg);
        color: var(--b2n-sec-btn-text);
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
      }
      .secondary-btn:hover:not(:disabled) {
        background: var(--b2n-sec-btn-bg-hover);
      }
      .secondary-btn:disabled {
        opacity: 0.55;
        cursor: not-allowed;
      }
      .status-box {
        border-radius: 8px;
        padding: 9px 10px;
        font-size: 12px;
        display: none;
        flex-direction: column;
        gap: 7px;
      }
      .status-box.visible {
        display: flex;
      }
      .status-box.info {
        background: var(--b2n-info-bg);
        border: 1px solid var(--b2n-info-border);
        color: var(--b2n-info-text);
      }
      .status-box.success {
        background: var(--b2n-success-bg);
        border: 1px solid var(--b2n-success-border);
        color: var(--b2n-success-text);
      }
      .status-box.warn {
        background: var(--b2n-warn-bg);
        border: 1px solid var(--b2n-warn-border);
        color: var(--b2n-warn-text);
      }
      .status-box.error {
        background: var(--b2n-error-bg);
        border: 1px solid var(--b2n-error-border);
        color: var(--b2n-error-text);
      }
      .status-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        align-items: center;
      }
      .action-link {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 10px;
        border-radius: 6px;
        background: #137333;
        color: #ffffff;
        text-decoration: none;
        font-weight: 600;
        font-size: 12px;
      }
      .status-box.error .action-link,
      .status-box.warn .action-link {
        background: #1a73e8;
      }
      .mini-btn {
        padding: 4px 10px;
        border-radius: 6px;
        border: 1px solid currentColor;
        background: transparent;
        color: inherit;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
      }
      .hidden {
        display: none !important;
      }
    `;
    return style;
  }

  function createShadowUI() {
    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    syncThemeClass();
    shadowRoot = hostEl.attachShadow({ mode: 'open' });
    shadowRoot.appendChild(buildStyles());

    const triggerBtn = document.createElement('button');
    triggerBtn.type = 'button';
    triggerBtn.className = 'trigger-btn';
    triggerBtn.title = '导入 NotebookLM';
    triggerBtn.setAttribute('aria-label', '导入 NotebookLM');

    const progressFill = document.createElement('span');
    progressFill.className = 'trigger-progress-fill';
    progressFill.setAttribute('aria-hidden', 'true');

    const ringNs = 'http://www.w3.org/2000/svg';
    const progressRing = document.createElementNS(ringNs, 'svg');
    progressRing.setAttribute('class', 'trigger-progress-ring');
    progressRing.setAttribute('viewBox', '0 0 36 36');
    progressRing.setAttribute('aria-hidden', 'true');

    const ringTrack = document.createElementNS(ringNs, 'circle');
    ringTrack.setAttribute('class', 'ring-track');
    ringTrack.setAttribute('cx', '18');
    ringTrack.setAttribute('cy', '18');
    ringTrack.setAttribute('r', '15.5');

    const ringArc = document.createElementNS(ringNs, 'circle');
    ringArc.setAttribute('class', 'ring-arc');
    ringArc.setAttribute('cx', '18');
    ringArc.setAttribute('cy', '18');
    ringArc.setAttribute('r', '15.5');

    progressRing.appendChild(ringTrack);
    progressRing.appendChild(ringArc);

    const iconSpan = document.createElement('span');
    iconSpan.className = 'trigger-icon';
    iconSpan.appendChild(createSvgIcon(15));

    const labelSpan = document.createElement('span');
    labelSpan.className = 'trigger-label';
    labelSpan.textContent = '导入 NotebookLM';
    triggerBtn.appendChild(progressFill);
    triggerBtn.appendChild(progressRing);
    triggerBtn.appendChild(iconSpan);
    triggerBtn.appendChild(labelSpan);

    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '导入到 NotebookLM');

    // Header
    const header = document.createElement('div');
    header.className = 'panel-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'panel-title-wrap';

    const brandRow = document.createElement('div');
    brandRow.className = 'panel-brand';
    const brandText = document.createElement('span');
    brandText.textContent = 'Bili2NLM';
    const accountBadge = document.createElement('span');
    accountBadge.className = 'account-badge';
    accountBadge.textContent = '账号 #0';
    brandRow.appendChild(brandText);
    brandRow.appendChild(accountBadge);

    const videoSubtitle = document.createElement('div');
    videoSubtitle.className = 'video-subtitle';
    videoSubtitle.textContent = getPageTitleFallback();

    titleWrap.appendChild(brandRow);
    titleWrap.appendChild(videoSubtitle);

    const headerActions = document.createElement('div');
    headerActions.className = 'header-actions';

    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'icon-btn';
    refreshBtn.title = '刷新笔记本列表';
    refreshBtn.textContent = '↻';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn';
    closeBtn.title = '关闭面板';
    closeBtn.textContent = '✕';

    headerActions.appendChild(refreshBtn);
    headerActions.appendChild(closeBtn);
    header.appendChild(titleWrap);
    header.appendChild(headerActions);

    // Tabs
    const tabs = document.createElement('div');
    tabs.className = 'tabs';

    const tabExisting = document.createElement('button');
    tabExisting.type = 'button';
    tabExisting.className = 'tab-btn active';
    tabExisting.textContent = '已有笔记本';

    const tabNew = document.createElement('button');
    tabNew.type = 'button';
    tabNew.className = 'tab-btn';
    tabNew.textContent = '新建笔记本';

    tabs.appendChild(tabExisting);
    tabs.appendChild(tabNew);

    // Existing section
    const existingSection = document.createElement('div');
    existingSection.className = 'section';

    const existingLabel = document.createElement('div');
    existingLabel.className = 'field-label';
    const existingLabelText = document.createElement('span');
    existingLabelText.textContent = '选择目标笔记本';
    const notebookCountHint = document.createElement('span');
    notebookCountHint.className = 'hint-text';
    existingLabel.appendChild(existingLabelText);
    existingLabel.appendChild(notebookCountHint);

    const filterInput = document.createElement('input');
    filterInput.type = 'text';
    filterInput.className = 'input';
    filterInput.placeholder = '搜索笔记本名称...';

    const notebookSelect = document.createElement('select');
    notebookSelect.className = 'select';

    existingSection.appendChild(existingLabel);
    existingSection.appendChild(filterInput);
    existingSection.appendChild(notebookSelect);

    // New notebook section
    const newSection = document.createElement('div');
    newSection.className = 'section hidden';

    const newLabel = document.createElement('div');
    newLabel.className = 'field-label';
    newLabel.textContent = '新笔记本名称（默认当前视频标题）';

    const newTitleInput = document.createElement('input');
    newTitleInput.type = 'text';
    newTitleInput.className = 'input';
    newTitleInput.placeholder = '输入新建笔记本名称';

    newSection.appendChild(newLabel);
    newSection.appendChild(newTitleInput);

    // Format options group
    const optionsGroup = document.createElement('div');
    optionsGroup.className = 'options-group';

    const optionsRow = document.createElement('div');
    optionsRow.className = 'options-row';

    const tsLabel = document.createElement('label');
    tsLabel.className = 'checkbox-label';
    const tsCheckbox = document.createElement('input');
    tsCheckbox.type = 'checkbox';
    tsCheckbox.checked = true;
    const tsSpan = document.createElement('span');
    tsSpan.textContent = '保留时间戳';
    tsLabel.appendChild(tsCheckbox);
    tsLabel.appendChild(tsSpan);

    const formatHint = document.createElement('span');
    formatHint.className = 'hint-text';
    formatHint.textContent = '[MM:SS] / [HH:MM:SS]';

    optionsRow.appendChild(tsLabel);
    optionsRow.appendChild(formatHint);

    const aiRow = document.createElement('div');
    aiRow.className = 'options-row';

    const aiLabel = document.createElement('label');
    aiLabel.className = 'checkbox-label';
    const aiCheckbox = document.createElement('input');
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

    optionsGroup.appendChild(optionsRow);
    optionsGroup.appendChild(aiRow);

    // Primary import button
    const importBtn = document.createElement('button');
    importBtn.type = 'button';
    importBtn.className = 'primary-btn';
    importBtn.textContent = '开始导入';

    // Status box
    const statusBox = document.createElement('div');
    statusBox.className = 'status-box';
    const statusText = document.createElement('div');
    const statusActions = document.createElement('div');
    statusActions.className = 'status-actions';
    statusBox.appendChild(statusText);
    statusBox.appendChild(statusActions);

    panel.appendChild(header);
    panel.appendChild(tabs);
    panel.appendChild(existingSection);
    panel.appendChild(newSection);
    panel.appendChild(optionsGroup);
    panel.appendChild(importBtn);
    panel.appendChild(statusBox);

    shadowRoot.appendChild(triggerBtn);
    shadowRoot.appendChild(panel);

    ui = {
      triggerBtn,
      panel,
      accountBadge,
      videoSubtitle,
      refreshBtn,
      closeBtn,
      tabExisting,
      tabNew,
      existingSection,
      notebookCountHint,
      filterInput,
      notebookSelect,
      newSection,
      newTitleInput,
      tsCheckbox,
      formatHint,
      aiCheckbox,
      importBtn,
      statusBox,
      statusText,
      statusActions,
    };

    bindEvents();
  }

  function clampNumber(val, min, max) {
    return Math.min(Math.max(val, min), max);
  }

  /**
   * 计算不会溢出屏幕视口的面板坐标与最大高度
   * @param {{
   *   triggerRect: { left: number, right: number, top: number, bottom: number },
   *   panelWidth: number,
   *   panelHeight: number,
   *   viewportWidth: number,
   *   viewportHeight: number,
   *   margin?: number,
   *   gap?: number,
   * }} params
   */
  function computePanelPosition({
    triggerRect,
    panelWidth,
    panelHeight,
    viewportWidth,
    viewportHeight,
    margin = 12,
    gap = 8,
  }) {
    const safeVw = Math.max(240, Number(viewportWidth) || 0);
    const safeVh = Math.max(160, Number(viewportHeight) || 0);
    const maxViewportWidth = Math.max(200, safeVw - margin * 2);
    const effectiveWidth = Math.min(Math.max(200, Number(panelWidth) || 376), maxViewportWidth);
    const maxViewportHeight = Math.max(120, safeVh - margin * 2);
    const safePanelHeight = Math.max(120, Number(panelHeight) || 320);

    // 水平方向：优先左对齐；若右侧溢出且右对齐在视口内则右对齐；否则严格 clamp
    let left;
    if (
      triggerRect.left >= margin &&
      triggerRect.left + effectiveWidth <= safeVw - margin
    ) {
      left = triggerRect.left;
    } else if (
      triggerRect.right - effectiveWidth >= margin &&
      triggerRect.right <= safeVw - margin
    ) {
      left = triggerRect.right - effectiveWidth;
    } else {
      left = clampNumber(
        triggerRect.left,
        margin,
        Math.max(margin, safeVw - margin - effectiveWidth)
      );
    }

    // 垂直方向：优先下方 -> 上方 -> 空间更大一侧限高 -> 视口内严格 clamp
    const spaceBelow = safeVh - triggerRect.bottom - gap - margin;
    const spaceAbove = triggerRect.top - gap - margin;
    const triggerOffscreen =
      triggerRect.bottom < margin || triggerRect.top > safeVh - margin;

    let top;
    let maxHeight;
    let placement;

    if (triggerOffscreen) {
      placement = 'clamped';
      maxHeight = maxViewportHeight;
      top = margin;
    } else if (safePanelHeight <= spaceBelow) {
      placement = 'below';
      top = triggerRect.bottom + gap;
      maxHeight = Math.min(maxViewportHeight, Math.max(120, safeVh - margin - top));
    } else if (safePanelHeight <= spaceAbove) {
      placement = 'above';
      maxHeight = Math.min(maxViewportHeight, Math.max(120, spaceAbove));
      top = triggerRect.top - gap - safePanelHeight;
    } else if (spaceBelow >= spaceAbove && spaceBelow >= 200) {
      placement = 'below';
      top = triggerRect.bottom + gap;
      maxHeight = Math.min(maxViewportHeight, spaceBelow);
    } else if (spaceAbove > spaceBelow && spaceAbove >= 200) {
      placement = 'above';
      maxHeight = Math.min(maxViewportHeight, spaceAbove);
      top = triggerRect.top - gap - Math.min(safePanelHeight, maxHeight);
    } else {
      placement = 'clamped';
      maxHeight = maxViewportHeight;
      const visibleH = Math.min(safePanelHeight, maxHeight);
      top = clampNumber(
        triggerRect.bottom + gap,
        margin,
        Math.max(margin, safeVh - margin - visibleH)
      );
    }

    const finalMaxHeight = Math.round(clampNumber(maxHeight, 120, maxViewportHeight));
    const renderedHeight = Math.min(safePanelHeight, finalMaxHeight);
    const finalLeft = Math.round(
      clampNumber(left, margin, Math.max(margin, safeVw - margin - effectiveWidth))
    );
    const finalTop = Math.round(
      clampNumber(top, margin, Math.max(margin, safeVh - margin - renderedHeight))
    );

    return {
      left: finalLeft,
      top: finalTop,
      maxHeight: finalMaxHeight,
      placement,
    };
  }

  function positionPanel() {
    if (!ui || !state.panelOpen) return;
    const rect = ui.triggerBtn.getBoundingClientRect();
    const prevMaxHeight = ui.panel.style.maxHeight;
    ui.panel.style.maxHeight = 'none';
    const panelWidth = ui.panel.offsetWidth || 376;
    const panelHeight = Math.max(ui.panel.scrollHeight || 0, ui.panel.offsetHeight || 0, 320);
    ui.panel.style.maxHeight = prevMaxHeight;

    const pos = computePanelPosition({
      triggerRect: rect,
      panelWidth,
      panelHeight,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
    });

    ui.panel.style.left = `${pos.left}px`;
    ui.panel.style.top = `${pos.top}px`;
    ui.panel.style.bottom = 'auto';
    ui.panel.style.maxHeight = `${pos.maxHeight}px`;
  }

  function schedulePositionPanel() {
    if (!state.panelOpen || positionScheduled) return;
    positionScheduled = true;
    requestAnimationFrame(() => {
      positionScheduled = false;
      positionPanel();
    });
  }

  function stepAsymptoticProgress(current, cap, factor = 0.08) {
    const safeCap = Math.max(0, Math.min(100, Number(cap) || 0));
    const safeCurrent = Math.max(0, Math.min(safeCap, Number(current) || 0));
    if (safeCurrent >= safeCap) return safeCap;
    const step = Math.max(0.5, (safeCap - safeCurrent) * factor);
    return Math.min(safeCap, safeCurrent + step);
  }

  function clearProgressTimers() {
    if (progressTickTimer) {
      clearInterval(progressTickTimer);
      progressTickTimer = null;
    }
    if (progressResetTimer) {
      clearTimeout(progressResetTimer);
      progressResetTimer = null;
    }
  }

  function applyProgressVisual(percent, mode) {
    const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    state.progress = clamped;
    state.progressMode = mode;
    if (!ui?.triggerBtn) return;

    ui.triggerBtn.style.setProperty('--b2n-progress', clamped.toFixed(2));
    ui.triggerBtn.classList.toggle('is-progress', mode === 'progress');
    ui.triggerBtn.classList.toggle('is-done', mode === 'success');
    ui.triggerBtn.classList.toggle('is-error', mode === 'error');
  }

  function startProgressPhase(initialPercent, capPercent, { factor = 0.08, intervalMs = 240 } = {}) {
    clearProgressTimers();
    const startVal = Math.max(state.progress, initialPercent);
    applyProgressVisual(startVal, 'progress');

    progressTickTimer = setInterval(() => {
      if (state.progressMode !== 'progress') {
        clearInterval(progressTickTimer);
        progressTickTimer = null;
        return;
      }
      const next = stepAsymptoticProgress(state.progress, capPercent, factor);
      applyProgressVisual(next, 'progress');
      if (next >= capPercent) {
        clearInterval(progressTickTimer);
        progressTickTimer = null;
      }
    }, intervalMs);
  }

  function completeProgress() {
    clearProgressTimers();
    applyProgressVisual(100, 'success');
    progressResetTimer = setTimeout(() => {
      progressResetTimer = null;
      applyProgressVisual(0, 'idle');
    }, 1800);
  }

  function resetProgress(flashError = false) {
    clearProgressTimers();
    if (!flashError) {
      applyProgressVisual(0, 'idle');
      return;
    }
    applyProgressVisual(Math.max(state.progress, 28), 'error');
    progressResetTimer = setTimeout(() => {
      progressResetTimer = null;
      applyProgressVisual(0, 'idle');
    }, 900);
  }

  function renderNotebookOptions() {
    if (!ui) return;
    const keyword = state.searchFilter.trim().toLowerCase();
    const filtered = keyword
      ? state.notebooks.filter((nb) => nb.title.toLowerCase().includes(keyword))
      : state.notebooks;

    while (ui.notebookSelect.firstChild) {
      ui.notebookSelect.removeChild(ui.notebookSelect.firstChild);
    }

    if (state.notebooksLoading) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = '正在加载笔记本列表...';
      ui.notebookSelect.appendChild(opt);
      ui.notebookSelect.disabled = true;
      ui.notebookCountHint.textContent = '';
      return;
    }

    if (filtered.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent =
        state.notebooks.length === 0
          ? '暂无已有笔记本（可切换「新建笔记本」）'
          : '无匹配搜索结果的笔记本';
      ui.notebookSelect.appendChild(opt);
      ui.notebookSelect.disabled = true;
      ui.notebookCountHint.textContent = `${state.notebooks.length} 个`;
      return;
    }

    ui.notebookSelect.disabled = false;
    ui.notebookCountHint.textContent = `共 ${state.notebooks.length} 个`;

    let hasSelected = false;
    for (const nb of filtered) {
      const opt = document.createElement('option');
      opt.value = nb.id;
      const countSuffix =
        typeof nb.sourceCount === 'number' ? `（${nb.sourceCount} 个来源）` : '';
      opt.textContent = `${nb.emoji} ${nb.title}${countSuffix}`;
      if (nb.id === state.selectedNotebookId) {
        opt.selected = true;
        hasSelected = true;
      }
      ui.notebookSelect.appendChild(opt);
    }

    if (!hasSelected && filtered[0]) {
      state.selectedNotebookId = filtered[0].id;
      ui.notebookSelect.value = filtered[0].id;
    }
  }

  function renderUI() {
    if (!ui) return;

    ui.triggerBtn.classList.toggle('active', state.panelOpen);
    ui.triggerBtn.classList.toggle('compact', Boolean(state.compactTrigger));
    ui.panel.classList.toggle('open', state.panelOpen);

    if (state.apiMode === 'official') {
      ui.accountBadge.textContent = state.gcpProjectId
        ? `官方 API · ${state.gcpProjectId}`
        : '官方 API';
    } else {
      const emailPart = state.accountEmail ? ` (${state.accountEmail})` : '';
      ui.accountBadge.textContent = `账号 #${state.accountIndex}${emailPart}`;
    }

    if (state.videoInfo) {
      const pTag = state.videoInfo.isMultiPart
        ? ` [P${state.videoInfo.pageNumber}/${state.videoInfo.pages.length}]`
        : '';
      ui.videoSubtitle.textContent = `${state.videoInfo.title}${pTag}`;
    } else {
      ui.videoSubtitle.textContent = getPageTitleFallback();
    }

    const isExisting = state.mode === 'existing';
    ui.tabExisting.classList.toggle('active', isExisting);
    ui.tabNew.classList.toggle('active', !isExisting);
    ui.existingSection.classList.toggle('hidden', !isExisting);
    ui.newSection.classList.toggle('hidden', isExisting);

    ui.tsCheckbox.checked = state.includeTimestamps;
    ui.aiCheckbox.checked = state.includeAiSummary;
    ui.formatHint.textContent = state.includeTimestamps
      ? '[MM:SS] / [HH:MM:SS]'
      : '纯段落无时间戳';

    if (state.newNotebookTitle && ui.newTitleInput.value !== state.newNotebookTitle) {
      ui.newTitleInput.value = state.newNotebookTitle;
    }

    renderNotebookOptions();

    const busy =
      state.statusPhase === 'extracting' || state.statusPhase === 'connecting';
    const canSubmitExisting = !isExisting || Boolean(state.selectedNotebookId);
    ui.importBtn.disabled = busy || !canSubmitExisting;
    ui.importBtn.textContent = busy ? '处理中...' : '开始导入';

    // Status box
    while (ui.statusActions.firstChild) {
      ui.statusActions.removeChild(ui.statusActions.firstChild);
    }

    ui.statusBox.className = 'status-box';
    if (state.statusPhase === 'idle') {
      ui.statusText.textContent = '';
    } else {
      ui.statusBox.classList.add('visible');

      if (state.statusPhase === 'extracting' || state.statusPhase === 'connecting') {
        ui.statusBox.classList.add('info');
        ui.statusText.textContent = state.statusMessage;
      } else if (state.statusPhase === 'success') {
        ui.statusBox.classList.add('success');
        ui.statusText.textContent = state.statusMessage || '导入成功！';
        if (state.resultNotebookUrl) {
          const link = document.createElement('a');
          link.className = 'action-link';
          link.href = state.resultNotebookUrl;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = '点击直达笔记本';
          ui.statusActions.appendChild(link);
        }
      } else if (state.statusPhase === 'no_subtitle') {
        ui.statusBox.classList.add('warn');
        ui.statusText.textContent = state.needBiliLogin
          ? '未检测到可用文字字幕（请先登录 B 站解锁字幕，或使用下方免费兜底方案）。'
          : '未检测到文字字幕（该视频无 CC/AI 字幕，可使用下方免费兜底方案）。';

        const audioBtn = document.createElement('button');
        audioBtn.type = 'button';
        audioBtn.className = 'secondary-btn';
        audioBtn.textContent = '上传视频音频由 NotebookLM 自动转写（免费）';
        audioBtn.disabled = !canSubmitExisting;
        audioBtn.addEventListener('click', handleAudioFallbackImport);
        ui.statusActions.appendChild(audioBtn);

        const fallbackBtn = document.createElement('button');
        fallbackBtn.type = 'button';
        fallbackBtn.className = 'secondary-btn';
        fallbackBtn.textContent = state.pendingFallback?.aiSummaryAvailable
          ? '仅导入视频信息与官方 AI 总结'
          : '仅导入视频标题、UP主、简介与分P目录';
        fallbackBtn.disabled = !canSubmitExisting;
        fallbackBtn.addEventListener('click', handleFallbackImport);
        ui.statusActions.appendChild(fallbackBtn);
      } else if (state.statusPhase === 'error') {
        ui.statusBox.classList.add('error');
        ui.statusText.textContent = state.statusMessage || '操作失败，请重试。';

        const needSettingsAction =
          state.errorCode === 'PERMISSION_REQUIRED' ||
          state.errorCode === 'CONFIG_REQUIRED' ||
          state.errorCode === 'PERMISSION_DENIED' ||
          (state.errorCode === 'AUTH_REQUIRED' && state.apiMode === 'official');

        if (needSettingsAction) {
          const permBtn = document.createElement('button');
          permBtn.type = 'button';
          permBtn.className = 'mini-btn';
          permBtn.textContent =
            state.errorCode === 'PERMISSION_REQUIRED' ? '打开设置页授权' : '打开设置页配置/授权';
          permBtn.addEventListener('click', () => {
            sendBgMessage({ action: 'OPEN_OPTIONS' }).catch(() => {});
          });
          ui.statusActions.appendChild(permBtn);
        }

        if (state.errorCode === 'AUTH_REQUIRED' && state.apiMode !== 'official') {
          const loginLink = document.createElement('a');
          loginLink.className = 'action-link';
          loginLink.href = state.notebookHomeUrl;
          loginLink.target = '_blank';
          loginLink.rel = 'noopener noreferrer';
          loginLink.textContent = '前往登录 NotebookLM';
          ui.statusActions.appendChild(loginLink);
        }

        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'mini-btn';
        retryBtn.textContent = '重试';
        retryBtn.addEventListener('click', () => {
          if (!state.notebooksLoaded) {
            loadNotebooks(true);
          } else {
            handleImport();
          }
        });
        ui.statusActions.appendChild(retryBtn);
      }
    }

    if (state.panelOpen) {
      schedulePositionPanel();
    }
  }

  async function initContextData() {
    const settingsRes = await sendBgMessage({ action: 'GET_SETTINGS' });
    if (settingsRes?.ok) {
      const nextApiMode = settingsRes.settings.apiMode === 'official' ? 'official' : 'legacy';
      if (state.apiMode !== nextApiMode) {
        state.notebooksLoaded = false;
        state.notebooks = [];
        state.selectedNotebookId = '';
      }
      state.apiMode = nextApiMode;
      state.gcpProjectId = settingsRes.settings.gcpProjectId || '';
      state.includeTimestamps = settingsRes.settings.includeTimestamps;
      state.includeAiSummary = settingsRes.settings.includeAiSummary !== false;
      state.compactTrigger = Boolean(settingsRes.settings.compactTrigger);
      state.accountIndex = settingsRes.settings.googleAccountIndex;
      state.mode = settingsRes.settings.defaultTargetMode || 'existing';
      state.notebookHomeUrl = settingsRes.notebookHomeUrl;
      state.permissionMissing = !settingsRes.permissions?.granted;
    }

    if (!state.videoInfo) {
      const videoRes = await sendBgMessage({
        action: 'GET_VIDEO_INFO',
        url: state.currentUrl,
      });
      if (videoRes?.ok && videoRes.video) {
        state.videoInfo = videoRes.video;
        state.defaultSourceTitle = videoRes.defaultSourceTitle;
        state.newNotebookTitle = videoRes.video.title;
      } else {
        state.newNotebookTitle = getPageTitleFallback();
      }
    }
    renderUI();
  }

  async function loadNotebooks(forceRefresh = false) {
    state.notebooksLoading = true;
    if (state.statusPhase === 'error') {
      state.statusPhase = 'idle';
      state.statusMessage = '';
    }
    renderUI();

    const res = await sendBgMessage({
      action: 'LIST_NOTEBOOKS',
      forceRefresh,
    });

    state.notebooksLoading = false;
    if (!res?.ok) {
      state.notebooksLoaded = false;
      state.statusPhase = 'error';
      state.errorCode = res?.errorCode || 'UNKNOWN_ERROR';
      state.statusMessage = res?.errorMessage || '连接 NotebookLM 失败';
      renderUI();
      return;
    }

    state.notebooksLoaded = true;
    state.notebooks = res.notebooks || [];
    state.apiMode = res.apiMode === 'official' ? 'official' : 'legacy';
    state.gcpProjectId = res.projectId || state.gcpProjectId;
    state.accountIndex = res.accountIndex ?? state.accountIndex;
    state.accountEmail = res.accountEmail || null;
    state.notebookHomeUrl = res.notebookHomeUrl || state.notebookHomeUrl;

    if (
      state.notebooks.length > 0 &&
      !state.notebooks.some((n) => n.id === state.selectedNotebookId)
    ) {
      state.selectedNotebookId = state.notebooks[0].id;
    }

    renderUI();
  }

  async function uploadContent(sourceTitle, content) {
    state.statusPhase = 'connecting';
    state.statusMessage =
      state.apiMode === 'official'
        ? '正在通过官方 API 导入并等待索引...'
        : '正在连接 NotebookLM...';
    startProgressPhase(Math.max(state.progress, 52), 92, { factor: 0.08, intervalMs: 240 });
    renderUI();

    const targetMode = state.mode;
    const newNotebookTitle =
      ui?.newTitleInput?.value?.trim() || state.newNotebookTitle || sourceTitle;

    const uploadRes = await sendBgMessage({
      action: 'UPLOAD_TO_NOTEBOOKLM',
      mode: targetMode,
      notebookId: state.selectedNotebookId,
      newNotebookTitle,
      sourceTitle,
      content,
    });

    if (!uploadRes?.ok) {
      state.statusPhase = 'error';
      state.errorCode = uploadRes?.errorCode || 'RPC_ERROR';
      state.statusMessage = uploadRes?.errorMessage || '导入 NotebookLM 失败';
      resetProgress(true);
      renderUI();
      return;
    }

    if (uploadRes.createdNotebook) {
      state.notebooks = [
        {
          id: uploadRes.createdNotebook.id,
          title: uploadRes.createdNotebook.title,
          emoji: '📓',
          sourceCount: state.apiMode === 'official' ? null : 1,
        },
        ...state.notebooks,
      ];
      state.selectedNotebookId = uploadRes.createdNotebook.id;
    }

    state.statusPhase = 'success';
    const aiTag = state.lastUsedAiSummary ? '含官方 AI 总结 · ' : '';
    const stateHint =
      uploadRes.apiMode === 'official' && uploadRes.sourceState === 'PROCESSING'
        ? '已提交，正在后台索引 · '
        : '';
    state.statusMessage = `导入成功！（${stateHint}${aiTag}来源：${uploadRes.sourceTitle}）`;
    state.resultNotebookUrl = uploadRes.notebookUrl || '';
    completeProgress();
    renderUI();
  }

  async function handleImport() {
    if (state.mode === 'existing' && !state.selectedNotebookId) {
      state.statusPhase = 'error';
      state.errorCode = 'VALIDATION';
      state.statusMessage = '请先选择一个目标笔记本，或切换至「新建笔记本」。';
      renderUI();
      return;
    }

    state.statusPhase = 'extracting';
    state.statusMessage = '正在提取 B 站字幕与 AI 总结...';
    state.pendingFallback = null;
    state.lastUsedAiSummary = false;
    state.resultNotebookUrl = '';
    startProgressPhase(12, 42, { factor: 0.09, intervalMs: 220 });
    renderUI();

    const extractRes = await sendBgMessage({
      action: 'EXTRACT_SUBTITLE',
      url: state.currentUrl,
      includeTimestamps: state.includeTimestamps,
      includeAiSummary: state.includeAiSummary,
    });

    if (!extractRes?.ok) {
      state.statusPhase = 'error';
      state.errorCode = extractRes?.errorCode || 'EXTRACT_ERROR';
      state.statusMessage = extractRes?.errorMessage || '提取 B 站字幕失败';
      resetProgress(true);
      renderUI();
      return;
    }

    if (extractRes.video) {
      state.videoInfo = extractRes.video;
      state.defaultSourceTitle = extractRes.sourceTitle;
    }

    state.lastUsedAiSummary = Boolean(extractRes.aiSummaryAvailable);

    if (!extractRes.hasSubtitle) {
      state.statusPhase = 'no_subtitle';
      state.needBiliLogin = Boolean(extractRes.needLogin);
      state.pendingFallback = {
        sourceTitle: extractRes.sourceTitle,
        fallbackContent: extractRes.fallbackContent,
        aiSummaryAvailable: Boolean(extractRes.aiSummaryAvailable),
        video: extractRes.video,
      };
      resetProgress(false);
      renderUI();
      return;
    }

    await uploadContent(extractRes.sourceTitle, extractRes.content);
  }

  async function handleFallbackImport() {
    if (!state.pendingFallback) return;
    await uploadContent(
      state.pendingFallback.sourceTitle,
      state.pendingFallback.fallbackContent
    );
  }

  async function handleAudioFallbackImport() {
    if (state.mode === 'existing' && !state.selectedNotebookId) {
      state.statusPhase = 'error';
      state.errorCode = 'VALIDATION';
      state.statusMessage = '请先选择一个目标笔记本，或切换至「新建笔记本」。';
      renderUI();
      return;
    }

    state.statusPhase = 'connecting';
    state.statusMessage =
      state.apiMode === 'official'
        ? '正在下载 B 站低码率音频并上传至官方 API（请稍候）...'
        : '正在下载 B 站低码率音频并上传至 NotebookLM（请稍候）...';
    state.resultNotebookUrl = '';
    startProgressPhase(15, 90, { factor: 0.045, intervalMs: 260 });
    renderUI();

    const targetMode = state.mode;
    const sourceTitle =
      state.pendingFallback?.sourceTitle ||
      state.defaultSourceTitle ||
      getPageTitleFallback();
    const newNotebookTitle =
      ui?.newTitleInput?.value?.trim() ||
      state.newNotebookTitle ||
      state.videoInfo?.title ||
      sourceTitle;

    const audioRes = await sendBgMessage({
      action: 'UPLOAD_AUDIO_FALLBACK',
      url: state.currentUrl,
      video: state.pendingFallback?.video || state.videoInfo,
      mode: targetMode,
      notebookId: state.selectedNotebookId,
      newNotebookTitle,
      sourceTitle,
    });

    if (!audioRes?.ok) {
      state.statusPhase = 'error';
      state.errorCode = audioRes?.errorCode || 'RPC_ERROR';
      state.statusMessage = audioRes?.errorMessage || '上传音频至 NotebookLM 失败';
      resetProgress(true);
      renderUI();
      return;
    }

    if (audioRes.createdNotebook) {
      state.notebooks = [
        {
          id: audioRes.createdNotebook.id,
          title: audioRes.createdNotebook.title,
          emoji: '📓',
          sourceCount: state.apiMode === 'official' ? null : 1,
        },
        ...state.notebooks,
      ];
      state.selectedNotebookId = audioRes.createdNotebook.id;
    }

    const sizeMb = audioRes.byteLength
      ? `${(audioRes.byteLength / 1024 / 1024).toFixed(1)} MB`
      : '';
    state.statusPhase = 'success';
    const progressHint =
      audioRes.apiMode === 'official' && audioRes.sourceState === 'ACTIVE'
        ? '已完成转写并入库'
        : 'NotebookLM 正在后台自动转写';
    state.statusMessage = `音频已上传${sizeMb ? `（${sizeMb}）` : ''}！${progressHint}（来源：${audioRes.sourceTitle}）`;
    state.resultNotebookUrl = audioRes.notebookUrl || '';
    completeProgress();
    renderUI();
  }

  function bindEvents() {
    ui.triggerBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      state.panelOpen = !state.panelOpen;
      if (state.panelOpen) {
        renderUI();
        positionPanel();
        await initContextData();
        if (!state.notebooksLoaded && !state.notebooksLoading) {
          await loadNotebooks(false);
        }
      } else {
        renderUI();
      }
    });

    ui.closeBtn.addEventListener('click', () => {
      state.panelOpen = false;
      renderUI();
    });

    ui.refreshBtn.addEventListener('click', async () => {
      await initContextData();
      await loadNotebooks(true);
    });

    ui.tabExisting.addEventListener('click', () => {
      state.mode = 'existing';
      renderUI();
    });

    ui.tabNew.addEventListener('click', () => {
      state.mode = 'new';
      if (!state.newNotebookTitle) {
        state.newNotebookTitle = state.videoInfo?.title || getPageTitleFallback();
      }
      renderUI();
    });

    ui.filterInput.addEventListener('input', (e) => {
      state.searchFilter = e.target.value;
      renderNotebookOptions();
    });

    ui.notebookSelect.addEventListener('change', (e) => {
      state.selectedNotebookId = e.target.value;
      renderUI();
    });

    ui.newTitleInput.addEventListener('input', (e) => {
      state.newNotebookTitle = e.target.value;
    });

    ui.tsCheckbox.addEventListener('change', (e) => {
      state.includeTimestamps = Boolean(e.target.checked);
      renderUI();
    });

    ui.aiCheckbox.addEventListener('change', (e) => {
      state.includeAiSummary = Boolean(e.target.checked);
      renderUI();
    });

    ui.importBtn.addEventListener('click', handleImport);

    document.addEventListener('click', (e) => {
      if (!state.panelOpen) return;
      const path = e.composedPath();
      if (!path.includes(hostEl)) {
        state.panelOpen = false;
        renderUI();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.panelOpen) {
        state.panelOpen = false;
        renderUI();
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
      if (el) return { el, floating: false };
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
      if (hostEl.parentElement !== target.el) {
        target.el.appendChild(hostEl);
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
      state.newNotebookTitle = '';
      state.pendingFallback = null;
      state.resultNotebookUrl = '';
      state.statusPhase = 'idle';
      state.statusMessage = '';
      resetProgress(false);
      if (state.panelOpen) {
        initContextData();
      } else {
        renderUI();
      }
    }

    scheduleMountCheck(false);
  }

  function startSpaObserver() {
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
  }

  function startThemeObserver() {
    const themeObserver = new MutationObserver(() => syncThemeClass());
    const attrFilter = ['class', 'style', 'data-darkreader-scheme', 'lab-style'];
    if (document.documentElement) {
      themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: attrFilter });
    }
    if (document.body) {
      themeObserver.observe(document.body, { attributes: true, attributeFilter: attrFilter });
    }
    window.matchMedia?.('(prefers-color-scheme: dark)')?.addEventListener('change', syncThemeClass);
  }

  function syncInitialButtonSettings() {
    sendBgMessage({ action: 'GET_SETTINGS' })
      .then((res) => {
        if (!res?.ok || !res.settings) return;
        state.compactTrigger = Boolean(res.settings.compactTrigger);
        state.apiMode = res.settings.apiMode === 'official' ? 'official' : 'legacy';
        state.gcpProjectId = res.settings.gcpProjectId || '';
        renderUI();
      })
      .catch(() => {});
  }

  function startSettingsObserver() {
    ext?.storage?.onChanged?.addListener((changes, areaName) => {
      if (areaName && areaName !== 'local') return;
      const next = changes?.bili2nlm_settings?.newValue;
      if (!next || typeof next !== 'object') return;
      state.compactTrigger = Boolean(next.compactTrigger);
      renderUI();
    });
  }

  if (globalThis.__BILI2NLM_TEST_ENV__ === true) {
    globalThis.__BILI2NLM_TEST_HOOKS__ = {
      stepAsymptoticProgress,
      computePanelPosition,
    };
  }

  // 初始挂载（等待 B 站工具栏渲染，5 秒后仍未找到则启用右下角悬浮胶囊兜底）
  ensureMounted(false);
  syncInitialButtonSettings();
  setTimeout(() => {
    ensureMounted(true);
    syncThemeClass();
    renderUI();
  }, 5000);
  startSpaObserver();
  startThemeObserver();
  startSettingsObserver();
})();

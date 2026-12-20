/**
 * 公共 Shadow DOM 样式、主题检测、SVG 图标与浮层定位/进度计算工具
 * - 同时供 B 站、YouTube 常驻脚本及按需注入的网页剪藏浮层/Toast 复用
 */
(() => {
  if (globalThis.__GNC_OVERLAY_STYLES__) return;

  const OVERLAY_CSS = `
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
    *, *::before, *::after { box-sizing: border-box; }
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
    .trigger-btn.yt-style {
      height: 36px;
      padding: 0 14px;
      border-radius: 18px;
      font-size: 14px;
      background: var(--yt-spec-badge-chip-background, rgba(0, 0, 0, 0.05));
      border-color: transparent;
      --b2n-accent: #1a73e8;
      --b2n-btn-hover-text: #1a73e8;
      --b2n-btn-hover-border: rgba(26, 115, 232, 0.45);
      --b2n-btn-bg-hover: rgba(26, 115, 232, 0.1);
    }
    :host(.bili2nlm-dark) .trigger-btn.yt-style {
      background: rgba(255, 255, 255, 0.1);
      --b2n-accent: #8ab4f8;
      --b2n-btn-hover-text: #8ab4f8;
      --b2n-btn-hover-border: rgba(138, 180, 248, 0.5);
      --b2n-btn-bg-hover: rgba(138, 180, 248, 0.16);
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
    .trigger-btn.active { border-color: var(--b2n-btn-active-border); color: var(--b2n-btn-active-text); }
    .trigger-btn.is-progress, .trigger-btn.is-done {
      border-color: var(--b2n-prog-border);
      color: var(--b2n-prog-text);
    }
    .trigger-btn.is-error { border-color: var(--b2n-prog-err); color: var(--b2n-prog-err); }
    .trigger-btn.compact {
      overflow: visible;
      width: 30px;
      height: 30px;
      padding: 0;
      gap: 0;
      justify-content: center;
      border-radius: 50%;
    }
    .trigger-btn.yt-style.compact { width: 36px; height: 36px; }
    :host(.bili2nlm-floating) .trigger-btn.compact { width: 40px; height: 40px; padding: 0; border-radius: 50%; }
    .trigger-btn.compact.is-progress, .trigger-btn.compact.is-done, .trigger-btn.compact.is-error { border-color: transparent; }
    .trigger-btn.compact .trigger-label, .trigger-btn.compact .trigger-progress-fill { display: none; }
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
    .trigger-btn.is-progress .trigger-progress-fill, .trigger-btn.is-done .trigger-progress-fill { opacity: 1; }
    .trigger-btn.is-error .trigger-progress-fill { opacity: 1; background: var(--b2n-prog-err-fill); }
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
    .trigger-btn.compact.is-error .trigger-progress-ring { display: block; opacity: 1; }
    .ring-track { fill: none; stroke: var(--b2n-prog-ring-track); stroke-width: 2.6; }
    .ring-arc {
      fill: none;
      stroke: var(--b2n-prog-ring);
      stroke-width: 2.6;
      stroke-linecap: round;
      stroke-dasharray: 97.389;
      stroke-dashoffset: calc(97.389 * (1 - var(--b2n-progress, 0) / 100));
      transition: stroke-dashoffset 0.28s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.2s ease;
    }
    .trigger-btn.is-error .ring-arc { stroke: var(--b2n-prog-err); }
    .trigger-icon, .trigger-label { position: relative; z-index: 1; }
    .trigger-icon { display: inline-flex; color: var(--b2n-accent); }
    .panel {
      position: fixed;
      inset: auto;
      margin: 0;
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
    .panel:popover-open,
    .panel.open { display: flex; }
    .panel.centered {
      top: 14vh;
      left: 50%;
      right: auto;
      bottom: auto;
      transform: translateX(-50%);
    }
    .panel.centered::backdrop { background: rgba(15, 23, 42, 0.18); }
    .panel-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      border-bottom: 1px solid var(--b2n-border-soft);
      padding-bottom: 9px;
    }
    .panel-title-wrap { min-width: 0; flex: 1; }
    .panel-brand { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 13.5px; font-weight: 600; color: var(--b2n-text); white-space: nowrap; }
    .panel-brand > span:first-child { flex-shrink: 0; }
    .account-badge {
      max-width: 150px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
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
    .header-actions { display: flex; align-items: center; gap: 4px; }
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
    .icon-btn:hover { background: var(--b2n-surface-muted); color: var(--b2n-text); }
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
    .section { display: flex; flex-direction: column; gap: 6px; }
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
    .input::placeholder { color: var(--b2n-text-hint); }
    .input:focus, .select:focus { border-color: #4285f4; box-shadow: 0 0 0 2px rgba(66, 133, 244, 0.18); }
    .nb-combo { display: flex; flex-direction: column; gap: 4px; position: relative; }
    .nb-combo-row { display: flex; align-items: center; gap: 6px; }
    .nb-combo-control {
      flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; height: 34px; padding: 0 6px 0 9px;
      border: 1px solid var(--b2n-input-border); border-radius: 7px; background: var(--b2n-input-bg); cursor: text;
    }
    .nb-combo-control:focus-within, .nb-combo-control.is-open, .nb-combo-new-btn:focus-visible {
      outline: none; border-color: #4285f4; box-shadow: 0 0 0 2px rgba(66, 133, 244, 0.18);
    }
    .nb-combo-new-btn {
      flex-shrink: 0; height: 34px; padding: 0 10px; border: 1px solid var(--b2n-input-border); border-radius: 7px;
      background: var(--b2n-input-bg); color: #1a73e8; font-size: 12.5px; font-weight: 600; font-family: inherit;
      white-space: nowrap; cursor: pointer; display: inline-flex; align-items: center; justify-content: center;
    }
    :host(.bili2nlm-dark) .nb-combo-new-btn { color: #8ab4f8; }
    .nb-combo-new-btn:hover { background: rgba(66, 133, 244, 0.1); border-color: rgba(66, 133, 244, 0.45); }
    .nb-combo-new-btn.is-active { background: rgba(66, 133, 244, 0.16); border-color: #4285f4; }
    :host(.bili2nlm-dark) .nb-combo-new-btn.is-active { background: rgba(138, 180, 248, 0.2); border-color: #8ab4f8; }
    .nb-combo-icon { flex-shrink: 0; color: var(--b2n-text-hint); }
    .nb-combo-chip {
      flex-shrink: 0; max-width: 68%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      font-size: 12px; font-weight: 500; padding: 2px 7px; border-radius: 5px;
      background: var(--b2n-surface-muted); color: var(--b2n-text);
    }
    .nb-combo-control.has-chip .nb-combo-chip { max-width: calc(100% - 48px); }
    .nb-combo-chip.is-new {
      background: rgba(66, 133, 244, 0.16); color: #1a73e8; font-weight: 600;
    }
    :host(.bili2nlm-dark) .nb-combo-chip.is-new { color: #8ab4f8; background: rgba(138, 180, 248, 0.18); }
    .nb-combo-input {
      flex: 1; min-width: 48px; height: 100%; border: none; outline: none;
      background: transparent; color: var(--b2n-text); font-size: 12.5px; font-family: inherit;
    }
    .nb-combo-control.has-chip .nb-combo-input { min-width: 4px; }
    .nb-combo-input::placeholder { color: var(--b2n-text-hint); }
    .nb-combo-toggle {
      flex-shrink: 0; width: 22px; height: 22px; border: none; border-radius: 5px;
      background: transparent; color: var(--b2n-text-muted); cursor: pointer; font-size: 12px;
      display: inline-flex; align-items: center; justify-content: center;
    }
    .nb-combo-toggle:hover { background: var(--b2n-surface-muted); color: var(--b2n-text); }
    .nb-combo-dropdown {
      display: flex; flex-direction: column; max-height: 210px;
      border: 1px solid var(--b2n-border); border-radius: 8px;
      background: var(--b2n-surface); box-shadow: 0 2px 6px rgba(0, 0, 0, 0.08);
      overflow: hidden;
    }
    .nb-combo-list { overflow-y: auto; flex: 1; min-height: 0; padding: 4px; display: flex; flex-direction: column; gap: 2px; }
    .nb-combo-empty { padding: 10px 8px; font-size: 12px; color: var(--b2n-text-muted); text-align: center; }
    .nb-combo-item {
      width: 100%; border: none; background: transparent; color: var(--b2n-text);
      padding: 6px 8px; border-radius: 6px; cursor: pointer; font-size: 12.5px; font-family: inherit;
      display: flex; align-items: center; justify-content: space-between; gap: 8px; text-align: left;
    }
    .nb-combo-item:hover, .nb-combo-item.is-active { background: var(--b2n-surface-muted); }
    .nb-combo-item.is-selected { font-weight: 600; }
    .nb-combo-item-main { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1; }
    .nb-combo-emoji { flex-shrink: 0; }
    .nb-combo-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .nb-combo-mark { background: rgba(66, 133, 244, 0.2); color: inherit; border-radius: 2px; padding: 0 1px; }
    .nb-combo-meta { flex-shrink: 0; display: inline-flex; align-items: center; gap: 5px; font-size: 11px; color: var(--b2n-text-muted); }
    .nb-combo-pill { padding: 1px 5px; border-radius: 999px; background: var(--b2n-badge-bg); color: var(--b2n-badge-text); font-size: 10.5px; }
    .nb-combo-check { color: #1a73e8; font-weight: 700; }
    .nb-combo-footer { border-top: 1px solid var(--b2n-border-soft); padding: 4px; background: var(--b2n-surface); flex-shrink: 0; }
    .nb-combo-create {
      width: 100%; border: none; background: transparent; color: #1a73e8;
      padding: 6px 8px; border-radius: 6px; cursor: pointer; font-size: 12.5px; font-weight: 600; font-family: inherit;
      display: flex; align-items: center; gap: 6px; text-align: left;
    }
    :host(.bili2nlm-dark) .nb-combo-create { color: #8ab4f8; }
    .nb-combo-create:hover, .nb-combo-create.is-active { background: rgba(66, 133, 244, 0.12); }
    .nb-combo-create-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .options-group { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; padding: 2px 0; font-size: 12px; }
    .checkbox-label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; user-select: none; color: var(--b2n-text); }
    .checkbox-label input[type="checkbox"] { accent-color: #1a73e8; cursor: pointer; }
    .hint-text { font-size: 11px; color: var(--b2n-text-hint); }
    .preview-box {
      padding: 7px 9px;
      border-radius: 7px;
      background: var(--b2n-surface-subtle);
      border: 1px solid var(--b2n-border-soft);
      font-size: 12px;
      color: var(--b2n-text-secondary);
      word-break: break-all;
      max-height: 76px;
      overflow-y: auto;
    }
    .preview-link-row { display: flex; align-items: flex-start; gap: 6px; }
    .primary-btn {
      width: 100%;
      height: 36px;
      border: none;
      border-radius: 8px;
      background: #1a73e8;
      color: #ffffff;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.15s ease;
    }
    .primary-btn:hover:not(:disabled) { background: #1666d1; }
    .primary-btn:disabled { opacity: 0.55; cursor: not-allowed; }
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
    .secondary-btn:hover:not(:disabled) { background: var(--b2n-sec-btn-bg-hover); }
    .secondary-btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .status-box { border-radius: 8px; padding: 9px 10px; font-size: 12px; display: none; flex-direction: column; gap: 7px; }
    .status-box.visible { display: flex; }
    .status-box.info { background: var(--b2n-info-bg); border: 1px solid var(--b2n-info-border); color: var(--b2n-info-text); }
    .status-box.success { background: var(--b2n-success-bg); border: 1px solid var(--b2n-success-border); color: var(--b2n-success-text); }
    .status-box.warn { background: var(--b2n-warn-bg); border: 1px solid var(--b2n-warn-border); color: var(--b2n-warn-text); }
    .status-box.error { background: var(--b2n-error-bg); border: 1px solid var(--b2n-error-border); color: var(--b2n-error-text); }
    .status-actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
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
    .status-box.error .action-link, .status-box.warn .action-link { background: #1a73e8; }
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
    .hidden { display: none !important; }
  `;

  const TOAST_CSS = `
    :host {
      position: fixed;
      top: 18px;
      right: 18px;
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    }
    .toast {
      display: flex;
      align-items: center;
      gap: 10px;
      max-width: 380px;
      padding: 11px 13px;
      border-radius: 10px;
      border: 1px solid #d9dce0;
      border-left: 3px solid #1a73e8;
      background: #ffffff;
      color: #18191c;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.24);
      font-size: 13px;
      line-height: 1.4;
    }
    :host(.bili2nlm-dark) .toast {
      background: #1c1e22;
      color: #e7e9ec;
      border-color: rgba(255, 255, 255, 0.16);
      border-left-color: #8ab4f8;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.58);
    }
    .toast.success { border-left-color: #1e8e3e; }
    .toast.error { border-color: rgba(217, 48, 37, 0.45); border-left-color: #d93025; color: #b3261e; }
    :host(.bili2nlm-dark) .toast.error { color: #f28b82; }
    .toast-msg { flex: 1; min-width: 0; word-break: break-word; }
    .toast-link {
      flex-shrink: 0;
      border: none;
      padding: 4px 9px;
      border-radius: 6px;
      background: #137333;
      color: #ffffff;
      text-decoration: none;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .toast-link.is-action { background: #1a73e8; }
    .toast-close {
      border: none;
      background: transparent;
      color: inherit;
      opacity: 0.7;
      cursor: pointer;
      font-size: 14px;
      padding: 2px 4px;
    }
    .toast-close:hover { opacity: 1; }
  `;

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
    return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]) };
  }

  function detectDarkMode(extraSelectors = []) {
    const htmlEl = document.documentElement;
    const bodyEl = document.body;

    if (
      htmlEl?.hasAttribute('dark') ||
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
      ...extraSelectors.map((sel) => document.querySelector(sel)),
      document.querySelector('ytd-app'),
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

  function clampNumber(val, min, max) {
    return Math.min(Math.max(val, min), max);
  }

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

    let left;
    if (triggerRect.left >= margin && triggerRect.left + effectiveWidth <= safeVw - margin) {
      left = triggerRect.left;
    } else if (triggerRect.right - effectiveWidth >= margin && triggerRect.right <= safeVw - margin) {
      left = triggerRect.right - effectiveWidth;
    } else {
      left = clampNumber(triggerRect.left, margin, Math.max(margin, safeVw - margin - effectiveWidth));
    }

    const spaceBelow = safeVh - triggerRect.bottom - gap - margin;
    const spaceAbove = triggerRect.top - gap - margin;
    const triggerOffscreen = triggerRect.bottom < margin || triggerRect.top > safeVh - margin;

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
      top = clampNumber(triggerRect.bottom + gap, margin, Math.max(margin, safeVh - margin - visibleH));
    }

    const finalMaxHeight = Math.round(clampNumber(maxHeight, 120, maxViewportHeight));
    const renderedHeight = Math.min(safePanelHeight, finalMaxHeight);
    const finalLeft = Math.round(clampNumber(left, margin, Math.max(margin, safeVw - margin - effectiveWidth)));
    const finalTop = Math.round(clampNumber(top, margin, Math.max(margin, safeVh - margin - renderedHeight)));
    const finalBottom =
      placement === 'above'
        ? Math.round(
            clampNumber(safeVh - (triggerRect.top - gap), margin, Math.max(margin, safeVh - margin - renderedHeight))
          )
        : null;

    return { left: finalLeft, top: finalTop, bottom: finalBottom, maxHeight: finalMaxHeight, placement };
  }

  function stepAsymptoticProgress(current, cap, factor = 0.08) {
    const safeCap = Math.max(0, Math.min(100, Number(cap) || 0));
    const safeCurrent = Math.max(0, Math.min(safeCap, Number(current) || 0));
    if (safeCurrent >= safeCap) return safeCap;
    const step = Math.max(0.5, (safeCap - safeCurrent) * factor);
    return Math.min(safeCap, safeCurrent + step);
  }

  globalThis.__GNC_OVERLAY_STYLES__ = {
    OVERLAY_CSS,
    TOAST_CSS,
    createSvgIcon,
    detectDarkMode,
    computePanelPosition,
    stepAsymptoticProgress,
  };

  if (globalThis.__BILI2NLM_TEST_ENV__ === true) {
    globalThis.__BILI2NLM_TEST_HOOKS__ = {
      stepAsymptoticProgress,
      computePanelPosition,
    };
  }
})();

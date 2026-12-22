/**
 * 公共 Shadow DOM 样式、主题检测、SVG 图标与浮层定位/进度计算工具
 * - 与 popup.css 共享同一套 --gnc-* Light/Dark 设计 Token
 */
(() => {
  if (globalThis.__GNC_OVERLAY_STYLES__) return;

  const OVERLAY_CSS = `
    :host {
      color-scheme: light;
      --gnc-bg: #f8fafd;
      --gnc-surface: #ffffff;
      --gnc-surface-2: #f0f4f9;
      --gnc-surface-3: #e4ebf4;
      --gnc-border: #e1e6ee;
      --gnc-border-subtle: #edf1f7;
      --gnc-border-strong: #cdd5e0;
      --gnc-text: #1b1c1d;
      --gnc-text-2: #444746;
      --gnc-text-muted: #686d76;
      --gnc-accent: #1a73e8;
      --gnc-accent-hover: #1557b0;
      --gnc-accent-tint: #e8f0fe;
      --gnc-accent-ring: rgba(26, 115, 232, 0.18);
      --gnc-cta-bg: #1a73e8;
      --gnc-cta-hover: #1557b0;
      --gnc-cta-text: #ffffff;
      --gnc-bili: #fb7299;
      --gnc-bili-tint: rgba(251, 114, 153, 0.10);
      --gnc-bili-border: rgba(251, 114, 153, 0.50);
      --gnc-info-bg: #eef4ff;
      --gnc-info-border: #c6dafc;
      --gnc-info-text: #1967d2;
      --gnc-info-solid: #1a73e8;
      --gnc-success-bg: #e8f5ec;
      --gnc-success-border: #bce2c7;
      --gnc-success-text: #137333;
      --gnc-success-solid: #188038;
      --gnc-warn-bg: #fef7e0;
      --gnc-warn-border: #f6dc8d;
      --gnc-warn-text: #8a5300;
      --gnc-warn-solid: #b06000;
      --gnc-error-bg: #fce8e6;
      --gnc-error-border: #f4c7c3;
      --gnc-error-text: #b3261e;
      --gnc-error-solid: #c5221f;
      --gnc-prog-fill: linear-gradient(90deg, rgba(24, 128, 56, 0.14), rgba(24, 128, 56, 0.30));
      --gnc-prog-track: rgba(24, 128, 56, 0.18);
      --gnc-prog-err-fill: rgba(197, 34, 31, 0.16);
      --gnc-backdrop: rgba(15, 23, 42, 0.18);
      --gnc-shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.08);
      --gnc-shadow-md: 0 6px 18px rgba(15, 23, 42, 0.10);
      --gnc-shadow-lg: 0 14px 36px rgba(15, 23, 42, 0.14);
      --gnc-fs-md: 14px;
      --gnc-fs-base: 13px;
      --gnc-fs-sm: 12px;
      --gnc-fs-xs: 11px;
      --gnc-r-xl: 14px;
      --gnc-r-lg: 12px;
      --gnc-r-md: 10px;
      --gnc-r-sm: 8px;
      --gnc-r-xs: 6px;
      --gnc-r-pill: 999px;
      --gnc-trigger-bg: var(--graph_bg_thin, rgba(0, 0, 0, 0.04));
      --gnc-trigger-border: var(--line_regular, rgba(0, 0, 0, 0.10));
      --gnc-yt-trigger-bg: var(--yt-spec-badge-chip-background, rgba(0, 0, 0, 0.05));
      --gnc-trigger-accent: var(--gnc-bili);
      --gnc-trigger-hover-bg: var(--gnc-bili-tint);
      --gnc-trigger-hover-border: var(--gnc-bili-border);
      display: inline-flex;
      align-items: center;
      vertical-align: middle;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      color: var(--gnc-text);
      line-height: 1.45;
    }
    :host(.bili2nlm-dark) {
      color-scheme: dark;
      --gnc-bg: #13151a;
      --gnc-surface: #1c1f26;
      --gnc-surface-2: #252932;
      --gnc-surface-3: #2f3542;
      --gnc-border: #2d323c;
      --gnc-border-subtle: #252a33;
      --gnc-border-strong: #3e4554;
      --gnc-text: #e8eaed;
      --gnc-text-2: #c4c7c5;
      --gnc-text-muted: #9aa0a6;
      --gnc-accent: #8ab4f8;
      --gnc-accent-hover: #aecbfa;
      --gnc-accent-tint: rgba(138, 180, 248, 0.14);
      --gnc-accent-ring: rgba(138, 180, 248, 0.24);
      --gnc-cta-bg: #1a73e8;
      --gnc-cta-hover: #2b7de9;
      --gnc-cta-text: #ffffff;
      --gnc-bili: #ff8fb1;
      --gnc-bili-tint: rgba(255, 143, 177, 0.16);
      --gnc-bili-border: rgba(255, 143, 177, 0.50);
      --gnc-info-bg: rgba(138, 180, 248, 0.12);
      --gnc-info-border: rgba(138, 180, 248, 0.28);
      --gnc-info-text: #8ab4f8;
      --gnc-info-solid: #1a73e8;
      --gnc-success-bg: rgba(129, 201, 149, 0.12);
      --gnc-success-border: rgba(129, 201, 149, 0.28);
      --gnc-success-text: #81c995;
      --gnc-success-solid: #188038;
      --gnc-warn-bg: rgba(253, 214, 99, 0.12);
      --gnc-warn-border: rgba(253, 214, 99, 0.28);
      --gnc-warn-text: #fdd663;
      --gnc-warn-solid: #e37400;
      --gnc-error-bg: rgba(242, 139, 130, 0.12);
      --gnc-error-border: rgba(242, 139, 130, 0.28);
      --gnc-error-text: #f28b82;
      --gnc-error-solid: #c5221f;
      --gnc-prog-fill: linear-gradient(90deg, rgba(129, 201, 149, 0.16), rgba(129, 201, 149, 0.32));
      --gnc-prog-track: rgba(129, 201, 149, 0.22);
      --gnc-prog-err-fill: rgba(242, 139, 130, 0.20);
      --gnc-backdrop: rgba(0, 0, 0, 0.42);
      --gnc-shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.36);
      --gnc-shadow-md: 0 8px 24px rgba(0, 0, 0, 0.45);
      --gnc-shadow-lg: 0 18px 44px rgba(0, 0, 0, 0.54);
      --gnc-trigger-bg: rgba(255, 255, 255, 0.08);
      --gnc-trigger-border: rgba(255, 255, 255, 0.14);
      --gnc-yt-trigger-bg: rgba(255, 255, 255, 0.10);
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
    .ui-icon {
      flex-shrink: 0;
      display: block;
    }
    .hidden {
      display: none !important;
    }

    .trigger-btn {
      position: relative;
      overflow: hidden;
      isolation: isolate;
      --b2n-progress: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 30px;
      padding: 0 11px;
      margin-left: 8px;
      border: 1px solid var(--gnc-trigger-border);
      border-radius: var(--gnc-r-sm);
      background: var(--gnc-trigger-bg);
      color: var(--gnc-text);
      font-family: inherit;
      font-size: var(--gnc-fs-sm);
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
    }
    .trigger-btn.yt-style {
      height: 36px;
      padding: 0 14px;
      border-radius: var(--gnc-r-pill);
      font-size: var(--gnc-fs-base);
      background: var(--gnc-yt-trigger-bg);
      border-color: transparent;
      --gnc-trigger-accent: var(--gnc-accent);
      --gnc-trigger-hover-bg: var(--gnc-accent-tint);
      --gnc-trigger-hover-border: var(--gnc-accent);
    }
    :host(.bili2nlm-floating) .trigger-btn {
      margin-left: 0;
      height: 38px;
      padding: 0 14px;
      border-radius: var(--gnc-r-pill);
      background: var(--gnc-surface);
      border-color: var(--gnc-border);
      box-shadow: var(--gnc-shadow-md);
    }
    .trigger-btn:hover {
      border-color: var(--gnc-trigger-hover-border);
      color: var(--gnc-trigger-accent);
      background: var(--gnc-trigger-hover-bg);
    }
    .trigger-btn.active {
      border-color: var(--gnc-accent);
      color: var(--gnc-accent);
    }
    .trigger-btn.is-progress,
    .trigger-btn.is-done {
      border-color: var(--gnc-success-text);
      color: var(--gnc-success-text);
    }
    .trigger-btn.is-error {
      border-color: var(--gnc-error-text);
      color: var(--gnc-error-text);
    }
    .trigger-btn.compact {
      overflow: visible;
      width: 30px;
      height: 30px;
      padding: 0;
      gap: 0;
      border-radius: 50%;
    }
    .trigger-btn.yt-style.compact {
      width: 36px;
      height: 36px;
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
      background: var(--gnc-prog-fill);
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
      background: var(--gnc-prog-err-fill);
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
      stroke: var(--gnc-prog-track);
      stroke-width: 2.5;
    }
    .ring-arc {
      fill: none;
      stroke: var(--gnc-success-text);
      stroke-width: 2.5;
      stroke-linecap: round;
      stroke-dasharray: 97.389;
      stroke-dashoffset: calc(97.389 * (1 - var(--b2n-progress, 0) / 100));
      transition: stroke-dashoffset 0.28s cubic-bezier(0.22, 1, 0.36, 1), stroke 0.2s ease;
    }
    .trigger-btn.is-error .ring-arc {
      stroke: var(--gnc-error-text);
    }
    .trigger-icon,
    .trigger-label {
      position: relative;
      z-index: 1;
    }
    .trigger-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      line-height: 1;
      color: var(--gnc-trigger-accent);
    }

    .panel {
      position: fixed;
      inset: auto;
      margin: 0;
      width: 376px;
      max-width: calc(100vw - 24px);
      max-height: calc(100vh - 24px);
      overflow-y: auto;
      overscroll-behavior: contain;
      background: var(--gnc-surface);
      border: 1px solid var(--gnc-border);
      border-radius: var(--gnc-r-xl);
      box-shadow: var(--gnc-shadow-lg);
      padding: 14px;
      display: none;
      flex-direction: column;
      gap: 11px;
      color: var(--gnc-text);
      font-size: var(--gnc-fs-base);
    }
    .panel:popover-open,
    .panel.open {
      display: flex;
    }
    .panel.centered {
      top: 14vh;
      left: 50%;
      right: auto;
      bottom: auto;
      transform: translateX(-50%);
    }
    .panel.centered::backdrop {
      background: var(--gnc-backdrop);
    }
    .panel-header {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 8px;
      border-bottom: 1px solid var(--gnc-border-subtle);
      padding-bottom: 10px;
    }
    .panel-title-wrap {
      min-width: 0;
      flex: 1;
    }
    .panel-brand {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      font-size: var(--gnc-fs-md);
      font-weight: 600;
      color: var(--gnc-text);
      white-space: nowrap;
    }
    .panel-brand > span:first-child {
      flex-shrink: 0;
    }
    .account-badge {
      max-width: 150px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: var(--gnc-fs-xs);
      font-weight: 600;
      color: var(--gnc-accent);
      background: var(--gnc-accent-tint);
      padding: 2px 8px;
      border-radius: var(--gnc-r-pill);
    }
    .video-subtitle {
      margin-top: 3px;
      font-size: var(--gnc-fs-sm);
      color: var(--gnc-text-muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .header-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }
    .icon-btn {
      border: 1px solid transparent;
      background: transparent;
      color: var(--gnc-text-muted);
      width: 26px;
      height: 26px;
      border-radius: var(--gnc-r-xs);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: background-color 0.15s ease, color 0.15s ease;
    }
    .icon-btn:hover {
      background: var(--gnc-surface-2);
      color: var(--gnc-text);
    }

    .tabs {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 2px;
      background: var(--gnc-surface-2);
      padding: 3px;
      border-radius: var(--gnc-r-sm);
    }
    .tab-btn {
      border: none;
      background: transparent;
      padding: 5px 8px;
      border-radius: var(--gnc-r-xs);
      font-family: inherit;
      font-size: var(--gnc-fs-sm);
      font-weight: 500;
      color: var(--gnc-text-muted);
      cursor: pointer;
    }
    .tab-btn.active {
      background: var(--gnc-surface);
      color: var(--gnc-text);
      font-weight: 600;
      box-shadow: var(--gnc-shadow-sm);
    }

    .section {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .field-label {
      font-size: var(--gnc-fs-sm);
      font-weight: 600;
      color: var(--gnc-text-2);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .hint-text {
      font-size: var(--gnc-fs-xs);
      font-weight: 500;
      color: var(--gnc-text-muted);
    }

    .nb-combo {
      display: flex;
      flex-direction: column;
      gap: 6px;
      position: relative;
    }
    .nb-combo-row {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .nb-combo-control {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      height: 34px;
      padding: 0 6px 0 10px;
      border: 1px solid var(--gnc-border-strong);
      border-radius: var(--gnc-r-sm);
      background: var(--gnc-surface);
      cursor: text;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .nb-combo-control:focus-within,
    .nb-combo-control.is-open,
    .nb-combo-new-btn:focus-visible {
      outline: none;
      border-color: var(--gnc-accent);
      box-shadow: 0 0 0 3px var(--gnc-accent-ring);
    }
    .nb-combo-new-btn {
      flex-shrink: 0;
      height: 34px;
      padding: 0 10px;
      border: 1px solid var(--gnc-border-strong);
      border-radius: var(--gnc-r-sm);
      background: var(--gnc-surface);
      color: var(--gnc-accent);
      font-size: var(--gnc-fs-sm);
      font-weight: 600;
      font-family: inherit;
      white-space: nowrap;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      transition: background-color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
    }
    .nb-combo-new-btn:hover {
      background: var(--gnc-accent-tint);
      border-color: var(--gnc-info-border);
    }
    .nb-combo-new-btn.is-active {
      background: var(--gnc-accent-tint);
      border-color: var(--gnc-accent);
    }
    .nb-combo-icon {
      flex-shrink: 0;
      color: var(--gnc-text-muted);
    }
    .nb-combo-chip {
      flex-shrink: 0;
      max-width: 68%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: var(--gnc-fs-sm);
      font-weight: 500;
      padding: 2px 8px;
      border-radius: var(--gnc-r-xs);
      background: var(--gnc-surface-2);
      color: var(--gnc-text);
    }
    .nb-combo-control.has-chip .nb-combo-chip {
      max-width: calc(100% - 52px);
    }
    .nb-combo-chip.is-new {
      background: var(--gnc-accent-tint);
      color: var(--gnc-accent);
      font-weight: 600;
    }
    .nb-combo-input {
      flex: 1;
      min-width: 48px;
      height: 100%;
      border: none;
      outline: none;
      background: transparent;
      color: var(--gnc-text);
      font-size: var(--gnc-fs-sm);
      font-family: inherit;
    }
    .nb-combo-input::placeholder {
      color: var(--gnc-text-muted);
    }
    .nb-combo-control.has-chip .nb-combo-input {
      min-width: 4px;
    }
    .nb-combo-toggle {
      flex-shrink: 0;
      width: 24px;
      height: 24px;
      border: none;
      border-radius: var(--gnc-r-xs);
      background: transparent;
      color: var(--gnc-text-muted);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .nb-combo-toggle svg {
      transition: transform 0.16s ease;
    }
    .nb-combo-control.is-open .nb-combo-toggle svg {
      transform: rotate(180deg);
    }
    .nb-combo-toggle:hover {
      background: var(--gnc-surface-2);
      color: var(--gnc-text);
    }
    .nb-combo-dropdown {
      display: flex;
      flex-direction: column;
      max-height: 208px;
      border: 1px solid var(--gnc-border);
      border-radius: var(--gnc-r-md);
      background: var(--gnc-surface);
      box-shadow: var(--gnc-shadow-md);
      overflow: hidden;
    }
    .nb-combo-list {
      overflow-y: auto;
      flex: 1;
      min-height: 0;
      padding: 4px;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .nb-combo-empty {
      padding: 12px 8px;
      font-size: var(--gnc-fs-sm);
      color: var(--gnc-text-muted);
      text-align: center;
    }
    .nb-combo-item {
      width: 100%;
      border: none;
      background: transparent;
      color: var(--gnc-text);
      padding: 6px 8px;
      border-radius: var(--gnc-r-xs);
      cursor: pointer;
      font-size: var(--gnc-fs-sm);
      font-family: inherit;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      text-align: left;
    }
    .nb-combo-item:hover,
    .nb-combo-item.is-active {
      background: var(--gnc-surface-2);
    }
    .nb-combo-item.is-selected {
      font-weight: 600;
      background: var(--gnc-surface-3);
    }
    .nb-combo-item-main {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      flex: 1;
    }
    .nb-combo-emoji {
      flex-shrink: 0;
      font-size: var(--gnc-fs-sm);
      line-height: 1;
    }
    .nb-combo-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .nb-combo-mark {
      background: var(--gnc-accent-tint);
      color: var(--gnc-accent);
      padding: 0 1px;
    }
    .nb-combo-meta {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      font-size: var(--gnc-fs-xs);
      color: var(--gnc-text-muted);
    }
    .nb-combo-pill {
      padding: 1px 6px;
      border-radius: var(--gnc-r-pill);
      background: var(--gnc-accent-tint);
      color: var(--gnc-accent);
      font-size: var(--gnc-fs-xs);
      font-weight: 600;
    }
    .nb-combo-check {
      color: var(--gnc-accent);
      display: inline-flex;
      align-items: center;
    }
    .nb-combo-footer {
      border-top: 1px solid var(--gnc-border-subtle);
      padding: 4px;
      background: var(--gnc-surface);
      flex-shrink: 0;
    }
    .nb-combo-create {
      width: 100%;
      border: none;
      background: transparent;
      color: var(--gnc-accent);
      padding: 7px 8px;
      border-radius: var(--gnc-r-xs);
      cursor: pointer;
      font-size: var(--gnc-fs-sm);
      font-weight: 600;
      font-family: inherit;
      display: flex;
      align-items: center;
      gap: 6px;
      text-align: left;
    }
    .nb-combo-create:hover,
    .nb-combo-create.is-active {
      background: var(--gnc-accent-tint);
    }
    .nb-combo-plus {
      display: inline-flex;
      align-items: center;
      flex-shrink: 0;
    }
    .nb-combo-create-text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .options-group {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      font-size: var(--gnc-fs-sm);
    }
    .checkbox-label {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 4px 10px;
      border-radius: var(--gnc-r-pill);
      border: 1px solid var(--gnc-border);
      background: var(--gnc-surface);
      color: var(--gnc-text-muted);
      font-size: var(--gnc-fs-sm);
      font-weight: 500;
      cursor: pointer;
      user-select: none;
      transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }
    .checkbox-label:hover {
      background: var(--gnc-surface-2);
      color: var(--gnc-text-2);
    }
    .checkbox-label:has(input:checked) {
      background: var(--gnc-accent-tint);
      border-color: var(--gnc-info-border);
      color: var(--gnc-accent);
      font-weight: 600;
    }
    .checkbox-label:has(input:focus-visible) {
      box-shadow: 0 0 0 3px var(--gnc-accent-ring);
    }
    .checkbox-label input[type="checkbox"] {
      position: absolute;
      opacity: 0;
      width: 1px;
      height: 1px;
      margin: 0;
      pointer-events: none;
    }
    .checkbox-check {
      display: none;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .checkbox-label:has(input:checked) .checkbox-check {
      display: inline-flex;
    }

    .preview-box {
      padding: 8px 10px;
      border-radius: var(--gnc-r-sm);
      background: var(--gnc-surface-2);
      border: 1px solid var(--gnc-border);
      font-size: var(--gnc-fs-sm);
      color: var(--gnc-text-2);
      word-break: break-all;
      max-height: 76px;
      overflow-y: auto;
    }
    .preview-link-row {
      display: flex;
      align-items: flex-start;
      gap: 6px;
    }

    .primary-btn {
      width: 100%;
      height: 36px;
      border: none;
      border-radius: var(--gnc-r-sm);
      background: var(--gnc-cta-bg);
      color: var(--gnc-cta-text);
      font-family: inherit;
      font-size: var(--gnc-fs-base);
      font-weight: 600;
      cursor: pointer;
      transition: background-color 0.15s ease;
    }
    .primary-btn:hover:not(:disabled) {
      background: var(--gnc-cta-hover);
    }
    .primary-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }
    .secondary-btn {
      width: 100%;
      min-height: 34px;
      padding: 6px 10px;
      border: 1px solid var(--gnc-accent);
      border-radius: var(--gnc-r-sm);
      background: var(--gnc-accent-tint);
      color: var(--gnc-accent);
      font-family: inherit;
      font-size: var(--gnc-fs-sm);
      font-weight: 600;
      cursor: pointer;
    }
    .secondary-btn:hover:not(:disabled) {
      background: var(--gnc-surface-3);
    }
    .secondary-btn:disabled {
      opacity: 0.55;
      cursor: not-allowed;
    }

    .status-box {
      border-radius: var(--gnc-r-md);
      padding: 9px 10px;
      font-size: var(--gnc-fs-sm);
      display: none;
      flex-direction: column;
      gap: 8px;
    }
    .status-box.visible {
      display: flex;
    }
    .status-box.info {
      background: var(--gnc-info-bg);
      border: 1px solid var(--gnc-info-border);
      color: var(--gnc-info-text);
    }
    .status-box.success {
      background: var(--gnc-success-bg);
      border: 1px solid var(--gnc-success-border);
      color: var(--gnc-success-text);
    }
    .status-box.warn {
      background: var(--gnc-warn-bg);
      border: 1px solid var(--gnc-warn-border);
      color: var(--gnc-warn-text);
    }
    .status-box.error {
      background: var(--gnc-error-bg);
      border: 1px solid var(--gnc-error-border);
      color: var(--gnc-error-text);
    }
    .status-row {
      display: flex;
      align-items: flex-start;
      gap: 7px;
    }
    .status-icon {
      display: inline-flex;
      flex-shrink: 0;
      margin-top: 2px;
    }
    .status-text {
      flex: 1;
      min-width: 0;
      word-break: break-word;
      line-height: 1.45;
    }
    .status-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }
    .status-actions:empty {
      display: none;
    }
    .action-link {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 30px;
      padding: 0 11px;
      border-radius: var(--gnc-r-xs);
      background: var(--gnc-success-solid);
      color: var(--gnc-cta-text);
      text-decoration: none;
      font-weight: 600;
      font-size: var(--gnc-fs-sm);
    }
    .status-box.error .action-link,
    .status-box.warn .action-link {
      background: var(--gnc-cta-bg);
    }
    .mini-btn {
      height: 30px;
      padding: 0 11px;
      border-radius: var(--gnc-r-xs);
      border: 1px solid var(--gnc-border-strong);
      background: transparent;
      color: var(--gnc-text);
      font-family: inherit;
      font-size: var(--gnc-fs-sm);
      font-weight: 600;
      cursor: pointer;
    }
    .mini-btn:hover {
      background: var(--gnc-surface-2);
    }
    button:focus-visible,
    a:focus-visible {
      outline: none;
      box-shadow: 0 0 0 3px var(--gnc-accent-ring);
    }
  `;

  const TOAST_CSS = `
    :host {
      --gnc-surface: #ffffff;
      --gnc-surface-2: #f0f4f9;
      --gnc-border: #e1e6ee;
      --gnc-text: #1b1c1d;
      --gnc-text-muted: #686d76;
      --gnc-cta-bg: #1a73e8;
      --gnc-cta-text: #ffffff;
      --gnc-info-solid: #1a73e8;
      --gnc-info-text: #1967d2;
      --gnc-success-solid: #188038;
      --gnc-success-text: #137333;
      --gnc-error-border: #f4c7c3;
      --gnc-error-solid: #c5221f;
      --gnc-error-text: #b3261e;
      --gnc-shadow-md: 0 6px 18px rgba(15, 23, 42, 0.10);
      --gnc-fs-sm: 12px;
      --gnc-r-lg: 12px;
      --gnc-r-xs: 6px;
      position: fixed;
      top: 18px;
      right: 18px;
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    }
    :host(.bili2nlm-dark) {
      --gnc-surface: #1c1f26;
      --gnc-surface-2: #252932;
      --gnc-border: #2d323c;
      --gnc-text: #e8eaed;
      --gnc-text-muted: #9aa0a6;
      --gnc-info-solid: #8ab4f8;
      --gnc-info-text: #8ab4f8;
      --gnc-success-solid: #81c995;
      --gnc-success-text: #81c995;
      --gnc-error-border: rgba(242, 139, 130, 0.28);
      --gnc-error-solid: #f28b82;
      --gnc-error-text: #f28b82;
      --gnc-shadow-md: 0 8px 24px rgba(0, 0, 0, 0.45);
    }
    *, *::before, *::after {
      box-sizing: border-box;
    }
    .ui-icon {
      flex-shrink: 0;
      display: block;
    }
    .toast {
      display: flex;
      align-items: center;
      gap: 9px;
      max-width: 376px;
      padding: 10px 12px;
      border-radius: var(--gnc-r-lg);
      border: 1px solid var(--gnc-border);
      border-left: 3px solid var(--gnc-info-solid);
      background: var(--gnc-surface);
      color: var(--gnc-text);
      box-shadow: var(--gnc-shadow-md);
      font-size: var(--gnc-fs-sm);
      line-height: 1.45;
    }
    .toast-icon {
      display: inline-flex;
      flex-shrink: 0;
      color: var(--gnc-info-text);
    }
    .toast.success {
      border-left-color: var(--gnc-success-solid);
    }
    .toast.success .toast-icon {
      color: var(--gnc-success-text);
    }
    .toast.error {
      border-color: var(--gnc-error-border);
      border-left-color: var(--gnc-error-solid);
      color: var(--gnc-error-text);
    }
    .toast.error .toast-icon {
      color: var(--gnc-error-text);
    }
    .toast-msg {
      flex: 1;
      min-width: 0;
      word-break: break-word;
    }
    .toast-link {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 30px;
      border: none;
      padding: 0 10px;
      border-radius: var(--gnc-r-xs);
      background: var(--gnc-success-solid);
      color: var(--gnc-cta-text);
      text-decoration: none;
      font-family: inherit;
      font-size: var(--gnc-fs-sm);
      font-weight: 600;
      cursor: pointer;
    }
    :host(.bili2nlm-dark) .toast.success .toast-link {
      background: var(--gnc-cta-bg);
    }
    .toast-link.is-action {
      background: var(--gnc-cta-bg);
    }
    .toast-close {
      width: 24px;
      height: 24px;
      border: none;
      border-radius: var(--gnc-r-xs);
      background: transparent;
      color: var(--gnc-text-muted);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .toast-close:hover {
      background: var(--gnc-surface-2);
      color: var(--gnc-text);
    }
  `;

  const ICON_DEFS = Object.freeze({
    notebook: [
      ['rect', { x: '4', y: '3', width: '16', height: '18', rx: '3' }],
      ['path', { d: 'M8 8h8M8 12h8M8 16h5' }],
    ],
    refresh: [
      ['path', { d: 'M21 12a9 9 0 1 1-2.64-6.36L21 8' }],
      ['path', { d: 'M21 3v5h-5' }],
    ],
    close: [['path', { d: 'M18 6 6 18M6 6l12 12' }]],
    check: [['path', { d: 'M20 6 9 17l-5-5' }]],
    external: [
      ['path', { d: 'M15 3h6v6' }],
      ['path', { d: 'M10 14 21 3' }],
      ['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }],
    ],
    info: [
      ['circle', { cx: '12', cy: '12', r: '9' }],
      ['path', { d: 'M12 16v-4M12 8h.01' }],
    ],
    success: [
      ['circle', { cx: '12', cy: '12', r: '9' }],
      ['path', { d: 'm9 12 2 2 4-4' }],
    ],
    warn: [
      ['circle', { cx: '12', cy: '12', r: '9' }],
      ['path', { d: 'M12 8v4M12 16h.01' }],
    ],
    error: [
      ['circle', { cx: '12', cy: '12', r: '9' }],
      ['path', { d: 'm15 9-6 6M9 9l6 6' }],
    ],
  });

  function createIcon(name, size = 14) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'ui-icon');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const [tag, attrs] of ICON_DEFS[name] || ICON_DEFS.info) {
      const node = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, v);
      }
      svg.appendChild(node);
    }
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
      if (bg) return 0.2126 * bg.r + 0.7152 * bg.g + 0.0722 * bg.b < 120;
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
    createIcon,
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

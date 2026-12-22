/**
 * 扩展页面（Popup 与本地文件导入页）共享的 DOM、图标与状态提示辅助模块
 */
import {
  getNotebookHomeUrlForSettings,
  isOfficialApiMode,
} from '../utils/notebook-provider.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_SPECS = Object.freeze({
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
  close: [['path', { d: 'M18 6 6 18M6 6l12 12' }]],
  notebook: [
    ['rect', { x: '4', y: '3', width: '16', height: '18', rx: '3' }],
    ['path', { d: 'M8 8h8M8 12h8M8 16h5' }],
  ],
});

export function clearEl(el) {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

export function createEl(tag, className = '', text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

export function createUiIcon(kind, size = 14) {
  const svg = document.createElementNS(SVG_NS, 'svg');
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

  for (const [tag, attrs] of ICON_SPECS[kind] || ICON_SPECS.info) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    svg.appendChild(node);
  }
  return svg;
}

export function createLinkAction(url, text = '打开笔记本') {
  const a = createEl('a', 'clip-link');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  const cleanText = String(text || '打开笔记本').replace(/\s*↗$/, '');
  a.append(createEl('span', '', cleanText), createUiIcon('external', 12));
  return a;
}

export function createBtnAction(text, onClick, className = 'btn-mini') {
  const btn = createEl('button', className, text);
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

export function renderStatusBox({ boxEl, iconEl, textEl, actionsEl }, phase, message, actions = []) {
  boxEl.className = `clip-status ${phase}`;
  if (iconEl) {
    clearEl(iconEl);
    iconEl.appendChild(createUiIcon(phase, 14));
  }
  textEl.textContent = message;
  clearEl(actionsEl);
  for (const act of actions) {
    actionsEl.appendChild(act);
  }
  boxEl.classList.remove('hidden');
}

export function buildErrorActions({
  errInfo,
  settings,
  onRequestPermission,
  onOpenSettings,
  retryFn,
}) {
  const isOfficial = isOfficialApiMode(settings);
  const code = errInfo?.errorCode || '';
  const actions = [];

  if (code === 'PERMISSION_REQUIRED' && onRequestPermission) {
    actions.push(createBtnAction('授权', () => onRequestPermission()));
  } else if (!isOfficial && (code === 'AUTH_REQUIRED' || code === 'PAGE_DRIFT')) {
    const loginUrl = errInfo?.notebookHomeUrl || getNotebookHomeUrlForSettings(settings);
    actions.push(createLinkAction(loginUrl, '登录 Gemini Notebook'));
  } else if (
    onOpenSettings &&
    (code === 'CONFIG_REQUIRED' ||
      code === 'PERMISSION_DENIED' ||
      (isOfficial && code === 'AUTH_REQUIRED'))
  ) {
    actions.push(createBtnAction('前往设置', () => onOpenSettings()));
  }

  if (retryFn) {
    actions.push(createBtnAction('重试', retryFn));
  }
  return actions;
}

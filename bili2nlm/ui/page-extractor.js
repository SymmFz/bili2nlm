/**
 * 按需注入的通用网页正文提取器（activeTab + scripting.executeScript）
 * 提取当前已渲染页面的标题、URL、Markdown 正文与当前选区文本
 */
(() => {
  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'SVG',
    'CANVAS',
    'IFRAME',
    'NAV',
    'ASIDE',
    'FOOTER',
    'FORM',
    'BUTTON',
    'INPUT',
    'SELECT',
    'TEXTAREA',
    'TEMPLATE',
  ]);

  const MAX_CHARS = 200000;

  function isHiddenElement(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return true;
    try {
      const st = getComputedStyle(el);
      return st.display === 'none' || st.visibility === 'hidden';
    } catch {
      return false;
    }
  }

  function pickContentRoot() {
    const selectors = [
      'article',
      'main',
      '[role="main"]',
      '.markdown-body',
      '.article-content',
      '.post-content',
      '.entry-content',
      '#article',
      '#content',
      '#main',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && (el.innerText || el.textContent || '').trim().length >= 120) {
        return el;
      }
    }
    return document.body || document.documentElement;
  }

  function inlineChildren(node) {
    let out = '';
    for (const child of node.childNodes) {
      out += renderNode(child);
    }
    return out;
  }

  function renderNode(node) {
    if (!node) return '';
    if (node.nodeType === 3) {
      return node.nodeValue.replace(/[ \t\r\n]+/g, ' ');
    }
    if (node.nodeType !== 1) return '';

    const tag = node.tagName.toUpperCase();
    if (SKIP_TAGS.has(tag) || isHiddenElement(node)) return '';

    if (tag === 'BR') return '\n';
    if (tag === 'HR') return '\n\n---\n\n';

    if (/^H[1-6]$/.test(tag)) {
      const level = Number(tag[1]);
      const text = inlineChildren(node).trim();
      return text ? `\n\n${'#'.repeat(level)} ${text}\n\n` : '';
    }

    if (tag === 'PRE') {
      const code = (node.textContent || '').replace(/\r\n?/g, '\n').trim();
      return code ? `\n\n\`\`\`\n${code}\n\`\`\`\n\n` : '';
    }

    if (tag === 'CODE') {
      const text = (node.textContent || '').trim();
      return text ? `\`${text}\`` : '';
    }

    if (tag === 'BLOCKQUOTE') {
      const text = inlineChildren(node).trim();
      if (!text) return '';
      const quoted = text
        .split(/\n+/)
        .map((line) => `> ${line.trim()}`)
        .join('\n');
      return `\n\n${quoted}\n\n`;
    }

    if (tag === 'A') {
      const text = inlineChildren(node).trim();
      const href = node.getAttribute('href') || '';
      if (!text) return '';
      if (/^https?:\/\//i.test(href)) {
        return `[${text}](${href})`;
      }
      return text;
    }

    if (tag === 'STRONG' || tag === 'B') {
      const text = inlineChildren(node).trim();
      return text ? `**${text}**` : '';
    }

    if (tag === 'EM' || tag === 'I') {
      const text = inlineChildren(node).trim();
      return text ? `*${text}*` : '';
    }

    if (tag === 'LI') {
      const text = inlineChildren(node).trim();
      return text ? `- ${text}\n` : '';
    }

    if (tag === 'UL' || tag === 'OL') {
      const body = inlineChildren(node).trim();
      return body ? `\n\n${body}\n\n` : '';
    }

    if (tag === 'TR') {
      const cells = Array.from(node.children)
        .filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
        .map((c) => inlineChildren(c).trim())
        .filter(Boolean);
      return cells.length > 0 ? `${cells.join(' | ')}\n` : '';
    }

    const isBlock = /^(P|DIV|SECTION|ARTICLE|MAIN|HEADER|FIGCAPTION|TABLE|TBODY|THEAD|DL|DT|DD)$/.test(
      tag
    );
    const inner = inlineChildren(node);
    return isBlock ? `\n\n${inner.trim()}\n\n` : inner;
  }

  function extractTitle() {
    const og = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim();
    if (og) return og;
    const h1 = document.querySelector('h1')?.textContent?.trim();
    if (h1 && h1.length <= 180) return h1;
    return document.title?.trim() || location.hostname || '网页剪藏';
  }

  function extractPageContent() {
    const root = pickContentRoot();
    let markdown = root ? renderNode(root) : '';
    markdown = markdown
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .split('\n')
      .map((line) => line.trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (markdown.length < 80) {
      markdown = String(document.body?.innerText || '')
        .replace(/\r\n?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }

    if (markdown.length > MAX_CHARS) {
      markdown = `${markdown.slice(0, MAX_CHARS)}\n\n…（正文过长已截断）`;
    }

    const selection = window.getSelection?.()?.toString?.()?.trim() || '';
    return {
      title: extractTitle(),
      url: location.href,
      markdown,
      selection,
    };
  }

  globalThis.__GNC_EXTRACT_PAGE__ = extractPageContent;
  return extractPageContent();
})();

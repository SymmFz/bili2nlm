/**
 * 按需注入的通用网页正文提取器（activeTab + scripting.executeScript）
 * 依赖前置注入的 vendor/Readability.js（@mozilla/readability）与 vendor/turndown.js（TurndownService）
 * - 优先通过 Readability 去噪提取正文，非文章页自动回退至语义根节点
 * - 通过 Turndown 转为标准 Markdown（含 GFM 表格、代码块语言标识与相对链接绝对化）
 */
(() => {
  const SKIP_TAGS = [
    'script',
    'style',
    'noscript',
    'svg',
    'canvas',
    'iframe',
    'nav',
    'aside',
    'footer',
    'form',
    'button',
    'input',
    'select',
    'textarea',
    'template',
  ];

  const MAX_CHARS = 200000;

  function resolveAbsoluteUrl(rawHref) {
    const href = String(rawHref || '').trim();
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return '';
    try {
      const resolved = new URL(href, location.href);
      return resolved.protocol === 'http:' || resolved.protocol === 'https:' ? resolved.href : '';
    } catch {
      return '';
    }
  }

  function pickFallbackRoot() {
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

  function parseHtmlToBody(html) {
    try {
      const parsed = new DOMParser().parseFromString(String(html || ''), 'text/html');
      return parsed?.body || null;
    } catch {
      return null;
    }
  }

  function extractWithReadability() {
    const ReadabilityCtor = globalThis.Readability;
    if (typeof ReadabilityCtor !== 'function') return null;
    try {
      const docClone = document.cloneNode(true);
      const article = new ReadabilityCtor(docClone).parse();
      if (!article?.content || (article.textContent || '').trim().length < 80) {
        return null;
      }
      const body = parseHtmlToBody(article.content);
      if (!body) return null;
      return {
        title: String(article.title || '').trim(),
        node: body,
      };
    } catch {
      return null;
    }
  }

  function detectCodeLang(node) {
    const cls = `${node?.className || ''} ${node?.firstElementChild?.className || ''}`;
    const match = cls.match(/(?:^|\s)(?:language|lang)-([A-Za-z0-9_+#.-]+)/i);
    return match ? match[1].toLowerCase() : '';
  }

  function renderTableRow(tr, turndown) {
    const cells = Array.from(tr.children)
      .filter((c) => c.tagName === 'TD' || c.tagName === 'TH')
      .map((c) =>
        turndown
          .turndown(c)
          .replace(/\r?\n+/g, ' ')
          .replace(/\|/g, '\\|')
          .trim()
      );
    return cells;
  }

  function createTurndown() {
    const TurndownCtor = globalThis.TurndownService;
    if (typeof TurndownCtor !== 'function') return null;

    const td = new TurndownCtor({
      headingStyle: 'atx',
      hr: '---',
      bulletListMarker: '-',
      codeBlockStyle: 'fenced',
      emDelimiter: '*',
    });

    td.remove(SKIP_TAGS);

    td.addRule('fencedCodeWithLang', {
      filter: (node) => node.nodeName === 'PRE',
      replacement: (_content, node) => {
        const codeNode = node.querySelector('code') || node;
        const rawCode = String(codeNode.textContent || '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
        if (!rawCode.trim()) return '';
        const lang = detectCodeLang(node);
        const fence = rawCode.includes('```') ? '~~~~' : '```';
        return `\n\n${fence}${lang}\n${rawCode}\n${fence}\n\n`;
      },
    });

    td.addRule('absoluteLinks', {
      filter: (node) => node.nodeName === 'A' && node.getAttribute('href'),
      replacement: (content, node) => {
        const text = content.trim();
        if (!text) return '';
        const absUrl = resolveAbsoluteUrl(node.getAttribute('href'));
        return absUrl ? `[${text}](${absUrl})` : text;
      },
    });

    td.addRule('gfmTable', {
      filter: 'table',
      replacement: (_content, node) => {
        const rows = Array.from(node.querySelectorAll('tr'))
          .map((tr) => renderTableRow(tr, td))
          .filter((cells) => cells.length > 0);
        if (rows.length === 0) return '';
        const colCount = Math.max(...rows.map((r) => r.length));
        const padRow = (cells) => {
          const padded = cells.slice();
          while (padded.length < colCount) padded.push('');
          return `| ${padded.join(' | ')} |`;
        };
        const header = padRow(rows[0]);
        const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
        const body = rows.slice(1).map(padRow);
        return `\n\n${[header, sep, ...body].join('\n')}\n\n`;
      },
    });

    return td;
  }

  function extractTitle(readabilityTitle) {
    if (readabilityTitle) return readabilityTitle;
    const og = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim();
    if (og) return og;
    const h1 = document.querySelector('h1')?.textContent?.trim();
    if (h1 && h1.length <= 180) return h1;
    return document.title?.trim() || location.hostname || '网页剪藏';
  }

  function cleanMarkdown(raw) {
    return String(raw || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .split('\n')
      .map((line) => line.trimEnd())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function extractPageContent() {
    const readabilityResult = extractWithReadability();
    const targetNode = readabilityResult?.node || pickFallbackRoot();
    const td = createTurndown();

    let markdown = '';
    if (targetNode && td) {
      try {
        markdown = cleanMarkdown(td.turndown(targetNode));
      } catch {
        markdown = '';
      }
    }

    if (markdown.length < 80) {
      markdown = cleanMarkdown(document.body?.innerText || targetNode?.textContent || '');
    }

    if (markdown.length > MAX_CHARS) {
      markdown = `${markdown.slice(0, MAX_CHARS)}\n\n…（正文过长已截断）`;
    }

    const selection = window.getSelection?.()?.toString?.()?.trim() || '';
    return {
      title: extractTitle(readabilityResult?.title),
      url: location.href,
      markdown,
      selection,
    };
  }

  globalThis.__GNC_EXTRACT_PAGE__ = extractPageContent;
  return extractPageContent();
})();

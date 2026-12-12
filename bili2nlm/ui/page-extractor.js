/**
 * 按需注入的通用网页正文提取器（activeTab + scripting.executeScript）
 * 依赖前置注入的 vendor/defuddle.full.js（Obsidian Web Clipper / Defuddle）
 * - 优先通过 Defuddle 提取正文并转为标准 Markdown（含代码块、公式、GFM 表格与站点特化规则）
 * - 非文章页或提取结果过短时自动回退至页面可见文本
 */
(() => {
  const MAX_CHARS = 200000;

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

  function extractTitle(defuddleTitle) {
    const clean = String(defuddleTitle || '').trim();
    if (clean) return clean;
    const og = document.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim();
    if (og) return og;
    const h1 = document.querySelector('h1')?.textContent?.trim();
    if (h1 && h1.length <= 180) return h1;
    return document.title?.trim() || location.hostname || '网页剪藏';
  }

  function extractWithDefuddle() {
    const DefuddleCtor = globalThis.Defuddle;
    if (typeof DefuddleCtor !== 'function') return null;
    try {
      const result = new DefuddleCtor(document, {
        url: location.href,
        markdown: true,
        useAsync: false,
      }).parse();
      if (!result) return null;
      return {
        title: String(result.title || '').trim(),
        markdown: cleanMarkdown(result.contentMarkdown || result.content || ''),
      };
    } catch {
      return null;
    }
  }

  function extractPageContent() {
    const extracted = extractWithDefuddle();
    let markdown = extracted?.markdown || '';

    if (markdown.length < 80) {
      markdown = cleanMarkdown(document.body?.innerText || document.documentElement?.textContent || '');
    }

    if (markdown.length > MAX_CHARS) {
      markdown = `${markdown.slice(0, MAX_CHARS)}\n\n…（正文过长已截断）`;
    }

    const selection = window.getSelection?.()?.toString?.()?.trim() || '';
    return {
      title: extractTitle(extracted?.title),
      url: location.href,
      markdown,
      selection,
    };
  }

  globalThis.__GNC_EXTRACT_PAGE__ = extractPageContent;
  return extractPageContent();
})();

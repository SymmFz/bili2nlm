import assert from 'node:assert/strict';
import test from 'node:test';

import { DEFAULT_SETTINGS, normalizeSettings } from '../bili2nlm/utils/storage.js';
import {
  cleanExtractedMarkdown,
  formatClippedPageDocument,
} from '../bili2nlm/utils/web-clipper.js';

test('cleanExtractedMarkdown normalizes CRLF, collapses extra blank lines, and strips zero-width chars', () => {
  const dirty = 'Line 1\u200B  \r\n\r\n\r\n\r\nLine 2\uFEFF\t\r\n';
  assert.equal(cleanExtractedMarkdown(dirty), 'Line 1\n\nLine 2');
});

test('formatClippedPageDocument formats article and selection for plain and markdown modes', () => {
  const mdArticle = formatClippedPageDocument({
    title: '文章标题',
    url: 'https://example.com/post',
    bodyMarkdown: '第一段\n第二段',
    targetFormat: 'markdown',
  });
  assert.ok(mdArticle.startsWith('# 文章标题\n\n- **来源链接**：https://example.com/post\n\n---\n\n'));
  assert.ok(mdArticle.includes('第一段\n第二段'));

  const plainSelection = formatClippedPageDocument({
    title: '页面标题',
    url: 'https://example.com/post',
    selectionText: '第一句\n第二句',
    targetFormat: 'plain',
  });
  assert.ok(plainSelection.includes('- **剪藏类型**：选中文本'));
  assert.ok(plainSelection.includes('第一句\n\n第二句'));
});

test('storage normalizes webClipMode and lastNotebook fields', () => {
  assert.equal(DEFAULT_SETTINGS.webClipMode, 'url');
  assert.equal(DEFAULT_SETTINGS.lastNotebookId, '');
  assert.equal(DEFAULT_SETTINGS.lastNotebookTitle, '');

  const normalized = normalizeSettings({
    webClipMode: 'article',
    lastNotebookId: '  nb-123  ',
    lastNotebookTitle: '  研究笔记  ',
  });
  assert.equal(normalized.webClipMode, 'article');
  assert.equal(normalized.lastNotebookId, 'nb-123');
  assert.equal(normalized.lastNotebookTitle, '研究笔记');

  assert.equal(normalizeSettings({ webClipMode: 'other' }).webClipMode, 'url');
});

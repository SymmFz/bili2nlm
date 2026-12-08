import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_SETTINGS,
  mergeSettingsPatch,
  normalizeSettings,
} from '../bili2nlm/utils/storage.js';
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

test('mergeSettingsPatch clears lastNotebook fields on account or engine switch', () => {
  const prev = normalizeSettings({
    apiMode: 'legacy',
    googleAccountIndex: 0,
    lastNotebookId: 'nb-old',
    lastNotebookTitle: '旧笔记本',
  });

  const keepRes = mergeSettingsPatch(prev, { compactTrigger: true });
  assert.equal(keepRes.accountSwitched, false);
  assert.equal(keepRes.menuTitleChanged, false);
  assert.equal(keepRes.next.lastNotebookId, 'nb-old');
  assert.equal(keepRes.next.lastNotebookTitle, '旧笔记本');

  const accountSwitch = mergeSettingsPatch(prev, { googleAccountIndex: 2 });
  assert.equal(accountSwitch.accountSwitched, true);
  assert.equal(accountSwitch.menuTitleChanged, true);
  assert.equal(accountSwitch.next.lastNotebookId, '');
  assert.equal(accountSwitch.next.lastNotebookTitle, '');

  const modeSwitch = mergeSettingsPatch(prev, { apiMode: 'official' });
  assert.equal(modeSwitch.accountSwitched, true);
  assert.equal(modeSwitch.menuTitleChanged, true);
  assert.equal(modeSwitch.next.lastNotebookId, '');
  assert.equal(modeSwitch.next.lastNotebookTitle, '');
});

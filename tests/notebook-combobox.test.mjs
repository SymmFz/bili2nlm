import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function loadComboboxModule() {
  const code = readFileSync(new URL('../bili2nlm/ui/notebook-combobox.js', import.meta.url), 'utf8');
  const sandbox = {};
  new Function('globalThis', code)(sandbox);
  return sandbox.__GNC_NOTEBOOK_COMBOBOX__;
}

const { computeComboboxViewModel, resolveQuickCreateAction } = loadComboboxModule();

const SAMPLE_NOTEBOOKS = [
  { id: 'nb-1', title: '前端工程化', emoji: '📓', sourceCount: 3 },
  { id: 'nb-2', title: 'AI 论文精读', emoji: '🤖', sourceCount: 8 },
  { id: 'nb-3', title: '学习 AI 工具', emoji: '🛠️', sourceCount: 2 },
  { id: 'nb-4', title: 'Claude Docs', emoji: '📚', sourceCount: 1 },
];

test('empty query pins lastNotebookId first and offers defaultNewTitle in footer', () => {
  const vmRes = computeComboboxViewModel({
    notebooks: SAMPLE_NOTEBOOKS,
    query: '',
    lastNotebookId: 'nb-3',
    defaultNewTitle: '当前页面标题',
  });

  assert.equal(vmRes.items[0].id, 'nb-3');
  assert.equal(vmRes.items[0].isLastUsed, true);
  assert.equal(vmRes.items.length, 4);
  assert.deepEqual(vmRes.createOption, { title: '当前页面标题', isFromQuery: false });
  assert.equal(vmRes.totalNavigable, 5);
});

test('partial query ranks prefix match before contains match and shows create option for query', () => {
  const vmRes = computeComboboxViewModel({
    notebooks: SAMPLE_NOTEBOOKS,
    query: 'ai',
    lastNotebookId: 'nb-3',
    defaultNewTitle: '默认标题',
  });

  assert.deepEqual(
    vmRes.items.map((n) => n.id),
    ['nb-2', 'nb-3']
  );
  assert.equal(vmRes.exactMatch, false);
  assert.deepEqual(vmRes.createOption, { title: 'ai', isFromQuery: true });
});

test('exact case-insensitive query match hides create option to prevent duplicates', () => {
  const vmRes = computeComboboxViewModel({
    notebooks: SAMPLE_NOTEBOOKS,
    query: '  claude docs ',
    lastNotebookId: '',
    defaultNewTitle: '默认标题',
  });

  assert.deepEqual(
    vmRes.items.map((n) => n.id),
    ['nb-4']
  );
  assert.equal(vmRes.exactMatch, true);
  assert.equal(vmRes.createOption, null);
  assert.equal(vmRes.totalNavigable, 1);
});

test('zero matches leaves only the create option as navigable index 0', () => {
  const vmRes = computeComboboxViewModel({
    notebooks: SAMPLE_NOTEBOOKS,
    query: 'Rust 异步编程',
    lastNotebookId: 'nb-1',
    defaultNewTitle: '默认标题',
  });

  assert.equal(vmRes.items.length, 0);
  assert.deepEqual(vmRes.createOption, { title: 'Rust 异步编程', isFromQuery: true });
  assert.equal(vmRes.totalNavigable, 1);
});

test('quick create in existing mode switches to create using defaultNewTitle or fallback', () => {
  assert.deepEqual(
    resolveQuickCreateAction({
      mode: 'existing',
      open: false,
      query: '',
      notebooks: SAMPLE_NOTEBOOKS,
      selectedNotebookId: 'nb-1',
      defaultNewTitle: '  视频标题  ',
    }),
    { action: 'create', title: '视频标题' }
  );

  assert.deepEqual(
    resolveQuickCreateAction({
      mode: 'existing',
      open: false,
      notebooks: SAMPLE_NOTEBOOKS,
      defaultNewTitle: '   ',
    }),
    { action: 'create', title: '新建笔记本' }
  );
});

test('quick create in new mode toggles back to existing with selected, last, then first fallback', () => {
  assert.deepEqual(
    resolveQuickCreateAction({
      mode: 'new',
      open: false,
      notebooks: SAMPLE_NOTEBOOKS,
      selectedNotebookId: 'nb-2',
      lastNotebookId: 'nb-3',
    }),
    { action: 'existing', notebook: SAMPLE_NOTEBOOKS[1] }
  );

  assert.deepEqual(
    resolveQuickCreateAction({
      mode: 'new',
      open: false,
      notebooks: SAMPLE_NOTEBOOKS,
      selectedNotebookId: 'missing',
      lastNotebookId: 'nb-3',
    }),
    { action: 'existing', notebook: SAMPLE_NOTEBOOKS[2] }
  );

  assert.deepEqual(
    resolveQuickCreateAction({
      mode: 'new',
      open: false,
      notebooks: SAMPLE_NOTEBOOKS,
      selectedNotebookId: '',
      lastNotebookId: 'missing',
    }),
    { action: 'existing', notebook: SAMPLE_NOTEBOOKS[0] }
  );
});

test('quick create while dropdown is open with query creates using trimmed query even in new mode', () => {
  assert.deepEqual(
    resolveQuickCreateAction({
      mode: 'new',
      open: true,
      query: '  自定义笔记本  ',
      notebooks: SAMPLE_NOTEBOOKS,
      selectedNotebookId: 'nb-1',
      defaultNewTitle: '默认标题',
    }),
    { action: 'create', title: '自定义笔记本' }
  );
});

test('quick create in new mode with no existing notebooks stays in create mode', () => {
  assert.deepEqual(
    resolveQuickCreateAction({
      mode: 'new',
      open: false,
      query: '',
      notebooks: [],
      defaultNewTitle: '默认标题',
    }),
    { action: 'create', title: '默认标题' }
  );

  assert.deepEqual(
    resolveQuickCreateAction({
      mode: 'new',
      open: false,
      query: '',
      notebooks: [],
      defaultNewTitle: '默认标题',
      newNotebookTitle: '  自定义标题  ',
    }),
    { action: 'create', title: '自定义标题' }
  );
});

test('quick create while dropdown is open with exact-match query selects existing notebook', () => {
  assert.deepEqual(
    resolveQuickCreateAction({
      mode: 'new',
      open: true,
      query: '  claude docs ',
      notebooks: SAMPLE_NOTEBOOKS,
      selectedNotebookId: 'nb-1',
      defaultNewTitle: '默认标题',
    }),
    { action: 'existing', notebook: SAMPLE_NOTEBOOKS[3] }
  );
});

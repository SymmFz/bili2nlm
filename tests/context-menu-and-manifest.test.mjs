import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';

import {
  PENDING_SELECTION_STORAGE_KEY,
  PENDING_SELECTION_TTL_MS,
  buildContextMenuSpecs,
  dequeuePendingSelection,
  dispatchToTabClipper,
  enqueuePendingSelection,
  extractPageFromTab,
  handleContextMenuClick,
  openLocalFileImporter,
} from '../bili2nlm/utils/context-menus.js';
import {
  CONTEXT_MENU_IDS,
  resolveContextMenuRoute,
} from '../bili2nlm/utils/web-clipper.js';

test('resolveContextMenuRoute handles quick, first-time quick fallback, and picker routes', () => {
  assert.deepEqual(
    resolveContextMenuRoute({
      menuItemId: CONTEXT_MENU_IDS.QUICK_PAGE_URL,
      lastNotebookId: 'nb-1',
    }),
    { mode: 'quick', sourceType: 'page_url', fallbackToPicker: false }
  );

  assert.deepEqual(
    resolveContextMenuRoute({
      menuItemId: CONTEXT_MENU_IDS.QUICK_SELECTION,
      lastNotebookId: '',
    }),
    { mode: 'picker', sourceType: 'selection', fallbackToPicker: true }
  );

  assert.deepEqual(
    resolveContextMenuRoute({
      menuItemId: CONTEXT_MENU_IDS.PICK_LINK,
      lastNotebookId: 'nb-1',
    }),
    { mode: 'picker', sourceType: 'link', fallbackToPicker: false }
  );

  assert.equal(resolveContextMenuRoute({ menuItemId: 'unknown', lastNotebookId: 'nb-1' }), null);

  assert.deepEqual(
    resolveContextMenuRoute({
      menuItemId: CONTEXT_MENU_IDS.LOCAL_FILE_IMPORT,
      lastNotebookId: '',
    }),
    { mode: 'file_importer', sourceType: 'local_file_import', fallbackToPicker: false }
  );

  assert.deepEqual(
    resolveContextMenuRoute({
      menuItemId: CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION,
      lastNotebookId: 'nb-1',
    }),
    { mode: 'quick', sourceType: 'local_selection', fallbackToPicker: false }
  );

  assert.deepEqual(
    resolveContextMenuRoute({
      menuItemId: CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION,
      lastNotebookId: '',
    }),
    { mode: 'picker', sourceType: 'local_selection', fallbackToPicker: true }
  );
});

test('buildContextMenuSpecs builds dynamic notebook labels and truncates long titles', () => {
  const noHistory = buildContextMenuSpecs('');
  const quickPageNoHist = noHistory.find((m) => m.id === CONTEXT_MENU_IDS.QUICK_PAGE_URL);
  assert.equal(quickPageNoHist.title, '导入网页链接…');

  const localRoot = noHistory.find((m) => m.id === CONTEXT_MENU_IDS.LOCAL_ROOT);
  assert.deepEqual(localRoot.documentUrlPatterns, ['file:///*']);
  const localImport = noHistory.find((m) => m.id === CONTEXT_MENU_IDS.LOCAL_FILE_IMPORT);
  assert.equal(localImport.parentId, CONTEXT_MENU_IDS.LOCAL_ROOT);
  const localSelNoHist = noHistory.find((m) => m.id === CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION);
  assert.equal(localSelNoHist.title, '导入选中文本…');

  const longTitle = '这是一个非常非常长的笔记本标题用来测试截断效果';
  const withHistory = buildContextMenuSpecs(longTitle);
  const quickPage = withHistory.find((m) => m.id === CONTEXT_MENU_IDS.QUICK_PAGE_URL);
  const quickSel = withHistory.find((m) => m.id === CONTEXT_MENU_IDS.QUICK_SELECTION);
  const quickLink = withHistory.find((m) => m.id === CONTEXT_MENU_IDS.QUICK_LINK);
  const localSel = withHistory.find((m) => m.id === CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION);
  assert.ok(quickPage.title.includes('→「') && quickPage.title.includes('…'));
  assert.ok(quickSel.title.includes('→「'));
  assert.ok(quickLink.title.includes('→「'));
  assert.ok(localSel.title.includes('→「'));
});

test('manifest enforces Gemini Notebook Clipper branding, minimal permissions, and gecko id', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../bili2nlm/manifest.json', import.meta.url), 'utf8')
  );
  assert.equal(manifest.name, 'Gemini Notebook Clipper');
  assert.ok(!manifest.name.includes('原 Bili2NLM'));
  assert.ok(!manifest.description.includes('原 Bili2NLM'));
  assert.equal(manifest.browser_specific_settings?.gecko?.id, 'bili2nlm@local.dev');

  const perms = manifest.permissions || [];
  for (const required of ['storage', 'declarativeNetRequest', 'identity', 'contextMenus', 'activeTab', 'scripting']) {
    assert.ok(perms.includes(required), `missing permission: ${required}`);
  }
  assert.ok(!perms.includes('tabs'));
  assert.ok(!perms.includes('<all_urls>'));
  assert.equal(manifest.optional_host_permissions, undefined);
});

test('extractPageFromTab injects Defuddle and page-extractor in order', async () => {
  let injectedFiles = null;
  const fakeExt = {
    scripting: {
      async executeScript({ files }) {
        injectedFiles = files;
        return [{ result: { title: 'Doc', url: 'https://example.com', markdown: '# Doc', selection: '' } }];
      },
    },
  };

  const extracted = await extractPageFromTab(fakeExt, 42);
  assert.deepEqual(injectedFiles, [
    'vendor/defuddle.full.js',
    'ui/page-extractor.js',
  ]);
  for (const rel of injectedFiles) {
    assert.ok(existsSync(new URL(`../bili2nlm/${rel}`, import.meta.url)), `missing ${rel}`);
  }
  assert.equal(extracted.title, 'Doc');
});

test('dispatchToTabClipper injects Defuddle before page-extractor and page-clipper', async () => {
  let injectedFiles = null;
  const fakeExt = {
    scripting: {
      async executeScript(opts) {
        if (opts.func && !injectedFiles) {
          return [{ result: false }];
        }
        if (opts.files) {
          injectedFiles = opts.files;
          return [{ result: undefined }];
        }
        return [{ result: true }];
      },
    },
  };

  await dispatchToTabClipper(fakeExt, 99, { type: 'OPEN_PICKER', sourceType: 'page' });
  assert.deepEqual(injectedFiles, [
    'ui/overlay-styles.js',
    'ui/notebook-combobox.js',
    'ui/clipper-ui.js',
    'vendor/defuddle.full.js',
    'ui/page-extractor.js',
    'ui/page-clipper.js',
  ]);
});

test('openLocalFileImporter focuses existing importer tab without reloading URL and sends hint message', async () => {
  const baseUrl = 'moz-extension://id/files/files.html';
  let updateArgs = null;
  let sentMsg = null;
  let created = false;
  const fakeExt = {
    runtime: { getURL: () => baseUrl },
    tabs: {
      async query() {
        return [{ id: 7, windowId: 3, url: `${baseUrl}?hint=old.pdf` }];
      },
      async update(id, props) {
        updateArgs = { id, props };
      },
      async sendMessage(id, msg) {
        sentMsg = { id, msg };
      },
      async create() {
        created = true;
      },
    },
    windows: {
      async update() {},
    },
  };

  await openLocalFileImporter(fakeExt, { hintFilename: 'new.pdf' });
  assert.equal(created, false);
  assert.deepEqual(updateArgs, { id: 7, props: { active: true } });
  assert.deepEqual(sentMsg, {
    id: 7,
    msg: { type: 'GNC_LOCAL_FILE_HINT', hintFilename: 'new.pdf' },
  });
});

test('handleContextMenuClick queues local_selection drafts FIFO, prunes expired entries, and notifies openOptionsPage fallback', async () => {
  const store = {};
  const sentMessages = [];
  let popupCalls = 0;
  let optionsOpened = false;
  const fakeExt = {
    storage: {
      local: {
        async get(key) {
          return { [key]: store[key] };
        },
        async set(obj) {
          Object.assign(store, obj);
        },
        async remove(key) {
          delete store[key];
        },
      },
    },
    action: {
      async openPopup() {
        popupCalls += 1;
        if (popupCalls === 2) throw new Error('popup unavailable');
      },
    },
    runtime: {
      async openOptionsPage() {
        optionsOpened = true;
      },
      async sendMessage(msg) {
        sentMessages.push(msg);
      },
    },
  };

  await enqueuePendingSelection(
    fakeExt,
    { title: 'stale.pdf', selectionText: 'expired quote' },
    Date.now() - PENDING_SELECTION_TTL_MS - 1000
  );

  const deps = {
    getSettings: async () => ({ lastNotebookId: '', lastNotebookTitle: '' }),
    importUrl: async () => ({ ok: true }),
    importClippedText: async () => ({ ok: true }),
  };

  await handleContextMenuClick(
    fakeExt,
    {
      menuItemId: CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION,
      pageUrl: 'file:///tmp/first%20paper.pdf',
      selectionText: 'First quote',
    },
    { id: 12, title: 'first paper.pdf' },
    deps
  );
  await handleContextMenuClick(
    fakeExt,
    {
      menuItemId: CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION,
      pageUrl: 'file:///tmp/second.pdf',
      selectionText: 'Second quote',
    },
    { id: 13, title: 'second.pdf' },
    deps
  );

  assert.equal(optionsOpened, true);
  assert.deepEqual(sentMessages, [{ type: 'GNC_PENDING_LOCAL_SELECTION' }]);
  assert.equal(store[PENDING_SELECTION_STORAGE_KEY].length, 2);

  const first = await dequeuePendingSelection(fakeExt);
  const second = await dequeuePendingSelection(fakeExt);
  const empty = await dequeuePendingSelection(fakeExt);
  assert.equal(first?.title, 'first paper.pdf');
  assert.equal(first?.selectionText, 'First quote');
  assert.equal(second?.title, 'second.pdf');
  assert.equal(second?.selectionText, 'Second quote');
  assert.equal(empty, null);
  assert.equal(store[PENDING_SELECTION_STORAGE_KEY], undefined);
});

test('handleContextMenuClick local_selection quick mode passes expectedContextKey for legacy and official modes', async () => {
  const captured = [];
  const fakeExt = { action: { setBadgeText() {}, setBadgeBackgroundColor() {} } };

  await handleContextMenuClick(
    fakeExt,
    {
      menuItemId: CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION,
      pageUrl: 'file:///tmp/notes.pdf',
      selectionText: 'Legacy snippet',
    },
    { id: 21, title: 'notes.pdf' },
    {
      getSettings: async () => ({
        apiMode: 'legacy',
        googleAccountIndex: 2,
        lastNotebookId: 'nb-l2',
        lastNotebookTitle: '笔记本 L2',
      }),
      importUrl: async () => ({ ok: true }),
      importClippedText: async (payload) => {
        captured.push(payload);
        return { ok: true };
      },
    }
  );

  await handleContextMenuClick(
    fakeExt,
    {
      menuItemId: CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION,
      pageUrl: 'file:///tmp/notes.pdf',
      selectionText: 'Official snippet',
    },
    { id: 22, title: 'notes.pdf' },
    {
      getSettings: async () => ({
        apiMode: 'official',
        gcpProjectId: 'proj-alpha',
        lastNotebookId: 'nb-o1',
        lastNotebookTitle: '官方本',
      }),
      importUrl: async () => ({ ok: true }),
      importClippedText: async (payload) => {
        captured.push(payload);
        return { ok: true };
      },
    }
  );

  assert.equal(captured[0]?.expectedContextKey, 'legacy:2');
  assert.equal(captured[1]?.expectedContextKey, 'official:proj-alpha');
});

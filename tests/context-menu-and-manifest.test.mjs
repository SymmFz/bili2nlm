import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { buildChromeManifest } from '../scripts/build-chrome.mjs';

import {
  PENDING_SELECTION_STORAGE_KEY,
  buildContextMenuSpecs,
  dispatchToTabClipper,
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

  for (const size of ['16', '32', '48', '128']) {
    const iconPath = manifest.icons?.[size];
    const actionIconPath = manifest.action?.default_icon?.[size];
    assert.ok(iconPath, `missing icons.${size}`);
    assert.equal(actionIconPath, iconPath, `action.default_icon.${size} should match icons.${size}`);
    assert.ok(existsSync(new URL(`../bili2nlm/${iconPath}`, import.meta.url)), `missing icon file ${iconPath}`);
  }
});

test('buildChromeManifest converts Firefox MV3 manifest to clean Chrome MV3 manifest without mutating input', () => {
  const firefoxManifest = JSON.parse(
    readFileSync(new URL('../bili2nlm/manifest.json', import.meta.url), 'utf8')
  );
  const snapshot = JSON.stringify(firefoxManifest);

  const chromeManifest = buildChromeManifest(firefoxManifest);

  assert.equal(JSON.stringify(firefoxManifest), snapshot);
  assert.equal(chromeManifest.manifest_version, 3);
  assert.equal(chromeManifest.browser_specific_settings, undefined);
  assert.deepEqual(chromeManifest.background, {
    service_worker: 'background.js',
    type: 'module',
  });
  assert.equal(chromeManifest.background.scripts, undefined);
  assert.deepEqual(chromeManifest.permissions, firefoxManifest.permissions);
  assert.deepEqual(chromeManifest.host_permissions, firefoxManifest.host_permissions);
  assert.deepEqual(chromeManifest.icons, firefoxManifest.icons);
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

test('handleContextMenuClick persists pending selection and falls back to openOptionsPage when openPopup fails', async () => {
  let saved = null;
  let popupCalls = 0;
  let optionsOpened = false;
  const fakeExt = {
    storage: {
      local: {
        async set(obj) {
          saved = obj;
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
    },
  };
  const deps = {
    getSettings: async () => ({ lastNotebookId: '', lastNotebookTitle: '' }),
    importUrl: async () => ({ ok: true }),
    importClippedText: async () => ({ ok: true }),
  };

  await handleContextMenuClick(
    fakeExt,
    { menuItemId: CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION, pageUrl: 'file:///tmp/demo%20paper.pdf', selectionText: 'First quote' },
    { id: 12, title: 'demo paper.pdf' },
    deps
  );
  assert.equal(popupCalls, 1);
  assert.equal(saved?.[PENDING_SELECTION_STORAGE_KEY]?.title, 'demo paper.pdf');
  assert.equal(saved?.[PENDING_SELECTION_STORAGE_KEY]?.selectionText, 'First quote');

  await handleContextMenuClick(
    fakeExt,
    { menuItemId: CONTEXT_MENU_IDS.LOCAL_FILE_SELECTION, pageUrl: 'file:///tmp/second.pdf', selectionText: 'Second quote' },
    { id: 13, title: 'second.pdf' },
    deps
  );
  assert.equal(optionsOpened, true);
  assert.equal(saved?.[PENDING_SELECTION_STORAGE_KEY]?.selectionText, 'Second quote');
});

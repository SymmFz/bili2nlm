import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { buildContextMenuSpecs } from '../bili2nlm/utils/context-menus.js';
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
});

test('buildContextMenuSpecs builds dynamic notebook labels and truncates long titles', () => {
  const noHistory = buildContextMenuSpecs('');
  const quickPageNoHist = noHistory.find((m) => m.id === CONTEXT_MENU_IDS.QUICK_PAGE_URL);
  assert.ok(quickPageNoHist.title.includes('首次需选本'));

  const longTitle = '这是一个非常非常长的笔记本标题用来测试截断效果';
  const withHistory = buildContextMenuSpecs(longTitle);
  const quickPage = withHistory.find((m) => m.id === CONTEXT_MENU_IDS.QUICK_PAGE_URL);
  const quickSel = withHistory.find((m) => m.id === CONTEXT_MENU_IDS.QUICK_SELECTION);
  const quickLink = withHistory.find((m) => m.id === CONTEXT_MENU_IDS.QUICK_LINK);
  assert.ok(quickPage.title.includes('→「') && quickPage.title.includes('…'));
  assert.ok(quickSel.title.includes('→「'));
  assert.ok(quickLink.title.includes('→「'));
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

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { DEFAULT_SETTINGS, normalizeSettings } from '../bili2nlm/utils/storage.js';

function loadContentTestHooks() {
  const code = readFileSync(new URL('../bili2nlm/ui/overlay-styles.js', import.meta.url), 'utf8');
  const noop = () => {};
  const makeStubEl = () => ({
    className: '',
    classList: { toggle: noop, add: noop, remove: noop },
    style: { setProperty: noop },
    setAttribute: noop,
    appendChild: noop,
    addEventListener: noop,
    remove: noop,
    attachShadow: () => ({ appendChild: noop }),
    isConnected: true,
    parentElement: null,
  });

  const sandbox = {
    URL,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Promise,
    __BILI2NLM_TEST_ENV__: true,
    document: {
      documentElement: makeStubEl(),
      body: makeStubEl(),
      cookie: '',
      createElement: makeStubEl,
      createElementNS: makeStubEl,
      querySelector: () => null,
    },
    getComputedStyle: () => ({ backgroundColor: 'rgba(0, 0, 0, 0)' }),
    matchMedia: () => ({ matches: false }),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(code, sandbox, { filename: 'bili2nlm/ui/overlay-styles.js' });
  return sandbox.__BILI2NLM_TEST_HOOKS__;
}

test('storage defaults compactTrigger to false and normalizes booleans', () => {
  assert.equal(DEFAULT_SETTINGS.compactTrigger, false);

  assert.equal(normalizeSettings({}).compactTrigger, false);
  assert.equal(normalizeSettings({ compactTrigger: true }).compactTrigger, true);
  assert.equal(normalizeSettings({ compactTrigger: 'yes' }).compactTrigger, false);
});

test('stepAsymptoticProgress advances monotonically and never exceeds cap', () => {
  const { stepAsymptoticProgress } = loadContentTestHooks();
  let p = 12;
  for (let i = 0; i < 40; i++) {
    const next = stepAsymptoticProgress(p, 92, 0.08);
    assert.ok(next >= p, `expected ${next} >= ${p}`);
    assert.ok(next <= 92, `expected ${next} <= 92`);
    p = next;
  }
  assert.equal(stepAsymptoticProgress(92, 92), 92);
  assert.equal(stepAsymptoticProgress(95, 92), 92);
});

test('computePanelPosition keeps panel strictly within viewport across edge cases', () => {
  const { computePanelPosition } = loadContentTestHooks();

  // 1. Trigger near top-left: opens below, left-aligned
  const below = computePanelPosition({
    triggerRect: { left: 100, right: 220, top: 80, bottom: 110 },
    panelWidth: 376,
    panelHeight: 360,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(below.placement, 'below');
  assert.equal(below.left, 100);
  assert.equal(below.top, 118);
  assert.equal(below.bottom, null);

  // 2. Trigger near bottom: flips above with exact bottom anchor and stays inside viewport
  const above = computePanelPosition({
    triggerRect: { left: 100, right: 220, top: 680, bottom: 710 },
    panelWidth: 376,
    panelHeight: 360,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(above.placement, 'above');
  assert.equal(above.top, 680 - 8 - 360);
  assert.equal(above.bottom, 800 - (680 - 8));
  assert.ok(above.top >= 12);

  // 2b. Compact panel (~200px) above trigger below video stays flush (8px gap), never inflated to 320px
  const compactAbove = computePanelPosition({
    triggerRect: { left: 420, right: 540, top: 740, bottom: 770 },
    panelWidth: 376,
    panelHeight: 200,
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.equal(compactAbove.placement, 'above');
  assert.equal(compactAbove.top, 740 - 8 - 200);
  assert.equal(compactAbove.bottom, 900 - (740 - 8));

  // 2c. Compact panel (~200px) fits below when 240px space is available
  const compactBelow = computePanelPosition({
    triggerRect: { left: 420, right: 540, top: 610, bottom: 640 },
    panelWidth: 376,
    panelHeight: 200,
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.equal(compactBelow.placement, 'below');
  assert.equal(compactBelow.top, 648);
  assert.equal(compactBelow.bottom, null);

  // 3. Trigger near bottom-right (e.g., floating compact button): right-aligned & above
  const bottomRight = computePanelPosition({
    triggerRect: { left: 1220, right: 1260, top: 736, bottom: 776 },
    panelWidth: 376,
    panelHeight: 360,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(bottomRight.placement, 'above');
  assert.equal(bottomRight.left, 1260 - 376);
  assert.ok(bottomRight.left + 376 <= 1280 - 12);
  assert.ok(bottomRight.top >= 12);

  // 4. Trigger with negative left: clamped to left margin
  const leftEdge = computePanelPosition({
    triggerRect: { left: -30, right: 40, top: 100, bottom: 130 },
    panelWidth: 376,
    panelHeight: 360,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(leftEdge.left, 12);

  // 5. Short viewport: caps maxHeight and clamps inside margins
  const shortViewport = computePanelPosition({
    triggerRect: { left: 100, right: 200, top: 150, bottom: 180 },
    panelWidth: 376,
    panelHeight: 460,
    viewportWidth: 1024,
    viewportHeight: 320,
  });
  assert.ok(shortViewport.maxHeight <= 320 - 24);
  assert.ok(shortViewport.top >= 12);
  assert.ok(shortViewport.top + Math.min(460, shortViewport.maxHeight) <= 320 - 12);

  // 6. Trigger scrolled completely off-screen above viewport
  const offscreen = computePanelPosition({
    triggerRect: { left: 200, right: 300, top: -100, bottom: -70 },
    panelWidth: 376,
    panelHeight: 360,
    viewportWidth: 1280,
    viewportHeight: 800,
  });
  assert.equal(offscreen.placement, 'clamped');
  assert.equal(offscreen.top, 12);
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

import { DEFAULT_SETTINGS, normalizeSettings } from '../bili2nlm/utils/storage.js';

function loadContentTestHooks() {
  const code = readFileSync(new URL('../bili2nlm/content.js', import.meta.url), 'utf8');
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
    setTimeout: () => 0,
    clearTimeout: noop,
    setInterval: () => 0,
    clearInterval: noop,
    requestAnimationFrame: noop,
    addEventListener: noop,
    __BILI2NLM_TEST_ENV__: true,
    location: { href: 'https://www.bilibili.com/', pathname: '/' },
    document: {
      documentElement: makeStubEl(),
      body: makeStubEl(),
      title: 'Test',
      cookie: '',
      createElement: makeStubEl,
      createElementNS: makeStubEl,
      querySelector: () => null,
      addEventListener: noop,
    },
    MutationObserver: class {
      observe() {}
    },
    getComputedStyle: () => ({ backgroundColor: 'rgba(0, 0, 0, 0)' }),
    matchMedia: () => ({ matches: false, addEventListener: noop }),
    browser: {
      runtime: { sendMessage: async () => ({ ok: false }) },
      storage: { onChanged: { addListener: noop } },
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(code, sandbox, { filename: 'bili2nlm/content.js' });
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

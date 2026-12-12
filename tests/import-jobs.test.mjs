import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildImportResultToast,
  buildNotebookCacheKey,
  createBackgroundJobCoordinator,
  createImportJobTracker,
  createNotebookListCache,
} from '../bili2nlm/utils/import-jobs.js';

function createFakePort(name = 'gnc-popup') {
  const messageListeners = [];
  const disconnectListeners = [];
  const posted = [];
  return {
    name,
    posted,
    onMessage: { addListener: (fn) => messageListeners.push(fn) },
    onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
    postMessage: (msg) => posted.push(msg),
    emitMessage: (msg) => messageListeners.forEach((fn) => fn(msg)),
    disconnect: () => disconnectListeners.forEach((fn) => fn()),
  };
}

test('notebook list cache serves hits within TTL, prepends created notebooks, and expires cleanly', () => {
  const cache = createNotebookListCache({ ttlMs: 60_000 });
  const key = buildNotebookCacheKey({ apiMode: 'legacy', googleAccountIndex: 0 }, 0);
  cache.set(key, { ok: true, notebooks: [{ id: 'nb-1', title: 'Old' }] }, 1_000);

  assert.equal(cache.get(key, 30_000)?.notebooks.length, 1);

  cache.prependNotebook(key, { id: 'nb-2', title: 'New' });
  const updated = cache.get(key, 35_000);
  assert.deepEqual(
    updated.notebooks.map((n) => n.id),
    ['nb-2', 'nb-1']
  );

  assert.equal(cache.get(key, 61_000), null);
});

test('popup disconnecting mid-import triggers progress Toast immediately and result Toast on completion', async () => {
  const toasts = [];
  const coordinator = createBackgroundJobCoordinator({
    getSettings: async () => ({ apiMode: 'legacy', googleAccountIndex: 0 }),
    dispatchToast: async (tabId, toast) => toasts.push({ tabId, toast }),
    serializeError: (err) => ({ ok: false, errorCode: 'UNKNOWN', errorMessage: err.message }),
  });

  const port = createFakePort('gnc-popup');
  coordinator.handlePopupPort(port);
  port.emitMessage({ type: 'REGISTER_POPUP', tabId: 42 });

  let resolveImport;
  const runPromise = coordinator.runTracked(
    { trackJob: true, tabId: 42, mode: 'existing', notebookTitle: '研究笔记' },
    null,
    () =>
      new Promise((resolve) => {
        resolveImport = resolve;
      })
  );

  port.disconnect();
  assert.equal(toasts.length, 1);
  assert.equal(toasts[0].tabId, 42);
  assert.equal(toasts[0].toast.phase, 'info');
  assert.match(toasts[0].toast.message, /研究笔记/);

  resolveImport({ ok: true, apiMode: 'legacy', notebookUrl: 'https://notebook.google.com/notebook/nb-1' });
  await runPromise;

  assert.equal(toasts.length, 2);
  assert.equal(toasts[1].toast.phase, 'success');
  assert.equal(toasts[1].toast.notebookUrl, 'https://notebook.google.com/notebook/nb-1');
});

test('keeping popup open or reopening before completion avoids duplicate Toasts and exposes job state', async () => {
  const toasts = [];
  const coordinator = createBackgroundJobCoordinator({
    getSettings: async () => ({ apiMode: 'legacy', googleAccountIndex: 0 }),
    dispatchToast: async (tabId, toast) => toasts.push({ tabId, toast }),
    serializeError: (err) => ({ ok: false, errorCode: 'UNKNOWN', errorMessage: err.message }),
  });

  const port1 = createFakePort('gnc-popup');
  coordinator.handlePopupPort(port1);
  port1.emitMessage({ type: 'REGISTER_POPUP', tabId: 7 });

  let resolveImport;
  const runPromise = coordinator.runTracked(
    { trackJob: true, tabId: 7, mode: 'existing', notebookTitle: 'Demo' },
    null,
    () =>
      new Promise((resolve) => {
        resolveImport = resolve;
      })
  );

  // User closes popup -> progress Toast fires
  port1.disconnect();
  assert.equal(toasts.length, 1);

  // User reopens popup before completion -> reattaches job, receives live update, no completion Toast
  const port2 = createFakePort('gnc-popup');
  coordinator.handlePopupPort(port2);
  port2.emitMessage({ type: 'REGISTER_POPUP', tabId: 7 });
  const running = coordinator.getTabJob(7);
  assert.equal(running?.status, 'running');

  resolveImport({ ok: true, apiMode: 'legacy', notebookUrl: 'https://notebook.google.com/notebook/nb-7' });
  await runPromise;

  assert.equal(toasts.length, 1);
  assert.equal(port2.posted.length, 1);
  assert.equal(port2.posted[0].type, 'IMPORT_JOB_UPDATE');
  assert.equal(port2.posted[0].job.status, 'success');
});

test('recent job expires after TTL and error Toasts include actionable buttons', () => {
  const tracker = createImportJobTracker({ recentTtlMs: 15_000 });
  const job = tracker.startJob({ tabId: 9, targetLabel: 'Notes', now: 1_000 });
  tracker.finishJob(job.jobId, { ok: true }, { now: 2_000 });

  assert.equal(tracker.getTabJob(9, 10_000)?.status, 'success');
  assert.equal(tracker.getTabJob(9, 18_000), null);

  const authToast = buildImportResultToast(
    { ok: false, errorCode: 'AUTH_REQUIRED', errorMessage: '请登录' },
    { apiMode: 'legacy', googleAccountIndex: 0 }
  );
  assert.equal(authToast.phase, 'error');
  assert.equal(authToast.actionLabel, '登录 ↗');

  const cfgToast = buildImportResultToast(
    { ok: false, errorCode: 'CONFIG_REQUIRED', errorMessage: '缺少配置' },
    { apiMode: 'official' }
  );
  assert.equal(cfgToast.actionLabel, '前往设置');
  assert.equal(cfgToast.actionCommand, 'OPEN_OPTIONS');
});

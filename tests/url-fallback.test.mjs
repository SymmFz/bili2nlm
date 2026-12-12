import assert from 'node:assert/strict';
import test from 'node:test';

import {
  addUrlSourceByMode,
  deleteSourceByMode,
} from '../bili2nlm/utils/notebook-provider.js';
import { clearTokenCache } from '../bili2nlm/utils/notebooklm.js';
import {
  LEGACY_SOURCE_STATUS,
  buildDeleteSourceParams,
  buildGetNotebookParams,
  findLegacySourceStatus,
} from '../bili2nlm/utils/rpc-config.js';
import { normalizeSettings } from '../bili2nlm/utils/storage.js';

function makeBatchExecuteResponse(rpcId, payload) {
  const inner = JSON.stringify([['wrb.fr', rpcId, JSON.stringify(payload), null, null, null, 'generic']]);
  return new Response(`)]}'\n\n${inner.length}\n${inner}\n`, {
    status: 200,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

function makeNotebookPageHtml() {
  return new Response(
    `<script>window.WIZ_global_data={"SNlM0e":"csrf-tok","FdrFJe":"sid-1","cfb2h":"build-1","oPEP7c":"u@example.com"};</script>`,
    { status: 200, headers: { 'content-type': 'text/html' } }
  );
}

test('findLegacySourceStatus maps READY, ERROR, PROCESSING, PREPARING, and UNKNOWN', () => {
  const notebookData = [
    [
      'nb-title',
      [
        [['src-ready'], 'Doc Ready', [], [null, LEGACY_SOURCE_STATUS.READY]],
        [['src-err'], 'Doc Error', [], [null, LEGACY_SOURCE_STATUS.ERROR]],
        [['src-proc'], 'Doc Proc', [], [null, LEGACY_SOURCE_STATUS.PROCESSING]],
        [['src-prep'], 'Doc Prep', [], [null, LEGACY_SOURCE_STATUS.PREPARING]],
      ],
    ],
  ];

  assert.equal(findLegacySourceStatus(notebookData, 'src-ready'), 'ACTIVE');
  assert.equal(findLegacySourceStatus(notebookData, 'src-err'), 'FAILED');
  assert.equal(findLegacySourceStatus(notebookData, 'src-proc'), 'PROCESSING');
  assert.equal(findLegacySourceStatus(notebookData, 'src-prep'), 'PROCESSING');
  assert.equal(findLegacySourceStatus(notebookData, 'src-missing'), 'UNKNOWN');
  assert.deepEqual(buildGetNotebookParams('nb-1'), ['nb-1', null, [2], null, 0]);
  assert.deepEqual(buildDeleteSourceParams('src-err'), [[['src-err']]]);
});

test('legacy addUrlSourceByMode polls GET_NOTEBOOK and throws SOURCE_FAILED with sourceId on ERROR', async () => {
  clearTokenCache();
  const sourceId = '11111111-2222-3333-4444-555555555555';
  const calls = [];
  let pollCount = 0;

  const fakeFetch = async (url, init) => {
    calls.push({ url, method: init?.method || 'GET', body: init?.body || '' });
    if (url.includes('batchexecute')) {
      if (url.includes('rpcids=izAoDd')) {
        return makeBatchExecuteResponse('izAoDd', [[[[sourceId], 'Claude Docs']]]);
      }
      if (url.includes('rpcids=rLM1Ne')) {
        pollCount += 1;
        const code = pollCount === 1 ? LEGACY_SOURCE_STATUS.PROCESSING : LEGACY_SOURCE_STATUS.ERROR;
        return makeBatchExecuteResponse('rLM1Ne', [['NB', [[[sourceId], 'Claude Docs', [], [null, code]]]]]);
      }
      if (url.includes('rpcids=tGMBJ')) {
        return makeBatchExecuteResponse('tGMBJ', []);
      }
    }
    return makeNotebookPageHtml();
  };

  const settings = normalizeSettings({ apiMode: 'legacy', autoFallbackUrlToMarkdown: true });
  assert.equal(settings.autoFallbackUrlToMarkdown, true);

  let caught = null;
  try {
    await addUrlSourceByMode('nb-123', 'https://code.claude.com/docs/en/overview', settings, {
      fetchFn: fakeFetch,
      waitForActive: true,
      pollOptions: { intervalMs: 0, maxAttempts: 4 },
      sleepFn: async () => {},
    });
  } catch (err) {
    caught = err;
  }

  assert.ok(caught, 'expected SOURCE_FAILED error');
  assert.equal(caught.code, 'SOURCE_FAILED');
  assert.equal(caught.details?.sourceId, sourceId);
  assert.equal(pollCount, 2);

  const deleted = await deleteSourceByMode('nb-123', sourceId, settings, { fetchFn: fakeFetch });
  assert.equal(deleted, true);
  assert.ok(calls.some((c) => c.url.includes('rpcids=tGMBJ')));
});

test('official deleteSourceByMode sends DELETE to notebook.googleapis.com/v1 source endpoint', async () => {
  const seen = [];
  const fakeFetch = async (url, init) => {
    seen.push({ url, method: init?.method });
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const settings = normalizeSettings({ apiMode: 'official', gcpProjectId: 'proj-1' });
  const deleted = await deleteSourceByMode('nb-9', 'src-77', settings, {
    fetchFn: fakeFetch,
    authContext: { accessToken: 'tok-1', projectId: 'proj-1' },
    sleepFn: async () => {},
  });

  assert.equal(deleted, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].method, 'DELETE');
  assert.equal(seen[0].url, 'https://notebook.googleapis.com/v1/notebooks/nb-9/sources/src-77');
});

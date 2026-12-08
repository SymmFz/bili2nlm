import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { addTextSourceByMode } from '../bili2nlm/utils/notebook-provider.js';
import {
  NotebookLMError,
  addTextSource,
  clearTokenCache,
  decodeBatchExecuteResponse,
} from '../bili2nlm/utils/notebooklm.js';

function createLegacyStubFetch(capture = {}) {
  return async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    if (method === 'GET') {
      return new Response(
        '<html><script>window.WIZ_global_data={"SNlM0e":"csrf-tok","FdrFJe":"sid-999"};</script></html>',
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }

    capture.url = String(url);
    capture.body = String(options.body || '');

    const frame = [['wrb.fr', 'izAoDd', JSON.stringify(['src-1']), null, null, null, 'generic']];
    const body = `)]}'\n\n123\n${JSON.stringify(frame)}\n`;
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  };
}

test('manifest keeps gecko id and forbids excess permissions', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../bili2nlm/manifest.json', import.meta.url), 'utf8')
  );

  assert.equal(manifest.browser_specific_settings?.gecko?.id, 'bili2nlm@local.dev');

  const permissions = manifest.permissions || [];
  assert.ok(!permissions.includes('tabs'));
  assert.ok(!permissions.includes('<all_urls>'));

  const hostPermissions = manifest.host_permissions || [];
  assert.ok(!hostPermissions.includes('<all_urls>'));
  assert.ok(!hostPermissions.includes('*://*/*'));

  const optionalHostPermissions = manifest.optional_host_permissions || [];
  assert.ok(!optionalHostPermissions.includes('<all_urls>'));
  assert.ok(!optionalHostPermissions.includes('*://*/*'));
});

test('decodeBatchExecuteResponse parses rt=c chunk and maps auth failure', () => {
  const okFrame = [['wrb.fr', 'izAoDd', JSON.stringify({ id: 'src-ok' }), null, null, null, 'generic']];
  const rawOk = `)]}'\n\n88\n${JSON.stringify(okFrame)}\n`;
  assert.deepEqual(decodeBatchExecuteResponse(rawOk, 'izAoDd'), { id: 'src-ok' });

  const authFailFrame = [['wrb.fr', 'izAoDd', null, null, null, [16], 'generic']];
  const rawAuthFail = `)]}'\n\n88\n${JSON.stringify(authFailFrame)}\n`;
  assert.throws(
    () => decodeBatchExecuteResponse(rawAuthFail, 'izAoDd'),
    (err) => err instanceof NotebookLMError && err.code === 'AUTH_REQUIRED'
  );
});

test('legacy addTextSource posts batchexecute izAoDd payload with csrf token', async () => {
  clearTokenCache();
  const capture = {};
  const fetchFn = createLegacyStubFetch(capture);

  const result = await addTextSource('nb-1', '测试标题', '正文内容', 0, { fetchFn });

  assert.ok(capture.url.includes('rpcids=izAoDd'));
  const params = new URLSearchParams(capture.body);
  assert.equal(params.get('at'), 'csrf-tok');

  const envelope = JSON.parse(params.get('f.req'));
  assert.equal(envelope[0][0][0], 'izAoDd');
  const inner = JSON.parse(envelope[0][0][1]);
  assert.equal(inner[1], 'nb-1');
  assert.deepEqual(inner[0][0][1], ['测试标题', '正文内容']);

  assert.equal(result.notebookId, 'nb-1');
  assert.equal(result.url, 'https://notebook.google.com/notebook/nb-1');
});

test('notebook-provider addTextSourceByMode routes legacy mode and returns ACTIVE state', async () => {
  clearTokenCache();
  const capture = {};
  const fetchFn = createLegacyStubFetch(capture);

  const result = await addTextSourceByMode(
    'nb-2',
    '路由标题',
    '路由正文',
    { apiMode: 'legacy', googleAccountIndex: 0 },
    { fetchFn }
  );

  assert.ok(capture.url.includes('rpcids=izAoDd'));
  assert.equal(result.notebookId, 'nb-2');
  assert.equal(result.sourceState, 'ACTIVE');
});

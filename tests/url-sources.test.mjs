import assert from 'node:assert/strict';
import test from 'node:test';

import { addUrlSourceByMode } from '../bili2nlm/utils/notebook-provider.js';
import {
  NotebookLMError,
  addUrlSource as addLegacyUrlSource,
  clearTokenCache,
} from '../bili2nlm/utils/notebooklm.js';
import { addUrlSource as addOfficialUrlSource } from '../bili2nlm/utils/official-notebook.js';
import { classifyUrl, parseBatchUrls } from '../bili2nlm/utils/web-clipper.js';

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
    const frame = [['wrb.fr', 'izAoDd', JSON.stringify(['src-url-1']), null, null, null, 'generic']];
    const body = `)]}'\n\n123\n${JSON.stringify(frame)}\n`;
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/plain' } });
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const TEST_AUTH = { accessToken: 'test-token', projectId: 'my-gcp-proj' };
const TEST_SETTINGS = { apiMode: 'official', gcpProjectId: 'my-gcp-proj', waitForSourceActive: true };

test('legacy addUrlSource sends web URL in slot [2] and YouTube URL in slot [7]', async () => {
  clearTokenCache();
  const webCap = {};
  const webRes = await addLegacyUrlSource('nb-1', 'https://example.com/article', 0, {
    fetchFn: createLegacyStubFetch(webCap),
  });
  const webEnv = JSON.parse(new URLSearchParams(webCap.body).get('f.req'));
  const webInner = JSON.parse(webEnv[0][0][1]);
  assert.equal(webEnv[0][0][0], 'izAoDd');
  assert.deepEqual(webInner[0][0][2], ['https://example.com/article']);
  assert.equal(webInner[0][0][7], null);
  assert.equal(webRes.isYouTube, false);

  const ytCap = {};
  const ytRes = await addLegacyUrlSource('nb-1', 'https://youtu.be/dQw4w9WgXcQ?t=42', 0, {
    fetchFn: createLegacyStubFetch(ytCap),
  });
  const ytEnv = JSON.parse(new URLSearchParams(ytCap.body).get('f.req'));
  const ytInner = JSON.parse(ytEnv[0][0][1]);
  assert.equal(ytInner[0][0][2], null);
  assert.deepEqual(ytInner[0][0][7], ['https://www.youtube.com/watch?v=dQw4w9WgXcQ']);
  assert.equal(ytRes.isYouTube, true);

  await assert.rejects(
    () => addLegacyUrlSource('nb-1', 'chrome://settings', 0, { fetchFn: createLegacyStubFetch() }),
    (err) => err instanceof NotebookLMError && err.code === 'RPC_ERROR'
  );
});

test('official addUrlSource sends web_content.url and polls PROCESSING -> ACTIVE', async () => {
  let step = 0;
  const fetchFn = async (url, init) => {
    step += 1;
    if (step === 1) {
      assert.equal(url, 'https://notebook.googleapis.com/v1/notebooks/nb-1/sources');
      const body = JSON.parse(init.body);
      assert.deepEqual(body, {
        web_content: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        display_name: 'My Video',
      });
      return jsonResponse({ name: 'notebooks/nb-1/sources/src-yt', state: 'PROCESSING' });
    }
    return jsonResponse({ name: 'notebooks/nb-1/sources/src-yt', state: 'ACTIVE' });
  };

  const res = await addOfficialUrlSource(
    'nb-1',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123',
    TEST_SETTINGS,
    {
      displayName: 'My Video',
      fetchFn,
      authContext: TEST_AUTH,
      sleepFn: async () => {},
      pollOptions: { intervalMs: 0, maxAttempts: 3 },
    }
  );
  assert.equal(step, 2);
  assert.equal(res.isYouTube, true);
  assert.equal(res.sourceState, 'ACTIVE');
  assert.equal(res.sourceId, 'src-yt');
});

test('notebook-provider addUrlSourceByMode dispatches legacy and official modes', async () => {
  clearTokenCache();
  const legacyCap = {};
  const legacyRes = await addUrlSourceByMode(
    'nb-legacy',
    'https://example.org/post',
    { apiMode: 'legacy', googleAccountIndex: 0 },
    { fetchFn: createLegacyStubFetch(legacyCap) }
  );
  assert.ok(legacyCap.url.includes('rpcids=izAoDd'));
  assert.equal(legacyRes.sourceState, 'ACTIVE');

  let officialBody;
  const officialRes = await addUrlSourceByMode(
    'nb-official',
    'https://example.org/post',
    TEST_SETTINGS,
    {
      authContext: TEST_AUTH,
      waitForActive: false,
      fetchFn: async (_url, init) => {
        officialBody = JSON.parse(init.body);
        return jsonResponse({ name: 'notebooks/nb-official/sources/s-1', state: 'ACTIVE' });
      },
    }
  );
  assert.deepEqual(officialBody, { web_content: { url: 'https://example.org/post' } });
  assert.equal(officialRes.sourceId, 's-1');
});

test('classifyUrl and parseBatchUrls normalize YouTube links and deduplicate', () => {
  assert.equal(classifyUrl('https://www.bilibili.com/video/BV1xx411c7mD/').kind, 'bilibili');
  assert.deepEqual(classifyUrl('https://www.youtube.com/shorts/abcDEF_123?feature=share'), {
    kind: 'youtube',
    videoId: 'abcDEF_123',
    normalizedUrl: 'https://www.youtube.com/watch?v=abcDEF_123',
  });
  assert.equal(classifyUrl('https://www.youtube.com/').kind, 'web');
  assert.equal(classifyUrl('about:config').kind, 'unsupported');

  const batch = parseBatchUrls(
    'https://youtu.be/abcDEF_123\nhttps://www.youtube.com/watch?v=abcDEF_123&t=10s\n\nnot-a-url\nhttps://example.com/a'
  );
  assert.equal(batch.valid.length, 2);
  assert.equal(batch.valid[0].normalizedUrl, 'https://www.youtube.com/watch?v=abcDEF_123');
  assert.equal(batch.valid[1].normalizedUrl, 'https://example.com/a');
  assert.deepEqual(batch.invalid, ['not-a-url']);
});

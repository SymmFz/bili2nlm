import assert from 'node:assert/strict';
import test from 'node:test';

import {
  formatMetadataFallbackDocument,
  formatSubtitleDocument,
} from '../bili2nlm/utils/formatter.js';
import {
  getRequiredOriginsForSettings,
  isOfficialApiMode,
  listNotebooksByMode,
} from '../bili2nlm/utils/notebook-provider.js';
import {
  parseOAuthRedirectUrl,
} from '../bili2nlm/utils/official-auth.js';
import {
  OFFICIAL_MAX_UPLOAD_BYTES,
  SIMPLE_UPLOAD_MAX_BYTES,
  addTextSource,
  createNotebook,
  listNotebooks,
  pollSourceUntilActive,
  uploadAudioSource,
} from '../bili2nlm/utils/official-notebook.js';
import {
  DEFAULT_SETTINGS,
  normalizeApiMode,
  normalizeSettings,
} from '../bili2nlm/utils/storage.js';

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

const TEST_AUTH = {
  accessToken: 'test-token-123',
  projectId: 'my-gcp-proj',
};

const TEST_SETTINGS = {
  apiMode: 'official',
  gcpProjectId: 'my-gcp-proj',
  waitForSourceActive: true,
};

test('storage defaults to legacy mode and normalizes official settings', () => {
  assert.equal(DEFAULT_SETTINGS.apiMode, 'legacy');
  assert.equal(normalizeApiMode('unknown'), 'legacy');
  assert.equal(normalizeApiMode('official'), 'official');

  const normalized = normalizeSettings({
    apiMode: 'official',
    gcpProjectId: '  proj-123  ',
    oauthClientId: '  client-abc.apps.googleusercontent.com ',
    waitForSourceActive: false,
  });

  assert.equal(normalized.apiMode, 'official');
  assert.equal(normalized.gcpProjectId, 'proj-123');
  assert.equal(normalized.oauthClientId, 'client-abc.apps.googleusercontent.com');
  assert.equal(normalized.waitForSourceActive, false);
});

test('notebook-provider routes permissions and mode checks properly', () => {
  assert.equal(isOfficialApiMode({ apiMode: 'legacy' }), false);
  assert.equal(isOfficialApiMode({ apiMode: 'official' }), true);

  const legacyOrigins = getRequiredOriginsForSettings({ apiMode: 'legacy' });
  assert.ok(legacyOrigins.includes('https://notebooklm.google.com/*'));
  assert.ok(!legacyOrigins.includes('https://notebook.googleapis.com/*'));

  const officialOrigins = getRequiredOriginsForSettings({ apiMode: 'official' });
  assert.ok(officialOrigins.includes('https://notebook.googleapis.com/*'));
  assert.ok(!officialOrigins.includes('https://notebook.google.com/*'));
});

test('formatter keeps plain mode behavior and emits clean Markdown in markdown mode', () => {
  const video = {
    bvid: 'BV1xx411c7mD',
    title: '测试视频',
    ownerName: '测试UP',
    videoUrl: 'https://www.bilibili.com/video/BV1xx411c7mD/',
    duration: 120,
    desc: '第一行简介\n第二行简介',
    pages: [{ page: 1, part: 'P1', duration: 120 }],
    pageNumber: 1,
    isMultiPart: false,
    currentPage: { page: 1, part: 'P1', duration: 120 },
  };
  const track = { lan: 'zh-CN', lan_doc: '中文' };
  const body = [
    { from: 0, to: 3, content: '第一句' },
    { from: 4, to: 7, content: '第二句' },
  ];

  const plainDoc = formatSubtitleDocument(video, track, body, {
    includeTimestamps: true,
    targetFormat: 'plain',
  });
  assert.ok(plainDoc.includes('[00:00] 第一句\n\n[00:04] 第二句'));

  const mdDoc = formatSubtitleDocument(video, track, body, {
    includeTimestamps: true,
    targetFormat: 'markdown',
  });
  assert.ok(mdDoc.includes('- **UP 主**：测试UP\n- **原视频链接**'));
  assert.ok(mdDoc.includes('[00:00] 第一句\n[00:04] 第二句'));

  const fallbackMd = formatMetadataFallbackDocument(video, { targetFormat: 'markdown' });
  assert.ok(fallbackMd.includes('第一行简介\n第二行简介'));
});

test('parseOAuthRedirectUrl verifies state and extracts token', () => {
  const parsed = parseOAuthRedirectUrl(
    'https://ext-id.extensions.allizom.org/#state=abc123&access_token=ya29.token&expires_in=3600',
    'abc123'
  );
  assert.equal(parsed.accessToken, 'ya29.token');
  assert.ok(parsed.expiresAt > Date.now());

  assert.throws(
    () =>
      parseOAuthRedirectUrl(
        'https://ext-id.extensions.allizom.org/#state=wrong&access_token=ya29.token',
        'abc123'
      ),
    (err) => err.code === 'AUTH_REQUIRED'
  );
});

test('listNotebooks paginates across pages and supports camelCase & snake_case', async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url, headers: init.headers });
    if (!url.includes('pageToken=')) {
      return jsonResponse({
        notebooks: [
          {
            name: 'notebooks/nb-1',
            displayName: '笔记本 A',
            createTime: '2026-11-01T00:00:00Z',
          },
        ],
        nextPageToken: 'page-2',
      });
    }
    return jsonResponse({
      notebooks: [
        {
          name: 'notebooks/nb-2',
          display_name: '笔记本 B',
          create_time: '2026-11-02T00:00:00Z',
        },
      ],
    });
  };

  const result = await listNotebooksByMode(TEST_SETTINGS, {
    fetchFn,
    authContext: TEST_AUTH,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers.Authorization, 'Bearer test-token-123');
  assert.equal(calls[0].headers['x-goog-user-project'], 'my-gcp-proj');
  assert.equal(result.apiMode, 'official');
  assert.equal(result.notebooks.length, 2);
  assert.deepEqual(result.notebooks[0], {
    id: 'nb-1',
    name: 'notebooks/nb-1',
    title: '笔记本 A',
    emoji: '📓',
    sourceCount: null,
    createTime: '2026-11-01T00:00:00Z',
  });
  assert.equal(result.notebooks[1].id, 'nb-2');
  assert.equal(result.notebooks[1].title, '笔记本 B');
});

test('createNotebook posts display_name and builds notebooklm.google.com URL', async () => {
  let capturedBody;
  const fetchFn = async (url, init) => {
    assert.equal(url, 'https://notebook.googleapis.com/v1/notebooks');
    assert.equal(init.method, 'POST');
    capturedBody = JSON.parse(init.body);
    return jsonResponse({
      name: 'notebooks/uuid-999',
      display_name: '新建笔记',
    });
  };

  const nb = await createNotebook('新建笔记', TEST_SETTINGS, {
    fetchFn,
    authContext: TEST_AUTH,
  });

  assert.deepEqual(capturedBody, { display_name: '新建笔记' });
  assert.equal(nb.id, 'uuid-999');
  assert.equal(nb.url, 'https://notebooklm.google.com/notebook/uuid-999');
});

test('addTextSource sends text/markdown and polls PROCESSING -> ACTIVE', async () => {
  let step = 0;
  const fetchFn = async (url, init) => {
    step += 1;
    if (step === 1) {
      assert.equal(url, 'https://notebook.googleapis.com/v1/notebooks/nb-1/sources');
      assert.equal(init.method, 'POST');
      const body = JSON.parse(init.body);
      assert.equal(body.mime_type, 'text/markdown');
      assert.equal(body.display_name, '测试标题');
      assert.equal(body.text_content.content, '# Hello');
      return jsonResponse({
        name: 'notebooks/nb-1/sources/src-1',
        state: 'PROCESSING',
      });
    }
    assert.equal(url, 'https://notebook.googleapis.com/v1/notebooks/nb-1/sources/src-1');
    assert.equal(init.method, 'GET');
    return jsonResponse({
      name: 'notebooks/nb-1/sources/src-1',
      state: step === 2 ? 'PROCESSING' : 'ACTIVE',
    });
  };

  const res = await addTextSource('nb-1', '测试标题', '# Hello', TEST_SETTINGS, {
    fetchFn,
    authContext: TEST_AUTH,
    sleepFn: async () => {},
    pollOptions: { intervalMs: 0, maxAttempts: 5 },
  });

  assert.equal(step, 3);
  assert.equal(res.sourceId, 'src-1');
  assert.equal(res.sourceState, 'ACTIVE');
});

test('pollSourceUntilActive returns timedOut=true without throwing when still PROCESSING', async () => {
  const fetchFn = async () =>
    jsonResponse({ name: 'notebooks/nb-1/sources/src-2', state: 'PROCESSING' });

  const res = await pollSourceUntilActive('notebooks/nb-1/sources/src-2', TEST_AUTH, {
    fetchFn,
    intervalMs: 0,
    maxAttempts: 2,
    sleepFn: async () => {},
    clearAuthOn401: false,
  });

  assert.equal(res.state, 'PROCESSING');
  assert.equal(res.timedOut, true);
});

test('uploadAudioSource uses uploadType=media for small files and 2-step resumable for large files', async () => {
  // Small file (<= 15 MiB)
  const smallAudio = new Uint8Array(1024);
  const smallCalls = [];
  const smallFetch = async (url, init) => {
    smallCalls.push({ url, init });
    return jsonResponse({ name: 'notebooks/nb-1/sources/aud-1', state: 'ACTIVE' });
  };

  const smallRes = await uploadAudioSource('nb-1', '小音频', smallAudio, TEST_SETTINGS, {
    mimeType: 'audio/mp4',
    fetchFn: smallFetch,
    authContext: TEST_AUTH,
    waitForActive: false,
  });

  assert.equal(smallCalls.length, 1);
  assert.ok(smallCalls[0].url.includes('/upload/v1/notebooks/nb-1/sources:upload?'));
  assert.ok(smallCalls[0].url.includes('uploadType=media'));
  assert.equal(smallCalls[0].init.headers['Content-Type'], 'audio/mp4');
  assert.equal(smallRes.sourceId, 'aud-1');

  // Large file (> 15 MiB)
  const largeAudio = new Uint8Array(SIMPLE_UPLOAD_MAX_BYTES + 16);
  const largeCalls = [];
  const largeFetch = async (url, init) => {
    largeCalls.push({ url, init });
    if (largeCalls.length === 1) {
      return jsonResponse(
        {},
        200,
        { 'x-goog-upload-url': 'https://notebook.googleapis.com/upload/session/xyz' }
      );
    }
    return jsonResponse({ name: 'notebooks/nb-1/sources/aud-2', state: 'PROCESSING' });
  };

  const largeRes = await uploadAudioSource('nb-1', '大音频', largeAudio, TEST_SETTINGS, {
    mimeType: 'audio/mp4',
    fetchFn: largeFetch,
    authContext: TEST_AUTH,
    waitForActive: false,
  });

  assert.equal(largeCalls.length, 2);
  assert.equal(largeCalls[0].init.headers['X-Goog-Upload-Command'], 'start');
  assert.equal(largeCalls[1].url, 'https://notebook.googleapis.com/upload/session/xyz');
  assert.equal(largeCalls[1].init.headers.Authorization, undefined);
  assert.equal(largeCalls[1].init.headers['X-Goog-Upload-Command'], 'upload, finalize');
  assert.equal(largeRes.sourceId, 'aud-2');

  // Over 200 MiB rejection
  await assert.rejects(
    () =>
      uploadAudioSource(
        'nb-1',
        '超大',
        { byteLength: OFFICIAL_MAX_UPLOAD_BYTES + 1 },
        TEST_SETTINGS,
        { authContext: TEST_AUTH }
      ),
    (err) => err.code === 'API_ERROR'
  );
});

test('official client maps 401, 403, and retries 429', async () => {
  await assert.rejects(
    () =>
      listNotebooks(TEST_SETTINGS, {
        authContext: TEST_AUTH,
        fetchFn: async () => jsonResponse({ error: { message: 'Invalid credentials' } }, 401),
      }),
    (err) => err.code === 'AUTH_REQUIRED'
  );

  await assert.rejects(
    () =>
      listNotebooks(TEST_SETTINGS, {
        authContext: TEST_AUTH,
        fetchFn: async () => jsonResponse({ error: { message: 'Workspace blocked' } }, 403),
      }),
    (err) => err.code === 'PERMISSION_DENIED'
  );

  let rateAttempts = 0;
  const okAfter429 = await listNotebooks(TEST_SETTINGS, {
    authContext: TEST_AUTH,
    sleepFn: async () => {},
    fetchFn: async () => {
      rateAttempts += 1;
      if (rateAttempts < 2) {
        return jsonResponse({ error: { message: 'Quota exceeded' } }, 429);
      }
      return jsonResponse({ notebooks: [] });
    },
  });
  assert.equal(rateAttempts, 2);
  assert.deepEqual(okAfter429.notebooks, []);

  await assert.rejects(
    () =>
      listNotebooks(TEST_SETTINGS, {
        authContext: TEST_AUTH,
        sleepFn: async () => {},
        fetchFn: async () => jsonResponse({ error: { message: 'Quota exceeded' } }, 429),
      }),
    (err) => err.code === 'RATE_LIMITED'
  );
});

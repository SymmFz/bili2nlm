import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_LOCAL_FILE_BYTES,
  extractFilenameStem,
  formatFileSize,
  parseLocalFileUrl,
  runLocalFileImportBatch,
  sanitizeUploadFilename,
  validateLocalFile,
} from '../bili2nlm/utils/local-files.js';
import { uploadFileSourceByMode } from '../bili2nlm/utils/notebook-provider.js';
import {
  NotebookLMError,
  clearTokenCache,
  uploadAudioSource as uploadLegacyAudioSource,
  uploadFileSource as uploadLegacyFileSource,
} from '../bili2nlm/utils/notebooklm.js';
import {
  SIMPLE_UPLOAD_MAX_BYTES,
  uploadFileSource as uploadOfficialFileSource,
} from '../bili2nlm/utils/official-notebook.js';

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function createLegacyUploadStubFetch(capture = { calls: [] }) {
  return async (url, options = {}) => {
    const method = (options.method || 'GET').toUpperCase();
    const urlStr = String(url);
    capture.calls.push({ url: urlStr, method, headers: options.headers || {}, body: options.body });

    if (method === 'GET') {
      return new Response(
        '<html><script>window.WIZ_global_data={"SNlM0e":"csrf-tok","FdrFJe":"sid-999"};</script></html>',
        { status: 200, headers: { 'Content-Type': 'text/html' } }
      );
    }
    if (urlStr.includes('rpcids=o4cbdc')) {
      const frame = [['wrb.fr', 'o4cbdc', JSON.stringify(['12345678-1234-1234-1234-123456789abc']), null, null, null, 'generic']];
      return new Response(`)]}'\n\n123\n${JSON.stringify(frame)}\n`, {
        status: 200,
        headers: { 'Content-Type': 'text/plain' },
      });
    }
    if (urlStr.includes('/upload/_/')) {
      return new Response('', {
        status: 200,
        headers: { 'x-goog-upload-url': 'https://notebook.google.com/upload/session-1' },
      });
    }
    return new Response('', { status: 200 });
  };
}

const TEST_AUTH = { accessToken: 'tok', projectId: 'proj-1' };
const OFFICIAL_SETTINGS = { apiMode: 'official', gcpProjectId: 'proj-1', waitForSourceActive: false };

test('validateLocalFile accepts supported docs/audio/images, MIME fallback, and rejects invalid/empty/oversized', () => {
  const pdf = validateLocalFile({ name: 'report.v2.PDF', size: 1024, type: '' });
  assert.equal(pdf.ok, true);
  assert.equal(pdf.ext, 'pdf');
  assert.equal(pdf.stem, 'report.v2');
  assert.equal(pdf.mimeType, 'application/pdf');
  assert.equal(pdf.category, 'document');

  const noExt = validateLocalFile({ name: 'memo', size: 512, type: 'audio/mpeg; codecs=mp3' });
  assert.equal(noExt.ok, true);
  assert.equal(noExt.ext, 'mp3');
  assert.equal(noExt.category, 'audio');

  const img = validateLocalFile({ name: 'diagram.webp', size: 2048, type: '' });
  assert.equal(img.ok, true);
  assert.equal(img.mimeType, 'image/webp');
  assert.equal(img.category, 'image');

  assert.equal(validateLocalFile({ name: 'sheet.xlsx', size: 100 }).ok, false);
  assert.equal(validateLocalFile({ name: 'empty.pdf', size: 0 }).ok, false);
  assert.equal(validateLocalFile({ name: 'huge.pdf', size: MAX_LOCAL_FILE_BYTES + 1 }).ok, false);
});

test('extractFilenameStem, sanitizeUploadFilename, and formatFileSize handle edge cases', () => {
  assert.equal(extractFilenameStem('.env'), '.env');
  assert.equal(extractFilenameStem('paper.final.pdf'), 'paper.final');
  assert.equal(extractFilenameStem(''), '本地文件');

  const longName = `${'a'.repeat(150)}.pdf`;
  const sanitized = sanitizeUploadFilename(longName);
  assert.ok(sanitized.length <= 120);
  assert.ok(sanitized.endsWith('.pdf'));

  assert.equal(sanitizeUploadFilename('a/b:c*d?.docx'), 'a_b_c_d_.docx');
  assert.equal(formatFileSize(500), '500 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');
});

test('parseLocalFileUrl decodes Unix/Windows file URLs and rejects directories or non-file URLs', () => {
  const unix = parseLocalFileUrl('file:///home/user/%E8%AE%BA%E6%96%87%201.pdf');
  assert.equal(unix?.filename, '论文 1.pdf');
  assert.equal(unix?.stem, '论文 1');

  const win = parseLocalFileUrl('file:///C:/Users/Alice/Desktop/notes.docx');
  assert.equal(win?.filename, 'notes.docx');

  const malformed = parseLocalFileUrl('file:///tmp/bad%ZZname.pdf');
  assert.equal(malformed?.filename, 'bad%ZZname.pdf');

  assert.equal(parseLocalFileUrl('file:///home/user/docs/'), null);
  assert.equal(parseLocalFileUrl('https://example.com/a.pdf'), null);
  assert.equal(parseLocalFileUrl('about:blank'), null);
});

test('legacy uploadFileSource preserves extension and sends MIME type in Scotty start request', async () => {
  clearTokenCache();
  const capture = { calls: [] };
  const buf = new Uint8Array([37, 80, 68, 70]).buffer;

  const res = await uploadLegacyFileSource('nb-1', '研究报告.pdf', buf, {
    mimeType: 'application/pdf',
    accountIndex: 0,
    fetchFn: createLegacyUploadStubFetch(capture),
  });

  assert.equal(res.sourceTitle, '研究报告.pdf');
  assert.equal(res.sourceId, '12345678-1234-1234-1234-123456789abc');
  const startCall = capture.calls.find((c) => c.url.includes('/upload/_/'));
  assert.equal(startCall.headers['x-goog-upload-header-content-type'], 'application/pdf');
  assert.equal(startCall.headers['x-goog-upload-header-content-length'], '4');
  assert.equal(JSON.parse(startCall.body).SOURCE_NAME, '研究报告.pdf');

  await assert.rejects(
    () => uploadLegacyFileSource('nb-1', 'empty.pdf', new ArrayBuffer(0), { fetchFn: createLegacyUploadStubFetch() }),
    (err) => err instanceof NotebookLMError && err.code === 'RPC_ERROR'
  );
  await assert.rejects(
    () =>
      uploadLegacyFileSource(
        'nb-1',
        'big.pdf',
        { byteLength: MAX_LOCAL_FILE_BYTES + 1 },
        { fetchFn: createLegacyUploadStubFetch() }
      ),
    /200 MiB/
  );
});

test('official uploadFileSource handles media upload, resumable upload, 200 MiB guard, and provider routing', async () => {
  const calls = [];
  const fetchFn = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers || {}, body: init.body });
    if (calls.length === 1) {
      return jsonResponse({ name: 'notebooks/nb-o/sources/src-small', state: 'PROCESSING' });
    }
    if (calls.length === 2) {
      return jsonResponse(
        { name: 'notebooks/nb-o/sources/src-unused' },
        200,
        { 'x-goog-upload-url': 'https://upload.example.com/session-big' }
      );
    }
    return jsonResponse({ name: 'notebooks/nb-o/sources/src-big', state: 'PROCESSING' });
  };

  const smallRes = await uploadFileSourceByMode(
    'nb-o',
    'paper.pdf',
    new Uint8Array([1, 2, 3]).buffer,
    OFFICIAL_SETTINGS,
    { mimeType: 'application/pdf', authContext: TEST_AUTH, fetchFn }
  );
  assert.equal(smallRes.sourceId, 'src-small');
  assert.ok(calls[0].url.includes('uploadType=media'));
  assert.equal(calls[0].headers['Content-Type'], 'application/pdf');

  const bigRes = await uploadOfficialFileSource(
    'nb-o',
    'book.epub',
    { byteLength: SIMPLE_UPLOAD_MAX_BYTES + 1 },
    OFFICIAL_SETTINGS,
    { mimeType: 'application/epub+zip', authContext: TEST_AUTH, fetchFn }
  );
  assert.equal(bigRes.sourceId, 'src-big');
  assert.equal(calls[1].headers['X-Goog-Upload-Protocol'], 'resumable');
  assert.equal(calls[1].headers['X-Goog-Upload-Header-Content-Type'], 'application/epub+zip');
  assert.equal(calls[2].url, 'https://upload.example.com/session-big');
  assert.equal(calls[2].headers.Authorization, undefined);

  await assert.rejects(
    () =>
      uploadOfficialFileSource(
        'nb-o',
        'huge.pdf',
        { byteLength: MAX_LOCAL_FILE_BYTES + 1 },
        OFFICIAL_SETTINGS,
        { mimeType: 'application/pdf', authContext: TEST_AUTH, fetchFn }
      ),
    /200 MiB/
  );
});

test('runLocalFileImportBatch handles single-target new notebook once and reuses it across files', async () => {
  const created = [];
  const uploads = [];
  const items = [
    { id: 1, filename: 'a.pdf', stem: 'a', mimeType: 'application/pdf' },
    { id: 2, filename: 'b.pdf', stem: 'b', mimeType: 'application/pdf' },
  ];

  const res = await runLocalFileImportBatch({
    items,
    targetMode: 'single',
    globalTarget: { mode: 'new', newNotebookTitle: '专题资料' },
    async createNotebook(title) {
      created.push(title);
      return { id: 'nb-new-1', title, url: 'https://notebook.google.com/notebook/nb-new-1' };
    },
    async uploadFile(nbId, item) {
      uploads.push(`${nbId}:${item.filename}`);
      return { url: `https://notebook.google.com/notebook/${nbId}`, sourceState: 'PROCESSING' };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.succeeded, 2);
  assert.deepEqual(created, ['专题资料']);
  assert.deepEqual(uploads, ['nb-new-1:a.pdf', 'nb-new-1:b.pdf']);
});

test('runLocalFileImportBatch per-file mode dedupes same titles, honors per-file existing-notebook override, caches create failure, and reuses resolvedNotebookId on retry', async () => {
  const created = [];
  const uploads = [];
  let seq = 0;

  const items = [
    { id: 1, filename: 'Alpha.pdf', stem: 'Alpha', customNewTitle: 'Research' },
    { id: 2, filename: 'Beta.pdf', stem: 'Beta', customNewTitle: '  research  ' },
    { id: 3, filename: 'Gamma.pdf', stem: 'Gamma', customNewTitle: 'Gamma', targetOverride: { kind: 'existing', notebookId: 'nb-old', notebookTitle: '旧笔记本' } },
    { id: 4, filename: 'Fail1.pdf', stem: 'Fail1', customNewTitle: 'Bad' },
    { id: 5, filename: 'Fail2.pdf', stem: 'Fail2', customNewTitle: 'bad' },
  ];

  const res1 = await runLocalFileImportBatch({
    items,
    targetMode: 'per-file',
    async createNotebook(title) {
      created.push(title);
      if (title.toLowerCase() === 'bad') {
        throw new NotebookLMError('RPC_ERROR', '建本失败');
      }
      seq += 1;
      return { id: `nb-${seq}`, title, url: `https://notebook.google.com/notebook/nb-${seq}` };
    },
    async uploadFile(nbId, item) {
      uploads.push(`${nbId}:${item.filename}`);
      if (item.id === 2) throw new NotebookLMError('NETWORK_ERROR', '网络抖动');
      return { url: `https://notebook.google.com/notebook/${nbId}`, sourceState: 'PROCESSING' };
    },
  });

  assert.equal(res1.succeeded, 2);
  assert.equal(res1.failedCount, 3);
  assert.deepEqual(created, ['Research', 'Bad']);
  assert.deepEqual(uploads, ['nb-1:Alpha.pdf', 'nb-1:Beta.pdf', 'nb-old:Gamma.pdf']);
  assert.equal(items[1].resolvedNotebookId, 'nb-1');

  // Retry only item 2: must NOT call createNotebook again
  const retryCreated = [];
  const retryUploads = [];
  const res2 = await runLocalFileImportBatch({
    items: [items[1]],
    targetMode: 'per-file',
    async createNotebook(title) {
      retryCreated.push(title);
      return { id: 'nb-dup', title };
    },
    async uploadFile(nbId, item) {
      retryUploads.push(`${nbId}:${item.filename}`);
      return { url: `https://notebook.google.com/notebook/${nbId}`, sourceState: 'PROCESSING' };
    },
  });

  assert.equal(res2.ok, true);
  assert.deepEqual(retryCreated, []);
  assert.deepEqual(retryUploads, ['nb-1:Beta.pdf']);
});

test('validateLocalFile rejects inherited Object.prototype keys as extensions', () => {
  assert.equal(validateLocalFile({ name: 'notes.constructor', size: 100 }).ok, false);
  assert.equal(validateLocalFile({ name: 'notes.__proto__', size: 100 }).ok, false);
  assert.equal(validateLocalFile({ name: 'notes.toString', size: 100 }).ok, false);
});

test('runLocalFileImportBatch seeds createdByTitleKey from resolved non-override items for newly added same-title files', async () => {
  const created = [];
  const uploads = [];
  const items = [
    {
      id: 1,
      filename: 'Research-part1.pdf',
      stem: 'Research-part1',
      customNewTitle: 'Research',
      resolvedNotebookId: 'nb-existing-created',
      resolvedNotebookTitle: 'Research',
    },
    {
      id: 2,
      filename: 'Research-part2.pdf',
      stem: 'Research-part2',
      customNewTitle: '  research  ',
    },
  ];

  const res = await runLocalFileImportBatch({
    items,
    targetMode: 'per-file',
    async createNotebook(title) {
      created.push(title);
      return { id: 'nb-dup', title };
    },
    async uploadFile(nbId, item) {
      uploads.push(`${nbId}:${item.filename}`);
      return { url: `https://notebook.google.com/notebook/${nbId}`, sourceState: 'PROCESSING' };
    },
  });

  assert.equal(res.ok, true);
  assert.deepEqual(created, []);
  assert.deepEqual(uploads, [
    'nb-existing-created:Research-part1.pdf',
    'nb-existing-created:Research-part2.pdf',
  ]);
});

test('legacy uploadAudioSource preserves full 120-char base before extension', async () => {
  clearTokenCache();
  const base120 = 'x'.repeat(120);
  const res = await uploadLegacyAudioSource('nb-1', base120, new Uint8Array([1, 2, 3]).buffer, {
    mimeType: 'audio/mp4',
    accountIndex: 0,
    fetchFn: createLegacyUploadStubFetch(),
  });
  assert.equal(res.sourceTitle, `${base120}.m4a`);
  assert.equal(res.sourceTitle.length, 124);
});

test('runLocalFileImportBatch marks immediate FAILED or ERROR sourceState as error so rows remain retryable', async () => {
  const updates = [];
  const items = [
    { id: 1, filename: 'bad1.pdf', stem: 'bad1', mimeType: 'application/pdf' },
    { id: 2, filename: 'ok.pdf', stem: 'ok', mimeType: 'application/pdf' },
  ];
  const res = await runLocalFileImportBatch({
    items,
    targetMode: 'single',
    globalTarget: { mode: 'existing', notebookId: 'nb-1', notebookTitle: '默认本' },
    async createNotebook() {
      throw new Error('should not create');
    },
    async uploadFile(_nbId, item) {
      return item.id === 1
        ? { sourceId: 'src-bad', sourceState: 'FAILED' }
        : { sourceId: 'src-ok', sourceState: 'PROCESSING' };
    },
    onItemUpdate(id, update) {
      updates.push({ id, status: update.status, errorCode: update.errorCode });
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.succeeded, 1);
  assert.equal(res.failedCount, 1);
  assert.equal(res.results[0].errorCode, 'SOURCE_FAILED');
  assert.ok(updates.some((u) => u.id === 1 && u.status === 'error' && u.errorCode === 'SOURCE_FAILED'));
});

test('runLocalFileImportBatch per-file mode uses seedItems without re-uploading them and excludes existing overrides', async () => {
  const created = [];
  const uploads = [];
  const seedItems = [
    {
      id: 1,
      filename: 'Done-new.pdf',
      stem: 'Done-new',
      customNewTitle: 'Research',
      resolvedNotebookId: 'nb-created-1',
      resolvedNotebookTitle: 'Research',
    },
    {
      id: 2,
      filename: 'Done-override.pdf',
      stem: 'Done-override',
      customNewTitle: 'Manual',
      targetOverride: { kind: 'existing', notebookId: 'nb-old', notebookTitle: '旧笔记本' },
      resolvedNotebookId: 'nb-old',
      resolvedNotebookTitle: '旧笔记本',
    },
  ];
  const items = [
    { id: 3, filename: 'Next-same.pdf', stem: 'Next-same', customNewTitle: '  research  ' },
    { id: 4, filename: 'Next-manual.pdf', stem: 'Next-manual', customNewTitle: 'manual' },
  ];

  const res = await runLocalFileImportBatch({
    items,
    seedItems,
    targetMode: 'per-file',
    async createNotebook(title) {
      created.push(title);
      return { id: 'nb-created-2', title };
    },
    async uploadFile(nbId, item) {
      uploads.push(`${nbId}:${item.filename}`);
      return { url: `https://notebook.google.com/notebook/${nbId}`, sourceState: 'PROCESSING' };
    },
  });

  assert.equal(res.ok, true);
  assert.equal(res.total, 2);
  assert.deepEqual(created, ['manual']);
  assert.deepEqual(uploads, ['nb-created-1:Next-same.pdf', 'nb-created-2:Next-manual.pdf']);
});

test('runLocalFileImportBatch single mode leaves lastNotebookId empty when all uploads fail even after creating a notebook', async () => {
  const res = await runLocalFileImportBatch({
    items: [{ id: 1, filename: 'broken.pdf', stem: 'broken', mimeType: 'application/pdf' }],
    targetMode: 'single',
    globalTarget: { mode: 'new', newNotebookTitle: '临时笔记本' },
    async createNotebook(title) {
      return { id: 'nb-temp', title, url: 'https://notebook.google.com/notebook/nb-temp' };
    },
    async uploadFile() {
      throw new NotebookLMError('NETWORK_ERROR', '上传中断');
    },
  });

  assert.equal(res.ok, false);
  assert.equal(res.succeeded, 0);
  assert.equal(res.failedCount, 1);
  assert.equal(res.createdNotebooks.length, 1);
  assert.equal(res.createdNotebooks[0].id, 'nb-temp');
  assert.equal(res.lastNotebookId, '');
  assert.equal(res.lastNotebookTitle, '');
  assert.equal(res.lastNotebookUrl, '');
});

test('saveSettingsIf serialized with saveSettings skips stale lastNotebookId writes after account switch', async () => {
  const prevBrowser = globalThis.browser;
  const store = {
    bili2nlm_settings: {
      apiMode: 'legacy',
      googleAccountIndex: 0,
      lastNotebookId: 'nb-old',
      lastNotebookTitle: '旧笔记本',
    },
  };
  let releaseFirstGet;
  let firstGetBlocked = true;
  globalThis.browser = {
    storage: {
      local: {
        async get(key) {
          if (firstGetBlocked) {
            firstGetBlocked = false;
            await new Promise((r) => {
              releaseFirstGet = r;
            });
          }
          return { [key]: store[key] ? { ...store[key] } : undefined };
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) {
            store[k] = { ...v };
          }
        },
      },
    },
  };

  try {
    const { saveSettings, saveSettingsIf } = await import(`../bili2nlm/utils/storage.js?case=${Date.now()}`);
    const { buildNotebookCacheKey } = await import('../bili2nlm/utils/import-jobs.js');

    const switchPromise = saveSettings((cur) => ({
      ...cur,
      googleAccountIndex: 1,
      lastNotebookId: '',
      lastNotebookTitle: '',
    }));
    const staleWritePromise = saveSettingsIf(
      { lastNotebookId: 'nb-stale', lastNotebookTitle: '旧账号本' },
      (cur) => buildNotebookCacheKey(cur) === 'legacy:0'
    );

    await Promise.resolve();
    releaseFirstGet();

    const [switched, staleRes] = await Promise.all([switchPromise, staleWritePromise]);
    assert.equal(switched.googleAccountIndex, 1);
    assert.equal(staleRes.applied, false);
    assert.equal(store.bili2nlm_settings.googleAccountIndex, 1);
    assert.equal(store.bili2nlm_settings.lastNotebookId, '');
    assert.equal(store.bili2nlm_settings.lastNotebookTitle, '');
  } finally {
    if (prevBrowser === undefined) delete globalThis.browser;
    else globalThis.browser = prevBrowser;
  }
});

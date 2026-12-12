import test from 'node:test';
import assert from 'node:assert/strict';

import {
  downloadAudioBuffer,
  prioritizeAudioCandidates,
} from '../bili2nlm/utils/bilibili.js';

test('prioritizeAudioCandidates puts UPOS CDN ahead of mcdn/PCDN and deduplicates', () => {
  const ordered = prioritizeAudioCandidates({
    url: 'https://xy39x184x180x155xy.mcdn.bilivideo.cn:8082/audio.m4s',
    backupUrls: [
      'https://1.2.3.4:8082/pcdn.m4s',
      'https://upos-sz-mirrorcoso1.bilivideo.com/audio.m4s',
      'https://upos-sz-mirrorcos.bilivideo.com/audio.m4s',
      'https://xy39x184x180x155xy.mcdn.bilivideo.cn:8082/audio.m4s',
      'https://cn-gd-cdn.bilivideo.com/audio.m4s',
    ],
  });

  assert.deepEqual(ordered, [
    'https://upos-sz-mirrorcoso1.bilivideo.com/audio.m4s',
    'https://upos-sz-mirrorcos.bilivideo.com/audio.m4s',
    'https://cn-gd-cdn.bilivideo.com/audio.m4s',
    'https://xy39x184x180x155xy.mcdn.bilivideo.cn:8082/audio.m4s',
    'https://1.2.3.4:8082/pcdn.m4s',
  ]);
});

test('downloadAudioBuffer falls back to next CDN when connect times out', async () => {
  const tried = [];
  const payload = new Uint8Array([1, 2, 3, 4, 5]).buffer;

  const fetchFn = (url, opts) => {
    tried.push(url);
    if (tried.length === 1) {
      return new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-length': '5' }),
      arrayBuffer: async () => payload,
    });
  };

  const result = await downloadAudioBuffer(
    {
      url: 'https://xy1.mcdn.bilivideo.cn:8082/a.m4s',
      backupUrls: ['https://upos-sz-mirrorcoso1.bilivideo.com/a.m4s'],
      mimeType: 'audio/mp4',
    },
    { fetchFn, connectTimeoutMs: 40, stallTimeoutMs: 80, totalTimeoutMs: 300 }
  );

  // UPOS tried first (times out), then falls back to mcdn
  assert.equal(tried[0], 'https://upos-sz-mirrorcoso1.bilivideo.com/a.m4s');
  assert.equal(tried[1], 'https://xy1.mcdn.bilivideo.cn:8082/a.m4s');
  assert.equal(result.byteLength, 5);
  assert.equal(result.mimeType, 'audio/mp4');
});

test('downloadAudioBuffer aborts stalled stream mid-transfer and falls back to backup CDN', async () => {
  const tried = [];
  const fetchFn = (url) => {
    tried.push(url);
    if (tried.length === 1) {
      let readCount = 0;
      const body = {
        getReader() {
          return {
            read() {
              readCount += 1;
              if (readCount === 1) {
                return Promise.resolve({ done: false, value: new Uint8Array([9, 8]) });
              }
              // Stall indefinitely on chunk 2
              return new Promise(() => {});
            },
            cancel() {
              return Promise.resolve();
            },
            releaseLock() {},
          };
        },
      };
      return Promise.resolve({
        ok: true,
        status: 200,
        headers: new Headers(),
        body,
      });
    }

    const okStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([10, 20, 30]));
        controller.enqueue(new Uint8Array([40, 50]));
        controller.close();
      },
    });
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: new Headers(),
      body: okStream,
    });
  };

  const result = await downloadAudioBuffer(
    {
      url: 'https://upos-sz-mirrorcoso1.bilivideo.com/a.m4s',
      backupUrls: ['https://upos-sz-mirrorcos.bilivideo.com/a.m4s'],
      mimeType: 'audio/mp4',
    },
    { fetchFn, connectTimeoutMs: 100, stallTimeoutMs: 40, totalTimeoutMs: 500 }
  );

  assert.equal(tried.length, 2);
  assert.deepEqual([...new Uint8Array(result.buffer)], [10, 20, 30, 40, 50]);
  assert.equal(result.byteLength, 5);
});

test('downloadAudioBuffer aborts immediately when streamed bytes exceed maxBytes', async () => {
  let calls = 0;
  const fetchFn = () => {
    calls += 1;
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(64));
        controller.enqueue(new Uint8Array(64));
        controller.close();
      },
    });
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: new Headers(),
      body,
    });
  };

  await assert.rejects(
    () =>
      downloadAudioBuffer(
        {
          url: 'https://upos-sz-mirrorcoso1.bilivideo.com/a.m4s',
          backupUrls: ['https://upos-sz-mirrorcos.bilivideo.com/a.m4s'],
        },
        { fetchFn, maxBytes: 100 }
      ),
    /音频体积过大/
  );
  assert.equal(calls, 1);
});

test('downloadAudioBuffer throws clear error when all candidates time out', async () => {
  const fetchFn = (_url, opts) =>
    new Promise((_, reject) => {
      opts.signal.addEventListener('abort', () => {
        const err = new Error('aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });

  await assert.rejects(
    () =>
      downloadAudioBuffer(
        {
          url: 'https://upos-sz-mirrorcoso1.bilivideo.com/a.m4s',
          backupUrls: ['https://xy1.mcdn.bilivideo.cn:8082/a.m4s'],
        },
        { fetchFn, connectTimeoutMs: 30, stallTimeoutMs: 60, totalTimeoutMs: 200 }
      ),
    /已尝试 2 个节点：音频流连接超时/
  );
});

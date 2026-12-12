/**
 * B 站视频元数据解析、字幕提取、官方 AI 总结与纯音频流提取模块
 *
 * 参考资料：
 * - bilibili-API-collect 社区 fork（pskdje / melon-444 / YuHuanTin）：
 *   /x/web-interface/view、/x/player/wbi/v2、/x/web-interface/view/conclusion/get、/x/player/wbi/playurl
 * - HSSkyBoy/BBZQ (BiliAiSummaryClient.kt)：官方 AI 总结响应解析与分段大纲结构
 * - IndieKKY/bilibili-subtitle：多 P cid 匹配与字幕轨提取流程
 */

import { clearWbiCache, getWbiKeys, signWbiParams } from './wbi.js';

const VIEW_API_URL = 'https://api.bilibili.com/x/web-interface/view';
const PLAYER_WBI_V2_URL = 'https://api.bilibili.com/x/player/wbi/v2';
const SUBTITLE_VIEW_FALLBACK_URL = 'https://api.bilibili.com/x/v2/subtitle/web/view';
const AI_CONCLUSION_URL = 'https://api.bilibili.com/x/web-interface/view/conclusion/get';
const PLAYURL_WBI_URL = 'https://api.bilibili.com/x/player/wbi/playurl';

const DEFAULT_MAX_AUDIO_BYTES = 180 * 1024 * 1024;
const DEFAULT_AUDIO_CONNECT_TIMEOUT_MS = 15000;
const DEFAULT_AUDIO_STALL_TIMEOUT_MS = 15000;
const DEFAULT_AUDIO_TOTAL_TIMEOUT_MS = 90000;

const SUBTITLE_LANG_PRIORITY = [
  'zh-CN',
  'zh-Hans',
  'zh-Hant',
  'zh-HK',
  'zh-TW',
  'ai-zh',
];

/**
 * 从 B 站视频页 URL 中解析 bvid / aid 与分 P 页码 p
 * @param {string} urlStr
 * @returns {{ bvid: string | null, aid: string | null, page: number }}
 */
export function parseBilibiliVideoUrl(urlStr) {
  let url;
  try {
    url = new URL(urlStr);
  } catch {
    throw new Error('无效的 B 站视频链接');
  }

  const bvMatch = url.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/i);
  const avMatch = url.pathname.match(/\/video\/av(\d+)/i);
  const bvid = bvMatch ? bvMatch[1] : null;
  const aid = avMatch ? avMatch[1] : null;

  if (!bvid && !aid) {
    throw new Error('当前页面不是有效的 B 站视频播放页（未识别到 BV/av 号）');
  }

  const rawPage = Number.parseInt(url.searchParams.get('p') || '1', 10);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : 1;

  return { bvid, aid, page };
}

/**
 * 规范化 B 站字幕 URL（补全协议相对 URL `//...`）
 * @param {string} rawUrl
 * @returns {string}
 */
export function normalizeSubtitleUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('http://')) return `https://${trimmed.slice(7)}`;
  return trimmed;
}

/**
 * 按优先级选择最合适的字幕轨（仅选择含可 GET 的 subtitle_url 轨道）
 * @param {Array<Record<string, any>>} subtitles
 * @returns {Record<string, any> | null}
 */
export function pickPreferredSubtitle(subtitles) {
  if (!Array.isArray(subtitles) || subtitles.length === 0) {
    return null;
  }

  const usable = subtitles.filter(
    (item) => typeof item?.subtitle_url === 'string' && item.subtitle_url.trim().length > 0
  );
  if (usable.length === 0) {
    return null;
  }

  const scoreTrack = (track) => {
    const lan = String(track.lan || '').trim();
    const exactIdx = SUBTITLE_LANG_PRIORITY.findIndex(
      (code) => code.toLowerCase() === lan.toLowerCase()
    );
    if (exactIdx !== -1) return exactIdx;
    if (lan.toLowerCase().startsWith('zh')) return 100;
    if (lan.toLowerCase().startsWith('ai-zh')) return 101;
    if (lan.toLowerCase().startsWith('en')) return 200;
    return 300;
  };

  return [...usable].sort((a, b) => scoreTrack(a) - scoreTrack(b))[0];
}

async function fetchWithWbiRetry(baseUrl, params, fetchFn) {
  let keys = await getWbiKeys({ fetchFn });
  let retried = false;

  while (true) {
    const query = signWbiParams(params, keys.imgKey, keys.subKey);
    const resp = await fetchFn(`${baseUrl}?${query}`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });

    if (!resp.ok) {
      throw new Error(`请求 B 站接口失败（HTTP ${resp.status}）`);
    }

    const json = await resp.json();
    if ((json?.code === -403 || json?.code === -412) && !retried) {
      retried = true;
      clearWbiCache();
      keys = await getWbiKeys({ forceRefresh: true, fetchFn });
      continue;
    }

    return { json, keys };
  }
}

/**
 * 请求视频详情与分 P 信息
 * @param {string} urlStr
 * @param {{ fetchFn?: typeof fetch }} [options]
 */
export async function fetchVideoMetadata(urlStr, { fetchFn = fetch } = {}) {
  const { bvid, aid, page } = parseBilibiliVideoUrl(urlStr);
  const query = bvid
    ? `bvid=${encodeURIComponent(bvid)}`
    : `aid=${encodeURIComponent(aid)}`;

  const resp = await fetchFn(`${VIEW_API_URL}?${query}`, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });

  if (!resp.ok) {
    throw new Error(`获取 B 站视频信息失败（HTTP ${resp.status}）`);
  }

  const json = await resp.json();
  if (json?.code !== 0 || !json?.data) {
    throw new Error(json?.message || `B 站视频信息接口异常（code: ${json?.code}）`);
  }

  const data = json.data;
  const pages = Array.isArray(data.pages)
    ? data.pages.map((p, index) => ({
        cid: p.cid,
        page: p.page ?? index + 1,
        part: p.part || '',
        duration: Number(p.duration || 0),
      }))
    : [];

  const currentPage =
    pages.find((p) => p.page === page) ||
    pages[0] || {
      cid: data.cid,
      page: 1,
      part: '',
      duration: Number(data.duration || 0),
    };

  const isMultiPart = pages.length > 1;
  const canonicalBvid = data.bvid || bvid;
  const baseVideoUrl = `https://www.bilibili.com/video/${canonicalBvid}/`;
  const videoUrl = isMultiPart ? `${baseVideoUrl}?p=${currentPage.page}` : baseVideoUrl;

  return {
    bvid: canonicalBvid,
    aid: data.aid,
    title: data.title || canonicalBvid,
    ownerName: data.owner?.name || '未知 UP 主',
    upMid: Number(data.owner?.mid || 0),
    desc: data.desc || '',
    duration: Number(data.duration || currentPage.duration || 0),
    pubdate: Number(data.pubdate || 0),
    pages,
    currentPage,
    isMultiPart,
    pageNumber: currentPage.page,
    videoUrl,
  };
}

/**
 * 请求 /x/player/wbi/v2 获取当前分 P 字幕列表（签名失效自动重试一次）
 * @param {Awaited<ReturnType<typeof fetchVideoMetadata>>} video
 * @param {{ fetchFn?: typeof fetch }} [options]
 */
export async function fetchSubtitleTracks(video, { fetchFn = fetch } = {}) {
  const cid = video?.currentPage?.cid;
  if (!cid) {
    throw new Error('未能解析当前视频分 P 的 cid');
  }

  const { json, keys } = await fetchWithWbiRetry(
    PLAYER_WBI_V2_URL,
    { bvid: video.bvid, cid },
    fetchFn
  );

  if (json?.code !== 0) {
    throw new Error(json?.message || `B 站字幕接口返回错误（code: ${json?.code}）`);
  }

  const subtitleBlock = json?.data?.subtitle || {};
  let subtitles = Array.isArray(subtitleBlock.subtitles) ? subtitleBlock.subtitles : [];
  const needLogin = Boolean(json?.data?.need_login_subtitle) || !keys.isLogin;

  if (subtitles.length === 0 && video.aid) {
    const fallbackSubtitles = await fetchSubtitleViewFallback(video.aid, cid, fetchFn);
    if (fallbackSubtitles.length > 0) {
      subtitles = fallbackSubtitles;
    }
  }

  return {
    subtitles,
    needLogin,
    isLogin: keys.isLogin,
  };
}

async function fetchSubtitleViewFallback(aid, cid, fetchFn) {
  try {
    const qs = new URLSearchParams({
      oid: String(cid),
      pid: String(aid),
      context_ext: JSON.stringify({ video_type: 1 }),
      type: '1',
      cur_production_type: '0',
      preferred_language: 'ai-zh',
    });
    const resp = await fetchFn(`${SUBTITLE_VIEW_FALLBACK_URL}?${qs.toString()}`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!resp.ok) return [];
    const json = await resp.json();
    if (json?.code !== 0) return [];
    const list = json?.data?.subtitle?.subtitles;
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * 下载并解析字幕 JSON 正文
 * @param {string} subtitleUrl
 * @param {{ fetchFn?: typeof fetch }} [options]
 * @returns {Promise<Array<{ from: number, to: number, content: string }>>}
 */
export async function fetchSubtitleBody(subtitleUrl, { fetchFn = fetch } = {}) {
  const normalized = normalizeSubtitleUrl(subtitleUrl);
  if (!normalized) {
    throw new Error('字幕轨道链接为空');
  }

  const resp = await fetchFn(normalized, {
    method: 'GET',
    credentials: 'omit',
    headers: { Accept: 'application/json' },
  });

  if (!resp.ok) {
    throw new Error(`下载字幕内容失败（HTTP ${resp.status}）`);
  }

  const data = await resp.json();
  if (!Array.isArray(data?.body)) {
    throw new Error('字幕 JSON 格式异常，缺少 body 数组');
  }

  return data.body
    .filter((line) => typeof line?.content === 'string' && line.content.trim().length > 0)
    .map((line) => ({
      from: Number(line.from || 0),
      to: Number(line.to || 0),
      content: line.content.trim(),
    }));
}

/**
 * 获取 B 站官方 AI 总结（/x/web-interface/view/conclusion/get）
 * 同步解析模型返回的 summary、outline 及内嵌 AI 识别字幕 subtitle[]。
 * 不可用时静默返回 available: false，不阻断主流程。
 * @param {Awaited<ReturnType<typeof fetchVideoMetadata>>} video
 * @param {{ fetchFn?: typeof fetch }} [options]
 */
export async function fetchAiSummary(video, { fetchFn = fetch } = {}) {
  const emptyResult = (reason) => ({
    available: false,
    reason,
    summary: '',
    sections: [],
    conclusionSubtitles: [],
  });

  const cid = video?.currentPage?.cid;
  const upMid = video?.upMid;
  if (!video?.bvid || !cid || !upMid) {
    return emptyResult('缺少 bvid / cid / up_mid 参数');
  }

  try {
    const { json } = await fetchWithWbiRetry(
      AI_CONCLUSION_URL,
      { bvid: video.bvid, cid, up_mid: upMid },
      fetchFn
    );

    if (json?.code !== 0) {
      return emptyResult(json?.message || `AI 总结接口返回 (${json?.code})`);
    }

    const data = json?.data;
    if (!data) {
      return emptyResult('接口未返回 AI 总结数据');
    }

    if (data.code !== 0) {
      const reason =
        data.code === 1
          ? '该视频暂未生成 AI 总结（或未识别到语音）'
          : data.code === -1
            ? '该视频不支持 AI 总结'
            : `暂无 AI 总结 (code=${data.code})`;
      return emptyResult(reason);
    }

    const modelResult = data.model_result;
    if (!modelResult) {
      return emptyResult('该视频暂无 AI 总结内容');
    }

    const summary = typeof modelResult.summary === 'string' ? modelResult.summary.trim() : '';
    const rawOutline = Array.isArray(modelResult.outline) ? modelResult.outline : [];
    const sections = [];

    for (const item of rawOutline) {
      const title = typeof item?.title === 'string' ? item.title.trim() : '';
      const timestampSec = Number(item?.timestamp || 0);
      const rawParts = Array.isArray(item?.part_outline) ? item.part_outline : [];
      const parts = [];
      for (const part of rawParts) {
        const content = typeof part?.content === 'string' ? part.content.trim() : '';
        if (content) {
          parts.push({
            timestampSec: Number(part?.timestamp || 0),
            content,
          });
        }
      }
      if (title || parts.length > 0) {
        sections.push({ title, timestampSec, parts });
      }
    }

    // 同步提取官方 AI 摘要接口自带的逐句识别字幕（部分无 CC/AI 字幕轨的视频此处仍有数据）
    const conclusionSubtitles = [];
    const rawSub = Array.isArray(modelResult.subtitle) ? modelResult.subtitle : [];
    for (const block of rawSub) {
      const partList = Array.isArray(block?.part_subtitle) ? block.part_subtitle : [];
      for (const seg of partList) {
        const text = typeof seg?.content === 'string' ? seg.content.trim() : '';
        if (text) {
          conclusionSubtitles.push({
            from: Number(seg?.start_timestamp || 0),
            to: Number(seg?.end_timestamp || 0),
            content: text,
          });
        }
      }
    }

    const available = Boolean(summary || sections.length > 0);
    return {
      available,
      reason: available ? '' : '该视频暂无可用的 AI 总结内容',
      summary,
      sections,
      conclusionSubtitles,
    };
  } catch (err) {
    return emptyResult(`获取 AI 总结异常：${err?.message || String(err)}`);
  }
}

/**
 * 完整执行 B 站视频信息、首选字幕与官方 AI 总结提取
 * 字幕优先使用 /x/player/wbi/v2；若为空，则自动回退至 conclusion/get 内嵌字幕。
 * @param {string} urlStr
 * @param {{ includeAiSummary?: boolean, fetchFn?: typeof fetch }} [options]
 */
export async function extractVideoSubtitle(
  urlStr,
  { includeAiSummary = true, fetchFn = fetch } = {}
) {
  const video = await fetchVideoMetadata(urlStr, { fetchFn });

  const tracksPromise = fetchSubtitleTracks(video, { fetchFn });
  const aiSummaryPromise = includeAiSummary
    ? fetchAiSummary(video, { fetchFn })
    : Promise.resolve(null);

  const [{ subtitles, needLogin, isLogin }, initialAiSummary] = await Promise.all([
    tracksPromise,
    aiSummaryPromise,
  ]);

  let aiSummary = initialAiSummary;
  const track = pickPreferredSubtitle(subtitles);

  if (track) {
    const body = await fetchSubtitleBody(track.subtitle_url, { fetchFn });
    if (body.length > 0) {
      return {
        video,
        hasSubtitle: true,
        subtitleSource: 'player',
        needLogin,
        isLogin,
        track,
        allTracks: subtitles,
        body,
        aiSummary: includeAiSummary ? aiSummary : null,
      };
    }
  }

  // 第一层兜底：若播放器无字幕轨，但关闭 AI 总结时仍尝试静默探查 conclusion/get 的内置 AI 字幕
  if (!aiSummary) {
    aiSummary = await fetchAiSummary(video, { fetchFn });
  }

  if (aiSummary?.conclusionSubtitles?.length > 0) {
    return {
      video,
      hasSubtitle: true,
      subtitleSource: 'conclusion',
      needLogin,
      isLogin,
      track: { lan: 'ai-zh', lan_doc: 'B站 AI 识别字幕（来自官方摘要）' },
      allTracks: subtitles,
      body: aiSummary.conclusionSubtitles,
      aiSummary: includeAiSummary ? aiSummary : null,
    };
  }

  return {
    video,
    hasSubtitle: false,
    subtitleSource: 'none',
    needLogin,
    isLogin,
    track: null,
    allTracks: subtitles,
    body: [],
    aiSummary: includeAiSummary ? aiSummary : null,
  };
}

/**
 * 获取当前分 P 最低码率 DASH 纯音频流（用于无字幕视频直传 NotebookLM 转写）
 * @param {Awaited<ReturnType<typeof fetchVideoMetadata>>} video
 * @param {{ fetchFn?: typeof fetch }} [options]
 */
export async function fetchLowestAudioStream(video, { fetchFn = fetch } = {}) {
  const cid = video?.currentPage?.cid;
  if (!video?.bvid || !cid) {
    throw new Error('缺少视频 bvid 或分 P cid，无法获取音频流');
  }

  const { json } = await fetchWithWbiRetry(
    PLAYURL_WBI_URL,
    { bvid: video.bvid, cid, fnval: 16, qn: 64, fourk: 0 },
    fetchFn
  );

  if (json?.code !== 0) {
    throw new Error(json?.message || `获取 B 站音频流失败（code: ${json?.code}）`);
  }

  const dashAudios = Array.isArray(json?.data?.dash?.audio) ? json.data.dash.audio : [];
  if (dashAudios.length === 0) {
    throw new Error('该视频未返回 DASH 纯音频流（可能为旧版 FLV 视频或受限内容）');
  }

  // 优先筛选 audio/mp4，按带宽从低到高排序以最小化体积与耗时
  const sorted = [...dashAudios].sort((a, b) => {
    const aMp4 = String(a?.mimeType || a?.mime_type || '').includes('mp4') ? 0 : 1;
    const bMp4 = String(b?.mimeType || b?.mime_type || '').includes('mp4') ? 0 : 1;
    if (aMp4 !== bMp4) return aMp4 - bMp4;
    return Number(a?.bandwidth || 0) - Number(b?.bandwidth || 0);
  });

  const chosen = sorted[0];
  const primaryUrl = chosen.baseUrl || chosen.base_url;
  if (!primaryUrl) {
    throw new Error('DASH 音频流缺少有效下载链接');
  }

  const backupUrls = Array.isArray(chosen.backupUrl || chosen.backup_url)
    ? chosen.backupUrl || chosen.backup_url
    : [];
  const bandwidth = Number(chosen.bandwidth || 65000);
  const durationSec = Math.max(1, Number(video.currentPage?.duration || video.duration || 60));

  return {
    id: chosen.id,
    url: primaryUrl,
    backupUrls,
    mimeType: chosen.mimeType || chosen.mime_type || 'audio/mp4',
    bandwidth,
    estimatedBytes: Math.round((bandwidth / 8) * durationSec),
  };
}

function scoreAudioCandidateHost(urlStr) {
  try {
    const host = new URL(urlStr).hostname.toLowerCase();
    const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':');
    if (
      isIp ||
      host.includes('.mcdn.') ||
      host.startsWith('mcdn.') ||
      host.includes('pcdn') ||
      host.endsWith('.szbdyd.com') ||
      host === 'szbdyd.com'
    ) {
      return 2;
    }
    return host.startsWith('upos-') ? 0 : 1;
  } catch {
    return 2;
  }
}

/**
 * 音频 CDN 候选地址排序去重：优先官方 UPOS/常规 CDN，将易卡死的 mcdn/PCDN 降级为兜底
 */
export function prioritizeAudioCandidates(audioStream) {
  const raw = [audioStream?.url, ...(audioStream?.backupUrls || [])].filter(
    (u) => typeof u === 'string' && u.trim().length > 0
  );
  const deduped = [...new Set(raw)];
  return deduped
    .map((url, idx) => ({ url, idx, tier: scoreAudioCandidateHost(url) }))
    .sort((a, b) => a.tier - b.tier || a.idx - b.idx)
    .map((item) => item.url);
}

function concatUint8Chunks(chunks, totalBytes) {
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged.buffer;
}

async function readAudioResponseWithStallTimeout(
  resp,
  { controller, maxBytes, stallTimeoutMs, markTimedOut }
) {
  const runWithStall = (promiseFn, onStall) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        markTimedOut('stall');
        controller.abort();
        onStall?.();
        reject(new Error('音频流传输停滞超时'));
      }, stallTimeoutMs);
      promiseFn().then(
        (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    });

  if (resp.body && typeof resp.body.getReader === 'function') {
    const reader = resp.body.getReader();
    const chunks = [];
    let receivedBytes = 0;
    try {
      while (true) {
        const { done, value } =
          (await runWithStall(() => reader.read(), () => reader.cancel().catch(() => {}))) || {};
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
        receivedBytes += chunk.byteLength;
        if (receivedBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(
            `音频体积过大（${Math.round(receivedBytes / 1024 / 1024)} MB，超过 ${Math.round(
              maxBytes / 1024 / 1024
            )} MB 限制）`
          );
        }
        chunks.push(chunk);
      }
      return concatUint8Chunks(chunks, receivedBytes);
    } finally {
      reader.releaseLock?.();
    }
  }

  return runWithStall(() => resp.arrayBuffer());
}

/**
 * 下载 B 站纯音频流字节数据（优选官方 CDN，带连接/停流/总超时并自动切换备用节点）
 */
export async function downloadAudioBuffer(
  audioStream,
  {
    fetchFn = fetch,
    maxBytes = DEFAULT_MAX_AUDIO_BYTES,
    connectTimeoutMs = DEFAULT_AUDIO_CONNECT_TIMEOUT_MS,
    stallTimeoutMs = DEFAULT_AUDIO_STALL_TIMEOUT_MS,
    totalTimeoutMs = DEFAULT_AUDIO_TOTAL_TIMEOUT_MS,
  } = {}
) {
  const candidates = prioritizeAudioCandidates(audioStream);
  if (candidates.length === 0) {
    throw new Error('没有可用的音频流下载地址');
  }

  let lastError = null;
  for (const url of candidates) {
    const controller = new AbortController();
    let timeoutReason = '';
    const markTimedOut = (reason) => {
      if (!timeoutReason) timeoutReason = reason;
    };
    const totalTimer = setTimeout(() => {
      markTimedOut('total');
      controller.abort();
    }, totalTimeoutMs);
    const connectTimer = setTimeout(() => {
      markTimedOut('connect');
      controller.abort();
    }, connectTimeoutMs);

    try {
      const resp = await fetchFn(url, {
        method: 'GET',
        credentials: 'omit',
        signal: controller.signal,
      });
      clearTimeout(connectTimer);

      if (!resp.ok) {
        lastError = new Error(`音频流下载失败（HTTP ${resp.status}）`);
        continue;
      }

      const contentLen = Number.parseInt(resp.headers?.get?.('content-length') || '0', 10);
      if (contentLen > maxBytes) {
        throw new Error(
          `音频体积过大（${Math.round(contentLen / 1024 / 1024)} MB，超过 ${Math.round(
            maxBytes / 1024 / 1024
          )} MB 限制）`
        );
      }

      const buffer = await readAudioResponseWithStallTimeout(resp, {
        controller,
        maxBytes,
        stallTimeoutMs,
        markTimedOut,
      });
      if (!buffer || buffer.byteLength === 0) {
        lastError = new Error('下载到的音频文件为空');
        continue;
      }
      if (buffer.byteLength > maxBytes) {
        throw new Error(
          `音频体积过大（${Math.round(buffer.byteLength / 1024 / 1024)} MB，超过上限）`
        );
      }

      return {
        buffer,
        byteLength: buffer.byteLength,
        mimeType: audioStream.mimeType || 'audio/mp4',
      };
    } catch (err) {
      if (String(err?.message || '').includes('音频体积过大')) throw err;
      if (timeoutReason || err?.name === 'AbortError') {
        const label =
          timeoutReason === 'connect'
            ? '连接超时'
            : timeoutReason === 'stall'
              ? '传输停滞超时'
              : '下载总超时';
        lastError = new Error(`音频流${label}`);
      } else {
        lastError = err;
      }
    } finally {
      clearTimeout(connectTimer);
      clearTimeout(totalTimer);
    }
  }

  throw new Error(
    `下载 B 站音频流失败（已尝试 ${candidates.length} 个节点：${lastError?.message || '未知网络错误'}）`
  );
}

/**
 * B 站视频元数据解析与字幕提取模块
 * - /x/web-interface/view 获取视频信息与分 P cid
 * - /x/player/wbi/v2 (WBI 签名 + 登录态) 获取字幕轨
 * - 拉取 subtitle_url 对应的 JSON 字幕正文
 */

import { clearWbiCache, getWbiKeys, signWbiParams } from './wbi.js';

const VIEW_API_URL = 'https://api.bilibili.com/x/web-interface/view';
const PLAYER_WBI_V2_URL = 'https://api.bilibili.com/x/player/wbi/v2';
const SUBTITLE_VIEW_FALLBACK_URL = 'https://api.bilibili.com/x/v2/subtitle/web/view';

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

  let keys = await getWbiKeys({ fetchFn });
  let retried = false;

  while (true) {
    const query = signWbiParams({ bvid: video.bvid, cid }, keys.imgKey, keys.subKey);
    const resp = await fetchFn(`${PLAYER_WBI_V2_URL}?${query}`, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });

    if (!resp.ok) {
      throw new Error(`获取 B 站播放器字幕列表失败（HTTP ${resp.status}）`);
    }

    const json = await resp.json();
    if ((json?.code === -403 || json?.code === -412) && !retried) {
      retried = true;
      clearWbiCache();
      keys = await getWbiKeys({ forceRefresh: true, fetchFn });
      continue;
    }

    if (json?.code !== 0) {
      throw new Error(json?.message || `B 站字幕接口返回错误（code: ${json?.code}）`);
    }

    const subtitleBlock = json?.data?.subtitle || {};
    let subtitles = Array.isArray(subtitleBlock.subtitles) ? subtitleBlock.subtitles : [];
    const needLogin = Boolean(json?.data?.need_login_subtitle) || !keys.isLogin;

    // 兜底：部分视频 AI 字幕仅通过新版 /x/v2/subtitle/web/view 返回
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
 * 完整执行 B 站视频信息与首选字幕提取
 * @param {string} urlStr
 * @param {{ fetchFn?: typeof fetch }} [options]
 */
export async function extractVideoSubtitle(urlStr, { fetchFn = fetch } = {}) {
  const video = await fetchVideoMetadata(urlStr, { fetchFn });
  const { subtitles, needLogin, isLogin } = await fetchSubtitleTracks(video, { fetchFn });
  const track = pickPreferredSubtitle(subtitles);

  if (!track) {
    return {
      video,
      hasSubtitle: false,
      needLogin,
      isLogin,
      track: null,
      allTracks: subtitles,
      body: [],
    };
  }

  const body = await fetchSubtitleBody(track.subtitle_url, { fetchFn });
  if (body.length === 0) {
    return {
      video,
      hasSubtitle: false,
      needLogin,
      isLogin,
      track,
      allTracks: subtitles,
      body: [],
    };
  }

  return {
    video,
    hasSubtitle: true,
    needLogin,
    isLogin,
    track,
    allTracks: subtitles,
    body,
  };
}

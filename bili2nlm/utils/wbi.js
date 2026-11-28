/**
 * B 站 Web 端 WBI 签名模块
 * 参考公开方案：MIXIN_KEY_ENC_TAB 重排 + /x/web-interface/nav 密钥获取 + w_rid/wts 计算
 */

import { md5 } from './md5.js';

export const NAV_API_URL = 'https://api.bilibili.com/x/web-interface/nav';

export const MIXIN_KEY_ENC_TAB = Object.freeze([
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
  27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
  37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
  22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
]);

const WBI_CACHE_TTL_MS = 30 * 60 * 1000;

let cachedKeys = null;

/**
 * 清除内存中的 WBI 密钥缓存
 */
export function clearWbiCache() {
  cachedKeys = null;
}

/**
 * 根据 img_key 与 sub_key 拼接重排得到 32 位 mixin_key
 * @param {string} imgKey
 * @param {string} subKey
 * @returns {string}
 */
export function getMixinKey(imgKey, subKey) {
  const raw = `${imgKey}${subKey}`;
  let mixed = '';
  for (let i = 0; i < MIXIN_KEY_ENC_TAB.length; i++) {
    const idx = MIXIN_KEY_ENC_TAB[i];
    if (idx < raw.length) {
      mixed += raw[idx];
    }
  }
  return mixed.slice(0, 32);
}

function extractKeyStem(url) {
  if (!url || typeof url !== 'string') return '';
  const cleanUrl = url.split('?')[0];
  const fileName = cleanUrl.slice(cleanUrl.lastIndexOf('/') + 1);
  const dotIdx = fileName.indexOf('.');
  return dotIdx > 0 ? fileName.slice(0, dotIdx) : fileName;
}

/**
 * 获取最新 WBI 密钥（带 30 分钟内存缓存）
 * @param {{ forceRefresh?: boolean, fetchFn?: typeof fetch }} [options]
 * @returns {Promise<{ imgKey: string, subKey: string, isLogin: boolean }>}
 */
export async function getWbiKeys({ forceRefresh = false, fetchFn = fetch } = {}) {
  const now = Date.now();
  if (!forceRefresh && cachedKeys && now - cachedKeys.fetchedAt < WBI_CACHE_TTL_MS) {
    return cachedKeys;
  }

  const resp = await fetchFn(NAV_API_URL, {
    method: 'GET',
    credentials: 'include',
    headers: { Accept: 'application/json' },
  });

  if (!resp.ok) {
    throw new Error(`获取 B 站 WBI 密钥失败（HTTP ${resp.status}）`);
  }

  const payload = await resp.json();
  const wbiImg = payload?.data?.wbi_img;
  const imgKey = extractKeyStem(wbiImg?.img_url);
  const subKey = extractKeyStem(wbiImg?.sub_url);

  if (!imgKey || !subKey) {
    throw new Error('B 站 /x/web-interface/nav 返回数据缺少 wbi_img 密钥');
  }

  cachedKeys = {
    imgKey,
    subKey,
    isLogin: Boolean(payload?.data?.isLogin),
    fetchedAt: now,
  };

  return cachedKeys;
}

/**
 * 为请求参数附加 `wts` 并计算 `w_rid` 签名，返回完整 query string
 * @param {Record<string, string | number>} params
 * @param {string} imgKey
 * @param {string} subKey
 * @param {number} [nowSeconds]
 * @returns {string}
 */
export function signWbiParams(
  params,
  imgKey,
  subKey,
  nowSeconds = Math.floor(Date.now() / 1000)
) {
  const mixinKey = getMixinKey(imgKey, subKey);
  const signedParams = { ...params, wts: nowSeconds };
  const chrFilter = /[!'()*]/g;

  const query = Object.keys(signedParams)
    .filter((key) => signedParams[key] !== undefined && signedParams[key] !== null)
    .sort()
    .map((key) => {
      const value = String(signedParams[key]).replace(chrFilter, '');
      return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
    })
    .join('&');

  const wRid = md5(`${query}${mixinKey}`);
  return `${query}&w_rid=${wRid}`;
}

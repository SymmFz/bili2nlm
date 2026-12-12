/**
 * Google NotebookLM `batchexecute` RPC 与 Scotty 文件上传协议集中配置
 *
 * 参考资料：
 * - teng-lin/notebooklm-py (`docs/rpc-reference.md`, `_web/params/sources.py`, `_web/sources/_upload_decode.py`)
 * - jacob-bd/gemini-notebook-mcp-cli (`docs/API_REFERENCE.md`)
 * - AndyShaman/add_to_NotebookLM
 *
 * 【接口失效 / 抓包更新指南】
 * 如果后续 Google 更新了 NotebookLM 前端导致列表/新建/添加来源失败，可按以下步骤抓包更新本文件：
 * 1. 打开 Firefox / Chrome 开发者工具 (F12) ->「网络 (Network)」面板，勾选「保留日志 (Preserve log)」。
 * 2. 在筛选框输入 `batchexecute`，依次手动执行一次：打开主页、新建笔记本、粘贴文本/上传文件添加来源。
 * 3. 查看每个 POST 请求的 Query 参数 `rpcids=<6位ID>`，更新下方 `RPC_IDS`：
 *    - 打开主页加载列表对应 `LIST_NOTEBOOKS`
 *    - 新建笔记本对应 `CREATE_NOTEBOOK`
 *    - 粘贴纯文本来源对应 `ADD_SOURCE`
 *    - 上传本地音频/文档注册来源对应 `ADD_SOURCE_FILE`
 * 4. 在请求「载荷 / 请求体 (Payload / Request)」中查看 `f.req`（URL 解码后形如 `[[[rpcId, paramsJson, null, "generic"]]]`），
 *    比对内层 `paramsJson` 的数组位置，同步调整下方 `build*Params` 构造器即可。
 */

export const NOTEBOOKLM_DEFAULT_ORIGIN = 'https://notebook.google.com';

export const NOTEBOOKLM_ALLOWED_ORIGINS = [
  'https://notebook.google.com',
  'https://notebooklm.google.com',
];

export const BATCHEXECUTE_PATH = '/_/LabsTailwindUi/data/batchexecute';
export const UPLOAD_PATH = '/upload/_/';

export const DEFAULT_HL = 'zh-CN';

/**
 * Google batchexecute 核心 RPC 方法 ID（6 位混淆标识符）
 */
export const RPC_IDS = Object.freeze({
  LIST_NOTEBOOKS: 'wXbhsf',
  GET_NOTEBOOK: 'rLM1Ne',
  CREATE_NOTEBOOK: 'CCqFvf',
  ADD_SOURCE: 'izAoDd',
  ADD_SOURCE_FILE: 'o4cbdc',
  DELETE_SOURCE: 'tGMBJ',
});

export const LEGACY_SOURCE_STATUS = Object.freeze({
  PROCESSING: 1,
  READY: 2,
  ERROR: 3,
  PREPARING: 5,
});

/**
 * NotebookLM 页面 `WIZ_global_data` 中的关键字段名
 */
export const TOKEN_KEYS = Object.freeze({
  CSRF: 'SNlM0e',
  SESSION_ID: 'FdrFJe',
  BUILD_LABEL: 'cfb2h',
  ACCOUNT_EMAIL: 'oPEP7c',
});

/**
 * 2026 Web UI 通用的请求选项包装数组
 */
export const REQUEST_OPTIONS_WRAPPER = Object.freeze([
  2,
  null,
  null,
  [1, null, null, null, null, null, null, null, null, null, [1]],
]);

/**
 * 构造 LIST_NOTEBOOKS (`wXbhsf`) 请求参数
 * @returns {unknown[]}
 */
export function buildListNotebooksParams() {
  return [null, 1, null, [2]];
}

/**
 * 构造 CREATE_NOTEBOOK (`CCqFvf`) 请求参数
 * @param {string} title
 * @returns {unknown[]}
 */
export function buildCreateNotebookParams(title) {
  return [title, null, null, REQUEST_OPTIONS_WRAPPER];
}

/**
 * 构造 ADD_SOURCE (`izAoDd`) 粘贴文本来源请求参数
 * 11 元 source spec 中：[1] 为 [sourceTitle, content]，[3] 为 2（pasted text 类型码），[10] 为 1
 * @param {string} notebookId
 * @param {string} sourceTitle
 * @param {string} content
 * @returns {unknown[]}
 */
export function buildAddTextSourceParams(notebookId, sourceTitle, content) {
  return [
    [[null, [sourceTitle, content], null, 2, null, null, null, null, null, null, 1]],
    notebookId,
    REQUEST_OPTIONS_WRAPPER,
  ];
}

/**
 * 构造 ADD_SOURCE (`izAoDd`) 普通网页 URL 来源请求参数
 * @param {string} notebookId
 * @param {string} url
 * @returns {unknown[]}
 */
export function buildAddUrlSourceParams(notebookId, url) {
  return [
    [[null, null, [url], null, null, null, null, null, null, null, 1]],
    notebookId,
    REQUEST_OPTIONS_WRAPPER,
  ];
}

/**
 * 构造 ADD_SOURCE (`izAoDd`) YouTube 视频 URL 来源请求参数
 * @param {string} notebookId
 * @param {string} url
 * @returns {unknown[]}
 */
export function buildAddYouTubeSourceParams(notebookId, url) {
  return [
    [[null, null, null, null, null, null, null, [url], null, null, 1]],
    notebookId,
    REQUEST_OPTIONS_WRAPPER,
  ];
}

/**
 * 构造 GET_NOTEBOOK (`rLM1Ne`) 请求参数
 * @param {string} notebookId
 * @returns {unknown[]}
 */
export function buildGetNotebookParams(notebookId) {
  return [notebookId, null, [2], null, 0];
}

/**
 * 构造 DELETE_SOURCE (`tGMBJ`) 请求参数（notebookId 通过 sourcePath 传递）
 * @param {string} sourceId
 * @returns {unknown[]}
 */
export function buildDeleteSourceParams(sourceId) {
  return [[[sourceId]]];
}

/**
 * 从 GET_NOTEBOOK (`rLM1Ne`) 响应中提取指定 sourceId 的规范化状态
 * @param {unknown} notebookData
 * @param {string} sourceId
 * @returns {'ACTIVE' | 'PROCESSING' | 'FAILED' | 'UNKNOWN'}
 */
export function findLegacySourceStatus(notebookData, sourceId) {
  if (!sourceId || !Array.isArray(notebookData)) return 'UNKNOWN';
  const nbInfo = Array.isArray(notebookData[0]) ? notebookData[0] : notebookData;
  const sources = Array.isArray(nbInfo?.[1]) ? nbInfo[1] : [];
  for (const row of sources) {
    if (!Array.isArray(row)) continue;
    const rowId = Array.isArray(row[0]) ? row[0][0] : row[0];
    if (rowId !== sourceId) continue;
    const statusCode = row?.[3]?.[1];
    if (statusCode === LEGACY_SOURCE_STATUS.READY) return 'ACTIVE';
    if (statusCode === LEGACY_SOURCE_STATUS.ERROR) return 'FAILED';
    if (
      statusCode === LEGACY_SOURCE_STATUS.PROCESSING ||
      statusCode === LEGACY_SOURCE_STATUS.PREPARING
    ) {
      return 'PROCESSING';
    }
    return 'UNKNOWN';
  }
  return 'UNKNOWN';
}

/**
 * 构造 ADD_SOURCE_FILE (`o4cbdc`) 文件上传预注册参数
 * @param {string} filename
 * @param {string} notebookId
 * @returns {unknown[]}
 */
export function buildRegisterFileSourceParams(filename, notebookId) {
  return [[[filename]], notebookId, REQUEST_OPTIONS_WRAPPER];
}

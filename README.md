# Bili2NLM

零构建（Zero-Build）的 **Firefox Manifest V3** 扩展：在哔哩哔哩（B站）视频播放页一键提取 CC/AI 字幕（默认保留时间戳）及官方 AI 总结，并静默导入至 Google NotebookLM。

---

## 核心特性

- **零构建原生实现**：纯 HTML / CSS / JavaScript（ES Modules），无打包工具与本地常驻服务依赖。
- **B 站字幕与官方 AI 总结**：
  - 自动匹配多 P 视频当前分 P 的 `cid`，通过 WBI 签名请求 `/x/player/wbi/v2` 提取 CC / AI 字幕；
  - 默认开启附带 B 站官方 AI 总结（总体摘要 + 带时间戳分段大纲），可在浮层面板中快速关闭；
  - 支持 `[MM:SS]` / `[HH:MM:SS]` 时间戳模式与纯段落模式切换。
- **无字幕视频兜底**：
  1. 自动回退检测官方 AI 摘要内置的 `model_result.subtitle`；
  2. 支持一键抓取最低码率 DASH 纯音频流直传 NotebookLM 原生转写；
  3. 支持一键导入视频标题、UP 主、简介与完整分 P 目录。
- **夜间模式自适应**：Shadow DOM 隔离样式，自动感知 B 站官方暗黑、Dark Reader 及系统深色主题。
- **多账号与自定义偏好**：支持 Google 多账号槽位切换（`?authuser=N`），来源标题自动使用视频标题（多 P 附加 `- P{n} {分P标题}`）。

---

## 安装与调试

- **Firefox 临时加载**：打开 `about:debugging#/runtime/this-firefox` → 点击「临时载入附加组件...」→ 选择 `dist/*.xpi` 或 `bili2nlm/manifest.json`。
- **正式包构建**：在仓库根目录运行 `npx --yes web-ext build --source-dir=./bili2nlm --artifacts-dir=./dist --overwrite-dest`。
- **站点权限**：首次使用时，在浏览器右上角 **Bili2NLM** 扩展弹窗中点击「立即授权站点权限」以启用 B 站 API、音频 CDN 与 NotebookLM 域名的跨域请求。

### RPC 抓包维护说明

若 Google 调整 NotebookLM 前端导致 RPC 调用失败，可打开 DevTools「网络」面板筛选 `batchexecute`，对比请求 Query 中的 `rpcids` 与载荷 `f.req`，更新 [`bili2nlm/utils/rpc-config.js`](bili2nlm/utils/rpc-config.js) 中的常量与构造器。

---

## 技术资料来源（References）

本项目在协议与实现上参考了以下开源项目与公开技术文档：

| 领域 | 参考来源 | 参考内容 |
| :--- | :--- | :--- |
| **NotebookLM RPC 与上传协议** | [teng-lin/notebooklm-py](https://github.com/teng-lin/notebooklm-py) | `docs/rpc-reference.md`、`src/notebooklm/_web/params/sources.py`、`_upload_decode.py`（`batchexecute` RPC ID `wXbhsf` / `CCqFvf` / `izAoDd` / `o4cbdc` 及 Scotty `/upload/_/` 三步断点上传） |
| **NotebookLM 响应格式与域名** | [jacob-bd/gemini-notebook-mcp-cli](https://github.com/jacob-bd/gemini-notebook-mcp-cli) | `docs/API_REFERENCE.md`（`rt=c` 分块帧解析与 `notebook.google.com` 主机说明） |
| **NotebookLM 扩展认证思路** | [AndyShaman/add_to_NotebookLM](https://github.com/AndyShaman/add_to_NotebookLM) | 浏览器扩展内提取 `SNlM0e` 与调用 `batchexecute` 模式 |
| **B 站 WBI、字幕与音视频流** | `bilibili-API-collect` 社区归档与 fork（[pskdje](https://github.com/pskdje/bilibili-API-collect) / [melon-444](https://github.com/melon-444/bilibili-API-collect-fork) / [YuHuanTin](https://github.com/YuHuanTin/bilibili-API-collect)） | WBI `MIXIN_KEY_ENC_TAB` 签名、`/x/player/wbi/v2`、`/x/player/wbi/playurl`、`/x/web-interface/view/conclusion/get`（含 `model_result.subtitle`） |
| **B 站官方 AI 总结调用与排版** | [HSSkyBoy/BBZQ](https://github.com/HSSkyBoy/BBZQ) | `BiliAiSummaryClient.kt`（`/x/web-interface/view/conclusion/get` 参数与分段大纲解析逻辑） |
| **B 站字幕提取路径参考** | [IndieKKY/bilibili-subtitle](https://github.com/IndieKKY/bilibili-subtitle) | 视频分 P `cid` 匹配与字幕轨提取流程 |
| **Firefox MV3 规范** | [MDN WebExtensions](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions) | `declarativeNetRequest` `modifyHeaders` / `excludedInitiatorDomains`、`data_collection_permissions` |

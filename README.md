# Bili2NLM

Firefox 扩展（Manifest V3），在 B 站视频页把当前分 P 的字幕和官方 AI 总结直接导入 Google NotebookLM。纯原生 HTML/CSS/JS，不需要打包构建，也不依赖本地服务。

## 功能

- 在 B 站播放页工具栏注入入口，直接选择已有笔记本或新建笔记本并导入当前分 P 字幕
- 支持保留时间戳（`[MM:SS]` / `[HH:MM:SS]`）或合并为纯段落
- 默认附带 B 站官方 AI 总结与分段大纲，可在面板中关闭
- 无字幕视频兜底：依次支持提取官方 AI 总结内嵌字幕、上传最低码率音频交由 NotebookLM 转写，或仅导入视频简介与分 P 目录
- 支持 Google 多账号切换（`authuser`），界面自动跟随浅色/深色主题

## 安装与使用

### 临时加载

1. 在 Firefox 地址栏打开 `about:debugging#/runtime/this-firefox`
2. 点击「临时载入附加组件...」
3. 选择 `bili2nlm/manifest.json`（或构建产物 `dist/*.xpi`）

### 打包

```bash
npm run build
```

产物输出到 `dist/` 目录（需本机安装 Node.js，内部调用 `web-ext`）。

### 首次使用说明

- 点击浏览器右上角 **Bili2NLM** 扩展图标，授权 B 站、音频 CDN 与 NotebookLM 站点权限。
- 确保当前 Firefox 配置文件已登录 B 站（获取 AI 字幕）和 Google NotebookLM。
- 扩展仅在本地浏览器与 B 站、NotebookLM 之间直接通信，不经过任何第三方服务器。

## 维护说明

如果 Google 调整 NotebookLM 前端导致接口失效，打开 DevTools Network 筛选 `batchexecute`，核对请求 Query 中的 `rpcids` 与载荷 `f.req`，更新 [bili2nlm/utils/rpc-config.js](bili2nlm/utils/rpc-config.js) 中的常量和参数构造器即可。

## 参考

协议与接口实现参考了以下公开项目与文档：

- [teng-lin/notebooklm-py](https://github.com/teng-lin/notebooklm-py) — NotebookLM `batchexecute` RPC ID 与 Scotty 上传流程
- [jacob-bd/gemini-notebook-mcp-cli](https://github.com/jacob-bd/gemini-notebook-mcp-cli) — `rt=c` 响应解析与域名说明
- [AndyShaman/add_to_NotebookLM](https://github.com/AndyShaman/add_to_NotebookLM) — 浏览器扩展内提取 `SNlM0e` 与 RPC 调用思路
- `bilibili-API-collect` 社区归档（[pskdje](https://github.com/pskdje/bilibili-API-collect) / [melon-444](https://github.com/melon-444/bilibili-API-collect-fork) / [YuHuanTin](https://github.com/YuHuanTin/bilibili-API-collect)）— WBI 签名与字幕、AI 总结、DASH 音频接口
- [HSSkyBoy/BBZQ](https://github.com/HSSkyBoy/BBZQ) — B 站官方 AI 总结响应结构解析
- [IndieKKY/bilibili-subtitle](https://github.com/IndieKKY/bilibili-subtitle) — 分 P `cid` 匹配与字幕轨提取
- [MDN WebExtensions](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions) — Firefox MV3 `declarativeNetRequest` 与数据收集权限规范

## License

[MIT](LICENSE)

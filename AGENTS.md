# AGENTS.md

Firefox MV3 扩展，将 B 站、YouTube 与网页内容一键导入 Google Gemini Notebook（原 NotebookLM），支持旧版 Cookie RPC 与官方 API（`notebook.googleapis.com/v1`）双引擎。

## 项目结构指路标

- `bili2nlm/manifest.json`：MV3 清单与权限声明（`gecko.id` 固定为 `bili2nlm@local.dev`，严控最小权限，禁止新增 `tabs` / `<all_urls>`）。
- `bili2nlm/background.js`：后台 Event Page，负责消息调度、权限校验与右键菜单逻辑。
- `bili2nlm/content.js`：视频页内容脚本（按钮与浮层注入）。
- `bili2nlm/popup/`：扩展设置与剪藏面板（`popup.html` / `popup.css` / `popup.js`）。
- `bili2nlm/utils/notebook-provider.js`：双引擎统一分发层，路由至旧版引擎（`notebooklm.js` + `rpc-config.js`）或官方引擎（`official-notebook.js` + `official-auth.js`）。
- `bili2nlm/utils/` 其余模块：`bilibili.js`（B 站解析）、`formatter.js`（格式化）、`storage.js`（设置读写）、`wbi.js` / `md5.js`（B 站签名）。
- `tests/`：Node 原生单元测试（`node:test`）。
- `scripts/check-size.mjs`：源码体积门禁（单文件上限 35 KB / 750 行）。
- `docs/HANDOFF.md`：当前功能升级的需求、范围与分阶段里程碑（M1 / M2 / M3）。

## 如何检查与测试

- `npm run check`：JSON 校验 + JS 语法检查 + 文件体积门禁。
- `npm test`：运行 `tests/*.test.mjs` 单元测试。
- `npm run lint`：`web-ext lint` 合规检查。
- `npm run build`：构建扩展包至 `dist/`。
- **Firefox 真机调试**：打开 `about:debugging#/runtime/this-firefox`，临时加载 `bili2nlm/manifest.json`。

## 工程与测试原则

- 工程边界与克制防御规范见 `.agents/rules/concise-engineering.md`。
- 单测仅覆盖高价值契约（双引擎请求协议、纯函数、权限红线等），禁止恒真测试；UI 交互不写脆弱的假 DOM 模拟测试，以 Firefox 实测为准。

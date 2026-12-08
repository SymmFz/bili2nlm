# AGENTS.md

Firefox MV3 扩展，将 B 站、YouTube 与网页内容导入 Google Gemini Notebook（原 NotebookLM），支持旧版 Cookie RPC 与官方 API（`notebook.googleapis.com/v1`）双引擎。

## 指路标
- `bili2nlm/`：扩展源码（双引擎统一由 `utils/notebook-provider.js` 分发）
- `tests/`：Node 原生单元测试（`node:test`）
- `docs/HANDOFF.md`：当前升级需求与里程碑（M1 / M2 / M3）

## 验证
- 检查与单测：`npm run check && npm test && npm run lint`
- 真机调试：Firefox 打开 `about:debugging#/runtime/this-firefox` 临时加载 `bili2nlm/manifest.json`

## 约束
- `gecko.id` 固定 `bili2nlm@local.dev`，禁止新增 `tabs` / `<all_urls>` 权限。
- UI 交互不写假 DOM 模拟测试，以 Firefox 实测为准。

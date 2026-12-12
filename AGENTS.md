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
- **界面与交互**：文案面向用户意图与结果，屏蔽内部术语与冗余修饰；布局保持紧凑统一，异常态须提供直达操作（登录、授权、重试或设置）。
- **代码风格**：贴合真实数据流编写精简、直接的实现，仅针对实际可达的异常做处理。
- **单元测试**：新增功能与故障修复须附带必要的单元测试，仅覆盖真实用户路径与关键回归点，每条用例须能捕获实际故障；UI 交互以 Firefox 实测为准，不手写假 DOM 模拟。
- **Git 提交**：按独立关注点原子拆分，使用 Conventional Commits（`type(scope): 动词+改动意图`），并附简明正文（description）说明改动原因与核心内容。

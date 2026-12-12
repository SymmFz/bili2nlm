# Vendored Third-Party Libraries

本项目坚持零构建（No-build）Firefox MV3 架构，以下第三方库直接以官方发布产物放入本目录，按需通过 `browser.scripting.executeScript` 注入，不常驻任意网页：

| 文件 | 上游包与版本 | 协议 | 用途 |
| --- | --- | --- | --- |
| `defuddle.full.js` | `defuddle@0.19.13` (`dist/index.full.js`) | MIT | Obsidian Web Clipper 正文去噪提取、代码/公式/表格标准化与 Markdown 转换（`globalThis.Defuddle`） |

## 更新方式

从 npm 官方 registry 拉取对应版本 tarball 中的 `dist/index.full.js` 覆盖更新，并执行 `npm run check && npm test && npm run lint`。

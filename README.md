# Gemini Notebook Clipper

面向 **Google Gemini Notebook（NotebookLM）** 的 Firefox MV3 网页与视频剪藏扩展：支持普通网页链接与正文剪藏、选中文本剪藏、YouTube 视频一键导入，以及哔哩哔哩（B站）视频 CC/AI 字幕、官方 AI 总结与低码率音频兜底导入。

## 核心功能

- **普通网页剪藏（URL / 正文双模式）**：支持直接导入网页 URL（含公开 PDF 链接），也支持从当前已渲染标签页提取干净正文 Markdown（绕过登录墙与反爬），并记住你的上次模式偏好。
- **选中文本剪藏**：右键一键将页面选区文本连同标题与来源链接写入笔记本。
- **YouTube 视频页内嵌按钮**：在 YouTube 播放页操作栏注入「导入 Gemini Notebook」按钮，单视频 URL 原生直传，支持 SPA 切视频与紧凑图标模式。
- **B 站视频完整支持**：保留单 P / 多 P 字幕提取（可选时间戳与官方 AI 总结）、无字幕时低码率纯音频上传转写与简介兜底。
- **Popup 双 Tab 面板**：
  - **剪藏 Tab（默认）**：自动识别当前页面类型、选本/新建笔记本一键导入，并提供折叠入口支持**手动粘贴文本笔记**与**多行 URL 批量导入**。
  - **设置 Tab**：双引擎切换、多账号槽位、GCP/OAuth 配置、时间戳/AI 总结/紧凑图标偏好。
- **右键双路径菜单（`发送到 Gemini Notebook ▸`）**：
  - **⚡ 快速直达**：动态显示上次使用的笔记本名称，静默导入并在右下角弹出 Toast 反馈（首次使用无记录时自动回退选本浮层）。
  - **📂 选择笔记本…**：在当前页面弹出轻量浮层切换或新建笔记本。

## 接口模式（双引擎支持）

在扩展「设置」Tab 中可通过「**接口模式（API 引擎）**」自由切换：

- **旧版接口（浏览器 Cookie，默认）**：沿用 Firefox 浏览器登录态，零配置开箱即用，支持 `authuser=0..9` 多账号槽位。
- **Google 官方 Gemini Notebook API（OAuth）**：基于 `https://notebook.googleapis.com/v1`，支持原生 Markdown、`web_content` 网页/YouTube URL 导入、200 MiB 音频上传与 `PROCESSING` → `ACTIVE` 状态轮询。

### 启用官方 Gemini Notebook API（纯本地零后端 BYO-GCP）

1. 在 [Google Cloud Console](https://console.cloud.google.com/) 选择或创建一个项目，启用 `notebook.googleapis.com`（`Gemini Notebook API`）。
2. 打开扩展「设置」Tab，切换为「Google 官方 Gemini Notebook API（OAuth）」，填写 **Project ID**。
3. 从「配置引导」复制扩展的 **Redirect URI**，在 GCP「API 和服务 → 凭据」创建 **Web 应用 OAuth 2.0 客户端 ID**并填入该 Redirect URI，再填回扩展点击「连接 Google 账号」（也可在折叠引导中粘贴 `gcloud` Bearer Token 调试）。

> 注：官方 Gemini Notebook API 目前处于 Public Preview 阶段，**仅支持个人 Google 账号**（Google Workspace 账号会返回 `403`）。

## 权限与隐私说明

- 扩展采用极简权限设计，**不申请** `tabs` 或 `<all_urls>` 权限；网页正文与浮层仅在点击右键菜单或扩展图标时通过 `activeTab` + `scripting` 按需注入当前标签页。
- 本扩展完全在本地浏览器运行，仅直接与目标站点（B 站 / YouTube / Google Gemini Notebook）通信，不收集任何个人数据，也不经过任何第三方服务器。

## License

[MIT](LICENSE)

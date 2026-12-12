# Gemini Notebook Clipper

将网页、B 站和 YouTube 内容一键导入 [Google Gemini Notebook](https://notebooklm.google.com/)（原 NotebookLM）的 Firefox 扩展。

## 安装

- **Firefox 商店**：前往 [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/bili2nlm/) 安装。
- **手动安装**：从 [GitHub Releases](https://github.com/SymmFz/bili2nlm/releases) 下载 `.xpi` 文件拖入 Firefox。

## 功能

- **网页剪藏**：导入网页链接或提取正文 Markdown，链接抓取失败时自动改为正文上传；支持剪藏选中文本和批量导入链接。
- **B 站视频**：提取视频字幕与 AI 总结（支持多 P），无字幕时自动提取音频上传转写。
- **YouTube 视频**：在播放页一键导入当前视频。
- **多账号与快捷导入**：支持切换多个 Google 账号，以及右键一键发送到上次使用的笔记本。

## 隐私

只在点击扩展或右键菜单时读取当前页面；完全在本地浏览器运行，不经过第三方服务器，不收集任何个人数据。

## 高级配置

默认直接复用 Firefox 当前的 Google 登录态，安装后登录即可使用。

<details>
<summary>使用 Google 官方 Gemini Notebook API（可选）</summary>

可在扩展「设置」中切换为官方 API，并按以下步骤配置自己的 Google Cloud 项目：

1. 在 [Google Cloud Console](https://console.cloud.google.com/) 选择或创建项目，启用 **Gemini Notebook API**（`notebook.googleapis.com`）。
2. 在扩展「设置」中填写 **Project ID**，复制引导里的 **Redirect URI**。
3. 在 Google Cloud「API 和服务 → 凭据」新建 **Web 应用 OAuth 2.0 客户端 ID**，填入该 Redirect URI，将生成的 Client ID 填回扩展并连接账号。

> 官方 API 目前为 Public Preview，仅支持个人 Google 账号。

</details>

## License

[MIT](LICENSE)

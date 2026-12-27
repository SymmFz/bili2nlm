# Chrome Web Store Listing — Gemini Notebook Clipper

> Last Updated: 2026-12-27

## Store Listing

**Extension Name** [REQUIRED]
Gemini Notebook Clipper

**Short Description** [REQUIRED]
将网页链接、网页正文、选中文本、本地文件及 YouTube / B 站视频一键剪藏导入 Google Gemini Notebook（NotebookLM）。

**Detailed Description** [REQUIRED]
将网页、本地文件、YouTube 与 B 站视频一键导入 Google Gemini Notebook（NotebookLM），帮助你快速沉淀阅读与学习资料。

主要功能
• 网页剪藏：一键导入当前网页链接或提取网页正文；若目标网页不支持链接直接抓取，可自动改为正文上传；支持剪藏选中文本与批量导入多个链接。
• 本地文件导入：通过独立导入页多选或拖拽上传 PDF、DOCX、PPTX、TXT、MD、CSV、EPUB、音频与常见图片（单文件上限 200 MiB），支持批量导入同一笔记本或为每个文件分别创建笔记本。
• B 站视频导入：在播放页一键提取视频字幕与 AI 总结（支持多 P 分集），无文字字幕时支持提取音频上传转写。
• YouTube 视频导入：在播放页一键导入当前视频到指定或新建笔记本。
• 多账号与右键快导：支持切换多个 Google 账号，并支持右键一键发送到上次使用的笔记本。

使用方法
1. 安装扩展并在浏览器中登录 Google Gemini Notebook（NotebookLM）。
2. 在任意网页点击工具栏扩展图标，或右键选择导入当前网页、链接或选中文本。
3. 在 B 站或 YouTube 视频页直接点击播放器旁边的导入按钮，选择已有笔记本或新建笔记本。
4. 如需导入本地 PDF、文档或音频，点击弹窗中的本地文件导入入口即可拖拽上传。

隐私与权限说明
• 仅在你主动点击扩展图标、视频按钮或右键菜单时读取当前页面内容。
• 所有剪藏内容均从浏览器直接发送至你本人的 Google Gemini Notebook，不经过第三方服务器，也不收集任何个人数据或使用统计。
• 如需使用 Google 官方 Gemini Notebook API，可在设置中配置你自己的 Google Cloud 项目并授权。

支持与反馈
问题反馈与源码仓库：https://github.com/SymmFz/bili2nlm/issues

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
将用户主动选择的网页、视频和本地文件剪藏导入其个人 Google Gemini Notebook（NotebookLM）笔记本。

**Primary Language** [REQUIRED]
Chinese (Simplified)

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `bili2nlm/icons/icon-128.png` |
| Toolbar / Extension Icons | 16 / 32 / 48 / 128 PNG | ✅ Ready | `bili2nlm/icons/icon-{16,32,48,128}.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | （现有 `docs/images/*.png` 为 840×1080 竖图，上架前需截取 1280×800 横图） |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | |

### Screenshot Notes
建议在 Chrome 实机截取 3–4 张 1280×800 横屏截图：
1. 工具栏弹窗剪藏网页与选本界面；
2. B 站 / YouTube 播放页一键导入按钮与浮层；
3. 任意网页右键快导与结果提示；
4. 本地文件拖拽批量导入页（PDF / Markdown / 音频）。

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `storage` | permissions | Stores user preferences (import options, last-used notebook, optional Google Cloud Project ID / OAuth Client ID) and optional local OAuth access token strictly on the user's device. |
| `declarativeNetRequest` | permissions | Sets required request `Origin` and `Referer` headers on extension-initiated requests to Bilibili media/subtitle endpoints and Google NotebookLM upload endpoints so user-triggered imports succeed. |
| `identity` | permissions | Launches Google OAuth 2.0 sign-in flow only when the user opts into the official Google Gemini Notebook API mode in settings. |
| `contextMenus` | permissions | Adds right-click context menu items allowing users to import the current page, a link, selected text, or open the local file importer. |
| `activeTab` | permissions | Grants temporary access to the active tab's URL, title, and page content solely when the user clicks the extension icon or a context menu item—avoiding broad `tabs` or `<all_urls>` permissions. |
| `scripting` | permissions | On-demand injection of the article extractor and notebook picker overlay into the active tab only after the user triggers a clip action. |
| `*://*.bilibili.com/*` | host_permissions | Adds the import button on Bilibili video pages and fetches video metadata and subtitle lists when the user triggers an import. |
| `*://*.hdslb.com/*` | host_permissions | Downloads Bilibili subtitle files when importing a Bilibili video. |
| `*://*.bilivideo.com/*`, `*://*.bilivideo.cn/*`, `*://*.akamaized.net/*` | host_permissions | Downloads Bilibili audio streams on demand when a video has no text subtitles and the user chooses audio upload fallback. |
| `*://*.youtube.com/*` | host_permissions | Adds the import button on YouTube video pages so users can import the current video in one click. |
| `https://notebooklm.google.com/*`, `https://notebook.google.com/*` | host_permissions | Lists notebooks and uploads user-selected sources/files directly to the user's own Google Gemini Notebook (NotebookLM) account. |
| `https://notebook.googleapis.com/*` | host_permissions | Calls the official Google Gemini Notebook API when the user enables official API mode in settings. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** No（开发者不收集任何数据；所有剪藏内容仅在用户主动操作时从浏览器直传至用户本人的 Google Gemini Notebook 账号，偏好与可选令牌仅保存在本地设备。）

> 填写 CWS Data Use Disclosure 表单时的核对要点：不勾选任何开发者数据收集项；不使用 `storage.sync`、分析 SDK 或外部第三方后端；与 [PRIVACY.md](PRIVACY.md) 保持完全一致。

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
https://github.com/SymmFz/bili2nlm/blob/master/PRIVACY.md

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]
SymmFz

**Contact Email** [REQUIRED]
（提交前在 Chrome Web Store Developer Dashboard 填写公开联系邮箱）

**Support URL / Email** [RECOMMENDED]
https://github.com/SymmFz/bili2nlm/issues

**Homepage URL** [RECOMMENDED]
https://github.com/SymmFz/bili2nlm

## Packaging

执行以下命令生成 Chrome Web Store 可直接上传的干净 ZIP 包（不含源码仓库文档、测试、`.git` 及 Firefox 专属 `browser_specific_settings` / `background.scripts`）：

```bash
npm run build:chrome
# 输出：
#   dist/chrome/                        （Chrome 开发者模式「加载已解压的扩展程序」）
#   dist/bili2nlm-<version>-chrome.zip  （Chrome Web Store 上传包）
```

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.2.2 | 2026-12-27 | 新增 Chrome MV3 构建产物、16/32px 图标与 CWS 上架文档 | Draft |

## Review Notes

### Known Issues / Limitations
- 默认模式复用用户在 Chrome 中已登录的 Google Gemini Notebook 会话；审核人员需登录 Google 账号才能完整验证导入流程。
- Chrome 默认不授予扩展访问 `file://` 标签页的权限；用户在 `chrome://extensions` 开启「允许访问文件网址」后即可在本地 PDF 标签页自动识别文件名，否则仍可直接通过扩展的独立本地文件导入页拖入上传。
- 若使用官方 API 模式，正式上架 Chrome Web Store 后需在 Google Cloud OAuth 客户端中配置商店分配的固定扩展 ID 对应的 `https://<store-extension-id>.chromiumapp.org/` Redirect URI。

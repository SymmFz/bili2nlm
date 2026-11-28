# Bili2NLM

在 B 站看视频时，一键把字幕和官方 AI 总结导入 Google NotebookLM，不用手动复制粘贴。

## 安装

- **Firefox 商店（暂未上架，无法使用）**：前往 [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/fdaa7e6104d84cf9b2b2/) 点击「添加到 Firefox」即可安装并自动接收更新。
- **GitHub Releases**：也可以在 [Releases](https://github.com/SymmFz/bili2nlm/releases) 下载对应版本安装包。

## 怎么用

1. **首次授权**：安装后点击浏览器右上角的 **Bili2NLM** 图标，点击「立即授权站点权限」，并确认当前浏览器已登录 B 站和 Google NotebookLM。
2. **打开视频页**：在任意 B 站视频播放页，点击视频下方工具栏里的「导入 NotebookLM」按钮。
3. **选择目标并导入**：选择已有笔记本（支持搜索）或新建笔记本，按需勾选「保留时间戳」和「附带 B 站官方 AI 总结」，点击「开始导入」。完成后可直接点击链接跳转到该笔记本。

如果视频没有文字字幕，面板会提供两种免费兜底方式：

- **上传视频音频**：抓取低码率纯音频直接上传，由 NotebookLM 自动转写；
- **仅导入视频信息**：导入视频标题、UP 主、简介与完整分 P 目录。

## 主要功能

- 支持单 P 与多 P 视频，自动识别当前观看的分 P 并命名来源
- 字幕支持保留时间戳（`[MM:SS]` / `[HH:MM:SS]`）或合并为纯段落
- 默认附带 B 站官方 AI 总结与分段大纲，可在面板或扩展设置中随时关闭
- 支持在扩展弹窗中切换多个 Google 账号
- 界面自动跟随 B 站浅色 / 深色主题

## 隐私说明

本扩展完全在本地浏览器运行，仅直接与 B 站和 Google NotebookLM 通信，不收集任何个人数据，也不经过任何第三方服务器。

## 本地开发与维护

- **临时加载**：Firefox 打开 `about:debugging#/runtime/this-firefox` → 点击「临时载入附加组件...」→ 选择 `bili2nlm/manifest.json`。
- **检查与打包**：`npm run check`、`npm run lint`、`npm run build`（产物输出到 `dist/`）。
- **接口维护**：若 Google 调整 NotebookLM 前端导致导入失败，可在 DevTools Network 中筛选 `batchexecute`，对照 `rpcids` 与 `f.req` 更新 [bili2nlm/utils/rpc-config.js](bili2nlm/utils/rpc-config.js)。

## 致谢

接口与协议实现参考了以下开源项目与文档：

- [teng-lin/notebooklm-py](https://github.com/teng-lin/notebooklm-py)
- [jacob-bd/gemini-notebook-mcp-cli](https://github.com/jacob-bd/gemini-notebook-mcp-cli)
- [AndyShaman/add_to_NotebookLM](https://github.com/AndyShaman/add_to_NotebookLM)
- `bilibili-API-collect`（[pskdje](https://github.com/pskdje/bilibili-API-collect) / [melon-444](https://github.com/melon-444/bilibili-API-collect-fork) / [YuHuanTin](https://github.com/YuHuanTin/bilibili-API-collect)）
- [HSSkyBoy/BBZQ](https://github.com/HSSkyBoy/BBZQ)
- [IndieKKY/bilibili-subtitle](https://github.com/IndieKKY/bilibili-subtitle)
- [MDN WebExtensions](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions)

## License

[MIT](LICENSE)

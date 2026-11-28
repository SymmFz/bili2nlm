# Bili2NLM

在 B 站看视频时，一键把字幕和官方 AI 总结导入 Google NotebookLM。并且在视频未提供字幕时上传低码率音频供 Google NotebookLM 转写成文字。

## 安装

- **Firefox 商店（推荐）**：[Firefox Add-ons](https://addons.mozilla.org/firefox/addon/bili2nlm/)。
- **GitHub Releases**：[Releases](https://github.com/SymmFz/bili2nlm/releases) 可获取 xpi 或 zip。

## 使用方法

1. **首次授权**：打开拓展，点击「立即授权站点权限」，并确认当前浏览器已登录 B 站和 Google NotebookLM。
2. **打开视频页**：在任意 B 站视频播放页，点击视频下方「导入 NotebookLM」按钮。
3. **选择目标笔记本并导入**：选择已有笔记本或新建笔记本，按需勾选「保留时间戳」和「附带 B 站官方 AI 总结」，点击「开始导入」。

如果视频没有文字字幕，面板会提供两种不产生费用的兜底方式：

- **上传视频音频**：抓取低码率纯音频直接上传，由 NotebookLM 自动转写；
- **仅导入视频信息**：导入视频标题、UP 主、简介与完整分 P 目录。

## 主要功能

- 支持单 P 与多 P 视频，自动识别当前观看的分 P 并命名来源
- 字幕支持保留时间戳（`[MM:SS]` / `[HH:MM:SS]`）或合并为纯段落
- 默认附带 B 站官方 AI 总结与分段大纲，可在面板或扩展设置中随时关闭
- 支持在扩展弹窗中切换多个 Google 账号

## 隐私说明

本扩展完全在本地浏览器运行，仅直接与 B 站和 Google NotebookLM 通信，不收集任何个人数据，也不经过任何第三方服务器。

## 免责声明

- 本项目仅供个人学习与研究使用，请勿用于任何商业用途或违反所在地区法律法规的场景。
- 本项目为独立开发的第三方工具，与哔哩哔哩（Bilibili）及 Google / NotebookLM 官方无任何隶属、合作或授权关系。

## License

[MIT](LICENSE)

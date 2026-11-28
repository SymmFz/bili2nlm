/**
 * B 站字幕与元数据文本格式化模块
 * - 来源标题：单 P 直接用视频标题；多 P 使用「视频标题 - P{n} 分P标题」
 * - 带时间戳模式：<1h 用 [MM:SS]，>=1h 用 [HH:MM:SS]
 * - 纯段落模式：合并为连贯段落
 * - 无字幕兜底模式：输出视频标题、UP主、简介与分P目录
 */

function pad2(num) {
  return String(Math.max(0, Math.floor(num))).padStart(2, '0');
}

/**
 * 生成写入 NotebookLM 左侧来源列表的标题
 * @param {{ title: string, isMultiPart?: boolean, currentPage?: { page: number, part?: string } }} video
 * @returns {string}
 */
export function buildSourceTitle(video) {
  const title = (video?.title || '未命名视频').trim();
  if (!video?.isMultiPart || !video?.currentPage) {
    return title;
  }
  const pageNum = video.currentPage.page || 1;
  const partTitle = (video.currentPage.part || '').trim();
  return partTitle ? `${title} - P${pageNum} ${partTitle}` : `${title} - P${pageNum}`;
}

/**
 * 格式化时间长度为 MM:SS 或 HH:MM:SS
 * @param {number} seconds
 * @param {boolean} [forceHours]
 * @returns {string}
 */
export function formatDuration(seconds, forceHours = false) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;

  if (forceHours || hours > 0) {
    return `${pad2(hours)}:${pad2(minutes)}:${pad2(secs)}`;
  }
  return `${pad2(minutes)}:${pad2(secs)}`;
}

/**
 * 格式化字幕行时间戳
 * @param {number} seconds
 * @param {boolean} useHours
 * @returns {string}
 */
export function formatTimestamp(seconds, useHours) {
  return `[${formatDuration(seconds, useHours)}]`;
}

function buildMetadataHeader(video, extraLines = []) {
  const lines = [
    `# ${video.title}`,
    '',
    `- **UP 主**：${video.ownerName}`,
    `- **原视频链接**：${video.videoUrl}`,
    `- **BV 号**：${video.bvid}`,
  ];

  if (video.isMultiPart && video.currentPage) {
    const partName = video.currentPage.part ? ` ${video.currentPage.part}` : '';
    lines.push(
      `- **当前分 P**：P${video.currentPage.page}${partName}（共 ${video.pages.length} P）`
    );
  }

  for (const extra of extraLines) {
    if (extra) lines.push(extra);
  }

  lines.push('', '---', '');
  return lines.join('\n');
}

function joinPlainParagraphs(body) {
  const paragraphs = [];
  let buffer = [];
  let charCount = 0;

  const flush = () => {
    if (buffer.length === 0) return;
    let paragraph = '';
    for (const piece of buffer) {
      if (!paragraph) {
        paragraph = piece;
      } else {
        const lastChar = paragraph[paragraph.length - 1];
        const firstChar = piece[0];
        const needsSpace = /[A-Za-z0-9]/.test(lastChar) && /[A-Za-z0-9]/.test(firstChar);
        const endsWithPunct = /[。！？.!?；;，,、:：]$/.test(paragraph);
        paragraph += needsSpace ? ` ${piece}` : endsWithPunct ? piece : `，${piece}`;
      }
    }
    paragraphs.push(paragraph);
    buffer = [];
    charCount = 0;
  };

  for (const item of body) {
    const text = item.content.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    buffer.push(text);
    charCount += text.length;

    const strongEnd = /[。！？.!?]$/.test(text);
    if ((strongEnd && buffer.length >= 4) || charCount >= 220 || buffer.length >= 8) {
      flush();
    }
  }
  flush();

  return paragraphs.join('\n\n');
}

/**
 * 拼接完整带元数据头的字幕文档
 * @param {Record<string, any>} video
 * @param {Record<string, any>} track
 * @param {Array<{ from: number, to: number, content: string }>} body
 * @param {{ includeTimestamps?: boolean }} [options]
 * @returns {string}
 */
export function formatSubtitleDocument(
  video,
  track,
  body,
  { includeTimestamps = true } = {}
) {
  const maxFrom = body.reduce((max, item) => Math.max(max, Number(item.from) || 0), 0);
  const durationRef = Math.max(Number(video?.currentPage?.duration || 0), maxFrom);
  const useHours = durationRef >= 3600;

  const langLabel = track?.lan_doc || track?.lan || '未知语言';
  const header = buildMetadataHeader(video, [`- **字幕语言**：${langLabel}`]);

  if (!includeTimestamps) {
    return `${header}## 视频字幕正文（纯段落）\n\n${joinPlainParagraphs(body)}\n`;
  }

  const lines = body.map(
    (item) => `${formatTimestamp(item.from, useHours)} ${item.content.replace(/\s+/g, ' ').trim()}`
  );
  return `${header}## 视频字幕正文（带时间戳）\n\n${lines.join('\n')}\n`;
}

/**
 * 无字幕兜底文档：仅导入视频标题、UP主、简介与分P目录
 * @param {Record<string, any>} video
 * @returns {string}
 */
export function formatMetadataFallbackDocument(video) {
  const header = buildMetadataHeader(video, [
    `- **视频时长**：${formatDuration(video.duration)}`,
    `- **来源说明**：当前视频未检测到 CC/AI 字幕，已自动导入基础信息与分P目录`,
  ]);

  const sections = [];
  const desc = (video.desc || '').trim();
  sections.push('## 视频简介', '', desc || '（该视频暂无简介）', '');

  if (Array.isArray(video.pages) && video.pages.length > 0) {
    sections.push('## 分P目录', '');
    for (const page of video.pages) {
      const partName = page.part ? ` ${page.part}` : '';
      const durText = page.duration ? ` (${formatDuration(page.duration)})` : '';
      const activeTag = page.page === video.pageNumber ? ' [当前观看]' : '';
      sections.push(`- P${page.page}${partName}${durText}${activeTag}`);
    }
    sections.push('');
  }

  return `${header}${sections.join('\n')}`;
}

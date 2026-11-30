/**
 * B 站字幕、官方 AI 总结与元数据文本格式化模块
 * - 来源标题：单 P 直接用视频标题；多 P 使用「视频标题 - P{n} 分P标题」
 * - 官方 AI 总结：合并写入同一来源文档顶部（含总体摘要与带时间戳分段大纲）
 * - 带时间戳模式：<1h 用 [MM:SS]，>=1h 用 [HH:MM:SS]（段落间保留空行，避免 NotebookLM 折叠单换行）
 * - 纯段落模式：合并为连贯段落
 * - 无字幕兜底模式：输出视频标题、UP主、官方 AI 总结（若有）、简介与分P目录
 */

function pad2(num) {
  return String(Math.max(0, Math.floor(num))).padStart(2, '0');
}

function normalizeTextLines(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .split(/\n+/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0);
}

/**
 * NotebookLM 粘贴文本来源会折叠单换行 `\n`，在 plain 模式下将连续换行统一转为段落空行 `\n\n`；
 * 官方 API 的 Markdown 模式（targetFormat === 'markdown'）保留标准单换行。
 * @param {string} text
 * @param {'plain' | 'markdown'} [targetFormat]
 * @returns {string}
 */
function preserveLineBreaksForNotebookLM(text, targetFormat = 'plain') {
  const lines = normalizeTextLines(text);
  return lines.join(targetFormat === 'markdown' ? '\n' : '\n\n');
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

function buildMetadataHeader(video, extraLines = [], targetFormat = 'plain') {
  const metaItems = [
    `- **UP 主**：${video.ownerName}`,
    `- **原视频链接**：${video.videoUrl}`,
    `- **BV 号**：${video.bvid}`,
  ];

  if (video.isMultiPart && video.currentPage) {
    const partName = video.currentPage.part ? ` ${video.currentPage.part}` : '';
    metaItems.push(
      `- **当前分 P**：P${video.currentPage.page}${partName}（共 ${video.pages.length} P）`
    );
  }

  for (const extra of extraLines) {
    if (extra) metaItems.push(extra);
  }

  if (targetFormat === 'markdown') {
    return `# ${video.title}\n\n${metaItems.join('\n')}\n\n---\n\n`;
  }

  const blocks = [`# ${video.title}`, ...metaItems, '---'];
  return `${blocks.join('\n\n')}\n\n`;
}

/**
 * 将 B 站官方 AI 总结渲染为 Markdown 区块
 * @param {{ available?: boolean, summary?: string, sections?: Array<{ title: string, timestampSec: number, parts?: Array<{ timestampSec: number, content: string }> }> } | null} aiSummary
 * @param {boolean} [useHours]
 * @param {'plain' | 'markdown'} [targetFormat]
 * @returns {string}
 */
export function formatAiSummarySection(
  aiSummary,
  useHours = false,
  targetFormat = 'plain'
) {
  if (!aiSummary?.available) return '';

  const blocks = ['## B 站官方 AI 总结'];

  const summaryText = preserveLineBreaksForNotebookLM(aiSummary.summary, targetFormat);
  if (summaryText) {
    blocks.push(summaryText);
  }

  if (Array.isArray(aiSummary.sections) && aiSummary.sections.length > 0) {
    blocks.push('### 分段大纲');
    const outlineLines = [];
    for (const section of aiSummary.sections) {
      if (section.title) {
        outlineLines.push(`- ${formatTimestamp(section.timestampSec, useHours)} **${section.title}**`);
      }
      if (Array.isArray(section.parts)) {
        for (const part of section.parts) {
          outlineLines.push(`  - ${formatTimestamp(part.timestampSec, useHours)} ${part.content}`);
        }
      }
    }
    if (outlineLines.length > 0) {
      blocks.push(
        targetFormat === 'markdown' ? outlineLines.join('\n') : outlineLines.join('\n\n')
      );
    }
  }

  blocks.push('---');
  return `${blocks.join('\n\n')}\n\n`;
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
 * 拼接完整带元数据头（及可选官方 AI 总结）的字幕文档
 * @param {Record<string, any>} video
 * @param {Record<string, any>} track
 * @param {Array<{ from: number, to: number, content: string }>} body
 * @param {{ includeTimestamps?: boolean, aiSummary?: Record<string, any> | null, targetFormat?: 'plain' | 'markdown' }} [options]
 * @returns {string}
 */
export function formatSubtitleDocument(
  video,
  track,
  body,
  { includeTimestamps = true, aiSummary = null, targetFormat = 'plain' } = {}
) {
  const maxFrom = body.reduce((max, item) => Math.max(max, Number(item.from) || 0), 0);
  const durationRef = Math.max(Number(video?.currentPage?.duration || 0), maxFrom);
  const useHours = durationRef >= 3600;

  const langLabel = track?.lan_doc || track?.lan || '未知语言';
  const extraLines = [`- **字幕语言**：${langLabel}`];
  if (aiSummary?.available) {
    extraLines.push('- **AI 总结**：已附带 B 站官方 AI 总结');
  }

  const header = buildMetadataHeader(video, extraLines, targetFormat);
  const summaryBlock = formatAiSummarySection(aiSummary, useHours, targetFormat);

  if (!includeTimestamps) {
    return `${header}${summaryBlock}## 视频字幕正文（纯段落）\n\n${joinPlainParagraphs(body)}\n`;
  }

  const lines = body
    .map((item) => {
      const text = item.content.replace(/\s+/g, ' ').trim();
      return text ? `${formatTimestamp(item.from, useHours)} ${text}` : '';
    })
    .filter(Boolean);
  const lineSeparator = targetFormat === 'markdown' ? '\n' : '\n\n';
  return `${header}${summaryBlock}## 视频字幕正文（带时间戳）\n\n${lines.join(lineSeparator)}\n`;
}

/**
 * 无字幕兜底文档：导入视频标题、UP主、官方 AI 总结（若有）、简介与分P目录
 * @param {Record<string, any>} video
 * @param {{ aiSummary?: Record<string, any> | null, targetFormat?: 'plain' | 'markdown' }} [options]
 * @returns {string}
 */
export function formatMetadataFallbackDocument(
  video,
  { aiSummary = null, targetFormat = 'plain' } = {}
) {
  const useHours = Number(video?.currentPage?.duration || video?.duration || 0) >= 3600;
  const note = aiSummary?.available
    ? '当前视频未检测到文字字幕，已自动导入官方 AI 总结与基础信息'
    : '当前视频未检测到 CC/AI 字幕，已自动导入基础信息与分P目录';

  const header = buildMetadataHeader(
    video,
    [
      `- **视频时长**：${formatDuration(video.duration)}`,
      `- **来源说明**：${note}`,
    ],
    targetFormat
  );

  const summaryBlock = formatAiSummarySection(aiSummary, useHours, targetFormat);
  const blocks = ['## 视频简介'];
  const desc = preserveLineBreaksForNotebookLM(video.desc, targetFormat);
  blocks.push(desc || '（该视频暂无简介）');

  if (Array.isArray(video.pages) && video.pages.length > 0) {
    blocks.push('## 分P目录');
    const pageLines = [];
    for (const page of video.pages) {
      const partName = page.part ? ` ${page.part}` : '';
      const durText = page.duration ? ` (${formatDuration(page.duration)})` : '';
      const activeTag = page.page === video.pageNumber ? ' [当前观看]' : '';
      pageLines.push(`- P${page.page}${partName}${durText}${activeTag}`);
    }
    blocks.push(targetFormat === 'markdown' ? pageLines.join('\n') : pageLines.join('\n\n'));
  }

  return `${header}${summaryBlock}${blocks.join('\n\n')}\n`;
}

/**
 * 后台导入任务追踪、笔记本列表短期缓存与结果 Toast 构造模块
 * 用于支持 Popup / 浮层关闭后无缝转入后台执行并由页面 Toast 接管反馈。
 */

import { getNotebookHomeUrlForSettings } from './notebook-provider.js';
import { truncateLabel } from './web-clipper.js';

export const NOTEBOOK_CACHE_TTL_MS = 60 * 1000;
export const RECENT_JOB_TTL_MS = 15 * 1000;

export function buildNotebookCacheKey(settings, accountIndex) {
  const apiMode = settings?.apiMode === 'official' ? 'official' : 'legacy';
  if (apiMode === 'official') {
    return `official:${String(settings?.gcpProjectId || '').trim()}`;
  }
  const idx = typeof accountIndex === 'number' ? accountIndex : settings?.googleAccountIndex ?? 0;
  return `legacy:${idx}`;
}

export function createNotebookListCache({ ttlMs = NOTEBOOK_CACHE_TTL_MS } = {}) {
  const entries = new Map();

  return {
    get(key, now = Date.now()) {
      const hit = entries.get(key);
      if (!hit) return null;
      if (now - hit.fetchedAt >= ttlMs) {
        entries.delete(key);
        return null;
      }
      return hit.payload;
    },
    set(key, payload, now = Date.now()) {
      entries.set(key, { payload, fetchedAt: now });
    },
    prependNotebook(key, createdNotebook) {
      if (!createdNotebook?.id) return;
      const hit = entries.get(key);
      if (!hit?.payload?.notebooks) return;
      const prev = hit.payload.notebooks;
      hit.payload = {
        ...hit.payload,
        notebooks: [
          {
            id: createdNotebook.id,
            title: createdNotebook.title || '新建笔记本',
            emoji: '📓',
            sourceCount: null,
          },
          ...prev.filter((n) => n.id !== createdNotebook.id),
        ],
      };
    },
    clear() {
      entries.clear();
    },
  };
}

export function buildImportResultToast(res, settings, targetLabel = '') {
  const label = truncateLabel(targetLabel, 16);
  const suffix = label ? `「${label}」` : '';

  if (res?.needsFallback) {
    return {
      type: 'TOAST',
      phase: 'info',
      message: '该 B 站视频暂无文字字幕，请在视频页导入音频或简介。',
    };
  }

  if (!res?.ok) {
    const code = res?.errorCode || '';
    const isOfficial = settings?.apiMode === 'official';
    const toast = {
      type: 'TOAST',
      phase: 'error',
      message: res?.errorMessage || '导入 Gemini Notebook 失败',
    };
    if (!isOfficial && (code === 'AUTH_REQUIRED' || code === 'PAGE_DRIFT')) {
      toast.actionLabel = '登录 ↗';
      toast.actionUrl = res?.notebookHomeUrl || getNotebookHomeUrlForSettings(settings);
    } else if (
      code === 'PERMISSION_REQUIRED' ||
      code === 'CONFIG_REQUIRED' ||
      code === 'PERMISSION_DENIED' ||
      (isOfficial && code === 'AUTH_REQUIRED')
    ) {
      toast.actionLabel = '前往设置';
      toast.actionCommand = 'OPEN_OPTIONS';
    }
    return toast;
  }

  let message;
  if (res.fallbackUsed) {
    message = suffix ? `链接不可抓取，已改传正文至${suffix}` : '链接不可抓取，已改传正文';
  } else if (typeof res.succeeded === 'number' && typeof res.total === 'number') {
    message =
      res.failed?.length > 0
        ? `已导入 ${res.succeeded}/${res.total} 条链接`
        : `已批量导入 ${res.succeeded} 条链接`;
  } else if (res.apiMode === 'official' && res.sourceState === 'PROCESSING') {
    message = suffix ? `已提交至${suffix}，后台索引中` : '已提交，后台索引中';
  } else {
    message = suffix ? `已导入${suffix}` : '已导入';
  }

  return {
    type: 'TOAST',
    phase: 'success',
    message,
    notebookUrl: res.notebookUrl || '',
  };
}

function normalizeTabKey(tabId) {
  return typeof tabId === 'number' ? String(tabId) : 'global';
}

export function createImportJobTracker({ recentTtlMs = RECENT_JOB_TTL_MS } = {}) {
  let seq = 0;
  const jobsByTab = new Map();
  const jobsById = new Map();

  return {
    startJob({ tabId = null, targetLabel = '', now = Date.now() } = {}) {
      seq += 1;
      const key = normalizeTabKey(tabId);
      const job = {
        jobId: `job-${seq}`,
        tabKey: key,
        tabId: typeof tabId === 'number' ? tabId : null,
        targetLabel: String(targetLabel || '').trim(),
        status: 'running',
        detached: false,
        startedAt: now,
        finishedAt: null,
        result: null,
      };
      jobsByTab.set(key, job);
      jobsById.set(job.jobId, job);
      return job;
    },

    finishJob(jobId, res, { now = Date.now() } = {}) {
      const job = jobsById.get(jobId);
      if (!job) return null;
      job.status = res?.needsFallback ? 'warn' : res?.ok ? 'success' : 'error';
      job.finishedAt = now;
      job.result = res || null;
      return job;
    },

    detachRunningJobs(tabId = null) {
      const newlyDetached = [];
      const targetKey = typeof tabId === 'number' ? String(tabId) : null;
      for (const job of jobsByTab.values()) {
        if (job.status !== 'running') continue;
        if (targetKey && job.tabKey !== targetKey) continue;
        if (!job.detached) {
          job.detached = true;
          newlyDetached.push(job);
        }
      }
      return newlyDetached;
    },

    reattachRunningJob(tabId = null) {
      const key = normalizeTabKey(tabId);
      const job = jobsByTab.get(key);
      if (job && job.status === 'running') {
        job.detached = false;
        return job;
      }
      return null;
    },

    getTabJob(tabId = null, now = Date.now()) {
      const key = normalizeTabKey(tabId);
      const job = jobsByTab.get(key);
      if (!job) return null;
      if (job.status === 'running') return job;
      if (job.finishedAt && now - job.finishedAt <= recentTtlMs) {
        return job;
      }
      jobsByTab.delete(key);
      jobsById.delete(job.jobId);
      return null;
    },
  };
}

export function createBackgroundJobCoordinator({
  getSettings,
  dispatchToast,
  serializeError,
  recentTtlMs = RECENT_JOB_TTL_MS,
}) {
  const tracker = createImportJobTracker({ recentTtlMs });
  const popupPorts = new Set();

  function hasPortForTab(tabId) {
    for (const entry of popupPorts) {
      if (entry.tabId === tabId) return true;
    }
    return false;
  }

  function handlePopupPort(port) {
    if (!port || port.name !== 'gnc-popup') return;
    const entry = { port, tabId: null };
    popupPorts.add(entry);

    port.onMessage?.addListener((msg) => {
      if (msg?.type === 'REGISTER_POPUP' && typeof msg.tabId === 'number') {
        entry.tabId = msg.tabId;
      }
    });

    port.onDisconnect?.addListener(() => {
      popupPorts.delete(entry);
      if (entry.tabId !== null && hasPortForTab(entry.tabId)) return;
      const detached = tracker.detachRunningJobs(entry.tabId);
      for (const job of detached) {
        if (typeof job.tabId !== 'number') continue;
        const label = truncateLabel(job.targetLabel, 16);
        const msg = label ? `正在后台导入到「${label}」...` : '正在后台导入...';
        Promise.resolve(
          dispatchToast(job.tabId, { type: 'TOAST', phase: 'info', message: msg })
        ).catch(() => {});
      }
    });
  }

  async function runTracked(message, sender, runFn) {
    if (!message?.trackJob) {
      return runFn();
    }
    const tabId =
      typeof message.tabId === 'number'
        ? message.tabId
        : typeof sender?.tab?.id === 'number'
          ? sender.tab.id
          : null;
    const targetLabel =
      message.mode === 'new'
        ? String(message.newNotebookTitle || message.title || '').trim()
        : String(message.notebookTitle || '').trim();
    const job = tracker.startJob({ tabId, targetLabel });

    let res;
    try {
      res = await runFn();
    } catch (err) {
      res = serializeError(err);
    }
    const finished = tracker.finishJob(job.jobId, res);

    for (const entry of popupPorts) {
      try {
        entry.port.postMessage({ type: 'IMPORT_JOB_UPDATE', job: finished });
      } catch {
        // 忽略已断开端口
      }
    }

    if (finished?.detached && typeof finished.tabId === 'number') {
      const settings = await getSettings();
      const toast = buildImportResultToast(res, settings, finished.targetLabel);
      await dispatchToast(finished.tabId, toast);
    }
    return res;
  }

  return {
    handlePopupPort,
    runTracked,
    getTabJob(tabId) {
      tracker.reattachRunningJob(tabId);
      return tracker.getTabJob(tabId);
    },
  };
}

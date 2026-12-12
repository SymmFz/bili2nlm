/**
 * 按需注入的通用网页选本浮层与 Toast 调度脚本（activeTab + scripting.executeScript）
 * 依赖 ui/overlay-styles.js 与 ui/clipper-ui.js（及可选 ui/page-extractor.js）
 */
(() => {
  if (globalThis.__GNC_PAGE_CLIPPER__) return;

  const ext = globalThis.browser ?? globalThis.chrome;
  const styles = globalThis.__GNC_OVERLAY_STYLES__;
  const uiLib = globalThis.__GNC_CLIPPER_UI__;
  const PICKER_HOST_ID = 'gnc-picker-host';

  let pickerHost = null;
  let panelCtrl = null;
  let currentCmd = null;
  let pageMode = 'url';
  let activeImport = null;

  function truncateLabel(text, maxLen = 16) {
    const clean = String(text || '').trim();
    if (!clean) return '';
    return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
  }

  function closePicker() {
    if (activeImport && !activeImport.done && !activeImport.detached) {
      activeImport.detached = true;
      const suffix = activeImport.targetLabel ? `到「${activeImport.targetLabel}」` : '';
      uiLib.showToast({
        phase: 'info',
        message: `正在后台导入${suffix}...`,
      });
    }
    const host = pickerHost;
    pickerHost = null;
    panelCtrl = null;
    currentCmd = null;
    if (host) {
      host.remove();
    }
  }

  function renderTopSlot(cmd) {
    const slot = panelCtrl.topSlot;
    while (slot.firstChild) slot.removeChild(slot.firstChild);
    slot.classList.remove('hidden');

    if (cmd.isFallbackFromQuick) {
      const hint = document.createElement('div');
      hint.className = 'hint-text';
      hint.textContent = '首次使用请先选择目标笔记本，后续「快速导入」将直接导入该笔记本。';
      slot.appendChild(hint);
    }

    if (cmd.sourceType === 'page' && cmd.isYouTube) {
      if (!cmd.isFallbackFromQuick) {
        slot.classList.add('hidden');
      }
      return;
    }

    if (cmd.sourceType === 'page') {
      const tabs = document.createElement('div');
      tabs.className = 'tabs';
      const urlBtn = document.createElement('button');
      urlBtn.type = 'button';
      urlBtn.className = `tab-btn${pageMode === 'url' ? ' active' : ''}`;
      urlBtn.textContent = '网页链接';

      const articleBtn = document.createElement('button');
      articleBtn.type = 'button';
      articleBtn.className = `tab-btn${pageMode === 'article' ? ' active' : ''}`;
      articleBtn.textContent = '提取正文';

      const syncMode = (nextMode) => {
        pageMode = nextMode;
        urlBtn.classList.toggle('active', pageMode === 'url');
        articleBtn.classList.toggle('active', pageMode === 'article');
        ext.runtime.sendMessage({ action: 'SAVE_SETTINGS', settings: { webClipMode: pageMode } }).catch(() => {});
      };

      urlBtn.addEventListener('click', () => syncMode('url'));
      articleBtn.addEventListener('click', () => syncMode('article'));
      tabs.appendChild(urlBtn);
      tabs.appendChild(articleBtn);
      slot.appendChild(tabs);
      return;
    }

    if (cmd.sourceType === 'selection') {
      const preview = document.createElement('div');
      preview.className = 'preview-box';
      const raw = String(cmd.selectionText || '').trim();
      preview.textContent = raw.length > 180 ? `${raw.slice(0, 180)}…` : raw;
      slot.appendChild(preview);
      return;
    }

    if (cmd.sourceType === 'link') {
      const preview = document.createElement('div');
      preview.className = 'preview-box preview-link-row';
      const badge = document.createElement('span');
      badge.className = 'account-badge';
      badge.textContent = cmd.isYouTube ? 'YouTube' : '链接';
      const urlText = document.createElement('span');
      urlText.textContent = cmd.url || '';
      preview.appendChild(badge);
      preview.appendChild(urlText);
      slot.appendChild(preview);
    }
  }

  async function handlePickerSubmit(submitParams) {
    if (!currentCmd || !panelCtrl) return;
    if (submitParams.mode === 'existing' && !submitParams.notebookId) {
      panelCtrl.setError('请先选择或新建一个笔记本。', 'VALIDATION');
      return;
    }

    const runPanel = panelCtrl;
    const runCmd = currentCmd;
    const rawLabel =
      submitParams.mode === 'new'
        ? submitParams.newNotebookTitle || runCmd.title || ''
        : submitParams.notebookTitle || '';
    const importRun = {
      done: false,
      detached: false,
      targetLabel: truncateLabel(rawLabel, 16),
      apiMode: runPanel.state?.apiMode || 'legacy',
      notebookHomeUrl: runPanel.state?.notebookHomeUrl || 'https://notebook.google.com/',
    };
    activeImport = importRun;

    runPanel.setBusy(true, '正在导入到 Gemini Notebook...');

    let res;
    try {
      if (runCmd.sourceType === 'selection') {
        res = await ext.runtime.sendMessage({
          action: 'IMPORT_CLIPPED_TEXT',
          title: runCmd.title || document.title,
          url: runCmd.pageUrl || location.href,
          selectionText: runCmd.selectionText || '',
          mode: submitParams.mode,
          notebookId: submitParams.notebookId,
          notebookTitle: submitParams.notebookTitle,
          newNotebookTitle: submitParams.newNotebookTitle || runCmd.title,
        });
      } else if (runCmd.sourceType === 'page' && !runCmd.isYouTube && pageMode === 'article') {
        const extracted = globalThis.__GNC_EXTRACT_PAGE__?.() || {
          title: document.title,
          url: location.href,
          markdown: document.body?.innerText || '',
        };
        res = await ext.runtime.sendMessage({
          action: 'IMPORT_CLIPPED_TEXT',
          title: extracted.title || runCmd.title || document.title,
          url: extracted.url || location.href,
          bodyMarkdown: extracted.markdown || '',
          mode: submitParams.mode,
          notebookId: submitParams.notebookId,
          notebookTitle: submitParams.notebookTitle,
          newNotebookTitle: submitParams.newNotebookTitle || extracted.title,
        });
      } else {
        const isLink = runCmd.sourceType === 'link';
        const targetUrl = isLink ? runCmd.url : runCmd.pageUrl || location.href;
        const targetTitle = isLink ? '' : runCmd.title || document.title || targetUrl;
        res = await ext.runtime.sendMessage({
          action: 'IMPORT_URL',
          url: targetUrl,
          title: targetTitle,
          allowFallback: !isLink,
          mode: submitParams.mode,
          notebookId: submitParams.notebookId,
          notebookTitle: submitParams.notebookTitle,
          newNotebookTitle: submitParams.newNotebookTitle || (isLink ? targetUrl : targetTitle),
        });
      }
    } catch (err) {
      res = { ok: false, errorCode: 'RPC_ERROR', errorMessage: err?.message || '导入 Gemini Notebook 失败' };
    }

    importRun.done = true;
    if (activeImport === importRun) {
      activeImport = null;
    }

    const panelStillOpen = !importRun.detached && panelCtrl === runPanel;

    if (!res?.ok) {
      if (panelStillOpen) {
        runPanel.setError(
          res?.errorMessage || '导入 Gemini Notebook 失败',
          res?.errorCode || 'RPC_ERROR',
          () => handlePickerSubmit(runPanel.getSubmitParams())
        );
      } else {
        const code = res?.errorCode || '';
        const isOfficial = importRun.apiMode === 'official';
        const toast = {
          phase: 'error',
          message: res?.errorMessage || '导入 Gemini Notebook 失败',
        };
        if (!isOfficial && (code === 'AUTH_REQUIRED' || code === 'PAGE_DRIFT')) {
          toast.actionLabel = '登录 ↗';
          toast.actionUrl = res?.notebookHomeUrl || importRun.notebookHomeUrl;
        } else if (
          code === 'PERMISSION_REQUIRED' ||
          code === 'CONFIG_REQUIRED' ||
          code === 'PERMISSION_DENIED' ||
          (isOfficial && code === 'AUTH_REQUIRED')
        ) {
          toast.actionLabel = '前往设置';
          toast.actionCommand = 'OPEN_OPTIONS';
        }
        uiLib.showToast(toast);
      }
      return;
    }

    const suffix = importRun.targetLabel ? `「${importRun.targetLabel}」` : '';
    const msg = res.fallbackUsed
      ? '链接不可抓取，已改传正文'
      : res.apiMode === 'official' && res.sourceState === 'PROCESSING'
        ? '已提交，后台索引中'
        : '已导入';

    if (panelStillOpen) {
      if (res.createdNotebook) {
        runPanel.addCreatedNotebook(res.createdNotebook);
      }
      runPanel.setSuccess(msg, res.notebookUrl || '');
    } else {
      uiLib.showToast({
        phase: 'success',
        message: suffix && msg === '已导入' ? `已导入${suffix}` : msg,
        notebookUrl: res.notebookUrl || '',
      });
    }
  }

  async function openPicker(cmd) {
    closePicker();
    currentCmd = cmd;
    pageMode = cmd.initialClipMode === 'article' ? 'article' : 'url';

    pickerHost = document.createElement('div');
    pickerHost.id = PICKER_HOST_ID;
    pickerHost.classList.toggle('bili2nlm-dark', styles.detectDarkMode());
    const root = pickerHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = styles.OVERLAY_CSS;
    root.appendChild(style);

    const subtitleText =
      cmd.sourceType === 'selection'
        ? `选中文本 · ${cmd.title || document.title}`
        : cmd.sourceType === 'link'
          ? cmd.url || ''
          : cmd.title || document.title;

    panelCtrl = uiLib.createNotebookPanel({
      brandName: 'Gemini Notebook',
      subtitle: subtitleText,
      centered: true,
      onSubmit: handlePickerSubmit,
      onClose: closePicker,
    });
    panelCtrl.setNewTitleDefault(cmd.title || document.title || '网页剪藏');
    renderTopSlot(cmd);

    root.appendChild(panelCtrl.el);
    document.documentElement.appendChild(pickerHost);
    panelCtrl.setOpen(true);

    const settingsRes = await ext.runtime.sendMessage({ action: 'GET_SETTINGS' });
    if (settingsRes?.ok) {
      panelCtrl?.applySettings(settingsRes);
    }
    await panelCtrl?.loadNotebooks(false);
  }

  globalThis.__GNC_PAGE_CLIPPER__ = {
    handleCommand(cmd) {
      if (!cmd) return;
      if (cmd.type === 'TOAST') {
        uiLib.showToast(cmd);
        return;
      }
      if (cmd.type === 'OPEN_PICKER') {
        openPicker(cmd);
      }
    },
  };
})();

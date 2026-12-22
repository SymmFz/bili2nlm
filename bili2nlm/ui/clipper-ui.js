/**
 * 公共剪藏 UI 组件（触发按钮、选本面板、右下角 Toast 通知）
 * 依赖 globalThis.__GNC_OVERLAY_STYLES__
 */
(() => {
  if (globalThis.__GNC_CLIPPER_UI__) return;

  const ext = globalThis.browser ?? globalThis.chrome;
  const styles = globalThis.__GNC_OVERLAY_STYLES__;
  const comboLib = globalThis.__GNC_NOTEBOOK_COMBOBOX__;
  const TOAST_HOST_ID = 'gnc-toast-host';
  let toastHideTimer = null;

  function clearEl(el) {
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function createTriggerButton({
    label = '导入 Notebook',
    title = '导入 Gemini Notebook',
    variant = 'default',
  } = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = variant === 'youtube' ? 'trigger-btn yt-style' : 'trigger-btn';
    btn.title = title || label;
    btn.setAttribute('aria-label', title || label);

    const progressFill = document.createElement('span');
    progressFill.className = 'trigger-progress-fill';
    progressFill.setAttribute('aria-hidden', 'true');

    const ringNs = 'http://www.w3.org/2000/svg';
    const progressRing = document.createElementNS(ringNs, 'svg');
    progressRing.setAttribute('class', 'trigger-progress-ring');
    progressRing.setAttribute('viewBox', '0 0 36 36');
    progressRing.setAttribute('aria-hidden', 'true');

    const ringTrack = document.createElementNS(ringNs, 'circle');
    ringTrack.setAttribute('class', 'ring-track');
    ringTrack.setAttribute('cx', '18');
    ringTrack.setAttribute('cy', '18');
    ringTrack.setAttribute('r', '15.5');

    const ringArc = document.createElementNS(ringNs, 'circle');
    ringArc.setAttribute('class', 'ring-arc');
    ringArc.setAttribute('cx', '18');
    ringArc.setAttribute('cy', '18');
    ringArc.setAttribute('r', '15.5');

    progressRing.appendChild(ringTrack);
    progressRing.appendChild(ringArc);

    const iconSpan = document.createElement('span');
    iconSpan.className = 'trigger-icon';
    iconSpan.appendChild(styles.createIcon('notebook', 15));

    const labelSpan = document.createElement('span');
    labelSpan.className = 'trigger-label';
    labelSpan.textContent = label;

    btn.appendChild(progressFill);
    btn.appendChild(progressRing);
    btn.appendChild(iconSpan);
    btn.appendChild(labelSpan);

    let progress = 0;
    let progressMode = 'idle';
    let tickTimer = null;
    let resetTimer = null;

    function clearTimers() {
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      if (resetTimer) {
        clearTimeout(resetTimer);
        resetTimer = null;
      }
    }

    function applyVisual(percent, mode) {
      progress = Math.max(0, Math.min(100, Number(percent) || 0));
      progressMode = mode;
      btn.style.setProperty('--b2n-progress', progress.toFixed(2));
      btn.classList.toggle('is-progress', mode === 'progress');
      btn.classList.toggle('is-done', mode === 'success');
      btn.classList.toggle('is-error', mode === 'error');
    }

    return {
      el: btn,
      setCompact(compact) {
        btn.classList.toggle('compact', Boolean(compact));
      },
      setActive(active) {
        btn.classList.toggle('active', Boolean(active));
      },
      startProgress(initialPercent, capPercent, { factor = 0.08, intervalMs = 240 } = {}) {
        clearTimers();
        applyVisual(Math.max(progress, initialPercent), 'progress');
        tickTimer = setInterval(() => {
          if (progressMode !== 'progress') {
            clearInterval(tickTimer);
            tickTimer = null;
            return;
          }
          const next = styles.stepAsymptoticProgress(progress, capPercent, factor);
          applyVisual(next, 'progress');
          if (next >= capPercent) {
            clearInterval(tickTimer);
            tickTimer = null;
          }
        }, intervalMs);
      },
      completeProgress() {
        clearTimers();
        applyVisual(100, 'success');
        resetTimer = setTimeout(() => {
          resetTimer = null;
          applyVisual(0, 'idle');
        }, 1800);
      },
      resetProgress(flashError = false) {
        clearTimers();
        if (!flashError) {
          applyVisual(0, 'idle');
          return;
        }
        applyVisual(Math.max(progress, 28), 'error');
        resetTimer = setTimeout(() => {
          resetTimer = null;
          applyVisual(0, 'idle');
        }, 900);
      },
    };
  }

  function createNotebookPanel({
    brandName = 'Gemini Notebook',
    subtitle = '',
    centered = false,
    onSubmit,
    onRefresh,
    onToggle,
    onClose,
  } = {}) {
    const state = {
      open: false,
      mode: 'existing',
      notebooksLoaded: false,
      notebooksLoading: false,
      notebooks: [],
      selectedNotebookId: '',
      lastNotebookId: '',
      searchFilter: '',
      newNotebookTitle: '',
      apiMode: 'legacy',
      gcpProjectId: '',
      accountIndex: 0,
      accountEmail: null,
      notebookHomeUrl: 'https://notebook.google.com/',
      busy: false,
      statusPhase: 'idle',
      statusMessage: '',
      errorCode: '',
      resultNotebookUrl: '',
      retryFn: null,
      customButtons: [],
    };

    const panel = document.createElement('div');
    panel.className = centered ? 'panel centered' : 'panel';
    panel.setAttribute('popover', 'auto');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', '导入到 Gemini Notebook');

    const header = document.createElement('div');
    header.className = 'panel-header';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'panel-title-wrap';
    const brandRow = document.createElement('div');
    brandRow.className = 'panel-brand';
    const brandText = document.createElement('span');
    brandText.textContent = brandName;
    const accountBadge = document.createElement('span');
    accountBadge.className = 'account-badge';
    accountBadge.textContent = '账号 #0';
    brandRow.appendChild(brandText);
    brandRow.appendChild(accountBadge);

    const subtitleEl = document.createElement('div');
    subtitleEl.className = 'video-subtitle';
    subtitleEl.textContent = subtitle;
    titleWrap.appendChild(brandRow);
    titleWrap.appendChild(subtitleEl);

    const headerActions = document.createElement('div');
    headerActions.className = 'header-actions';
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'icon-btn';
    refreshBtn.title = '刷新笔记本列表';
    refreshBtn.setAttribute('aria-label', '刷新笔记本列表');
    refreshBtn.appendChild(styles.createIcon('refresh', 14));
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn';
    closeBtn.title = '关闭面板';
    closeBtn.setAttribute('aria-label', '关闭面板');
    closeBtn.appendChild(styles.createIcon('close', 14));
    headerActions.appendChild(refreshBtn);
    headerActions.appendChild(closeBtn);
    header.appendChild(titleWrap);
    header.appendChild(headerActions);

    const topSlot = document.createElement('div');
    topSlot.className = 'section hidden';

    const targetSection = document.createElement('div');
    targetSection.className = 'section';
    const targetLabel = document.createElement('div');
    targetLabel.className = 'field-label';
    const targetLabelText = document.createElement('span');
    targetLabelText.textContent = '目标笔记本';
    const notebookCountHint = document.createElement('span');
    notebookCountHint.className = 'hint-text';
    targetLabel.appendChild(targetLabelText);
    targetLabel.appendChild(notebookCountHint);

    const combobox = comboLib.createNotebookCombobox({
      onChange(sel) {
        state.mode = sel.mode;
        state.selectedNotebookId = sel.notebookId;
        state.newNotebookTitle = sel.newNotebookTitle;
        render();
      },
      onSubmit() {
        if (!submitBtn.disabled) {
          onSubmit?.(api.getSubmitParams());
        }
      },
    });
    targetSection.appendChild(targetLabel);
    targetSection.appendChild(combobox.el);

    const optionsSlot = document.createElement('div');
    optionsSlot.className = 'options-group hidden';

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'primary-btn';
    submitBtn.textContent = '开始导入';

    const statusBox = document.createElement('div');
    statusBox.className = 'status-box';
    const statusRow = document.createElement('div');
    statusRow.className = 'status-row';
    const statusIcon = document.createElement('span');
    statusIcon.className = 'status-icon';
    statusIcon.setAttribute('aria-hidden', 'true');
    const statusText = document.createElement('div');
    statusText.className = 'status-text';
    statusRow.appendChild(statusIcon);
    statusRow.appendChild(statusText);
    const statusActions = document.createElement('div');
    statusActions.className = 'status-actions';
    statusBox.appendChild(statusRow);
    statusBox.appendChild(statusActions);

    panel.appendChild(header);
    panel.appendChild(topSlot);
    panel.appendChild(targetSection);
    panel.appendChild(optionsSlot);
    panel.appendChild(submitBtn);
    panel.appendChild(statusBox);

    function render() {
      panel.classList.toggle('open', state.open);

      if (state.apiMode === 'official') {
        accountBadge.textContent = state.gcpProjectId || '官方 API';
        accountBadge.title = state.gcpProjectId ? `官方 API · ${state.gcpProjectId}` : '官方 API';
      } else if (state.accountEmail) {
        accountBadge.textContent = state.accountEmail;
        accountBadge.title = `账号 #${state.accountIndex} (${state.accountEmail})`;
      } else {
        accountBadge.textContent = `账号 #${state.accountIndex}`;
        accountBadge.title = `账号 #${state.accountIndex}`;
      }

      notebookCountHint.textContent =
        !state.notebooksLoading && state.notebooks.length > 0
          ? `共 ${state.notebooks.length} 个`
          : '';

      combobox.setNotebooks(state.notebooks, {
        lastNotebookId: state.lastNotebookId,
        loading: state.notebooksLoading,
      });
      const sel = combobox.getSelection();
      state.mode = sel.mode;
      state.selectedNotebookId = sel.notebookId;
      if (sel.mode === 'new' && sel.newNotebookTitle) {
        state.newNotebookTitle = sel.newNotebookTitle;
      }

      const canSubmit = state.mode === 'new' || Boolean(state.selectedNotebookId);
      const canSubmitExisting = canSubmit;
      submitBtn.disabled = state.busy || !canSubmit;
      submitBtn.textContent = state.busy
        ? '处理中...'
        : state.mode === 'new'
          ? '新建并导入'
          : '开始导入';

      clearEl(statusActions);
      clearEl(statusIcon);
      statusBox.className = 'status-box';

      if (state.statusPhase === 'idle') {
        statusText.textContent = '';
        return;
      }

      statusBox.classList.add('visible');
      statusIcon.appendChild(styles.createIcon(state.statusPhase, 14));
      if (state.statusPhase === 'info') {
        statusBox.classList.add('info');
        statusText.textContent = state.statusMessage;
      } else if (state.statusPhase === 'success') {
        statusBox.classList.add('success');
        statusText.textContent = state.statusMessage || '已导入';
        if (state.resultNotebookUrl) {
          const link = document.createElement('a');
          link.className = 'action-link';
          link.href = state.resultNotebookUrl;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          const linkText = document.createElement('span');
          linkText.textContent = '打开笔记本';
          link.appendChild(linkText);
          link.appendChild(styles.createIcon('external', 12));
          statusActions.appendChild(link);
        }
      } else if (state.statusPhase === 'warn') {
        statusBox.classList.add('warn');
        statusText.textContent = state.statusMessage;
        for (const btnSpec of state.customButtons) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'secondary-btn';
          b.textContent = btnSpec.label;
          b.disabled = !canSubmitExisting || state.busy;
          b.addEventListener('click', btnSpec.onClick);
          statusActions.appendChild(b);
        }
      } else if (state.statusPhase === 'error') {
        statusBox.classList.add('error');
        statusText.textContent = state.statusMessage || '操作失败，请重试。';

        const needSettings =
          state.errorCode === 'PERMISSION_REQUIRED' ||
          state.errorCode === 'CONFIG_REQUIRED' ||
          state.errorCode === 'PERMISSION_DENIED' ||
          (state.errorCode === 'AUTH_REQUIRED' && state.apiMode === 'official');

        if (needSettings) {
          const permBtn = document.createElement('button');
          permBtn.type = 'button';
          permBtn.className = 'mini-btn';
          permBtn.textContent = '前往设置';
          permBtn.addEventListener('click', () => {
            ext.runtime.sendMessage({ action: 'OPEN_OPTIONS' }).catch(() => {});
          });
          statusActions.appendChild(permBtn);
        }

        if (
          state.apiMode !== 'official' &&
          (state.errorCode === 'AUTH_REQUIRED' || state.errorCode === 'PAGE_DRIFT')
        ) {
          const loginLink = document.createElement('a');
          loginLink.className = 'action-link';
          loginLink.href = state.notebookHomeUrl;
          loginLink.target = '_blank';
          loginLink.rel = 'noopener noreferrer';
          const loginText = document.createElement('span');
          loginText.textContent = '登录 Gemini Notebook';
          loginLink.appendChild(loginText);
          loginLink.appendChild(styles.createIcon('external', 12));
          statusActions.appendChild(loginLink);
        }

        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'mini-btn';
        retryBtn.textContent = '重试';
        retryBtn.addEventListener('click', () => {
          if (!state.notebooksLoaded) {
            api.loadNotebooks(true);
          } else if (state.retryFn) {
            state.retryFn();
          } else {
            onSubmit?.(api.getSubmitParams());
          }
        });
        statusActions.appendChild(retryBtn);
      }
    }

    refreshBtn.addEventListener('click', () => {
      if (onRefresh) {
        onRefresh();
      } else {
        api.loadNotebooks(true);
      }
    });
    panel.addEventListener('toggle', (e) => {
      const isOpen = e.newState === 'open';
      state.open = isOpen;
      panel.classList.toggle('open', isOpen);
      if (!isOpen) combobox.closeDropdown();
      onToggle?.(isOpen);
      if (!isOpen) {
        onClose?.();
      }
    });
    closeBtn.addEventListener('click', () => {
      api.setOpen(false);
    });
    submitBtn.addEventListener('click', () => {
      onSubmit?.(api.getSubmitParams());
    });

    const api = {
      el: panel,
      topSlot,
      optionsSlot,
      state,
      render,
      setOpen(open) {
        const wantOpen = Boolean(open);
        if (!panel.isConnected) {
          state.open = wantOpen;
          render();
          return;
        }
        const isOpen = panel.matches(':popover-open');
        if (wantOpen && !isOpen) {
          panel.showPopover();
        } else if (!wantOpen && isOpen) {
          panel.hidePopover();
        }
      },
      setSubtitle(text) {
        subtitleEl.textContent = String(text || '');
      },
      setNewTitleDefault(text) {
        const clean = String(text || '').trim();
        state.newNotebookTitle = clean;
        combobox.setDefaultNewTitle(clean);
      },
      applySettings(settingsRes) {
        if (!settingsRes?.ok || !settingsRes.settings) return;
        const nextApiMode = settingsRes.settings.apiMode === 'official' ? 'official' : 'legacy';
        const nextAccountIndex = settingsRes.settings.googleAccountIndex ?? 0;
        if (state.apiMode !== nextApiMode || state.accountIndex !== nextAccountIndex) {
          state.notebooksLoaded = false;
          state.notebooks = [];
          state.selectedNotebookId = '';
          state.accountEmail = null;
        }
        state.apiMode = nextApiMode;
        state.gcpProjectId = settingsRes.settings.gcpProjectId || '';
        state.accountIndex = nextAccountIndex;
        state.lastNotebookId = settingsRes.settings.lastNotebookId || '';
        state.notebookHomeUrl = settingsRes.notebookHomeUrl || state.notebookHomeUrl;
        combobox.setSelection({
          mode: state.mode,
          notebookId: state.selectedNotebookId || state.lastNotebookId,
          newNotebookTitle: state.newNotebookTitle,
        });
        render();
      },
      async loadNotebooks(forceRefresh = false) {
        state.notebooksLoading = true;
        if (state.statusPhase === 'error') {
          state.statusPhase = 'idle';
          state.statusMessage = '';
        }
        render();

        const res = await ext.runtime.sendMessage({ action: 'LIST_NOTEBOOKS', forceRefresh });
        state.notebooksLoading = false;
        if (!res?.ok) {
          state.notebooksLoaded = false;
          state.statusPhase = 'error';
          state.errorCode = res?.errorCode || 'UNKNOWN_ERROR';
          state.statusMessage = res?.errorMessage || '连接 Gemini Notebook 失败';
          render();
          return false;
        }

        state.notebooksLoaded = true;
        state.notebooks = res.notebooks || [];
        state.apiMode = res.apiMode === 'official' ? 'official' : 'legacy';
        state.gcpProjectId = res.projectId || state.gcpProjectId;
        state.accountIndex = res.accountIndex ?? state.accountIndex;
        state.accountEmail = res.accountEmail || null;
        state.notebookHomeUrl = res.notebookHomeUrl || state.notebookHomeUrl;

        if (state.notebooks.length === 0) {
          state.mode = 'new';
          state.selectedNotebookId = '';
          combobox.setSelection({ mode: 'new', newNotebookTitle: state.newNotebookTitle });
        } else {
          const hasCurrent = state.notebooks.some((n) => n.id === state.selectedNotebookId);
          if (!hasCurrent) {
            const hasLast = state.lastNotebookId && state.notebooks.some((n) => n.id === state.lastNotebookId);
            state.selectedNotebookId = hasLast ? state.lastNotebookId : state.notebooks[0]?.id || '';
          }
        }
        render();
        return true;
      },
      getSelectedNotebook() {
        return state.notebooks.find((n) => n.id === state.selectedNotebookId) || null;
      },
      getSubmitParams() {
        return combobox.getSelection();
      },
      addCreatedNotebook(nb) {
        if (!nb?.id) return;
        state.notebooks = [
          {
            id: nb.id,
            title: nb.title,
            emoji: '📓',
            sourceCount: state.apiMode === 'official' ? null : 1,
          },
          ...state.notebooks.filter((n) => n.id !== nb.id),
        ];
        state.selectedNotebookId = nb.id;
        state.lastNotebookId = nb.id;
        state.mode = 'existing';
        combobox.setSelection({ mode: 'existing', notebookId: nb.id });
        render();
      },
      setBusy(busy, message = '') {
        state.busy = Boolean(busy);
        if (busy) {
          state.statusPhase = 'info';
          state.statusMessage = message;
          state.resultNotebookUrl = '';
        }
        render();
      },
      setSuccess(message, notebookUrl = '') {
        state.busy = false;
        state.statusPhase = 'success';
        state.statusMessage = message;
        state.resultNotebookUrl = notebookUrl;
        render();
      },
      setWarn(message, customButtons = []) {
        state.busy = false;
        state.statusPhase = 'warn';
        state.statusMessage = message;
        state.customButtons = customButtons;
        render();
      },
      setError(message, errorCode = 'UNKNOWN_ERROR', retryFn = null) {
        state.busy = false;
        state.statusPhase = 'error';
        state.statusMessage = message;
        state.errorCode = errorCode;
        state.retryFn = retryFn;
        render();
      },
      clearStatus() {
        state.busy = false;
        state.statusPhase = 'idle';
        state.statusMessage = '';
        state.resultNotebookUrl = '';
        state.customButtons = [];
        render();
      },
    };

    return api;
  }

  function showToast({
    phase = 'info',
    message = '',
    notebookUrl = '',
    actionLabel = '',
    actionUrl = '',
    actionCommand = '',
    autoHideMs,
  } = {}) {
    if (!document.documentElement) return;
    let host = document.getElementById(TOAST_HOST_ID);
    if (!host) {
      host = document.createElement('div');
      host.id = TOAST_HOST_ID;
      const root = host.attachShadow({ mode: 'open' });
      const style = document.createElement('style');
      style.textContent = styles.TOAST_CSS;
      root.appendChild(style);
      const box = document.createElement('div');
      box.className = 'toast';
      root.appendChild(box);
      document.documentElement.appendChild(host);
    }

    host.classList.toggle('bili2nlm-dark', styles.detectDarkMode());
    const box = host.shadowRoot.querySelector('.toast');
    clearEl(box);
    box.className = `toast ${phase}`;

    const iconSpan = document.createElement('span');
    iconSpan.className = 'toast-icon';
    iconSpan.setAttribute('aria-hidden', 'true');
    iconSpan.appendChild(styles.createIcon(phase, 14));
    box.appendChild(iconSpan);

    const msgSpan = document.createElement('span');
    msgSpan.className = 'toast-msg';
    msgSpan.textContent = message;
    box.appendChild(msgSpan);

    const linkUrl = notebookUrl || actionUrl;
    if (linkUrl) {
      const link = document.createElement('a');
      link.className = phase === 'error' ? 'toast-link is-action' : 'toast-link';
      link.href = linkUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const linkText = document.createElement('span');
      linkText.textContent = String(actionLabel || '打开笔记本').replace(/\s*↗$/, '');
      link.appendChild(linkText);
      link.appendChild(styles.createIcon('external', 12));
      box.appendChild(link);
    } else if (actionCommand && actionLabel) {
      const actBtn = document.createElement('button');
      actBtn.type = 'button';
      actBtn.className = 'toast-link is-action';
      actBtn.textContent = actionLabel;
      actBtn.addEventListener('click', () => {
        ext.runtime.sendMessage({ action: actionCommand }).catch(() => {});
      });
      box.appendChild(actBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', '关闭通知');
    closeBtn.appendChild(styles.createIcon('close', 14));
    closeBtn.addEventListener('click', () => {
      clearTimeout(toastHideTimer);
      host.remove();
    });
    box.appendChild(closeBtn);

    clearTimeout(toastHideTimer);
    const delay = typeof autoHideMs === 'number' ? autoHideMs : phase === 'success' ? 6000 : 0;
    if (delay > 0) {
      toastHideTimer = setTimeout(() => {
        host.remove();
      }, delay);
    }
  }

  function createPanelPositioner(triggerEl, panelEl) {
    let scheduled = false;
    const isOpen = () => panelEl.matches(':popover-open') || panelEl.classList.contains('open');

    function update() {
      if (!isOpen()) return;
      const rect = triggerEl.getBoundingClientRect();
      const prevMaxHeight = panelEl.style.maxHeight;
      panelEl.style.maxHeight = 'none';
      const panelWidth = panelEl.offsetWidth || 376;
      const panelHeight = Math.max(panelEl.scrollHeight || 0, panelEl.offsetHeight || 0);
      panelEl.style.maxHeight = prevMaxHeight;

      const pos = styles.computePanelPosition({
        triggerRect: rect,
        panelWidth,
        panelHeight,
        viewportWidth: document.documentElement?.clientWidth || window.innerWidth,
        viewportHeight: document.documentElement?.clientHeight || window.innerHeight,
      });

      panelEl.style.left = `${pos.left}px`;
      panelEl.style.right = 'auto';
      if (pos.placement === 'above' && typeof pos.bottom === 'number') {
        panelEl.style.top = 'auto';
        panelEl.style.bottom = `${pos.bottom}px`;
      } else {
        panelEl.style.top = `${pos.top}px`;
        panelEl.style.bottom = 'auto';
      }
      panelEl.style.maxHeight = `${pos.maxHeight}px`;
    }

    function schedule() {
      if (!isOpen() || scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        update();
      });
    }

    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, { passive: true, capture: true });
    return { update, schedule };
  }

  globalThis.__GNC_CLIPPER_UI__ = {
    createTriggerButton,
    createNotebookPanel,
    createPanelPositioner,
    showToast,
  };
})();

/**
 * 公共剪藏 UI 组件（触发按钮、选本面板、右下角 Toast 通知）
 * 依赖 globalThis.__GNC_OVERLAY_STYLES__
 */
(() => {
  if (globalThis.__GNC_CLIPPER_UI__) return;

  const ext = globalThis.browser ?? globalThis.chrome;
  const styles = globalThis.__GNC_OVERLAY_STYLES__;
  const TOAST_HOST_ID = 'gnc-toast-host';
  let toastHideTimer = null;

  function clearEl(el) {
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function createTriggerButton({ label = '导入 Gemini Notebook', variant = 'default' } = {}) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = variant === 'youtube' ? 'trigger-btn yt-style' : 'trigger-btn';
    btn.title = label;
    btn.setAttribute('aria-label', label);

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
    iconSpan.appendChild(styles.createSvgIcon(15));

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
    brandName = 'Gemini Notebook Clipper',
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
    refreshBtn.textContent = '↻';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'icon-btn';
    closeBtn.title = '关闭面板';
    closeBtn.textContent = '✕';
    headerActions.appendChild(refreshBtn);
    headerActions.appendChild(closeBtn);
    header.appendChild(titleWrap);
    header.appendChild(headerActions);

    const topSlot = document.createElement('div');
    topSlot.className = 'section hidden';

    const tabs = document.createElement('div');
    tabs.className = 'tabs';
    const tabExisting = document.createElement('button');
    tabExisting.type = 'button';
    tabExisting.className = 'tab-btn active';
    tabExisting.textContent = '已有笔记本';
    const tabNew = document.createElement('button');
    tabNew.type = 'button';
    tabNew.className = 'tab-btn';
    tabNew.textContent = '新建笔记本';
    tabs.appendChild(tabExisting);
    tabs.appendChild(tabNew);

    const existingSection = document.createElement('div');
    existingSection.className = 'section';
    const existingLabel = document.createElement('div');
    existingLabel.className = 'field-label';
    const existingLabelText = document.createElement('span');
    existingLabelText.textContent = '选择目标笔记本';
    const notebookCountHint = document.createElement('span');
    notebookCountHint.className = 'hint-text';
    existingLabel.appendChild(existingLabelText);
    existingLabel.appendChild(notebookCountHint);
    const filterInput = document.createElement('input');
    filterInput.type = 'text';
    filterInput.className = 'input';
    filterInput.placeholder = '搜索笔记本名称...';
    const notebookSelect = document.createElement('select');
    notebookSelect.className = 'select';
    existingSection.appendChild(existingLabel);
    existingSection.appendChild(filterInput);
    existingSection.appendChild(notebookSelect);

    const newSection = document.createElement('div');
    newSection.className = 'section hidden';
    const newLabel = document.createElement('div');
    newLabel.className = 'field-label';
    newLabel.textContent = '新笔记本名称';
    const newTitleInput = document.createElement('input');
    newTitleInput.type = 'text';
    newTitleInput.className = 'input';
    newTitleInput.placeholder = '输入新建笔记本名称';
    newSection.appendChild(newLabel);
    newSection.appendChild(newTitleInput);

    const optionsSlot = document.createElement('div');
    optionsSlot.className = 'options-group hidden';

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'primary-btn';
    submitBtn.textContent = '开始导入';

    const statusBox = document.createElement('div');
    statusBox.className = 'status-box';
    const statusText = document.createElement('div');
    const statusActions = document.createElement('div');
    statusActions.className = 'status-actions';
    statusBox.appendChild(statusText);
    statusBox.appendChild(statusActions);

    panel.appendChild(header);
    panel.appendChild(topSlot);
    panel.appendChild(tabs);
    panel.appendChild(existingSection);
    panel.appendChild(newSection);
    panel.appendChild(optionsSlot);
    panel.appendChild(submitBtn);
    panel.appendChild(statusBox);

    function renderNotebookOptions() {
      const keyword = state.searchFilter.trim().toLowerCase();
      const filtered = keyword
        ? state.notebooks.filter((nb) => nb.title.toLowerCase().includes(keyword))
        : state.notebooks;

      clearEl(notebookSelect);

      if (state.notebooksLoading) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = '正在加载笔记本列表...';
        notebookSelect.appendChild(opt);
        notebookSelect.disabled = true;
        notebookCountHint.textContent = '';
        return;
      }

      if (filtered.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent =
          state.notebooks.length === 0
            ? '暂无已有笔记本（可切换「新建笔记本」）'
            : '无匹配搜索结果的笔记本';
        notebookSelect.appendChild(opt);
        notebookSelect.disabled = true;
        notebookCountHint.textContent = `${state.notebooks.length} 个`;
        return;
      }

      notebookSelect.disabled = false;
      notebookCountHint.textContent = `共 ${state.notebooks.length} 个`;

      let hasSelected = false;
      for (const nb of filtered) {
        const opt = document.createElement('option');
        opt.value = nb.id;
        const countSuffix = typeof nb.sourceCount === 'number' ? `（${nb.sourceCount} 个来源）` : '';
        opt.textContent = `${nb.emoji} ${nb.title}${countSuffix}`;
        if (nb.id === state.selectedNotebookId) {
          opt.selected = true;
          hasSelected = true;
        }
        notebookSelect.appendChild(opt);
      }

      if (!hasSelected && filtered[0]) {
        state.selectedNotebookId = filtered[0].id;
        notebookSelect.value = filtered[0].id;
      }
    }

    function render() {
      panel.classList.toggle('open', state.open);

      if (state.apiMode === 'official') {
        accountBadge.textContent = state.gcpProjectId ? `官方 API · ${state.gcpProjectId}` : '官方 API';
      } else {
        const emailPart = state.accountEmail ? ` (${state.accountEmail})` : '';
        accountBadge.textContent = `账号 #${state.accountIndex}${emailPart}`;
      }

      const isExisting = state.mode === 'existing';
      tabExisting.classList.toggle('active', isExisting);
      tabNew.classList.toggle('active', !isExisting);
      existingSection.classList.toggle('hidden', !isExisting);
      newSection.classList.toggle('hidden', isExisting);

      if (state.newNotebookTitle && newTitleInput.value !== state.newNotebookTitle) {
        newTitleInput.value = state.newNotebookTitle;
      }

      renderNotebookOptions();

      const canSubmitExisting = !isExisting || Boolean(state.selectedNotebookId);
      submitBtn.disabled = state.busy || !canSubmitExisting;
      submitBtn.textContent = state.busy ? '处理中...' : '开始导入';

      clearEl(statusActions);
      statusBox.className = 'status-box';

      if (state.statusPhase === 'idle') {
        statusText.textContent = '';
        return;
      }

      statusBox.classList.add('visible');
      if (state.statusPhase === 'info') {
        statusBox.classList.add('info');
        statusText.textContent = state.statusMessage;
      } else if (state.statusPhase === 'success') {
        statusBox.classList.add('success');
        statusText.textContent = state.statusMessage || '导入成功！';
        if (state.resultNotebookUrl) {
          const link = document.createElement('a');
          link.className = 'action-link';
          link.href = state.resultNotebookUrl;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = '打开笔记本 ↗';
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
          permBtn.textContent =
            state.errorCode === 'PERMISSION_REQUIRED' ? '打开设置页授权' : '打开设置页配置/授权';
          permBtn.addEventListener('click', () => {
            ext.runtime.sendMessage({ action: 'OPEN_OPTIONS' }).catch(() => {});
          });
          statusActions.appendChild(permBtn);
        }

        if (state.errorCode === 'AUTH_REQUIRED' && state.apiMode !== 'official') {
          const loginLink = document.createElement('a');
          loginLink.className = 'action-link';
          loginLink.href = state.notebookHomeUrl;
          loginLink.target = '_blank';
          loginLink.rel = 'noopener noreferrer';
          loginLink.textContent = '前往登录 Gemini Notebook';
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

    tabExisting.addEventListener('click', () => {
      state.mode = 'existing';
      render();
    });
    tabNew.addEventListener('click', () => {
      state.mode = 'new';
      render();
    });
    filterInput.addEventListener('input', (e) => {
      state.searchFilter = e.target.value;
      renderNotebookOptions();
    });
    notebookSelect.addEventListener('change', (e) => {
      state.selectedNotebookId = e.target.value;
      render();
    });
    newTitleInput.addEventListener('input', (e) => {
      state.newNotebookTitle = e.target.value;
    });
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
        newTitleInput.value = clean;
      },
      applySettings(settingsRes) {
        if (!settingsRes?.ok || !settingsRes.settings) return;
        const nextApiMode = settingsRes.settings.apiMode === 'official' ? 'official' : 'legacy';
        if (state.apiMode !== nextApiMode) {
          state.notebooksLoaded = false;
          state.notebooks = [];
          state.selectedNotebookId = '';
        }
        state.apiMode = nextApiMode;
        state.gcpProjectId = settingsRes.settings.gcpProjectId || '';
        state.accountIndex = settingsRes.settings.googleAccountIndex ?? 0;
        state.mode = settingsRes.settings.defaultTargetMode || 'existing';
        state.lastNotebookId = settingsRes.settings.lastNotebookId || '';
        state.notebookHomeUrl = settingsRes.notebookHomeUrl || state.notebookHomeUrl;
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

        const hasCurrent = state.notebooks.some((n) => n.id === state.selectedNotebookId);
        if (!hasCurrent) {
          const hasLast = state.lastNotebookId && state.notebooks.some((n) => n.id === state.lastNotebookId);
          state.selectedNotebookId = hasLast ? state.lastNotebookId : state.notebooks[0]?.id || '';
        }
        render();
        return true;
      },
      getSelectedNotebook() {
        return state.notebooks.find((n) => n.id === state.selectedNotebookId) || null;
      },
      getSubmitParams() {
        const nb = api.getSelectedNotebook();
        return {
          mode: state.mode,
          notebookId: state.selectedNotebookId,
          notebookTitle: nb?.title || '',
          newNotebookTitle: newTitleInput.value.trim() || state.newNotebookTitle,
        };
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

  function showToast({ phase = 'info', message = '', notebookUrl = '', autoHideMs } = {}) {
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

    const msgSpan = document.createElement('span');
    msgSpan.className = 'toast-msg';
    msgSpan.textContent = message;
    box.appendChild(msgSpan);

    if (notebookUrl) {
      const link = document.createElement('a');
      link.className = 'toast-link';
      link.href = notebookUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '打开笔记本 ↗';
      box.appendChild(link);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.textContent = '✕';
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
      const panelHeight = Math.max(panelEl.scrollHeight || 0, panelEl.offsetHeight || 0, 320);
      panelEl.style.maxHeight = prevMaxHeight;

      const pos = styles.computePanelPosition({
        triggerRect: rect,
        panelWidth,
        panelHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });

      panelEl.style.left = `${pos.left}px`;
      panelEl.style.top = `${pos.top}px`;
      panelEl.style.bottom = 'auto';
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
    window.addEventListener('scroll', schedule, { passive: true });
    return { update, schedule };
  }

  globalThis.__GNC_CLIPPER_UI__ = {
    createTriggerButton,
    createNotebookPanel,
    createPanelPositioner,
    showToast,
  };
})();

/**
 * 统一笔记本组合选择器（搜索已有笔记本 + 智能新建 Sticky Footer）
 * - 零依赖、零 innerHTML，兼容 Shadow DOM 悬浮面板与 Popup 页面
 * - 导出 globalThis.__GNC_NOTEBOOK_COMBOBOX__
 */
(() => {
  if (globalThis.__GNC_NOTEBOOK_COMBOBOX__) return;

  function computeComboboxViewModel({
    notebooks = [],
    query = '',
    lastNotebookId = '',
    defaultNewTitle = '',
  } = {}) {
    const rawQuery = String(query || '').trim();
    const kw = rawQuery.toLowerCase();
    const list = Array.isArray(notebooks) ? notebooks : [];

    let items = [];
    let exactMatch = false;

    if (!kw) {
      const lastItem = lastNotebookId ? list.find((n) => n.id === lastNotebookId) : null;
      const rest = lastItem ? list.filter((n) => n.id !== lastNotebookId) : list;
      items = (lastItem ? [lastItem, ...rest] : rest).map((nb) => ({
        ...nb,
        isLastUsed: Boolean(lastNotebookId && nb.id === lastNotebookId),
        matchTier: 0,
      }));
    } else {
      const scored = [];
      for (let i = 0; i < list.length; i++) {
        const nb = list[i];
        const titleLower = String(nb.title || '').trim().toLowerCase();
        if (!titleLower.includes(kw)) continue;
        let matchTier = 2;
        if (titleLower === kw) {
          matchTier = 0;
          exactMatch = true;
        } else if (titleLower.startsWith(kw)) {
          matchTier = 1;
        }
        scored.push({
          ...nb,
          isLastUsed: Boolean(lastNotebookId && nb.id === lastNotebookId),
          matchTier,
          origIdx: i,
        });
      }
      scored.sort((a, b) => {
        if (a.matchTier !== b.matchTier) return a.matchTier - b.matchTier;
        if (a.isLastUsed !== b.isLastUsed) return a.isLastUsed ? -1 : 1;
        return a.origIdx - b.origIdx;
      });
      items = scored.map(({ origIdx: _ignored, ...rest }) => rest);
    }

    let createOption = null;
    if (!kw) {
      const fallbackTitle = String(defaultNewTitle || '').trim() || '新建笔记本';
      createOption = { title: fallbackTitle, isFromQuery: false };
    } else if (!exactMatch) {
      createOption = { title: rawQuery, isFromQuery: true };
    }

    return {
      items,
      exactMatch,
      createOption,
      totalNavigable: items.length + (createOption ? 1 : 0),
    };
  }

  function resolveQuickCreateAction({
    mode = 'existing',
    open = false,
    query = '',
    notebooks = [],
    selectedNotebookId = '',
    lastNotebookId = '',
    defaultNewTitle = '',
    newNotebookTitle = '',
  } = {}) {
    const rawQuery = String(query || '').trim();
    const fallbackTitle = String(defaultNewTitle || '').trim() || '新建笔记本';
    const list = Array.isArray(notebooks) ? notebooks : [];

    if (open && rawQuery) {
      const kw = rawQuery.toLowerCase();
      const exactNb = list.find((n) => String(n.title || '').trim().toLowerCase() === kw) || null;
      if (exactNb) {
        return { action: 'existing', notebook: exactNb };
      }
      return { action: 'create', title: rawQuery };
    }

    if (mode === 'new') {
      const fallbackNb =
        (selectedNotebookId && list.find((n) => n.id === selectedNotebookId)) ||
        (lastNotebookId && list.find((n) => n.id === lastNotebookId)) ||
        list[0] ||
        null;
      if (fallbackNb) {
        return { action: 'existing', notebook: fallbackNb };
      }
      return { action: 'create', title: String(newNotebookTitle || '').trim() || fallbackTitle };
    }

    return { action: 'create', title: fallbackTitle };
  }

  function appendHighlightedText(container, text, query) {
    const str = String(text || '');
    const kw = String(query || '').trim();
    if (!kw) {
      container.textContent = str;
      return;
    }
    const lower = str.toLowerCase();
    const kwLower = kw.toLowerCase();
    const idx = lower.indexOf(kwLower);
    if (idx === -1) {
      container.textContent = str;
      return;
    }
    if (idx > 0) container.appendChild(document.createTextNode(str.slice(0, idx)));
    const mark = document.createElement('mark');
    mark.className = 'nb-combo-mark';
    mark.textContent = str.slice(idx, idx + kw.length);
    container.appendChild(mark);
    if (idx + kw.length < str.length) {
      container.appendChild(document.createTextNode(str.slice(idx + kw.length)));
    }
  }

  function createSvg(specs, size = 14, className = '') {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    if (className) svg.setAttribute('class', className);
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const [tag, attrs] of specs) {
      const node = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      svg.appendChild(node);
    }
    return svg;
  }

  function createSearchIcon() {
    return createSvg(
      [
        ['circle', { cx: 11, cy: 11, r: 7 }],
        ['line', { x1: 20, y1: 20, x2: 16.65, y2: 16.65 }],
      ],
      14,
      'nb-combo-icon'
    );
  }

  function createNotebookCombobox({ onChange, onSubmit, onOpenChange } = {}) {
    const state = {
      notebooks: [],
      lastNotebookId: '',
      defaultNewTitle: '',
      loading: false,
      mode: 'existing',
      selectedNotebookId: '',
      newNotebookTitle: '',
      query: '',
      open: false,
      activeIndex: 0,
    };

    const root = document.createElement('div');
    root.className = 'nb-combo';

    const controlRow = document.createElement('div');
    controlRow.className = 'nb-combo-row';

    const control = document.createElement('div');
    control.className = 'nb-combo-control';

    const searchIcon = createSearchIcon();

    const chip = document.createElement('span');
    chip.className = 'nb-combo-chip hidden';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'nb-combo-input';
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-expanded', 'false');
    input.placeholder = '搜索或新建...';

    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'nb-combo-toggle';
    toggleBtn.setAttribute('aria-label', '展开或收起笔记本列表');
    toggleBtn.appendChild(createSvg([['path', { d: 'm6 9 6 6 6-6' }]], 12));

    control.appendChild(searchIcon);
    control.appendChild(chip);
    control.appendChild(input);
    control.appendChild(toggleBtn);

    const newBtn = document.createElement('button');
    newBtn.type = 'button';
    newBtn.className = 'nb-combo-new-btn';
    newBtn.setAttribute('aria-pressed', 'false');
    newBtn.appendChild(createSvg([['path', { d: 'M12 5v14M5 12h14' }]], 12));
    const newBtnLabel = document.createElement('span');
    newBtnLabel.textContent = '新建';
    newBtn.appendChild(newBtnLabel);

    controlRow.appendChild(control);
    controlRow.appendChild(newBtn);

    const dropdown = document.createElement('div');
    dropdown.className = 'nb-combo-dropdown hidden';

    const listEl = document.createElement('div');
    listEl.className = 'nb-combo-list';
    listEl.setAttribute('role', 'listbox');

    const footerEl = document.createElement('div');
    footerEl.className = 'nb-combo-footer hidden';

    dropdown.appendChild(listEl);
    dropdown.appendChild(footerEl);
    root.appendChild(controlRow);
    root.appendChild(dropdown);

    function getSelectedNotebook() {
      return state.notebooks.find((n) => n.id === state.selectedNotebookId) || null;
    }

    function getSelection() {
      const nb = getSelectedNotebook();
      return {
        mode: state.mode,
        notebookId: state.mode === 'existing' ? state.selectedNotebookId : '',
        notebookTitle: state.mode === 'existing' ? nb?.title || '' : '',
        newNotebookTitle:
          state.mode === 'new'
            ? String(state.newNotebookTitle || state.defaultNewTitle || '新建笔记本').trim()
            : '',
      };
    }

    function syncNewButton() {
      const isNewMode = state.mode === 'new';
      const hasQuery = Boolean(state.open && String(state.query || '').trim());
      const next = resolveQuickCreateAction({
        mode: state.mode,
        open: state.open,
        query: state.query,
        notebooks: state.notebooks,
        selectedNotebookId: state.selectedNotebookId,
        lastNotebookId: state.lastNotebookId,
        defaultNewTitle: state.defaultNewTitle,
        newNotebookTitle: state.newNotebookTitle,
      });
      newBtn.classList.toggle('is-active', isNewMode);
      newBtn.setAttribute('aria-pressed', isNewMode ? 'true' : 'false');
      if (next.action === 'existing') {
        newBtn.title = hasQuery
          ? `选择已有「${next.notebook.title}」`
          : '已选择新建（点击切回已有笔记本）';
      } else {
        newBtn.title = isNewMode && !hasQuery ? '新建笔记本' : `新建「${next.title}」`;
      }
    }

    function syncControlDisplay() {
      syncNewButton();

      if (state.open) {
        chip.classList.add('hidden');
        control.classList.remove('has-chip');
        input.placeholder = '搜索或输入新名称...';
        return;
      }
      input.value = '';
      if (state.mode === 'new') {
        const title = state.newNotebookTitle || state.defaultNewTitle || '新建笔记本';
        chip.className = 'nb-combo-chip is-new';
        chip.textContent = `+ ${title}`;
        chip.title = `新建笔记本：${title}`;
        control.classList.add('has-chip');
        input.placeholder = '';
      } else if (state.loading) {
        chip.classList.add('hidden');
        control.classList.remove('has-chip');
        input.placeholder = '加载中...';
      } else {
        const nb = getSelectedNotebook();
        if (nb) {
          chip.className = 'nb-combo-chip';
          chip.textContent = `${nb.emoji || '📓'} ${nb.title}`;
          chip.title = nb.title;
          control.classList.add('has-chip');
          input.placeholder = '';
        } else {
          chip.classList.add('hidden');
          control.classList.remove('has-chip');
          input.placeholder = '搜索或新建...';
        }
      }
    }

    function clearChildren(el) {
      while (el.firstChild) el.removeChild(el.firstChild);
    }

    function commitExisting(nb) {
      state.mode = 'existing';
      state.selectedNotebookId = nb.id;
      state.query = '';
      if (state.open) {
        closeDropdown();
      } else {
        syncControlDisplay();
      }
      onChange?.(getSelection());
    }

    function commitCreate(title) {
      state.mode = 'new';
      state.newNotebookTitle = String(title || '').trim() || state.defaultNewTitle || '新建笔记本';
      state.query = '';
      if (state.open) {
        closeDropdown();
      } else {
        syncControlDisplay();
      }
      onChange?.(getSelection());
    }

    function renderDropdown() {
      if (!state.open) return;
      clearChildren(listEl);
      clearChildren(footerEl);

      if (state.loading) {
        const empty = document.createElement('div');
        empty.className = 'nb-combo-empty';
        empty.textContent = '正在加载笔记本列表...';
        listEl.appendChild(empty);
        footerEl.classList.add('hidden');
        return;
      }

      const vm = computeComboboxViewModel({
        notebooks: state.notebooks,
        query: state.query,
        lastNotebookId: state.lastNotebookId,
        defaultNewTitle: state.defaultNewTitle,
      });

      if (vm.totalNavigable === 0) {
        state.activeIndex = -1;
      } else if (state.activeIndex < 0 || state.activeIndex >= vm.totalNavigable) {
        state.activeIndex = 0;
      }

      if (vm.items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'nb-combo-empty';
        empty.textContent =
          state.notebooks.length === 0
            ? '暂无已有笔记本，可直接选择下方新建'
            : '无匹配的已有笔记本';
        listEl.appendChild(empty);
      } else {
        vm.items.forEach((nb, idx) => {
          const opt = document.createElement('button');
          opt.type = 'button';
          opt.className = 'nb-combo-item';
          opt.setAttribute('role', 'option');
          const isSelected = state.mode === 'existing' && state.selectedNotebookId === nb.id;
          if (isSelected) opt.classList.add('is-selected');
          if (idx === state.activeIndex) opt.classList.add('is-active');

          const main = document.createElement('span');
          main.className = 'nb-combo-item-main';
          const emojiSpan = document.createElement('span');
          emojiSpan.className = 'nb-combo-emoji';
          emojiSpan.textContent = nb.emoji || '📓';
          const titleSpan = document.createElement('span');
          titleSpan.className = 'nb-combo-title';
          appendHighlightedText(titleSpan, nb.title, state.query);
          main.appendChild(emojiSpan);
          main.appendChild(titleSpan);

          const meta = document.createElement('span');
          meta.className = 'nb-combo-meta';
          if (nb.isLastUsed && !isSelected) {
            const pill = document.createElement('span');
            pill.className = 'nb-combo-pill';
            pill.textContent = '最近';
            meta.appendChild(pill);
          } else if (typeof nb.sourceCount === 'number') {
            meta.textContent = `${nb.sourceCount} 项`;
          }
          if (isSelected) {
            const check = document.createElement('span');
            check.className = 'nb-combo-check';
            check.appendChild(createSvg([['path', { d: 'M20 6 9 17l-5-5' }]], 12));
            meta.appendChild(check);
          }

          opt.appendChild(main);
          opt.appendChild(meta);
          opt.addEventListener('mousedown', (e) => {
            e.preventDefault();
            commitExisting(nb);
          });
          listEl.appendChild(opt);
        });
      }

      if (vm.createOption) {
        footerEl.classList.remove('hidden');
        const createBtn = document.createElement('button');
        createBtn.type = 'button';
        createBtn.className = 'nb-combo-create';
        const createIdx = vm.items.length;
        if (state.activeIndex === createIdx) createBtn.classList.add('is-active');
        const plus = document.createElement('span');
        plus.className = 'nb-combo-plus';
        plus.appendChild(createSvg([['path', { d: 'M12 5v14M5 12h14' }]], 13));
        const label = document.createElement('span');
        label.className = 'nb-combo-create-text';
        label.textContent = `新建「${vm.createOption.title}」`;
        createBtn.appendChild(plus);
        createBtn.appendChild(label);
        createBtn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          commitCreate(vm.createOption.title);
        });
        footerEl.appendChild(createBtn);
      } else {
        footerEl.classList.add('hidden');
      }

      listEl.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
    }

    function openDropdown() {
      if (state.open) return;
      state.open = true;
      state.query = '';
      state.activeIndex = 0;
      input.value = '';
      input.setAttribute('aria-expanded', 'true');
      control.classList.add('is-open');
      dropdown.classList.remove('hidden');
      syncControlDisplay();
      renderDropdown();
      onOpenChange?.(true);
    }

    function closeDropdown() {
      if (!state.open) return;
      state.open = false;
      state.query = '';
      input.setAttribute('aria-expanded', 'false');
      control.classList.remove('is-open');
      dropdown.classList.add('hidden');
      syncControlDisplay();
      onOpenChange?.(false);
    }

    control.addEventListener('mousedown', (e) => {
      if (e.target === toggleBtn) return;
      if (e.target !== input) {
        e.preventDefault();
        input.focus();
        openDropdown();
      }
    });
    input.addEventListener('focus', () => openDropdown());
    input.addEventListener('input', () => {
      if (!state.open) openDropdown();
      state.query = input.value;
      state.activeIndex = 0;
      syncNewButton();
      renderDropdown();
    });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        if (state.open) {
          e.preventDefault();
          e.stopPropagation();
          closeDropdown();
        }
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!state.open) {
          openDropdown();
          return;
        }
        const vm = computeComboboxViewModel({
          notebooks: state.notebooks,
          query: state.query,
          lastNotebookId: state.lastNotebookId,
          defaultNewTitle: state.defaultNewTitle,
        });
        if (vm.totalNavigable === 0) return;
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        state.activeIndex = (state.activeIndex + delta + vm.totalNavigable) % vm.totalNavigable;
        renderDropdown();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!state.open) {
          onSubmit?.();
          return;
        }
        const vm = computeComboboxViewModel({
          notebooks: state.notebooks,
          query: state.query,
          lastNotebookId: state.lastNotebookId,
          defaultNewTitle: state.defaultNewTitle,
        });
        let committed = false;
        if (state.activeIndex >= 0 && state.activeIndex < vm.items.length) {
          commitExisting(vm.items[state.activeIndex]);
          committed = true;
        } else if (vm.createOption && state.activeIndex === vm.items.length) {
          commitCreate(vm.createOption.title);
          committed = true;
        }
        if (committed && (e.ctrlKey || e.metaKey)) {
          onSubmit?.();
        }
      }
    });
    input.addEventListener('blur', () => {
      closeDropdown();
    });
    toggleBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (state.open) {
        closeDropdown();
      } else {
        input.focus();
        openDropdown();
      }
    });
    newBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
    });
    newBtn.addEventListener('click', () => {
      const next = resolveQuickCreateAction({
        mode: state.mode,
        open: state.open,
        query: state.query,
        notebooks: state.notebooks,
        selectedNotebookId: state.selectedNotebookId,
        lastNotebookId: state.lastNotebookId,
        defaultNewTitle: state.defaultNewTitle,
        newNotebookTitle: state.newNotebookTitle,
      });
      if (next.action === 'existing') {
        commitExisting(next.notebook);
      } else {
        commitCreate(next.title);
      }
    });

    syncControlDisplay();

    return {
      el: root,
      getSelection,
      closeDropdown,
      setNotebooks(notebooks, { lastNotebookId, loading } = {}) {
        if (Array.isArray(notebooks)) state.notebooks = notebooks;
        if (typeof lastNotebookId === 'string') state.lastNotebookId = lastNotebookId;
        if (typeof loading === 'boolean') state.loading = loading;
        if (state.mode === 'existing') {
          const hasCurrent = state.notebooks.some((n) => n.id === state.selectedNotebookId);
          if (!hasCurrent) {
            const hasLast =
              state.lastNotebookId && state.notebooks.some((n) => n.id === state.lastNotebookId);
            state.selectedNotebookId = hasLast ? state.lastNotebookId : state.notebooks[0]?.id || '';
          }
        }
        syncControlDisplay();
        renderDropdown();
      },
      setDefaultNewTitle(title) {
        const clean = String(title || '').trim();
        state.defaultNewTitle = clean;
        if (state.mode === 'new' && !state.newNotebookTitle) {
          state.newNotebookTitle = clean;
        }
        syncControlDisplay();
        renderDropdown();
      },
      setSelection({ mode, notebookId, newNotebookTitle } = {}) {
        if (mode === 'new' || mode === 'existing') state.mode = mode;
        if (typeof notebookId === 'string') state.selectedNotebookId = notebookId;
        if (typeof newNotebookTitle === 'string') state.newNotebookTitle = newNotebookTitle.trim();
        syncControlDisplay();
        renderDropdown();
      },
    };
  }

  globalThis.__GNC_NOTEBOOK_COMBOBOX__ = {
    computeComboboxViewModel,
    resolveQuickCreateAction,
    createNotebookCombobox,
  };
})();

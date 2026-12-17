/* Standalone ("popout") TikZ editor window.
 *
 * Served same-origin from the plugin's editor build; uses the same Host API as
 * the DSH panel plus the editor's built-in automation API for setSource /
 * getSource. The source is an editor-only projection; Save splices only the
 * tikzpicture body into the original .tex, Build runs the project's figure
 * build script and shows the real SVG/PNG.
 */
(() => {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const safePath = (value, fallback) => (
    typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') ? value : fallback
  );

  const state = {
    root: params.get('root') || '',
    path: params.get('path') || '',
    editorBase: safePath(params.get('editor'), '/editor/web/'),
    apiBase: safePath(params.get('api'), '/x-tikz-editor/api').replace(/\/+$/, ''),
    files: [],
    editorApi: null,
    baseline: '',
    mtimeMs: null,
    dirty: false,
    busy: false,
    ready: false,
    canvasOnly: false,
    previewOpen: false,
    statusTimer: 0,
    // Stencil palette state.
    stencils: null,
    stencilFilter: '',
    stencilLoading: false,
    stencilError: '',
    stencilAnchor: null,
    stencilAutoAnchors: [],
    paletteCollapsed: false,
  };

  const $ = id => document.getElementById(id);
  const els = {
    editor: $('editor'),
    fileSelect: $('fileSelect'),
    dirty: $('dirty'),
    status: $('status'),
    layoutBtn: $('layoutBtn'),
    saveBtn: $('saveBtn'),
    buildBtn: $('buildBtn'),
    preview: $('preview'),
    previewTitle: $('previewTitle'),
    previewImg: $('previewImg'),
    previewLog: $('previewLog'),
    previewOpen: $('previewOpen'),
    previewClose: $('previewClose'),
    // Palette.
    paletteBtn: $('paletteBtn'),
    palCount: $('palCount'),
    palRefresh: $('palRefresh'),
    palHide: $('palHide'),
    palSearch: $('palSearch'),
    palList: $('palList'),
    palSelBtn: $('palSelBtn'),
    palAdd: $('palAdd'),
    palForm: $('palForm'),
    stName: $('stName'),
    stCategory: $('stCategory'),
    stNewCatRow: $('stNewCatRow'),
    stNewCat: $('stNewCat'),
    stDesc: $('stDesc'),
    stTikz: $('stTikz'),
    stAutoAnchors: $('stAutoAnchors'),
    stFillSel: $('stFillSel'),
    stClear: $('stClear'),
    stAnchorNote: $('stAnchorNote'),
    stFormMsg: $('stFormMsg'),
    stSubmit: $('stSubmit'),
  };

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const PALETTE_KEY = 'tikz-popout-palette-collapsed';

  /* ── status / API ─────────────────────────────────────────────────────── */

  function setStatus(text, tone = '') {
    window.clearTimeout(state.statusTimer);
    if (!text) {
      els.status.hidden = true;
      els.status.textContent = '';
      els.status.className = '';
      return;
    }
    els.status.hidden = false;
    els.status.textContent = text;
    els.status.className = tone;
    if (tone === 'ok' || tone === '') {
      state.statusTimer = window.setTimeout(() => {
        if (els.status.textContent === text) setStatus('');
      }, 9000);
    }
  }

  function explain(failure) {
    if (failure && failure.status === 401) return '登录已失效；请回到 DSH 面板重新打开独立窗口。';
    if (failure && failure.status === 403) return '没有访问权限（可能是不允许的工作区或文件）。';
    if (failure && failure.status === 409) return '文件已被其他程序修改，请重新加载后再试。';
    return failure && failure.message ? failure.message : String(failure);
  }

  async function host(path, init) {
    const headers = {
      accept: 'application/json',
      ...(init && init.body ? { 'content-type': 'application/json' } : {}),
    };
    let response;
    try {
      response = await fetch(state.apiBase + path, {
        credentials: 'same-origin',
        ...init,
        headers: { ...headers, ...(init && init.headers ? init.headers : {}) },
      });
    } catch (failure) {
      throw new Error('Host API unreachable: ' + (failure && failure.message ? failure.message : failure));
    }
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok || data === null || data.ok !== true) {
      const error = new Error((data && data.message) || ('Request failed (HTTP ' + response.status + ')'));
      error.status = response.status;
      error.code = data && data.code;
      throw error;
    }
    return data;
  }

  /* ── editor bridge ────────────────────────────────────────────────────── */

  function waitForEditorApi(timeoutMs = 20000) {
    return new Promise((resolve, reject) => {
      const started = performance.now();
      const tick = () => {
        let win = null;
        try {
          win = els.editor.contentWindow;
        } catch {
          win = null;
        }
        try {
          const candidate = win && win.__TIKZ_EDITOR_APP_TEST_API__;
          if (
            candidate &&
            typeof candidate.setSource === 'function' &&
            typeof candidate.getSource === 'function'
          ) {
            resolve(candidate);
            return;
          }
        } catch {
          // The iframe is still navigating; retry.
        }
        if (performance.now() - started > timeoutMs) {
          reject(new Error('编辑器加载超时；请刷新本窗口，或从 DSH 面板重新打开。'));
          return;
        }
        window.setTimeout(tick, 150);
      };
      tick();
    });
  }

  function isDirty() {
    if (state.editorApi === null) return state.dirty;
    try {
      return state.editorApi.getSource() !== state.baseline;
    } catch {
      return state.dirty;
    }
  }

  function updateDirty() {
    const dirty = state.editorApi !== null && isDirty();
    state.dirty = dirty;
    els.dirty.hidden = !dirty;
  }

  function updateControls() {
    const canEdit = state.ready && state.editorApi !== null;
    els.saveBtn.disabled = !canEdit || state.busy;
    els.buildBtn.disabled = !canEdit || state.busy;
    els.fileSelect.disabled = !canEdit || state.busy || state.files.length === 0;
    const hasLayouts = !!(state.editorApi && typeof state.editorApi.setWorkspaceLayout === 'function');
    els.layoutBtn.disabled = !canEdit || state.busy || !hasLayouts;
    els.layoutBtn.hidden = state.ready && !hasLayouts;
    els.buildBtn.textContent = state.busy ? '处理中…' : '构建 / 真实预览';
    els.palSelBtn.disabled = !canEdit || state.busy;
    updateLayoutLabel();
    // Palette insert buttons follow the editor/busy state; cheap to re-render.
    renderStencils();
  }

  function updateLayoutLabel() {
    if (!state.editorApi || typeof state.editorApi.setWorkspaceLayout !== 'function') {
      els.layoutBtn.textContent = '专注画布';
      return;
    }
    els.layoutBtn.textContent = state.canvasOnly ? '默认布局' : '专注画布';
    els.layoutBtn.title = state.canvasOnly
      ? '切换到默认布局（显示源码面板与检查器）'
      : '切换到专注画布（隐藏源码面板与检查器）';
  }

  function fitCanvas() {
    try {
      if (state.editorApi && typeof state.editorApi.runCommand === 'function') {
        state.editorApi.runCommand('view.fit-to-content');
      }
    } catch {
      // Fitting is a convenience; never fail the page for it.
    }
  }

  function applyCanvasOnly() {
    if (!state.editorApi || typeof state.editorApi.setWorkspaceLayout !== 'function') {
      state.canvasOnly = false;
      return false;
    }
    try {
      state.editorApi.setWorkspaceLayout('canvasOnly');
      state.canvasOnly = true;
      window.setTimeout(fitCanvas, 450);
      return true;
    } catch {
      state.canvasOnly = false;
      return false;
    }
  }

  function toggleLayout() {
    if (!state.editorApi || typeof state.editorApi.setWorkspaceLayout !== 'function') return;
    const next = !state.canvasOnly;
    try {
      state.editorApi.setWorkspaceLayout(next ? 'canvasOnly' : 'default');
      state.canvasOnly = next;
      updateLayoutLabel();
      window.setTimeout(fitCanvas, 350);
    } catch (failure) {
      setStatus('切换布局失败：' + explain(failure), 'error');
    }
  }

  function installEditorShortcuts() {
    try {
      const win = els.editor.contentWindow;
      if (!win) return;
      if (win.__tikzPopoutKeysInstalledV1 === true) return;
      win.__tikzPopoutKeysInstalledV1 = true;
      const onKeyDown = event => {
        if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 's' || event.key === 'S')) {
          event.preventDefault();
          event.stopImmediatePropagation();
          void saveFromShortcut();
          return;
        }
        if (event.key === 'Escape' && state.previewOpen) {
          event.preventDefault();
          closePreview();
        }
      };
      win.addEventListener('keydown', onKeyDown, true);
      if (win.document) win.document.addEventListener('keydown', onKeyDown, true);
    } catch {
      // Keyboard interception is best-effort; the toolbar buttons always work.
    }
  }

  /* ── stencil palette ─────────────────────────────────────────────────── */

  /** Read the persisted palette collapse flag without letting storage failures throw. */
  function readPaletteCollapsed() {
    try {
      return window.localStorage.getItem(PALETTE_KEY) === '1';
    } catch {
      return false;
    }
  }

  /** Collapse or expand the left palette; persisted for the next popout window. */
  function setPaletteCollapsed(collapsed, persist = true) {
    state.paletteCollapsed = collapsed === true;
    document.body.classList.toggle('palette-collapsed', state.paletteCollapsed);
    els.paletteBtn.textContent = state.paletteCollapsed ? '图元库 ▶' : '图元库 ◀';
    els.paletteBtn.title = state.paletteCollapsed ? '展开图元库侧栏' : '收起图元库侧栏';
    els.paletteBtn.setAttribute('aria-expanded', state.paletteCollapsed ? 'false' : 'true');
    if (persist) {
      try {
        window.localStorage.setItem(PALETTE_KEY, state.paletteCollapsed ? '1' : '0');
      } catch {
        // Private-mode storage failures are harmless for a layout preference.
      }
    }
  }

  /** Category metadata of the last catalog response, with the default custom bucket always present. */
  function catalogCategories() {
    const data = state.stencils;
    const out = [];
    const seen = new Set();
    if (data && Array.isArray(data.categories)) {
      for (const category of data.categories) {
        if (!category || typeof category.id !== 'string' || seen.has(category.id)) continue;
        seen.add(category.id);
        out.push({ id: category.id, label: typeof category.label === 'string' && category.label !== '' ? category.label : category.id });
      }
    }
    if (!seen.has('custom')) out.push({ id: 'custom', label: '自定义图元' });
    return out;
  }

  /** Render the category <select> of the add-stencil form, keeping a valid selection. */
  function renderCategoryOptions() {
    const previous = els.stCategory.value;
    els.stCategory.textContent = '';
    for (const category of catalogCategories()) {
      const option = document.createElement('option');
      option.value = category.id;
      option.textContent = category.id === 'custom' ? `${category.label}（默认）` : category.label;
      els.stCategory.appendChild(option);
    }
    const create = document.createElement('option');
    create.value = '__new__';
    create.textContent = '＋ 新建分类…';
    els.stCategory.appendChild(create);
    const values = Array.from(els.stCategory.options).map(option => option.value);
    if (previous && values.includes(previous)) els.stCategory.value = previous;
    else if (values.includes('custom')) els.stCategory.value = 'custom';
    else if (values.length > 0) els.stCategory.value = values[0];
    els.stNewCatRow.hidden = els.stCategory.value !== '__new__';
  }

  /** Show or hide the "anchor from selection" hint under the form. */
  function updateAnchorNote() {
    const anchor = state.stencilAnchor;
    const auto = state.stencilAutoAnchors;
    if (anchor === null) {
      els.stAnchorNote.hidden = true;
      els.stAnchorNote.textContent = '';
      return;
    }
    els.stAnchorNote.hidden = false;
    els.stAnchorNote.textContent = auto.length > 0
      ? `锚点：已记录当前选区中心（插入时该点落在视图中心）。已自动追加四向连接点：${auto.join(' / ')}（可在代码中删改）。`
      : '锚点：已记录当前选区中心（插入时该点落在视图中心）。如果代码不再以该点为中心，清空重填即可重置为原点。';
  }

  /**
   * Append four edge connection-point nodes (N/E/S/W) around a selection's
   * world bounds.  The coordinates are written in explicit pt so they stay
   * aligned with the geometry when the stencil is inserted (the outer scope
   * shift moves both by the same world offset) and when the group is dragged.
   * Names are `sel-north` … `sel-west`; if the snippet already uses `sel-*`,
   * a numbered prefix (`sel2-*`, …) is chosen.
   * @param {string} text - selection TikZ source.
   * @param {{minX:number,minY:number,maxX:number,maxY:number}|null} bounds - world bounds in pt.
   * @returns {{text: string, names: string[]}} selection text plus anchor lines, and the anchor names.
   */
  function appendAutoAnchors(text, bounds) {
    if (!bounds || !Number.isFinite(bounds.minX) || !Number.isFinite(bounds.minY)
      || !Number.isFinite(bounds.maxX) || !Number.isFinite(bounds.maxY)) {
      return { text, names: [] };
    }
    const width = bounds.maxX - bounds.minX;
    const height = bounds.maxY - bounds.minY;
    if (width < 0.5 && height < 0.5) return { text, names: [] };
    let prefix = 'sel';
    for (let n = 2; n < 50 && text.includes(`(${prefix}-north)`); n += 1) prefix = `sel${n}`;
    const round = value => {
      const rounded = Math.round(value * 100) / 100;
      return Object.is(rounded, -0) ? '0' : String(rounded);
    };
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    const points = [
      ['north', cx, bounds.maxY],
      ['east', bounds.maxX, cy],
      ['south', cx, bounds.minY],
      ['west', bounds.minX, cy],
    ];
    const names = points.map(([side]) => `${prefix}-${side}`);
    const lines = points.map(([side, x, y]) =>
      `\\node[coordinate, inner sep=0pt] (${prefix}-${side}) at (${round(x)}pt, ${round(y)}pt) {};`);
    return { text: `${text.replace(/\s+$/u, '')}\n${lines.join('\n')}`, names };
  }

  /** Show one message inside the add-stencil form (empty string hides it). */
  function setFormMsg(text, tone = '') {
    els.stFormMsg.hidden = text === '';
    els.stFormMsg.textContent = text;
    els.stFormMsg.className = 'pal-msg' + (tone === 'ok' ? ' ok' : '');
  }

  /** Clear the add-stencil form (keeps the category selection). */
  function clearStencilForm() {
    els.stName.value = '';
    els.stDesc.value = '';
    els.stTikz.value = '';
    state.stencilAnchor = null;
    state.stencilAutoAnchors = [];
    updateAnchorNote();
    setFormMsg('');
  }

  /** Read the catalog (built-ins + workspace JSON5) from the Host. */
  async function loadCatalog(announce = false) {
    if (state.root === '') return;
    state.stencilLoading = true;
    els.palRefresh.disabled = true;
    renderStencils();
    try {
      const data = await host('/stencils?root=' + encodeURIComponent(state.root));
      state.stencils = data;
      state.stencilError = '';
      if (announce) {
        const userCount = Array.isArray(data.stencils) ? data.stencils.filter(item => item && item.source === 'user').length : 0;
        const warn = Array.isArray(data.warnings) && data.warnings.length > 0 ? `，但有 ${data.warnings.length} 条提示` : '';
        setStatus(`图元库已刷新：内置 ${(data.stencils || []).length - userCount} 个 + 自定义 ${userCount} 个${warn}。`, warn ? 'warn' : 'ok');
      }
    } catch (failure) {
      state.stencilError = explain(failure);
    } finally {
      state.stencilLoading = false;
      els.palRefresh.disabled = false;
      renderStencils();
      renderCategoryOptions();
    }
  }

  /** Build one palette row: insert button (with glyph/name/description) + delete for user entries. */
  function stencilRow(stencil, categoryGlyph) {
    const row = document.createElement('div');
    row.className = 'pal-item';
    row.setAttribute('role', 'listitem');
    row.dataset.stencilId = String(stencil.id);

    const insert = document.createElement('button');
    insert.type = 'button';
    insert.className = 'pal-insert';
    insert.disabled = !state.ready || state.editorApi === null || state.busy;
    insert.title = insert.disabled
      ? '编辑器尚未就绪或正在处理其他操作，请稍候'
      : `插入「${stencil.name}」到当前视图中心并选中（可拖动）`;
    insert.addEventListener('click', () => { void insertStencil(stencil); });

    const glyph = document.createElement('span');
    glyph.className = 'pal-glyph';
    glyph.textContent = (typeof stencil.glyph === 'string' && stencil.glyph !== '')
      ? stencil.glyph
      : (categoryGlyph || '◆');
    insert.appendChild(glyph);

    const text = document.createElement('span');
    text.className = 'pal-text';
    const name = document.createElement('span');
    name.className = 'pal-name';
    name.appendChild(document.createTextNode(stencil.name));
    if (stencil.source === 'user') {
      const badge = document.createElement('span');
      badge.className = 'pal-badge';
      badge.textContent = '自定义';
      name.appendChild(badge);
    }
    text.appendChild(name);
    if (typeof stencil.description === 'string' && stencil.description !== '') {
      const desc = document.createElement('span');
      desc.className = 'pal-desc';
      desc.textContent = stencil.description;
      text.appendChild(desc);
    }
    insert.appendChild(text);
    row.appendChild(insert);

    if (stencil.removable === true || stencil.source === 'user') {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'pal-del';
      remove.title = `从工作区图元库删除「${stencil.name}」`;
      remove.setAttribute('aria-label', `删除自定义图元 ${stencil.name}`);
      remove.textContent = '×';
      remove.addEventListener('click', event => {
        event.stopPropagation();
        void deleteStencil(stencil);
      });
      row.appendChild(remove);
    }
    return row;
  }

  /** Render grouped, searchable stencil rows. */
  function renderStencils() {
    const list = els.palList;
    list.textContent = '';
    const data = state.stencils;

    if (state.stencilError !== '' && data === null) {
      const error = document.createElement('div');
      error.className = 'pal-empty pal-error';
      error.textContent = '图元库读取失败：' + state.stencilError + '。可点 ↻ 重试；不影响保存/构建。';
      list.appendChild(error);
      els.palCount.textContent = '';
      return;
    }
    if (data === null) {
      const loading = document.createElement('div');
      loading.className = 'pal-empty';
      loading.textContent = state.stencilLoading ? '正在读取图元库…' : '图元库尚未加载，点 ↻ 重试。';
      list.appendChild(loading);
      els.palCount.textContent = '';
      return;
    }

    if (Array.isArray(data.warnings) && data.warnings.length > 0) {
      const warning = document.createElement('div');
      warning.className = 'pal-empty pal-error';
      warning.textContent = '图元库提示：' + data.warnings.join('；');
      list.appendChild(warning);
    }

    const all = Array.isArray(data.stencils) ? data.stencils.filter(item => item && typeof item.id === 'string') : [];
    const query = state.stencilFilter.trim().toLowerCase();
    const categories = catalogCategories();
    const labelById = new Map(categories.map(category => [category.id, category.label]));
    const glyphById = new Map(categories.map(category => [category.id, category.glyph || '◆']));
    const matches = query === ''
      ? all
      : all.filter(stencil => {
        const haystack = [stencil.name, stencil.description, stencil.id, stencil.category, labelById.get(stencil.category) || '']
          .filter(part => typeof part === 'string')
          .join(' ')
          .toLowerCase();
        return haystack.includes(query);
      });

    els.palCount.textContent = query === '' ? String(all.length) : `${matches.length}/${all.length}`;

    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'pal-empty';
      empty.textContent = query === ''
        ? '图元库为空。展开下方“添加自定义图元”来添加第一个图元。'
        : `没有匹配「${state.stencilFilter.trim()}」的图元。`;
      list.appendChild(empty);
      return;
    }

    const order = categories.map(category => category.id);
    for (const stencil of matches) {
      if (typeof stencil.category === 'string' && stencil.category !== '' && !order.includes(stencil.category)) {
        order.push(stencil.category);
        if (!labelById.has(stencil.category)) labelById.set(stencil.category, stencil.category);
      }
    }
    for (const categoryId of order) {
      const items = matches.filter(stencil => stencil.category === categoryId);
      if (items.length === 0) continue;
      const heading = document.createElement('div');
      heading.className = 'pal-cat';
      const label = document.createElement('span');
      label.textContent = labelById.get(categoryId) || categoryId || '未分类';
      const count = document.createElement('span');
      count.className = 'pal-cat-count';
      count.textContent = String(items.length);
      heading.appendChild(label);
      heading.appendChild(count);
      list.appendChild(heading);
      for (const stencil of items) list.appendChild(stencilRow(stencil, glyphById.get(categoryId) || '◆'));
    }
  }

  /**
   * Insert one stencil at the centre of the current canvas view and select it.
   * The editor's test API wraps the snippet in a draggable `scope` group and
   * shifts it so the stencil's anchor lands on the view centre. An older build
   * without `insertSnippetsAtViewCenter` falls back to appending at the end of
   * the figure (visible after zoom-to-fit).
   */
  async function insertStencil(stencil) {
    if (!state.ready || state.editorApi === null || state.busy) {
      setStatus('编辑器尚未就绪或正在处理其他操作，请稍候再插入。', 'warn');
      return;
    }
    const api = state.editorApi;
    if (typeof api.insertSnippetsAtViewCenter !== 'function') {
      appendStencilFallback(stencil);
      return;
    }
    let result = null;
    try {
      result = api.insertSnippetsAtViewCenter([stencil.tikz], {
        anchor: stencil.anchor && typeof stencil.anchor === 'object' ? stencil.anchor : { x: 0, y: 0 },
        group: true,
      });
    } catch (failure) {
      setStatus('插入失败：' + explain(failure), 'error');
      return;
    }
    if (!result || result.ok !== true) {
      setStatus('插入失败：' + ((result && result.reason) || '编辑器没有返回结果'), 'error');
      return;
    }
    updateDirty();
    setStatus(
      `已插入「${stencil.name}」到当前视图中心并选中：可直接拖动或方向键微调；` +
      '单击组内子图元可单独编辑（或在默认布局的 Edit 菜单 Ungroup 取消编组）。',
      'ok'
    );
  }

  /** Fallback for an editor build without the view-centre insertion helper. */
  function appendStencilFallback(stencil) {
    try {
      const source = state.editorApi.getSource();
      const close = source.lastIndexOf('\\end{tikzpicture}');
      if (close < 0) throw new Error('源码中没有 tikzpicture 环境');
      const block = '\\begin{scope}\n' + String(stencil.tikz || '').trim() + '\n\\end{scope}\n';
      state.editorApi.setSource(source.slice(0, close) + block + source.slice(close));
      updateDirty();
      setStatus(`当前编辑器构建不支持“视图中心插入”，已把「${stencil.name}」追加到图末尾（原点附近）；请点“专注画布/默认布局”或缩小画布查找。`, 'warn');
    } catch (failure) {
      setStatus('插入失败：' + explain(failure), 'error');
    }
  }

  /** Delete one user stencil after confirmation; built-ins are never removable. */
  async function deleteStencil(stencil) {
    if (stencil.source !== 'user' && stencil.removable !== true) return;
    if (!window.confirm(`从工作区图元库删除「${stencil.name}」？\n只删除 stencils.json5 里的这条自定义图元，不影响图件源码。`)) return;
    try {
      const data = await host('/stencils/delete', {
        method: 'POST',
        body: JSON.stringify({ root: state.root, id: stencil.id }),
      });
      state.stencils = data;
      state.stencilError = '';
      renderStencils();
      renderCategoryOptions();
      setStatus(`已删除自定义图元「${stencil.name}」。`, 'ok');
    } catch (failure) {
      setStatus('删除失败：' + explain(failure), 'error');
    }
  }

  /**
   * Fill the add-stencil form from the editor's current selection.
   * Called both by the prominent palette action ("＋ 将选中内容存为图元") and
   * by the form's own "从当前选区填入" button.  Records the selection centre
   * as the stencil anchor and, when the auto-anchor checkbox is ticked,
   * appends four edge connection points (sel-north/-east/-south/-west).
   * @param {{suggestName?: boolean, openForm?: boolean}} [options] - UI hints.
   */
  function fillStencilFromSelection(options = {}) {
    const fromProminent = options.openForm === true;
    if (fromProminent) els.palAdd.open = true;
    if (!state.ready || state.editorApi === null) {
      const message = '编辑器尚未就绪，请稍候再试。';
      setFormMsg(message);
      if (fromProminent) setStatus(message, 'warn');
      return;
    }
    const api = state.editorApi;
    if (typeof api.getSelectedSourceInfo !== 'function') {
      const message = '当前编辑器构建不支持读取选区源码；请手动粘贴 TikZ 代码。';
      setFormMsg(message);
      if (fromProminent) setStatus(message, 'warn');
      return;
    }
    let info = null;
    try {
      info = api.getSelectedSourceInfo();
    } catch (failure) {
      const message = '读取选区失败：' + explain(failure);
      setFormMsg(message);
      if (fromProminent) setStatus(message, 'error');
      return;
    }
    if (!info || typeof info.text !== 'string' || info.text.trim() === '') {
      const message = '没有选中内容：请先在画布上点选/框选要保存的图元（组可整组选中），再点此按钮。';
      setFormMsg(message);
      if (fromProminent) setStatus(message, 'warn');
      return;
    }
    const wantAuto = !els.stAutoAnchors || els.stAutoAnchors.checked !== false;
    const withAnchors = wantAuto ? appendAutoAnchors(info.text.trim(), info.bounds ?? null) : { text: info.text.trim(), names: [] };
    els.stTikz.value = withAnchors.text;
    state.stencilAnchor = info.center && Number.isFinite(info.center.x) && Number.isFinite(info.center.y)
      ? { x: info.center.x, y: info.center.y }
      : null;
    state.stencilAutoAnchors = withAnchors.names;
    updateAnchorNote();
    const anchorText = withAnchors.names.length > 0 ? `，并追加连接点 ${withAnchors.names.join(' / ')}` : '';
    setFormMsg(`已填入当前选中的 ${info.count} 条语句${anchorText}；补全名称后点「保存到图元库」。`, 'ok');
    if (els.stName.value.trim() === '' && options.suggestName !== false) {
      els.stName.value = '我的选区图元';
    }
    if (els.stName.value === '我的选区图元') {
      els.stName.focus();
      try { els.stName.select(); } catch { /* selection is a convenience only */ }
    } else if (els.stName.value.trim() === '') {
      els.stName.focus();
    }
    if (fromProminent) {
      try { els.palAdd.scrollIntoView({ block: 'nearest' }); } catch { /* layout hint only */ }
      setStatus(`已把当前选区填入「添加自定义图元」表单${anchorText}；确认名称后点「保存到图元库」。`, 'ok');
    }
  }

  /** Submit the add-stencil form to the Host (persists into the workspace JSON5 catalog). */
  async function submitStencilForm(event) {
    event.preventDefault();
    setFormMsg('');
    const name = els.stName.value.trim();
    const tikz = els.stTikz.value.trim();
    if (name === '') {
      setFormMsg('请填写图元名称。');
      els.stName.focus();
      return;
    }
    if (tikz === '') {
      setFormMsg('请填写 TikZ 代码（图内显式语句）。');
      els.stTikz.focus();
      return;
    }
    const selectedCategory = els.stCategory.value;
    let category = selectedCategory;
    let categoryLabel = '';
    if (selectedCategory === '__new__') {
      const label = els.stNewCat.value.trim();
      if (label === '') {
        setFormMsg('请填写新分类名称，或改选已有分类。');
        els.stNewCat.focus();
        return;
      }
      const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
      category = `my-${slug || Date.now().toString(36)}`;
      categoryLabel = label;
    }
    const payload = {
      root: state.root,
      name,
      category,
      tikz,
      ...(els.stDesc.value.trim() === '' ? {} : { description: els.stDesc.value.trim() }),
      ...(categoryLabel === '' ? {} : { categoryLabel }),
      ...(state.stencilAnchor === null ? {} : { anchor: state.stencilAnchor }),
    };
    els.stSubmit.disabled = true;
    els.stSubmit.textContent = '保存中…';
    try {
      const data = await host('/stencils', { method: 'POST', body: JSON.stringify(payload) });
      state.stencils = data;
      state.stencilError = '';
      renderStencils();
      clearStencilForm();
      renderCategoryOptions();
      els.palAdd.open = false;
      const added = data.added && typeof data.added.id === 'string' ? data.added.id : '';
      setStatus(`已把「${name}」保存到图元库${added ? `（id: ${added}）` : ''}，并写入工作区 ${data.catalogPath || 'stencils.json5'}。点击即可插入。`, 'ok');
    } catch (failure) {
      setFormMsg('保存失败：' + explain(failure));
    } finally {
      els.stSubmit.disabled = false;
      els.stSubmit.textContent = '保存到图元库';
    }
  }

  /* ── files ────────────────────────────────────────────────────────────── */

  function renderFiles() {
    const select = els.fileSelect;
    select.textContent = '';
    const seen = new Set();
    for (const file of state.files) {
      if (!file || typeof file.path !== 'string' || seen.has(file.path)) continue;
      seen.add(file.path);
      const option = document.createElement('option');
      option.value = file.path;
      option.textContent = file.path;
      option.title = file.path;
      select.appendChild(option);
    }
    if (state.path !== '' && !seen.has(state.path)) {
      const option = document.createElement('option');
      option.value = state.path;
      option.textContent = state.path;
      select.appendChild(option);
    }
    select.value = state.path;
  }

  async function loadFigure(path) {
    setStatus('正在加载 ' + path + ' …');
    const data = await host(
      '/visual?root=' + encodeURIComponent(state.root) + '&path=' + encodeURIComponent(path)
    );
    state.editorApi.setSource(data.source);
    await sleep(300);
    let held = data.source;
    try {
      const current = state.editorApi.getSource();
      if (typeof current === 'string') held = current;
    } catch {
      held = data.source;
    }
    state.path = path;
    state.baseline = held;
    state.mtimeMs = typeof data.originalMtimeMs === 'number' ? data.originalMtimeMs : data.mtimeMs;
    state.dirty = false;
    const url = new URL(window.location.href);
    url.searchParams.set('root', state.root);
    url.searchParams.set('path', state.path);
    url.searchParams.set('editor', state.editorBase);
    url.searchParams.set('api', state.apiBase);
    window.history.replaceState(null, '', url);
    document.title = 'TikZ 图编辑器 — ' + path.split('/').pop();
    renderFiles();
    updateDirty();
    updateControls();
    window.setTimeout(fitCanvas, 500);
  }

  async function changeFile(nextPath) {
    if (nextPath === state.path) return;
    if (state.busy) {
      renderFiles();
      return;
    }
    if (isDirty() && !window.confirm('当前图件有未保存修改，切换将丢弃它们。继续吗？')) {
      renderFiles();
      return;
    }
    state.dirty = false;
    updateDirty();
    try {
      await loadFigure(nextPath);
      setStatus('');
    } catch (failure) {
      renderFiles();
      setStatus('打开失败：' + explain(failure), 'error');
    }
  }

  /* ── save / build / preview ───────────────────────────────────────────── */

  async function saveCore() {
    const content = state.editorApi.getSource();
    const payload = {
      root: state.root,
      path: state.path,
      source: content,
      expectedMtimeMs: state.mtimeMs === null ? undefined : state.mtimeMs,
    };
    let data;
    try {
      data = await host('/visual/save', { method: 'POST', body: JSON.stringify(payload) });
    } catch (failure) {
      if (
        failure &&
        failure.status === 409 &&
        window.confirm('文件在打开后已被其他程序修改。仍要覆盖吗？')
      ) {
        data = await host('/visual/save', {
          method: 'POST',
          body: JSON.stringify({ root: state.root, path: state.path, source: content }),
        });
      } else {
        throw failure;
      }
    }
    state.baseline = content;
    state.mtimeMs = data.mtimeMs;
    state.dirty = false;
    const item = state.files.find(file => file.path === state.path);
    if (item) {
      item.mtimeMs = data.mtimeMs;
      item.bytes = data.bytes;
    }
    updateDirty();
    return true;
  }

  async function saveFromShortcut() {
    if (!state.ready || state.busy || state.editorApi === null) return;
    state.busy = true;
    updateControls();
    try {
      await saveCore();
      setStatus('已保存到原 .tex（只写回 tikzpicture 主体）。', 'ok');
    } catch (failure) {
      setStatus('保存失败：' + explain(failure), 'error');
    } finally {
      state.busy = false;
      updateControls();
    }
  }

  async function onSaveClick() {
    await saveFromShortcut();
  }

  function showPreview(options) {
    state.previewOpen = true;
    els.previewTitle.textContent = options.title;
    els.previewOpen.hidden = !options.openUrl;
    if (options.openUrl) els.previewOpen.href = options.openUrl;
    else els.previewOpen.removeAttribute('href');
    if (options.imageUrl) {
      els.previewImg.hidden = false;
      els.previewImg.src = options.imageUrl;
      els.previewLog.hidden = true;
      els.previewLog.textContent = '';
    } else {
      els.previewImg.hidden = true;
      els.previewImg.removeAttribute('src');
      els.previewLog.hidden = false;
      els.previewLog.textContent = options.log || '构建没有产生可显示的预览；请查看上方状态或构建日志。';
    }
    els.preview.hidden = false;
    try {
      els.previewClose.focus();
    } catch {
      // ignore
    }
  }

  function closePreview() {
    state.previewOpen = false;
    els.preview.hidden = true;
    els.previewImg.hidden = true;
    els.previewImg.removeAttribute('src');
    els.previewLog.hidden = true;
    els.previewLog.textContent = '';
  }

  async function onBuildClick() {
    if (!state.ready || state.busy || state.editorApi === null) return;
    state.busy = true;
    updateControls();
    setStatus('正在保存并构建真实图件…');
    try {
      if (isDirty()) {
        const saved = await saveCore();
        if (!saved) throw new Error('保存未完成');
      }
      const data = await host('/build', {
        method: 'POST',
        body: JSON.stringify({ root: state.root, path: state.path }),
      });
      const build = data.build || {};
      const ok = build.exitCode === 0 && build.timedOut !== true;
      const log = [build.stdout, build.stderr].filter(part => typeof part === 'string' && part.trim() !== '').join('\n');
      const outputs = data.outputs || {};
      const chosen = outputs.svg && outputs.svg.exists
        ? outputs.svg
        : (outputs.png && outputs.png.exists ? outputs.png : null);
      const imageUrl = chosen
        ? state.apiBase + '/raw?root=' + encodeURIComponent(state.root) +
          '&path=' + encodeURIComponent(chosen.path) +
          '&t=' + encodeURIComponent(String(chosen.mtimeMs || Date.now()))
        : '';
      const duration = typeof build.durationMs === 'number' ? '（' + build.durationMs + ' ms）' : '';
      if (ok) {
        setStatus('构建成功' + duration + '。真实预览已打开；点击「关闭」继续编辑。', 'ok');
        showPreview({
          title: '真实预览 — ' + state.path.split('/').pop(),
          openUrl: imageUrl,
          imageUrl,
          log,
        });
      } else {
        const why = build.timedOut === true ? '构建超时' : '构建失败';
        setStatus(why + (typeof build.exitCode === 'number' ? '（exit ' + build.exitCode + '）' : '') + '。', 'error');
        showPreview({
          title: why + ' — ' + state.path.split('/').pop(),
          openUrl: imageUrl,
          imageUrl: '',
          log,
        });
      }
    } catch (failure) {
      setStatus('构建失败：' + explain(failure), 'error');
      showPreview({
        title: '构建失败 — ' + state.path.split('/').pop(),
        openUrl: '',
        imageUrl: '',
        log: explain(failure),
      });
    } finally {
      state.busy = false;
      updateControls();
    }
  }

  /* ── boot / events ────────────────────────────────────────────────────── */

  async function boot() {
    els.editor.src = state.editorBase;
    if (state.root === '' || state.path === '') {
      setStatus('缺少图件参数。请从 DSH 面板的「TikZ 图编辑器」中选择图件，再点击「独立窗口」。', 'error');
      return;
    }
    setStatus('正在加载图件与编辑器…');
    void loadCatalog();
    const filesPromise = host('/files?root=' + encodeURIComponent(state.root)).then(
      data => ({ ok: true, data }),
      failure => ({ ok: false, failure })
    );
    const visualPromise = host(
      '/visual?root=' + encodeURIComponent(state.root) + '&path=' + encodeURIComponent(state.path)
    ).then(
      data => ({ ok: true, data }),
      failure => ({ ok: false, failure })
    );
    try {
      const api = await waitForEditorApi();
      state.editorApi = api;
      installEditorShortcuts();

      const files = await filesPromise;
      if (files.ok && Array.isArray(files.data.files)) {
        state.files = files.data.files;
        renderFiles();
      }

      const visual = await visualPromise;
      if (!visual.ok) throw visual.failure;
      await loadFigure(state.path);
      state.ready = true;
      applyCanvasOnly();
      updateControls();
      setStatus(
        '用本窗口的「保存到项目」「构建 / 真实预览」；编辑器自带的 Save 只会下载文件。' +
        '当前为专注画布，可点「默认布局」显示源码和检查器。',
        ''
      );
    } catch (failure) {
      setStatus('打开失败：' + explain(failure), 'error');
      state.ready = false;
      updateControls();
    }
  }

  window.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === 's' || event.key === 'S')) {
      if (state.previewOpen) return;
      event.preventDefault();
      void saveFromShortcut();
    } else if (event.key === 'Escape' && state.previewOpen) {
      closePreview();
    }
  });

  window.addEventListener('beforeunload', event => {
    if (isDirty()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  els.saveBtn.addEventListener('click', () => { void onSaveClick(); });
  els.buildBtn.addEventListener('click', () => { void onBuildClick(); });
  els.layoutBtn.addEventListener('click', toggleLayout);
  els.fileSelect.addEventListener('change', event => { void changeFile(event.target.value); });
  els.previewClose.addEventListener('click', closePreview);
  els.previewOpen.addEventListener('click', event => {
    if (!els.previewOpen.href) event.preventDefault();
  });

  // Stencil palette controls.
  els.paletteBtn.addEventListener('click', () => setPaletteCollapsed(!state.paletteCollapsed));
  els.palHide.addEventListener('click', () => setPaletteCollapsed(true));
  els.palRefresh.addEventListener('click', () => { void loadCatalog(true); });
  els.palSelBtn.addEventListener('click', () => fillStencilFromSelection({ openForm: true, suggestName: true }));
  els.palSearch.addEventListener('input', () => {
    state.stencilFilter = els.palSearch.value;
    renderStencils();
  });
  els.stCategory.addEventListener('change', () => {
    els.stNewCatRow.hidden = els.stCategory.value !== '__new__';
    if (els.stCategory.value === '__new__') els.stNewCat.focus();
  });
  els.stFillSel.addEventListener('click', () => fillStencilFromSelection({ openForm: true, suggestName: true }));
  els.stClear.addEventListener('click', () => {
    clearStencilForm();
    els.stName.focus();
  });
  els.palForm.addEventListener('submit', event => { void submitStencilForm(event); });

  setPaletteCollapsed(readPaletteCollapsed(), false);

  window.setInterval(() => {
    if (!state.ready || state.editorApi === null || state.busy) return;
    const next = isDirty();
    if (next !== state.dirty) {
      state.dirty = next;
      els.dirty.hidden = !next;
    }
  }, 700);

  updateControls();
  void boot();
})();

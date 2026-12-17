/**
 * Browser half of the TikZ editor bundle (@local/tikz-editor).
 *
 * A plain-JS DSH Client plugin (no build step): it contributes one folded
 * sidebar "More" entry and one full main panel. The panel lists the `.tex`
 * figures of the selected DSH workspace, opens the chosen figure in the
 * same-origin editor page served by the Host half (an iframe at
 * `health.editorPath`), and keeps the selection in sync through the shared
 * `/x-tikz-editor/api/*` routes. The editor page owns loading, saving and
 * building; the panel owns workspace/file navigation and the dirty-state
 * guard. No Host service or DSH Client package is imported: React comes from
 * the browser module table and all styling uses `--dsw-alias-*` tokens.
 */
window.__ModuleLoader__.load({
  id: '@local/tikz-editor',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const h = React.createElement
    const { Fragment } = React

    /** Locale namespace and the ids shared by the sidebar entry and the main panel. */
    const NS = 'tikzEditor'
    const PANEL_ID = 'tikz-editor'
    /** API base served by the Host half (same origin as the DSH page). */
    const API = '/x-tikz-editor/api'
    const ROOT_KEY = 'dsh.tikz-editor.root'
    const FILE_KEY_PREFIX = 'dsh.tikz-editor.file::'
    /** Global entry points shared with the Formula Diagram plugin (v0.2 integration). */
    const FORMULA_OPEN_API = '__DSH_FORMULA_DIAGRAM_OPEN__'
    const INSERT_API = '__DSH_TIKZ_EDITOR_INSERT__'

    const EN = {
      panel: 'TikZ Editor',
      title: 'TikZ figures',
      workspace: 'Workspace',
      search: 'Filter figures',
      refresh: 'Refresh list',
      reload: 'Reload editor',
      newWindow: 'Open in new window',
      popupBlocked: 'The browser blocked the new window. Allow pop-ups for this page and try again.',
      saveBeforePopout: 'There are unsaved changes. Click “Save to project” first, then open the new window.',
      files: 'Figures',
      loading: 'Loading…',
      noWorkspace: 'No registered workspace is available. Register the project as a DSH workspace or configure extraRoots for this plugin.',
      noFiles: 'No .tex figures in this workspace.',
      selectFile: 'Select a .tex figure on the left to start editing.',
      filterEmpty: 'No figure matches the filter.',
      dirty: 'Unsaved changes',
      discardConfirm: 'Discard unsaved changes?',
      overwriteConfirm: 'The file changed on disk since it was opened. Overwrite it anyway?',
      retry: 'Retry',
      save: 'Save to project',
      saving: 'Saving…',
      build: 'Build / real preview',
      building: 'Building…',
      buildRunning: 'Building figure…',
      buildOk: 'Build succeeded',
      buildFailed: 'Build failed',
      buildTimeout: 'Build timed out',
      buildError: 'Build error',
      preview: 'Open preview in new tab',
      close: 'Close',
      bridgeConnecting: 'Connecting to the editor…',
      bridgeHint: 'Save writes back to the original workspace file. Build / real preview saves first, then renders the authoritative figure with the project build script. Use these buttons rather than the editor\'s own download.',
      visualWarning: 'The visual view is an editor-only projection of the original figure (inlined style shim, rewritten coordinates and foreach lists). Label positions are approximate — use Build / real preview for the authoritative rendering. Some constructs are approximate (for example fsm self-loop arcs, raw \\; / \\& text). Component macros (gates, DFFs, MUXes, blocks, legends) are flattened into explicit grouped TikZ in this projection, so they become selectable and draggable; saving such a figure persists the flattened body. Cross-project style files are located automatically. Save writes only the tikzpicture body back to the original .tex.',
      rawFallback: 'This figure could not be projected for visual editing, so the original source was opened instead. Saving writes the whole .tex file.',
      formulaDiagram: 'Formula diagram',
      formulaDiagramHint: 'Generate a formula diagram and insert it into the current figure.',
      formulaUnavailable: 'Formula Diagram plugin is not enabled. Enable the Formula Diagram plugin, then try again.',
      formulaOpenFailed: 'Could not open Formula Diagram: ',
      formulaInserted: 'Formula diagram inserted at the view centre and selected — drag to move.',
      bridgeUnavailable: 'The embedded editor page did not expose the workspace bridge, so panel Save/Build are unavailable. The editor may still work for local editing and export.',
      stubHint: 'Built-in source stub: Save writes back to the workspace file and Build runs the project figure build script.',
      editorHint: 'The editor saves to the workspace file. Use Build inside the editor to run the project figure build script.',
      workspaceHint: 'Only registered workspaces are reachable; each save writes back to the selected figure.',
      filesTab: 'Figures',
      stencilsTab: 'Stencils',
      sideTabs: 'Figures and stencils',
      searchStencils: 'Search stencils',
      stencilsLoading: 'Loading stencils…',
      stencilsEmpty: 'This workspace has no stencils.',
      stencilsFilterEmpty: 'No stencil matches the filter.',
      stencilsError: 'Could not load the stencil catalog: ',
      stencilsHint: 'Click a stencil to insert it at the centre of the current view; it is selected and can be dragged immediately. To wire components, pick the Line (L) or Arrow (A) tool and drag between two port connection points — endpoints snap to the anchors and follow the component when it moves. Built-ins plus the workspace stencils.json5. “Save selection as stencil” adds your own; rename/delete entries in the standalone window or by editing the JSON5 file.',
      stencilCustom: 'custom',
      customCategory: 'Custom',
      stencilInserted: 'Inserted at the view centre and selected — drag to move.',
      stencilInsertFailed: 'Insert failed: ',
      stencilsUnavailable: 'The embedded editor build does not support view-centre insertion. Reload the editor or use the standalone window.',
      stencilSaveSelection: '＋ Save selection as stencil',
      stencilSaveSelectionHint: 'Save the selected canvas content (with its named connection points) as a custom stencil in this workspace. Prompts for a name.',
      noSelectionForStencil: 'Select something on the canvas first (a component or a group), then save it as a stencil.',
      stencilNamePrompt: 'Name for the new stencil (saved under “Custom” in this workspace):',
      stencilDefaultName: 'My selection',
      stencilSaving: 'Saving selection as stencil…',
      stencilSaved: 'Saved the selection to the workspace stencil catalog.',
    }
    const ZH = {
      panel: 'TikZ 图编辑器',
      title: 'TikZ 图件',
      workspace: '工作区',
      search: '筛选图件',
      refresh: '刷新列表',
      reload: '重载编辑器',
      newWindow: '独立窗口',
      popupBlocked: '浏览器拦截了新窗口。请允许本页弹出窗口后重试。',
      saveBeforePopout: '当前有未保存修改；请先点「保存到项目」，再点「独立窗口」。',
      files: '图件',
      loading: '加载中…',
      noWorkspace: '没有可用的已注册工作区。请把项目注册为 DSH 工作区，或为本插件配置 extraRoots。',
      noFiles: '该工作区没有 .tex 图件。',
      selectFile: '在左侧选择一个 .tex 图件开始编辑。',
      filterEmpty: '没有匹配筛选条件的图件。',
      dirty: '有未保存修改',
      discardConfirm: '放弃未保存的修改吗？',
      overwriteConfirm: '文件在打开后已被修改。仍要覆盖吗？',
      retry: '重试',
      save: '保存到项目',
      saving: '保存中…',
      build: '构建/真实预览',
      building: '构建中…',
      buildRunning: '正在构建图件…',
      buildOk: '构建成功',
      buildFailed: '构建失败',
      buildTimeout: '构建超时',
      buildError: '构建出错',
      preview: '在新标签页打开预览',
      close: '关闭',
      bridgeConnecting: '正在连接编辑器…',
      bridgeHint: '“保存到项目”写回原始工作区文件；“构建/真实预览”会先保存，再运行项目构建脚本生成权威渲染。请使用这里的按钮，而不是编辑器自带的下载保存。',
      visualWarning: '可视化视图是按原图件生成的编辑器专用投影（内联样式垫片、改写坐标与 foreach 列表）；标签位置为近似值，最终以“构建/真实预览”的编译结果为准。部分结构为近似绘制（例如 fsm 自环弧、原始 \\; / \\& 文本）。组件宏（门、DFF/MUX、功能块、图例等）在投影中已展开为显式、成组的 TikZ 图元，可在画布上选中和拖动；保存算法/模板图件时会保存展开后的主体。样式文件会跨项目自动查找。保存只把 tikzpicture 主体写回原始 .tex。',
      rawFallback: '该图件无法生成可视化投影，因此打开的是原始源码；保存会写回整个 .tex 文件。',
      formulaDiagram: '公式成图',
      formulaDiagramHint: '生成公式成图并插入当前图件。',
      formulaUnavailable: '公式成图插件未启用。请启用“公式成图”插件后重试。',
      formulaOpenFailed: '无法打开公式成图：',
      formulaInserted: '公式成图已插入到视图中心并选中，可直接拖动。',
      bridgeUnavailable: '编辑器页面没有提供工作区桥接接口，面板的保存/构建不可用；编辑器本身仍可用于本地编辑与导出。',
      stubHint: '内置源码占位页：“保存”写回工作区文件，“构建”运行项目图件构建脚本。',
      editorHint: '编辑器会直接保存回工作区文件；在编辑器内点击“构建”运行项目图件构建脚本。',
      workspaceHint: '仅可访问已注册工作区；每次保存都写回所选图件。',
      filesTab: '图件',
      stencilsTab: '图元',
      sideTabs: '图件与图元',
      searchStencils: '搜索图元',
      stencilsLoading: '正在读取图元库…',
      stencilsEmpty: '该工作区图元库为空。',
      stencilsFilterEmpty: '没有匹配的图元。',
      stencilsError: '读取图元库失败：',
      stencilsHint: '点击图元插入到当前视图中心并自动选中，可直接拖动。连线：选工具栏 Line (L) 或 Arrow (A)，拖到图元端口的连接点（锚点）会吸附，移动图元组时连线自动跟随。内置图元 + 工作区 stencils.json5；「将选中内容存为图元」可添加自己的图元；重命名/删除请用「独立窗口」或直接编辑该 JSON5 文件。',
      stencilCustom: '自定义',
      customCategory: '自定义图元',
      stencilInserted: '已插入到视图中心并选中，可直接拖动。',
      stencilInsertFailed: '插入失败：',
      stencilsUnavailable: '当前编辑器构建不支持“视图中心插入”；请重载编辑器或改用「独立窗口」。',
      stencilSaveSelection: '＋ 将选中内容存为图元',
      stencilSaveSelectionHint: '把画布上当前选中的内容（含命名连接点）存为工作区自定义图元；会提示输入名称。',
      noSelectionForStencil: '请先在画布上点选/框选要保存的图元或组，再存为图元。',
      stencilNamePrompt: '新图元的名称（保存到本工作区的“自定义图元”分类）：',
      stencilDefaultName: '我的选区图元',
      stencilSaving: '正在把选区存为图元…',
      stencilSaved: '已把选区保存到工作区图元库。',
    }

    const PAGE_CSS = `
.dsh-tikz-page {
  display: flex; flex-direction: column; flex: 1 1 auto; height: 100%; min-height: 0; box-sizing: border-box;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);
}
.dsh-tikz-head {
  display: flex; align-items: center; gap: 10px; flex: none; flex-wrap: wrap;
  padding: 10px 16px; border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.dsh-tikz-title { font-size: 14px; font-weight: 600; margin: 0 2px 0 0; white-space: nowrap; }
.dsh-tikz-ws { display: inline-flex; align-items: center; gap: 6px; min-width: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-tikz-select {
  height: 28px; max-width: 320px; min-width: 140px; padding: 0 8px; border-radius: 6px; font: inherit; font-size: 12px;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2);
}
.dsh-tikz-btn {
  height: 28px; padding: 0 10px; border-radius: 6px; font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2);
}
.dsh-tikz-btn:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-tikz-btn:focus-visible, .dsh-tikz-select:focus-visible, .dsh-tikz-file:focus-visible, .dsh-tikz-input:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px;
}
.dsh-tikz-btn:disabled { opacity: 0.55; cursor: default; }
.dsh-tikz-btn.is-primary { color: var(--dsw-alias-label-primary-foreground); background: var(--dsw-alias-button-primary-fill); border-color: var(--dsw-alias-button-primary-fill); }
.dsh-tikz-btn.is-primary:hover { filter: brightness(1.06); }
.dsh-tikz-link { color: var(--dsw-alias-brand-primary); font-size: 12px; text-decoration: none; white-space: nowrap; }
.dsh-tikz-link:hover { text-decoration: underline; }
.dsh-tikz-link:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsh-tikz-note {
  flex: none; padding: 6px 16px; font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-1); border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.dsh-tikz-build {
  display: flex; flex: none; flex-direction: column; gap: 6px; max-height: 52%; min-height: 0;
  padding: 8px 12px; border-top: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
}
.dsh-tikz-build-preview {
  display: flex; align-items: center; justify-content: center; flex: 1 1 auto; min-height: 80px; max-height: 240px;
  overflow: auto; padding: 8px; border-radius: 6px; background: white; border: 1px solid var(--dsw-alias-border-l1);
}
.dsh-tikz-build-preview img { max-width: 100%; max-height: 220px; object-fit: contain; }
.dsh-tikz-build-head { display: flex; align-items: center; gap: 8px; flex: none; min-width: 0; font-size: 12px; }
.dsh-tikz-build-title { font-weight: 600; }
.dsh-tikz-build-title.is-ok { color: var(--dsw-alias-brand-primary); }
.dsh-tikz-build-title.is-bad { color: var(--dsw-alias-state-error-primary); }
.dsh-tikz-build-log {
  margin: 0; min-height: 0; max-height: 140px; overflow: auto; padding: 8px; border-radius: 6px;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1);
  font: 11.5px/1.5 "JetBrains Mono", "DejaVu Sans Mono", ui-monospace, monospace; white-space: pre-wrap; word-break: break-word;
}
.dsh-tikz-spacer { flex: 1 1 auto; }
.dsh-tikz-dirty { color: var(--dsw-alias-state-warn-primary); font-size: 12px; white-space: nowrap; }
.dsh-tikz-main { display: flex; flex: 1 1 auto; min-height: 0; }
.dsh-tikz-side {
  display: flex; flex-direction: column; flex: none; width: 280px; min-height: 0;
  border-right: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
}
.dsh-tikz-side-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px 8px; flex: none; }
.dsh-tikz-side-title { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.dsh-tikz-count { margin-left: auto; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.dsh-tikz-search-wrap { padding: 0 12px 8px; flex: none; }
.dsh-tikz-input {
  width: 100%; height: 28px; box-sizing: border-box; padding: 0 8px; border-radius: 6px; font: inherit; font-size: 12px;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l2);
}
.dsh-tikz-list { flex: 1 1 auto; min-height: 0; overflow: auto; padding: 0 6px 10px; }
.dsh-tikz-file {
  display: flex; flex-direction: column; align-items: flex-start; gap: 1px; width: 100%; box-sizing: border-box;
  padding: 6px 8px; margin: 1px 0; border: 0; border-radius: 6px; background: transparent; text-align: left; cursor: pointer;
  color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px;
}
.dsh-tikz-file:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-tikz-file.is-active { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-brand-primary); }
.dsh-tikz-file-name { font-weight: 500; }
.dsh-tikz-file-dir { font-size: 11px; color: var(--dsw-alias-label-secondary); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-tikz-file.is-active .dsh-tikz-file-dir { color: var(--dsw-alias-brand-primary); opacity: 0.75; }
.dsh-tikz-empty-list { padding: 12px 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }
.dsh-tikz-tabs { display: inline-flex; gap: 2px; padding: 2px; border-radius: 7px; background: var(--dsw-alias-bg-layer-2); }
.dsh-tikz-tab {
  height: 24px; padding: 0 9px; border: 0; border-radius: 5px; background: transparent; font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap;
  color: var(--dsw-alias-label-secondary);
}
.dsh-tikz-tab.is-active { background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font-weight: 600; }
.dsh-tikz-tab:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsh-tikz-stencil-cat { display: flex; align-items: center; gap: 6px; padding: 8px 6px 3px; font-size: 11px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
.dsh-tikz-stencil {
  display: flex; align-items: flex-start; gap: 7px; width: 100%; box-sizing: border-box; padding: 5px 6px; margin: 1px 0;
  border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; text-align: left; cursor: pointer; white-space: normal;
}
.dsh-tikz-stencil:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-tikz-stencil:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -1px; }
.dsh-tikz-stencil:disabled { opacity: 0.55; cursor: default; }
.dsh-tikz-stencil-glyph {
  flex: none; display: inline-flex; align-items: center; justify-content: center; min-width: 34px; height: 24px; padding: 0 4px;
  border-radius: 4px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base);
  font: 600 10px/1 "JetBrains Mono", "DejaVu Sans Mono", ui-monospace, monospace; color: var(--dsw-alias-label-secondary); white-space: nowrap;
}
.dsh-tikz-stencil-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.dsh-tikz-stencil-name { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; font-size: 12px; font-weight: 500; }
.dsh-tikz-stencil-badge { padding: 0 4px; border-radius: 3px; border: 1px solid var(--dsw-alias-border-l2); font-size: 9px; line-height: 14px; color: var(--dsw-alias-label-secondary); }
.dsh-tikz-stencil-desc { font-size: 11px; line-height: 1.4; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-tikz-stencil-note { margin: 2px 4px 6px; padding: 6px 8px; border-radius: 6px; font-size: 11px; line-height: 1.45; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); overflow-wrap: anywhere; }
.dsh-tikz-stencil-note.is-warn { color: var(--dsw-alias-state-warn-primary); }
.dsh-tikz-stencil-hint { flex: none; padding: 7px 12px; border-top: 1px solid var(--dsw-alias-border-l1); font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dsh-tikz-stencil-save-wrap { flex: none; padding: 0 12px 8px; }
.dsh-tikz-stencil-save { width: 100%; box-sizing: border-box; }
.dsh-tikz-view { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; min-height: 0; background: var(--dsw-alias-bg-base); }
.dsh-tikz-frame-wrap { display: flex; flex: 1 1 auto; min-height: 0; min-width: 0; background: var(--dsw-alias-bg-base); }
.dsh-tikz-frame { flex: 1 1 auto; width: 100%; height: 100%; min-width: 0; min-height: 0; border: 0; display: block; }
.dsh-tikz-empty {
  display: flex; flex: 1 1 auto; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  padding: 24px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 13px; line-height: 1.6;
}
.dsh-tikz-error {
  display: flex; align-items: center; gap: 10px; margin: 12px 16px 0; padding: 8px 10px; border-radius: 8px;
  color: var(--dsw-alias-state-error-primary); background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2);
  font-size: 12px;
}
.dsh-tikz-error-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.dsh-tikz-foot {
  display: flex; align-items: center; gap: 8px; flex: none; padding: 6px 16px; font-size: 11px; line-height: 1.4;
  color: var(--dsw-alias-label-secondary); border-top: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
}
.dsh-tikz-more-row {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; border: 0; border-radius: 6px;
  background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; cursor: pointer; text-align: left;
}
.dsh-tikz-more-row:hover, .dsh-tikz-more-row:focus-visible { background: var(--dsw-alias-bg-layer-2); outline: none; }
.dsh-tikz-more-row.is-active { color: var(--dsw-alias-brand-primary); }
.dsh-tikz-more-icon { display: inline-flex; flex: none; color: var(--dsw-alias-label-secondary); }
.dsh-tikz-more-row.is-active .dsh-tikz-more-icon { color: var(--dsw-alias-brand-primary); }
.dsh-tikz-more-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-tikz-more-check { margin-left: auto; flex: none; color: var(--dsw-alias-brand-primary); font-size: 12px; }
@media (max-width: 720px) {
  .dsh-tikz-side { width: 200px; }
  .dsh-tikz-foot { display: none; }
}
`

    /** A small original three-node diagram glyph for the sidebar row. */
    function PanelGlyph(props) {
      const size = typeof props?.size === 'number' ? props.size : 16
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 1.2, y: 2.2, width: 5.2, height: 4, rx: 1, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('rect', { x: 9.6, y: 2.2, width: 5.2, height: 4, rx: 1, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('rect', { x: 5.4, y: 9.8, width: 5.2, height: 4, rx: 1, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'M3.8 6.2v1.6h8.4V6.2M8 7.8v2', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }))
    }

    /**
     * Pick the registered workspace that contains a session working directory.
     * The longest matching path wins (`/root/prj/bch15_5-1215` over `/root/prj`).
     * @param {Array<{path: string}>} workspaces - registered workspaces.
     * @param {string} cwd - a Session's working directory.
     * @returns {string} the matching workspace path, or ''.
     */
    function pickWorkspaceForCwd(workspaces, cwd) {
      if (typeof cwd !== 'string' || cwd === '') return ''
      let best = ''
      for (const workspace of workspaces) {
        if (workspace === null || workspace === undefined || typeof workspace.path !== 'string') continue
        const path = workspace.path
        if (cwd === path || cwd.startsWith(path.endsWith('/') ? path : `${path}/`)) {
          if (path.length > best.length) best = path
        }
      }
      return best
    }

    /**
     * Call one Host API route and unwrap its JSON envelope.
     * @param {string} path - route below `/x-tikz-editor/api`.
     * @param {RequestInit} [init] - fetch options.
     * @returns {Promise<any>} the `ok: true` payload.
     */
    async function api(path, init) {
      const headers = { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) }
      let response
      try {
        response = await fetch(API + path, { ...init, headers })
      } catch (error) {
        throw new Error(`Host API unreachable: ${error?.message ?? error}`)
      }
      let data = null
      try {
        data = await response.json()
      } catch {
        data = null
      }
      if (!response.ok || data === null || data.ok !== true) {
        const failure = new Error(data?.message || `Request failed (HTTP ${response.status})`)
        failure.status = response.status
        failure.code = data?.code
        throw failure
      }
      return data
    }

    /** Read one localStorage value without letting a blocked storage crash the page. */
    function readStored(key) {
      try {
        return window.localStorage.getItem(key) || ''
      } catch {
        return ''
      }
    }

    /** Write one localStorage value without letting a blocked storage crash the page. */
    function writeStored(key, value) {
      try {
        window.localStorage.setItem(key, value)
      } catch {
        // Private-mode storage failures are not worth a UI error.
      }
    }

    /**
     * Append four edge connection-point nodes (N/E/S/W) around a selection's
     * world bounds, mirroring the popout palette.  Explicit pt coordinates keep
     * them aligned with the geometry when the stencil is re-inserted/dragged.
     * @param {string} text - selection TikZ source.
     * @param {{minX:number,minY:number,maxX:number,maxY:number}|null} bounds - world bounds in pt.
     * @returns {{text: string, names: string[]}} text plus auto anchor nodes, and the anchor names.
     */
    function appendAutoAnchors(text, bounds) {
      if (!bounds || !Number.isFinite(bounds.minX) || !Number.isFinite(bounds.minY)
        || !Number.isFinite(bounds.maxX) || !Number.isFinite(bounds.maxY)) {
        return { text, names: [] }
      }
      if (bounds.maxX - bounds.minX < 0.5 && bounds.maxY - bounds.minY < 0.5) return { text, names: [] }
      let prefix = 'sel'
      for (let n = 2; n < 50 && text.includes(`(${prefix}-north)`); n += 1) prefix = `sel${n}`
      const round = value => {
        const rounded = Math.round(value * 100) / 100
        return Object.is(rounded, -0) ? '0' : String(rounded)
      }
      const cx = (bounds.minX + bounds.maxX) / 2
      const cy = (bounds.minY + bounds.maxY) / 2
      const points = [
        ['north', cx, bounds.maxY],
        ['east', bounds.maxX, cy],
        ['south', cx, bounds.minY],
        ['west', bounds.minX, cy],
      ]
      const names = points.map(([side]) => `${prefix}-${side}`)
      const lines = points.map(([side, x, y]) =>
        `\\node[coordinate, inner sep=0pt] (${prefix}-${side}) at (${round(x)}pt, ${round(y)}pt) {};`)
      return { text: `${text.replace(/\s+$/u, '')}\n${lines.join('\n')}`, names }
    }

    /**
     * Insert one TikZ fragment into an embedded editor at the view centre.
     * Payload shape: `{ tikz: string, anchor?: {x:number,y:number}, group?: boolean }`.
     * The anchor defaults to the origin and grouping defaults to true, matching
     * the stencil insertion flow. Never throws: failures are normalised to
     * `{ ok: false, reason }` so the Formula Diagram overlay can show them.
     * @param {any} editor - embedded editor automation API (`__TIKZ_EDITOR_APP_TEST_API__`).
     * @param {any} payload - insert request from the Formula Diagram overlay.
     * @returns {{ok: true} | {ok: false, reason: string}} normalised insert result.
     */
    function insertFragmentViaBridge(editor, payload) {
      try {
        if (payload === null || typeof payload !== 'object' || typeof payload.tikz !== 'string') {
          return { ok: false, reason: 'The insert request must contain a TikZ string.' }
        }
        if (editor === null || editor === undefined || typeof editor.insertSnippetsAtViewCenter !== 'function') {
          return { ok: false, reason: 'The embedded editor does not support view-centre insertion.' }
        }
        const result = editor.insertSnippetsAtViewCenter([payload.tikz], {
          anchor: payload.anchor ?? { x: 0, y: 0 },
          group: payload.group !== false,
        })
        if (result === null || result === undefined || result.ok !== true) {
          const detail = result !== null && typeof result === 'object' && typeof result.reason === 'string' && result.reason !== ''
            ? result.reason
            : 'The editor could not insert the snippet.'
          return { ok: false, reason: detail }
        }
        return { ok: true }
      } catch (failure) {
        return { ok: false, reason: String(failure?.message ?? failure) }
      }
    }

    /**
     * Build the synchronous global insert handler bound to one ready editor
     * bridge. This is the function published as `window.__DSH_TIKZ_EDITOR_INSERT__`:
     * it validates + inserts the fragment, marks the panel dirty when the live
     * source now differs from the saved baseline, and never throws.
     * @param {object} hooks - late-bound accessors for the live panel state.
     * @param {() => any} hooks.getEditor - current editor bridge, or null.
     * @param {() => string} hooks.getBaseline - source last loaded/saved.
     * @param {(dirty: boolean) => void} hooks.onDirty - mark the panel dirty.
     * @param {() => void} hooks.onInserted - clear errors and show a positive note.
     * @returns {(payload: any) => ({ok: true} | {ok: false, reason: string})} handler.
     */
    function createInsertHandler(hooks) {
      return payload => {
        let editor = null
        try {
          editor = hooks.getEditor()
        } catch (failure) {
          return { ok: false, reason: String(failure?.message ?? failure) }
        }
        if (editor === null || editor === undefined) {
          return { ok: false, reason: 'The TikZ editor bridge is not ready.' }
        }
        const result = insertFragmentViaBridge(editor, payload)
        if (result.ok !== true) return result
        try {
          if (editor.getSource() !== hooks.getBaseline()) hooks.onDirty(true)
        } catch {
          // Dirty display is best-effort; the editor still received the fragment.
        }
        try {
          hooks.onInserted()
        } catch {
          // A UI side effect must never turn a successful insertion into a failure.
        }
        return { ok: true }
      }
    }

    /**
     * Publish the insert handler as `window.__DSH_TIKZ_EDITOR_INSERT__`.
     * @param {any} target - the global window object.
     * @param {Function} handler - the handler to publish.
     * @returns {() => void} cleanup that removes the handler only while it is still ours.
     */
    function exposeInsertApi(target, handler) {
      target[INSERT_API] = handler
      return () => {
        if (target[INSERT_API] !== handler) return
        try {
          delete target[INSERT_API]
        } catch {
          target[INSERT_API] = undefined
        }
      }
    }

    /**
     * The TikZ editor main panel: workspace selector, figure list, the
     * same-origin editor iframe, and — when the embedded editor exposes its
     * automation API — Save-to-project / Build controls that round-trip through
     * the Host API. The built-in stub page owns its own Save/Build buttons, so
     * the panel only drives an editor that does not expose them.
     * @param {object} props - composed slot props; `t` is the locale binder.
     */
    function TikzEditorPage(props) {
      const t = typeof props?.t === 'function' ? props.t : key => key
      // The main slot receives the standard useSessions hook. Use the current
      // Session's cwd to preselect the matching workspace on first open; fall
      // back to the most recently updated Session when no main-view owner exists.
      const sessionCwd = typeof props?.useSessions === 'function'
        ? props.useSessions(state => {
          const rows = state && state.byId ? Object.values(state.byId) : []
          if (rows.length === 0) return ''
          const primary = rows.find(row => row && row.retainedBy && (row.retainedBy.mainView ?? 0) > 0)
          const primaryCwd = primary && typeof primary.cwd === 'string' && primary.cwd !== '' ? primary.cwd : ''
          if (primaryCwd !== '') return primaryCwd
          let recent = null
          for (const row of rows) {
            if (row === null || typeof row !== 'object' || typeof row.cwd !== 'string' || row.cwd === '') continue
            if (recent === null || (row.updatedAt ?? 0) > (recent.updatedAt ?? 0)) recent = row
          }
          return recent === null ? '' : recent.cwd
        })
        : ''
      const [health, setHealth] = useState(null)
      const [workspaces, setWorkspaces] = useState([])
      const [root, setRoot] = useState('')
      const [files, setFiles] = useState([])
      const [selected, setSelected] = useState('')
      const [filter, setFilter] = useState('')
      const [dirty, setDirty] = useState(false)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(true)
      const [nonce, setNonce] = useState(0)
      const [bridge, setBridge] = useState('off') // 'off' | 'connecting' | 'ready'
      const [stubEditor, setStubEditor] = useState(false)
      const [buildState, setBuildState] = useState(null)
      const [saving, setSaving] = useState(false)
      const [saveMode, setSaveMode] = useState('') // '' | 'visual' | 'raw'
      const [sideTab, setSideTab] = useState('files') // 'files' | 'stencils'
      const [catalog, setCatalog] = useState(null)
      const [catalogError, setCatalogError] = useState('')
      const [catalogLoading, setCatalogLoading] = useState(false)
      const [stencilFilter, setStencilFilter] = useState('')
      const [stencilNote, setStencilNote] = useState('')
      const [formulaNote, setFormulaNote] = useState('')
      const iframeRef = useRef(null)
      const dirtyRef = useRef(false)
      dirtyRef.current = dirty
      const bridgeRef = useRef(null)
      const baselineRef = useRef('')
      const mtimeRef = useRef(null)
      const bridgeTokenRef = useRef(0)
      const rootRef = useRef('')
      rootRef.current = root
      const selectedRef = useRef('')
      selectedRef.current = selected
      // Late-bound locale binder for callbacks that must not re-run effects on
      // every locale change (the global insert API and its transient note).
      const tRef = useRef(t)
      tRef.current = t
      const savingRef = useRef(false)
      const buildingRef = useRef(false)
      const saveModeRef = useRef('')
      const sessionCwdRef = useRef('')
      sessionCwdRef.current = sessionCwd
      const autoRootRef = useRef(false)
      const buildPhase = buildState === null ? null : buildState.phase
      const busy = saving || buildPhase === 'running'

      /** True when the editor holds edits that differ from the last load/save. */
      const isEditorDirty = useCallback(() => {
        if (bridge === 'ready' && bridgeRef.current !== null) {
          try {
            return bridgeRef.current.getSource() !== baselineRef.current
          } catch {
            return dirtyRef.current
          }
        }
        return dirtyRef.current
      }, [bridge])

      /** Ask before discarding unsaved edits. */
      const confirmDiscard = useCallback(() => {
        if (!isEditorDirty()) return true
        return typeof window.confirm !== 'function' || window.confirm(t('discardConfirm'))
      }, [isEditorDirty, t])

      /** Forget the current editor bridge and invalidate any pending attachment. */
      const resetBridge = useCallback(() => {
        bridgeTokenRef.current += 1
        bridgeRef.current = null
        baselineRef.current = ''
        mtimeRef.current = null
        savingRef.current = false
        buildingRef.current = false
        saveModeRef.current = ''
        setSaveMode('')
        setBridge('off')
        setStubEditor(false)
        setBuildState(null)
        setSaving(false)
        setFormulaNote('')
      }, [])

      /** Fetch the file list for one root, optionally keeping the current selection. */
      const loadFiles = useCallback(async (workspaceRoot, keepSelection) => {
        const data = await api(`/files?root=${encodeURIComponent(workspaceRoot)}`)
        const next = Array.isArray(data.files) ? data.files : []
        setFiles(next)
        if (keepSelection) {
          setSelected(current => (current && next.some(file => file.path === current) ? current : ''))
        }
        return next
      }, [])

      /** First mount: health, workspaces, remembered root and file, then the list. */
      useEffect(() => {
        let cancelled = false
        ;(async () => {
          try {
            setLoading(true)
            setError('')
            const [healthData, workspaceData] = await Promise.all([api('/health'), api('/workspaces')])
            if (cancelled) return
            const list = Array.isArray(workspaceData.workspaces) ? workspaceData.workspaces : []
            setHealth(healthData)
            setWorkspaces(list)
            if (list.length === 0) {
              setLoading(false)
              return
            }
            const stored = readStored(ROOT_KEY)
            const storedValid = stored !== '' && list.some(workspace => workspace.path === stored)
            const cwdMatch = pickWorkspaceForCwd(list, sessionCwdRef.current)
            const nextRoot = storedValid ? stored : (cwdMatch !== '' ? cwdMatch : list[0].path)
            autoRootRef.current = !storedValid
            setRoot(nextRoot)
            writeStored(ROOT_KEY, nextRoot)
            const nextFiles = await loadFiles(nextRoot, false)
            if (cancelled) return
            const rememberedFile = readStored(FILE_KEY_PREFIX + nextRoot)
            if (rememberedFile && nextFiles.some(file => file.path === rememberedFile)) setSelected(rememberedFile)
          } catch (failure) {
            if (!cancelled) setError(String(failure?.message ?? failure))
          } finally {
            if (!cancelled) setLoading(false)
          }
        })()
        return () => {
          cancelled = true
        }
      }, [loadFiles])

      /** The built-in stub page reports dirty/saved transitions through postMessage. */
      useEffect(() => {
        /** @param {MessageEvent} event - window message from the iframe. */
        function onMessage(event) {
          if (event.origin !== window.location.origin) return
          const data = event.data
          if (data === null || typeof data !== 'object' || data.source !== 'tikz-editor') return
          if (data.type === 'dirty') setDirty(data.dirty === true)
          else if (data.type === 'saved') {
            setDirty(false)
            setFiles(current => current.map(file => (
              file.path === data.path && typeof data.mtimeMs === 'number' ? { ...file, mtimeMs: data.mtimeMs } : file
            )))
          }
        }
        window.addEventListener('message', onMessage)
        return () => window.removeEventListener('message', onMessage)
      }, [])

      /** Bridge mode poll: compare the editor's live source with the saved baseline. */
      useEffect(() => {
        if (bridge !== 'ready') return undefined
        const timer = window.setInterval(() => {
          const api = bridgeRef.current
          if (api === null) return
          try {
            const nextDirty = api.getSource() !== baselineRef.current
            setDirty(current => (current === nextDirty ? current : nextDirty))
          } catch {
            // A reloading iframe is momentarily unreadable; the next tick retries.
          }
        }, 700)
        return () => window.clearInterval(timer)
      }, [bridge])

      /** Invalidate a pending bridge attachment when the panel unmounts. */
      useEffect(() => () => {
        bridgeTokenRef.current += 1
      }, [])

      /**
       * Publish `window.__DSH_TIKZ_EDITOR_INSERT__` while an editor bridge is
       * ready for the selected figure. The Formula Diagram overlay calls it from
       * its Insert button; unmounting, switching figure or losing the bridge
       * removes it again — but only if it is still the function we published.
       */
      useEffect(() => {
        if (bridge !== 'ready' || selected === '' || bridgeRef.current === null) return undefined
        const handler = createInsertHandler({
          getEditor: () => bridgeRef.current,
          getBaseline: () => baselineRef.current,
          onDirty: () => setDirty(true),
          onInserted: () => {
            setError('')
            const note = tRef.current('formulaInserted')
            setFormulaNote(note)
            window.setTimeout(() => {
              setFormulaNote(current => (current === note ? '' : current))
            }, 6000)
          },
        })
        exposeInsertApi(window, handler)
        return undefined
      }, [bridge, selected])

      /**
       * Attach to an embedded TikZ Editor that exposes its automation API.
       * The stub page declares a stub meta tag and is left to its own controls.
       */
      const attachBridge = useCallback(async () => {
        const token = ++bridgeTokenRef.current
        const frame = iframeRef.current
        if (frame === null || root === '' || selected === '') return
        bridgeRef.current = null
        baselineRef.current = ''
        mtimeRef.current = null
        setBuildState(null)
        setStubEditor(false)
        setBridge('connecting')
        // Keep the bridge handle separate from the Host API helper `api`:
        // calling the editor handle as `api('/visual...')` throws
        // "api is not a function" and no figure is ever loaded.
        let editorApi = null
        const deadline = Date.now() + 15000
        while (Date.now() < deadline && token === bridgeTokenRef.current) {
          let win = null
          try {
            win = frame.contentWindow
          } catch {
            win = null
          }
          if (win !== null) {
            let stub = false
            try {
              stub = win.document?.querySelector?.('meta[name="tikz-editor-stub"]') != null
            } catch {
              stub = false
            }
            if (stub) {
              if (token === bridgeTokenRef.current) {
                setStubEditor(true)
                setBridge('off')
              }
              return
            }
            try {
              const candidate = win.__TIKZ_EDITOR_APP_TEST_API__
              if (candidate !== null && candidate !== undefined && typeof candidate.getSource === 'function' && typeof candidate.setSource === 'function') {
                editorApi = candidate
                break
              }
            } catch {
              // The iframe document is mid-navigation; retry on the next tick.
            }
          }
          await new Promise(resolve => setTimeout(resolve, 120))
        }
        if (token !== bridgeTokenRef.current) return
        if (editorApi === null) {
          setBridge('off')
          return
        }
        try {
          const encodedRoot = encodeURIComponent(root)
          const encodedPath = encodeURIComponent(selected)
          let mode = 'visual'
          let loaded
          try {
            const visual = await api(`/visual?root=${encodedRoot}&path=${encodedPath}`)
            if (visual.visual !== true || typeof visual.source !== 'string') throw new Error('visual projection missing')
            loaded = {
              source: visual.source,
              mtimeMs: typeof visual.originalMtimeMs === 'number' ? visual.originalMtimeMs : visual.mtimeMs,
            }
          } catch (visualFailure) {
            // No tikzpicture (or projection failed): fall back to editing the
            // original source directly. Auth and missing-file failures stay fatal.
            const status = Number(visualFailure?.status ?? 0)
            if (status >= 400 && status < 500 && status !== 401 && status !== 403 && status !== 404) {
              const raw = await api(`/file?root=${encodedRoot}&path=${encodedPath}`)
              loaded = { source: raw.content, mtimeMs: raw.mtimeMs }
              mode = 'raw'
            } else {
              throw visualFailure
            }
          }
          if (token !== bridgeTokenRef.current) return
          editorApi.setSource(loaded.source)
          // Let the editor settle, then treat what it actually holds as the
          // baseline so editor-side normalization alone never marks dirty.
          await new Promise(resolve => setTimeout(resolve, 250))
          if (token !== bridgeTokenRef.current) return
          let held = loaded.source
          try {
            const current = editorApi.getSource()
            if (typeof current === 'string') held = current
          } catch {
            held = loaded.source
          }
          bridgeRef.current = editorApi
          saveModeRef.current = mode
          baselineRef.current = held
          mtimeRef.current = loaded.mtimeMs
          setSaveMode(mode)
          setBridge('ready')
          setDirty(false)
        } catch (failure) {
          if (token === bridgeTokenRef.current) {
            bridgeRef.current = null
            saveModeRef.current = ''
            setSaveMode('')
            setBridge('off')
            setError(String(failure?.message ?? failure))
          }
        }
      }, [root, selected])

      /** Save the editor's live source back to the selected workspace file. */
      const saveToProject = useCallback(async () => {
        const editor = bridgeRef.current
        if (editor === null || savingRef.current) return false
        const targetRoot = rootRef.current
        const targetPath = selectedRef.current
        if (targetRoot === '' || targetPath === '') return false
        let content
        try {
          content = editor.getSource()
        } catch (failure) {
          setError(String(failure?.message ?? failure))
          return false
        }
        if (typeof content !== 'string') {
          setError('the editor did not return source text')
          return false
        }
        savingRef.current = true
        setSaving(true)
        setError('')
        try {
          const mode = saveModeRef.current
          const expectedMtimeMs = mtimeRef.current ?? undefined
          const payload = mode === 'visual'
            ? { root: targetRoot, path: targetPath, source: content, expectedMtimeMs }
            : { root: targetRoot, path: targetPath, content, expectedMtimeMs }
          const endpoint = mode === 'visual' ? '/visual/save' : '/file'
          let data
          try {
            data = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) })
          } catch (failure) {
            if (failure?.status === 409 && typeof window.confirm === 'function' && window.confirm(t('overwriteConfirm'))) {
              const forced = mode === 'visual'
                ? { root: targetRoot, path: targetPath, source: content }
                : { root: targetRoot, path: targetPath, content }
              data = await api(endpoint, { method: 'POST', body: JSON.stringify(forced) })
            } else {
              throw failure
            }
          }
          if (rootRef.current === targetRoot && selectedRef.current === targetPath) {
            baselineRef.current = content
            mtimeRef.current = data.mtimeMs
            setDirty(false)
          }
          setFiles(current => current.map(file => (
            file.path === targetPath ? { ...file, mtimeMs: data.mtimeMs, bytes: data.bytes } : file
          )))
          return true
        } catch (failure) {
          setError(String(failure?.message ?? failure))
          return false
        } finally {
          savingRef.current = false
          setSaving(false)
        }
      }, [t])

      /** Save the latest edits, then run the project's figure build script. */
      const buildFigure = useCallback(async () => {
        if (buildingRef.current || bridgeRef.current === null) return
        buildingRef.current = true
        setError('')
        setBuildState({ phase: 'running', stdout: '', stderr: '', exitCode: null, timedOut: false, durationMs: null, outputs: null, message: '' })
        try {
          const saved = await saveToProject()
          if (!saved) {
            setBuildState({ phase: 'error', stdout: '', stderr: '', exitCode: null, timedOut: false, durationMs: null, outputs: null, message: t('buildError') })
            return
          }
          const data = await api('/build', {
            method: 'POST',
            body: JSON.stringify({ root: rootRef.current, path: selectedRef.current }),
          })
          const result = data.build || {}
          const ok = result.exitCode === 0 && result.timedOut !== true
          setBuildState({
            phase: ok ? 'ok' : (result.timedOut === true ? 'timeout' : 'failed'),
            stdout: String(result.stdout ?? ''),
            stderr: String(result.stderr ?? ''),
            exitCode: typeof result.exitCode === 'number' ? result.exitCode : null,
            timedOut: result.timedOut === true,
            durationMs: typeof result.durationMs === 'number' ? result.durationMs : null,
            outputs: data.outputs || null,
            message: '',
          })
        } catch (failure) {
          setBuildState({
            phase: 'error',
            stdout: '',
            stderr: '',
            exitCode: null,
            timedOut: false,
            durationMs: null,
            outputs: null,
            message: String(failure?.message ?? failure),
          })
        } finally {
          buildingRef.current = false
        }
      }, [saveToProject, t])

      /** Switch workspace after confirming unsaved edits. */
      const changeRoot = useCallback(async (nextRoot, auto = false) => {
        if (nextRoot === root) return
        if (!confirmDiscard()) return
        if (!auto) autoRootRef.current = false
        resetBridge()
        setDirty(false)
        setSelected('')
        setRoot(nextRoot)
        setError('')
        setLoading(true)
        writeStored(ROOT_KEY, nextRoot)
        try {
          await loadFiles(nextRoot, false)
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        } finally {
          setLoading(false)
        }
      }, [root, confirmDiscard, loadFiles, resetBridge])

      /** Follow the current Session's workspace when no workspace was remembered and nothing is open yet. */
      useEffect(() => {
        if (!autoRootRef.current || loading || sessionCwd === '' || root === '' || selected !== '') return
        const preferred = pickWorkspaceForCwd(workspaces, sessionCwd)
        if (preferred !== '' && preferred !== root) void changeRoot(preferred, true)
      }, [sessionCwd, loading, workspaces, root, selected, changeRoot])

      /** Select one figure after confirming unsaved edits; bumping `nonce` reloads the iframe. */
      const selectFile = useCallback(path => {
        if (path === selected) return
        if (!confirmDiscard()) return
        resetBridge()
        setDirty(false)
        setSelected(path)
        setNonce(value => value + 1)
        writeStored(FILE_KEY_PREFIX + root, path)
      }, [selected, root, confirmDiscard, resetBridge])

      /** Re-read the file list; keep the selection when it still exists. */
      const refreshFiles = useCallback(async () => {
        if (!root) return
        setError('')
        try {
          await loadFiles(root, true)
        } catch (failure) {
          setError(String(failure?.message ?? failure))
        }
      }, [root, loadFiles])

      /** Reload the editor page for the current figure from disk. */
      const reloadEditor = useCallback(() => {
        if (!confirmDiscard()) return
        resetBridge()
        setDirty(false)
        setNonce(value => value + 1)
      }, [confirmDiscard, resetBridge])

      /** Open the full-window editor for the selected figure (a separate browser window). */
      const openPopout = useCallback(() => {
        if (health === null || root === '' || selected === '') return
        if (isEditorDirty()) {
          setError(t('saveBeforePopout'))
          return
        }
        const query = new URLSearchParams({
          root,
          path: selected,
          editor: health.editorPath,
          api: health.apiPrefix || API,
        })
        const url = `${health.editorPath}popout.html?${query.toString()}`
        const opened = window.open(
          url,
          'dsh-tikz-editor-popout',
          'popup=yes,width=1680,height=1040,menubar=no,toolbar=no,location=no,status=no'
        )
        if (opened === null) setError(t('popupBlocked'))
      }, [health, root, selected, t, isEditorDirty])

      /**
       * Open the Formula Diagram overlay through the global entry point its
       * plugin publishes. When that plugin is not enabled the panel shows a
       * localized error in the existing error strip instead.
       */
      const openFormulaDiagram = useCallback(() => {
        const open = window[FORMULA_OPEN_API]
        if (typeof open !== 'function') {
          setError(t('formulaUnavailable'))
          return
        }
        setError('')
        try {
          const result = open()
          // The current host is synchronous; tolerate an async host without
          // turning an unhandled rejection into a lost error message.
          if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
            Promise.resolve(result).catch(failure => {
              setError(t('formulaOpenFailed') + String(failure?.message ?? failure))
            })
          }
        } catch (failure) {
          setError(t('formulaOpenFailed') + String(failure?.message ?? failure))
        }
      }, [t])

      /** Read the stencil catalog (built-ins + workspace stencils.json5) for the selected workspace. */
      const loadCatalog = useCallback(async () => {
        if (root === '') return
        setCatalogLoading(true)
        setCatalogError('')
        try {
          const data = await api(`/stencils?root=${encodeURIComponent(root)}`)
          if (rootRef.current !== root) return
          setCatalog(data)
        } catch (failure) {
          if (rootRef.current !== root) return
          setCatalog(null)
          setCatalogError(String(failure?.message ?? failure))
        } finally {
          if (rootRef.current === root) setCatalogLoading(false)
        }
      }, [root])

      /** Insert one stencil into the embedded editor at the view centre (selected, draggable group). */
      const insertStencil = useCallback(stencil => {
        const editor = bridgeRef.current
        if (editor === null || typeof editor.insertSnippetsAtViewCenter !== 'function') {
          setError(t('stencilsUnavailable'))
          return
        }
        let result = null
        try {
          result = editor.insertSnippetsAtViewCenter([stencil.tikz], {
            anchor: stencil.anchor && typeof stencil.anchor === 'object' ? stencil.anchor : { x: 0, y: 0 },
            group: true,
          })
        } catch (failure) {
          setError(t('stencilInsertFailed') + String(failure?.message ?? failure))
          return
        }
        if (!result || result.ok !== true) {
          setError(t('stencilInsertFailed') + String((result && result.reason) || ''))
          return
        }
        setError('')
        try { setDirty(editor.getSource() !== baselineRef.current) } catch { /* dirty display is best-effort */ }
        setStencilNote(t('stencilInserted'))
        window.setTimeout(() => {
          setStencilNote(current => (current === t('stencilInserted') ? '' : current))
        }, 6000)
      }, [t])

      /**
       * Save the current canvas selection as a custom workspace stencil: reads
       * the selection source + bounds, appends four edge connection points
       * (sel-north/-east/-south/-west), asks for a name and POSTs it.  The
       * popout palette offers the same flow with a full form instead of prompt().
       */
      const saveSelectionAsStencil = useCallback(async () => {
        const editor = bridgeRef.current
        if (editor === null || typeof editor.getSelectedSourceInfo !== 'function') {
          setError(t('stencilsUnavailable'))
          return
        }
        const workspaceRoot = rootRef.current
        if (workspaceRoot === '') {
          setError(t('noWorkspace'))
          return
        }
        let info = null
        try {
          info = editor.getSelectedSourceInfo()
        } catch (failure) {
          setError(t('stencilInsertFailed') + String(failure?.message ?? failure))
          return
        }
        if (!info || typeof info.text !== 'string' || info.text.trim() === '') {
          setError(t('noSelectionForStencil'))
          return
        }
        const withAnchors = appendAutoAnchors(info.text.trim(), info.bounds ?? null)
        let name = t('stencilDefaultName')
        if (typeof window.prompt === 'function') {
          const answer = window.prompt(t('stencilNamePrompt'), name)
          if (answer === null) return
          if (answer.trim() !== '') name = answer.trim()
        }
        setError('')
        setStencilNote(t('stencilSaving'))
        try {
          const payload = {
            root: workspaceRoot,
            name,
            category: 'custom',
            tikz: withAnchors.text,
            ...(info.center && Number.isFinite(info.center.x) && Number.isFinite(info.center.y)
              ? { anchor: { x: info.center.x, y: info.center.y } }
              : {}),
          }
          const data = await api('/stencils', { method: 'POST', body: JSON.stringify(payload) })
          setCatalog(data)
          setCatalogError('')
          setStencilNote(t('stencilSaved') + (withAnchors.names.length > 0 ? ` (${withAnchors.names.join(' / ')})` : ''))
          window.setTimeout(() => {
            setStencilNote(current => (current.startsWith(t('stencilSaved')) ? '' : current))
          }, 8000)
        } catch (failure) {
          setStencilNote('')
          setError(t('stencilInsertFailed') + String(failure?.message ?? failure))
        }
      }, [t])

      // Load the catalog when the stencil tab is showing; reset it when the workspace changes.
      useEffect(() => {
        if (root === '') return
        setCatalog(null)
        setCatalogError('')
        setStencilFilter('')
        setStencilNote('')
        if (sideTab === 'stencils') void loadCatalog()
      }, [root, sideTab, loadCatalog])

      const filtered = useMemo(() => {
        const query = filter.trim().toLowerCase()
        if (query === '') return files
        return files.filter(file => file.path.toLowerCase().includes(query))
      }, [files, filter])

      const editorUrl = useMemo(() => {
        if (health === null || root === '' || selected === '') return ''
        const query = new URLSearchParams({ root, path: selected, embed: '1' })
        return `${health.editorPath}?${query.toString()}&v=${nonce}`
      }, [health, root, selected, nonce])

      const buildPreviewUrl = useMemo(() => {
        const outputs = buildState === null ? null : buildState.outputs
        if (outputs === null || outputs === undefined) return ''
        const chosen = outputs.svg && outputs.svg.exists ? outputs.svg : (outputs.png && outputs.png.exists ? outputs.png : null)
        if (chosen === null) return ''
        return `${API}/raw?root=${encodeURIComponent(root)}&path=${encodeURIComponent(chosen.path)}&t=${encodeURIComponent(String(chosen.mtimeMs ?? Date.now()))}`
      }, [buildState, root])

      const buildLog = buildState === null
        ? ''
        : [buildState.stdout, buildState.stderr].filter(part => typeof part === 'string' && part.trim() !== '').join('\n')
      const buildTitle = buildState === null
        ? ''
        : buildState.phase === 'running'
          ? t('buildRunning')
          : buildState.phase === 'ok'
            ? `${t('buildOk')}${typeof buildState.durationMs === 'number' ? ` (${buildState.durationMs} ms)` : ''}`
            : buildState.phase === 'timeout'
              ? t('buildTimeout')
              : buildState.phase === 'failed'
                ? `${t('buildFailed')}${buildState.exitCode === null ? '' : ` (exit ${buildState.exitCode})`}`
                : `${t('buildError')}${buildState.message === '' ? '' : `: ${buildState.message}`}`
      const buildTone = buildState === null
        ? ''
        : buildState.phase === 'ok'
          ? ' is-ok'
          : buildState.phase === 'running'
            ? ''
            : ' is-bad'
      const footerHint = bridge === 'ready'
        ? t('bridgeHint')
        : stubEditor
          ? t('stubHint')
          : selected === ''
            ? t('editorHint')
            : bridge === 'connecting'
              ? t('bridgeConnecting')
              : t('bridgeUnavailable')

      const hasWorkspace = workspaces.length > 0

      // Stencil palette data (computed per render; the catalog is small).
      const stencilCategories = (() => {
        const out = []
        const seen = new Set()
        for (const category of (catalog && Array.isArray(catalog.categories) ? catalog.categories : [])) {
          if (category === null || typeof category !== 'object' || typeof category.id !== 'string' || seen.has(category.id)) continue
          seen.add(category.id)
          out.push({
            id: category.id,
            label: typeof category.label === 'string' && category.label !== '' ? category.label : category.id,
            glyph: typeof category.glyph === 'string' ? category.glyph : '',
          })
        }
        if (!seen.has('custom')) out.push({ id: 'custom', label: t('customCategory'), glyph: '★' })
        return out
      })()
      const allStencils = catalog && Array.isArray(catalog.stencils)
        ? catalog.stencils.filter(stencil => stencil !== null && typeof stencil === 'object' && typeof stencil.id === 'string')
        : []
      const stencilQuery = stencilFilter.trim().toLowerCase()
      const stencilLabelById = new Map(stencilCategories.map(category => [category.id, category.label]))
      const stencilGlyphById = new Map(stencilCategories.map(category => [category.id, category.glyph]))
      const matchingStencils = stencilQuery === ''
        ? allStencils
        : allStencils.filter(stencil => [stencil.name, stencil.description, stencil.id, stencil.category, stencilLabelById.get(stencil.category) || '']
          .filter(part => typeof part === 'string').join(' ').toLowerCase().includes(stencilQuery))
      const stencilCategoryOrder = [...stencilCategories.map(category => category.id)]
      for (const stencil of matchingStencils) {
        if (typeof stencil.category === 'string' && stencil.category !== '' && !stencilCategoryOrder.includes(stencil.category)) stencilCategoryOrder.push(stencil.category)
      }
      const stencilGroups = stencilCategoryOrder
        .map(categoryId => ({
          id: categoryId,
          label: stencilLabelById.get(categoryId) || categoryId || t('customCategory'),
          items: matchingStencils.filter(stencil => stencil.category === categoryId),
        }))
        .filter(group => group.items.length > 0)
      const sideTabButton = (id, label) => h('button', {
        key: id,
        type: 'button',
        role: 'tab',
        'aria-selected': sideTab === id ? 'true' : 'false',
        className: 'dsh-tikz-tab' + (sideTab === id ? ' is-active' : ''),
        onClick: () => setSideTab(id),
      }, label)

      return h(Fragment, null,
        h('style', null, PAGE_CSS),
        h('div', { className: 'dsh-tikz-page' },
          h('div', { className: 'dsh-tikz-head' },
            h('h1', { className: 'dsh-tikz-title' }, t('title')),
            hasWorkspace ? h('label', { className: 'dsh-tikz-ws' },
              h('span', null, t('workspace')),
              h('select', {
                className: 'dsh-tikz-select',
                value: root,
                'aria-label': t('workspace'),
                onChange: event => {
                  void changeRoot(event.target.value)
                },
              }, workspaces.map(workspace => h('option', { key: workspace.path, value: workspace.path }, `${workspace.title} — ${workspace.path}`)))) : null,
            dirty ? h('span', { className: 'dsh-tikz-dirty', role: 'status' }, t('dirty')) : null,
            h('span', { className: 'dsh-tikz-spacer' }),
            h('button', { type: 'button', className: 'dsh-tikz-btn', onClick: () => { void refreshFiles() }, disabled: !hasWorkspace || loading }, t('refresh')),
            h('button', { type: 'button', className: 'dsh-tikz-btn', onClick: reloadEditor, disabled: selected === '' }, t('reload')),
            health !== null && selected !== ''
              ? h('button', { type: 'button', className: 'dsh-tikz-btn', onClick: openPopout, disabled: busy }, t('newWindow'))
              : null,
            bridge === 'ready'
              ? h('button', { type: 'button', className: 'dsh-tikz-btn is-primary', onClick: () => { void saveToProject() }, disabled: busy }, saving ? t('saving') : t('save'))
              : null,
            bridge === 'ready'
              ? h('button', { type: 'button', className: 'dsh-tikz-btn', onClick: () => { void buildFigure() }, disabled: busy }, buildPhase === 'running' ? t('building') : t('build'))
              : null,
            bridge === 'ready' && selected !== ''
              ? h('button', {
                type: 'button',
                className: 'dsh-tikz-btn',
                title: t('formulaDiagramHint'),
                'aria-haspopup': 'dialog',
                onClick: openFormulaDiagram,
              }, t('formulaDiagram'))
              : null),
          error !== ''
            ? h('div', { className: 'dsh-tikz-error', role: 'alert' },
              h('span', { className: 'dsh-tikz-error-text' }, error),
              h('button', {
                type: 'button',
                className: 'dsh-tikz-btn',
                onClick: () => {
                  setError('')
                  void refreshFiles()
                },
              }, t('retry')))
            : null,
          h('div', { className: 'dsh-tikz-main' },
            h('aside', { className: 'dsh-tikz-side', 'aria-label': sideTab === 'files' ? t('files') : t('stencilsTab') },
              h('div', { className: 'dsh-tikz-side-head' },
                h('div', { className: 'dsh-tikz-tabs', role: 'tablist', 'aria-label': t('sideTabs') },
                  sideTabButton('files', t('filesTab')),
                  sideTabButton('stencils', t('stencilsTab'))),
                h('span', { className: 'dsh-tikz-count' }, sideTab === 'files' ? `${files.length}` : `${matchingStencils.length}`)),
              sideTab === 'files'
                ? h(Fragment, null,
                  h('div', { className: 'dsh-tikz-search-wrap' },
                    h('input', {
                      className: 'dsh-tikz-input',
                      type: 'search',
                      value: filter,
                      placeholder: t('search'),
                      'aria-label': t('search'),
                      onChange: event => setFilter(event.target.value),
                    })),
                  h('div', { className: 'dsh-tikz-list', role: 'list' },
                    loading
                      ? h('div', { className: 'dsh-tikz-empty-list' }, t('loading'))
                      : !hasWorkspace
                        ? h('div', { className: 'dsh-tikz-empty-list' }, t('noWorkspace'))
                        : files.length === 0
                          ? h('div', { className: 'dsh-tikz-empty-list' }, t('noFiles'))
                          : filtered.length === 0
                            ? h('div', { className: 'dsh-tikz-empty-list' }, t('filterEmpty'))
                            : filtered.map(file => h('button', {
                              key: file.path,
                              type: 'button',
                              role: 'listitem',
                              title: file.path,
                              className: 'dsh-tikz-file' + (file.path === selected ? ' is-active' : ''),
                              'aria-current': file.path === selected ? 'true' : undefined,
                              onClick: () => selectFile(file.path),
                            },
                            h('span', { className: 'dsh-tikz-file-name' }, file.name),
                            file.dir !== '' ? h('span', { className: 'dsh-tikz-file-dir' }, file.dir) : null))))
                : h(Fragment, null,
                  h('div', { className: 'dsh-tikz-search-wrap' },
                    h('input', {
                      className: 'dsh-tikz-input',
                      type: 'search',
                      value: stencilFilter,
                      placeholder: t('searchStencils'),
                      'aria-label': t('searchStencils'),
                      onChange: event => setStencilFilter(event.target.value),
                    })),
                  h('div', { className: 'dsh-tikz-stencil-save-wrap' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-tikz-btn is-primary dsh-tikz-stencil-save',
                      disabled: bridge !== 'ready' || busy,
                      title: t('stencilSaveSelectionHint'),
                      onClick: () => { void saveSelectionAsStencil() },
                    }, t('stencilSaveSelection'))),
                  h('div', { className: 'dsh-tikz-list', role: 'list', 'aria-label': t('stencilsTab') },
                    catalogLoading && catalog === null
                      ? h('div', { className: 'dsh-tikz-empty-list' }, t('stencilsLoading'))
                      : catalogError !== '' && catalog === null
                        ? h('div', { className: 'dsh-tikz-empty-list' }, t('stencilsError') + catalogError)
                        : catalog === null
                          ? h('div', { className: 'dsh-tikz-empty-list' }, t('stencilsLoading'))
                          : allStencils.length === 0
                            ? h('div', { className: 'dsh-tikz-empty-list' }, t('stencilsEmpty'))
                            : matchingStencils.length === 0
                              ? h('div', { className: 'dsh-tikz-empty-list' }, t('stencilsFilterEmpty'))
                              : [
                                  stencilNote !== ''
                                    ? h('div', { key: 'stencil-note', className: 'dsh-tikz-stencil-note', role: 'status' }, stencilNote)
                                    : null,
                                  ...(Array.isArray(catalog.warnings) ? catalog.warnings : []).map((warning, index) =>
                                    h('div', { key: `stencil-warn-${index}`, className: 'dsh-tikz-stencil-note is-warn' }, String(warning))),
                                  ...stencilGroups.flatMap(group => [
                                    h('div', { key: `stencil-cat-${group.id}`, className: 'dsh-tikz-stencil-cat' },
                                      h('span', null, group.label),
                                      h('span', { className: 'dsh-tikz-count' }, String(group.items.length))),
                                    ...group.items.map(stencil => h('button', {
                                      key: stencil.id,
                                      type: 'button',
                                      role: 'listitem',
                                      className: 'dsh-tikz-stencil',
                                      disabled: bridge !== 'ready' || busy,
                                      title: bridge !== 'ready' || busy ? t('bridgeConnecting') : stencil.name,
                                      onClick: () => insertStencil(stencil),
                                    },
                                    h('span', { className: 'dsh-tikz-stencil-glyph' },
                                      typeof stencil.glyph === 'string' && stencil.glyph !== '' ? stencil.glyph : (stencilGlyphById.get(stencil.category) || '◆')),
                                    h('span', { className: 'dsh-tikz-stencil-text' },
                                      h('span', { className: 'dsh-tikz-stencil-name' },
                                        stencil.name,
                                        stencil.source === 'user' ? h('span', { className: 'dsh-tikz-stencil-badge' }, t('stencilCustom')) : null),
                                      typeof stencil.description === 'string' && stencil.description !== ''
                                        ? h('span', { className: 'dsh-tikz-stencil-desc' }, stencil.description)
                                        : null))),
                                  ]),
                                ]),
                  h('div', { className: 'dsh-tikz-stencil-hint' }, t('stencilsHint')))),
            h('section', { className: 'dsh-tikz-view', 'aria-label': t('panel') },
              loading
                ? h('div', { className: 'dsh-tikz-empty' }, t('loading'))
                : !hasWorkspace
                  ? h('div', { className: 'dsh-tikz-empty' }, t('noWorkspace'))
                  : selected === ''
                    ? h('div', { className: 'dsh-tikz-empty' }, t('selectFile'))
                    : editorUrl === ''
                      ? h('div', { className: 'dsh-tikz-empty' }, t('loading'))
                      : h(Fragment, null,
                        bridge === 'ready'
                          ? h('div', { className: 'dsh-tikz-note', role: 'note' }, saveMode === 'raw' ? t('rawFallback') : t('visualWarning'))
                          : null,
                        formulaNote !== ''
                          ? h('div', { className: 'dsh-tikz-note', role: 'status' }, formulaNote)
                          : null,
                        h('div', { className: 'dsh-tikz-frame-wrap' },
                          h('iframe', {
                            ref: iframeRef,
                            key: `${root}|${selected}|${nonce}`,
                            className: 'dsh-tikz-frame',
                            title: `${t('panel')} — ${selected}`,
                            src: editorUrl,
                            allow: 'clipboard-read; clipboard-write',
                            onLoad: () => { void attachBridge() },
                          })),
                        buildState === null
                          ? null
                          : h('div', { className: 'dsh-tikz-build', role: 'status' },
                            h('div', { className: 'dsh-tikz-build-head' },
                              h('span', { className: 'dsh-tikz-build-title' + buildTone }, buildTitle),
                              h('span', { className: 'dsh-tikz-spacer' }),
                              buildPreviewUrl === ''
                                ? null
                                : h('a', { className: 'dsh-tikz-link', href: buildPreviewUrl, target: '_blank', rel: 'noreferrer' }, t('preview')),
                              h('button', { type: 'button', className: 'dsh-tikz-btn', onClick: () => setBuildState(null) }, t('close'))),
                            buildPreviewUrl === ''
                              ? null
                              : h('div', { className: 'dsh-tikz-build-preview' },
                                h('img', { src: buildPreviewUrl, alt: `${t('preview')} — ${selected}` })),
                            buildLog === '' ? null : h('pre', { className: 'dsh-tikz-build-log' }, buildLog))))),
          h('div', { className: 'dsh-tikz-foot' },
            h('span', null, footerHint),
            h('span', { className: 'dsh-tikz-spacer' }),
            h('span', { title: t('workspaceHint') }, health?.buildScript ?? ''))))
    }

    /**
     * One row of the sidebar's More menu: opens the TikZ editor main panel.
     * The owner passes the menu dismissal callback and the standard panel hooks.
     */
    function FoldedPanelRow(props) {
      const safe = props === null || props === undefined ? {} : props
      const t = typeof safe.t === 'function' ? safe.t : key => key
      const dismiss = typeof safe.onDismiss === 'function' ? safe.onDismiss : () => {}
      const openPanel = typeof safe.openPanel === 'function' ? safe.openPanel : () => {}
      let active = false
      if (typeof safe.usePanelInfo === 'function') {
        active = safe.usePanelInfo(info => info !== null && info !== undefined && info.activePanelId === PANEL_ID) === true
      }
      return h(Fragment, null,
        h('style', null, PAGE_CSS),
        h('button', {
          type: 'button',
          className: 'dsh-tikz-more-row' + (active ? ' is-active' : ''),
          'aria-current': active ? 'page' : undefined,
          onClick: () => {
            dismiss()
            openPanel()
          },
        },
        h('span', { className: 'dsh-tikz-more-icon', 'aria-hidden': 'true' }, h(PanelGlyph, { size: 16 })),
        h('span', { className: 'dsh-tikz-more-label' }, t('panel')),
        active ? h('span', { className: 'dsh-tikz-more-check', 'aria-hidden': 'true' }, '✓') : null))
    }

    /** Contribute the folded sidebar entry and the main panel it opens. */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'tikz-editor: dictionaries')
      const t = ctx.locale.bind(NS)
      ctx.slots.inject('sidebar.panellist.actions', () => ctx.slots.register({
        name: 'sidebar.panellist.actions',
        id: PANEL_ID,
        order: -12,
        locale: NS,
        inject: () => ({
          openPanel: () => {
            ctx.layout.selectPanel(PANEL_ID)
          },
        }),
      }, FoldedPanelRow))
      ctx.slots.inject('main', () => ctx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
      }, props => h(TikzEditorPage, { ...props, t: props.t ?? t })))
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply,
      __internals: {
        EN, ZH, NS, PANEL_ID, API, PAGE_CSS, PanelGlyph, FoldedPanelRow, TikzEditorPage, api, pickWorkspaceForCwd,
        FORMULA_OPEN_API, INSERT_API, insertFragmentViaBridge, createInsertHandler, exposeInsertApi,
      },
    }
  },
})

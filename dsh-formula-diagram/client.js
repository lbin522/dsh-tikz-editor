/**
 * Browser half of the Formula Diagram bundle (@local/formula-diagram).
 *
 * A plain-JS DSH Client plugin (no build step): it contributes one folded
 * sidebar "More" row and one full main panel. The panel is a standalone
 * equation/dataflow workbench — it never touches another plugin's DOM or
 * imports another package. React comes from the browser module table; the
 * generator engine is loaded from the Host half at runtime:
 *
 *   /x-formula-diagram/lib/core.mjs       renderSource(source, {format}) -> Result
 *   /x-formula-diagram/lib/examples.mjs   EXAMPLES / DEFAULT_EXAMPLE_ID
 *   /x-formula-diagram/api/health         {ok, version, outputDir, ...}
 *   /x-formula-diagram/api/workspaces     {ok, workspaces:[{path,title,source}]}
 *   /x-formula-diagram/api/save           POST {root, source, name, overwrite?}
 *
 * Preview safety: the renderer produces a self-contained, escaped SVG; the
 * panel shows it through an `<img>` data URL (never through innerHTML), so it
 * cannot execute scripts or be affected by page CSS. All other output is
 * rendered as React text. UI chrome uses only `--dsw-alias-*` tokens; the
 * preview paper is deliberately fixed white/ink per DESIGN.md §2.4/§3.
 *
 * v0.2: the plugin also registers a frame-wide `shell.overlay` host
 * (`formula-diagram.overlay`) that publishes `window.__DSH_FORMULA_DIAGRAM_OPEN__`
 * / `window.__DSH_FORMULA_DIAGRAM_CLOSE__` for the TikZ editor. While open it
 * renders the same page in a full-screen dialog with an extra "Insert into
 * current TikZ figure" action: it regenerates the fragment through
 * `renderSource(source, {fragment:true})`, calls
 * `window.__DSH_TIKZ_EDITOR_INSERT__({tikz, anchor:{x:0,y:0}, group:true})`,
 * closes on `{ok:true}`, and keeps the overlay open with the reason on failure.
 */
window.__ModuleLoader__.load({
  id: '@local/formula-diagram',
  factory(require) {
    const React = require('react')
    const { useEffect, useMemo, useRef, useState } = React
    const h = React.createElement
    const { Fragment } = React

    /** Locale namespace and ids shared by the sidebar row and the main panel. */
    const NS = 'formulaDiagram'
    const PANEL_ID = 'formula-diagram'
    /** Host API and library prefixes (same origin as the DSH page). */
    const API = '/x-formula-diagram/api'
    const LIB = '/x-formula-diagram/lib'
    const CORE_URL = `${LIB}/core.mjs`
    const EXAMPLES_URL = `${LIB}/examples.mjs`
    const ROOT_KEY = 'dsh.formula-diagram.root'
    /** `shell.overlay` entry + globals shared with the TikZ editor (v0.2 spec §6). */
    const OVERLAY_ID = 'formula-diagram.overlay'
    const OVERLAY_ORDER = 100
    const OPEN_API = '__DSH_FORMULA_DIAGRAM_OPEN__'
    const CLOSE_API = '__DSH_FORMULA_DIAGRAM_CLOSE__'
    const INSERT_API = '__DSH_TIKZ_EDITOR_INSERT__'
    const DEFAULT_OUTPUT_DIR = 'design_solution/figures/formula'
    const DEFAULT_NAME = 'formula-diagram'
    const DEFAULT_DEBOUNCE_MS = 250
    /** Minimum width (px) the preview image keeps before scrolling horizontally. */
    const PREVIEW_MIN_WIDTH = 600

    /** Used only when examples.mjs cannot be loaded, so the editor is never dead. */
    const STARTER_SOURCE = `# Quick start: y = a * x + b
y = a * x + b

@title "Formula diagram"
@inputs a, x, b
@outputs y
`

    /** English dictionary. Every visible string goes through the locale service. */
    const EN = {
      panel: 'Formula diagram',
      title: 'Formula Diagram',
      subtitle: 'Turn equations and dataflow into a clean black-and-white signal-flow diagram.',
      workspace: 'Workspace',
      workspacePlaceholder: 'Select a workspace…',
      workspaceLoading: 'Loading workspaces…',
      workspaceLoadFailed: 'Could not load workspaces: {message}',
      noWorkspace: 'No workspace is available for saving. Register the project as a DSH workspace or configure extraRoots for this plugin.',
      retry: 'Retry',
      engineReady: 'Engine ready',
      engineLoading: 'Loading engine…',
      engineUnavailable: 'Engine unavailable',
      apiUnavailable: 'The Formula Diagram host API is unavailable. Check that the plugin is installed and enabled.',
      apiUnreachable: 'The host API is unreachable: {detail}',
      authRequired: 'Sign-in is required. Reload the DSH page and try again.',
      requestFailed: 'Request failed (HTTP {status}).',
      requestFailedWith: 'Request failed: {message}',
      networkError: 'network error',
      engineBadModule: 'The diagram engine module is missing renderSource().',
      engineBadOutput: 'The diagram engine returned no usable SVG.',
      examples: 'Examples',
      examplesLoading: 'Loading examples…',
      examplesLoadFailed: 'Could not load examples: {message}',
      examplesEmpty: 'The examples module contains no usable examples.',
      examplesStarterNote: 'A built-in starter source is loaded so you can keep editing.',
      editor: 'Source',
      editorHint: 'Edit the source; the preview updates as you type.',
      editorPlaceholder: 'Type equations and directives here…',
      diagnostics: 'Diagnostics',
      diagnosticsNone: 'No errors or warnings.',
      diagnosticsPending: 'Checking source…',
      severityError: 'Error',
      severityWarning: 'Warning',
      atLine: 'line {line}',
      atLineColumn: 'line {line}, col {column}',
      helpSummary: 'Syntax help',
      helpStatementsTitle: 'Statements & delays',
      helpDef: 'Combinational definition; a delay [n-k] inserts k DFFs.',
      helpReg: 'Register: q is the DFF output and the right-hand side drives D.',
      helpMulti: 'One multi-output block; square brackets work too.',
      helpDff: 'Explicit one-cycle DFF primitives; each call returns Q.',
      helpOpsTitle: 'Expressions',
      helpArith: 'Add, subtract, multiply and divide; division draws an inv block plus a multiplier.',
      helpPowers: 'Square, inverse, square root and constant powers lower to blocks.',
      helpCalls: 'Any other call becomes a labelled block; built-in operations share common subexpressions.',
      helpDirectivesTitle: 'Directives & comments',
      helpTitle: 'Figure title; metadata only, shown above the preview.',
      helpPorts: 'Exact ordered input and output lists.',
      helpLabel: 'Display label; _ and ^ make sub/superscripts and \\n breaks a line.',
      helpComments: 'A hash starts a comment; // is not a comment.',
      helpFeedback: 'A delay on the output closes a feedback loop through a DFF.',
      nameLabel: 'File name',
      namePlaceholder: 'formula-diagram',
      save: 'Save to workspace',
      saving: 'Saving…',
      copyTikz: 'Copy TikZ',
      downloadSvg: 'Download SVG',
      downloadTikz: 'Download TikZ',
      saveHint: 'Saves the .tex and .svg files under {dir} in the selected workspace.',
      saveBlockedInvalid: 'Fix the errors in the source before saving or exporting.',
      saveBlockedNoWorkspace: 'Select a workspace to save to.',
      tikzUnavailable: 'TikZ output is unavailable for this source.',
      overwriteConfirm: 'These files already exist in the workspace:\n{files}\n\nOverwrite them?',
      overwriteConfirmNoFiles: 'The target files already exist in the workspace. Overwrite them?',
      overwriteCancelled: 'Not overwritten: the existing files were kept.',
      saved: 'Saved to the workspace.',
      savedFiles: 'Saved: {files}',
      saveFailed: 'Save failed: {message}',
      overlayTitle: 'Formula Diagram — insert into current TikZ figure',
      overlayMode: 'TikZ insert mode',
      overlayHint: 'Generate the diagram, then insert a self-contained TikZ fragment at the view center of the open figure.',
      close: 'Close',
      insertTikz: 'Insert into current TikZ figure',
      inserting: 'Inserting…',
      insertHint: 'Inserts a self-contained TikZ fragment at the view center of the open figure.',
      insertNoTarget: 'No TikZ editor target is connected. Open a figure in the TikZ editor, then open Formula Diagram from there.',
      insertBlockedInvalid: 'Fix the errors in the source before inserting.',
      insertFailed: 'Insert failed: {reason}',
      insertFailedGeneric: 'Insert failed.',
      insertBadFragment: 'The diagram engine returned no TikZ fragment for this source.',
      insertDone: 'Inserted into the current TikZ figure.',
      copiedTikz: 'TikZ copied to the clipboard.',
      copyFailed: 'Could not copy automatically. Use Download TikZ instead.',
      downloadedSvg: 'Downloaded {file}.',
      downloadedTikz: 'Downloaded {file}.',
      downloadFailed: 'Could not start the download in this browser.',
      preview: 'Preview',
      previewAlt: 'Formula diagram preview',
      paperKicker: 'Signal-flow diagram',
      untitled: 'Untitled diagram',
      previewLoading: 'Preparing preview…',
      previewEmpty: 'The preview appears here as you type.',
      previewInvalidTitle: 'No preview yet',
      previewInvalidEmpty: 'Fix the errors on the left to see the diagram.',
      previewEngineTitle: 'Preview unavailable',
      previewEngineEmpty: 'The diagram engine could not be loaded. Check that the plugin host is mounted, then retry.',
      metaLine: '{nodes} nodes · {dffs} DFFs · {inputs} inputs → {outputs} outputs',
      metaStale: 'stale preview',
      metaUpdating: 'updating…',
      staleBanner: 'Preview is stale — the current source has errors. Showing the last valid diagram.',
      staleEngineBanner: 'Preview is stale — the engine failed. Showing the last valid diagram.',
    }

    /** Chinese dictionary, key-for-key identical to EN. */
    const ZH = {
      panel: '公式成图',
      title: '公式成图',
      subtitle: '把数学表达式与数据流画成干净的黑白信号流图。',
      workspace: '工作区',
      workspacePlaceholder: '选择工作区…',
      workspaceLoading: '正在读取工作区…',
      workspaceLoadFailed: '读取工作区失败：{message}',
      noWorkspace: '没有可用于保存的工作区。请把项目注册为 DSH 工作区，或为本插件配置 extraRoots。',
      retry: '重试',
      engineReady: '引擎就绪',
      engineLoading: '正在加载引擎…',
      engineUnavailable: '引擎不可用',
      apiUnavailable: '公式成图 Host API 不可用。请确认插件已安装并启用。',
      apiUnreachable: '无法连接 Host API：{detail}',
      authRequired: '需要登录 DSH 页面。请刷新页面后重试。',
      requestFailed: '请求失败（HTTP {status}）。',
      requestFailedWith: '请求失败：{message}',
      networkError: '网络错误',
      engineBadModule: '绘图引擎模块缺少 renderSource()。',
      engineBadOutput: '绘图引擎没有返回可用的 SVG。',
      examples: '示例',
      examplesLoading: '正在加载示例…',
      examplesLoadFailed: '加载示例失败：{message}',
      examplesEmpty: '示例模块中没有可用的示例。',
      examplesStarterNote: '已载入内置起始源码，可继续编辑。',
      editor: '源码',
      editorHint: '编辑源码，预览会随输入自动更新。',
      editorPlaceholder: '在此输入方程与指令…',
      diagnostics: '诊断',
      diagnosticsNone: '没有错误或警告。',
      diagnosticsPending: '正在检查源码…',
      severityError: '错误',
      severityWarning: '警告',
      atLine: '第 {line} 行',
      atLineColumn: '第 {line} 行，第 {column} 列',
      helpSummary: '语法速查',
      helpStatementsTitle: '语句与延迟',
      helpDef: '组合定义；延迟 [n-k] 会自动插入 k 个 DFF。',
      helpReg: '寄存器：q 为 DFF 输出，右侧表达式驱动 D。',
      helpMulti: '一个多输出块；也支持方括号写法。',
      helpDff: '显式一周期 DFF 原语，每次调用返回 Q。',
      helpOpsTitle: '表达式',
      helpArith: '加、减、乘、除；除法会画成 inv 块加一个乘法器。',
      helpPowers: '平方、倒数、平方根与常数幂会降为功能块。',
      helpCalls: '其他函数调用会画成带标签的功能块；内置运算会共享公共子表达式。',
      helpDirectivesTitle: '指令与注释',
      helpTitle: '图标题；仅作元数据，显示在预览上方。',
      helpPorts: '精确指定输入与输出的顺序。',
      helpLabel: '显示标签；_ 与 ^ 表示下标/上标，\\n 换行。',
      helpComments: '# 开始注释；// 不是注释。',
      helpFeedback: '对输出加延迟即可通过 DFF 形成反馈环路。',
      nameLabel: '文件名',
      namePlaceholder: 'formula-diagram',
      save: '保存到工作区',
      saving: '保存中…',
      copyTikz: '复制 TikZ',
      downloadSvg: '下载 SVG',
      downloadTikz: '下载 TikZ',
      saveHint: '保存到所选工作区 {dir} 下的 .tex 与 .svg 文件。',
      saveBlockedInvalid: '请先修正源码中的错误，再保存或导出。',
      saveBlockedNoWorkspace: '请选择要保存到的工作区。',
      tikzUnavailable: '当前源码没有可用的 TikZ 输出。',
      overwriteConfirm: '工作区中已存在以下文件：\n{files}\n\n要覆盖它们吗？',
      overwriteConfirmNoFiles: '目标文件在工作区中已存在。要覆盖它们吗？',
      overwriteCancelled: '未覆盖：已保留现有文件。',
      saved: '已保存到工作区。',
      savedFiles: '已保存：{files}',
      saveFailed: '保存失败：{message}',
      overlayTitle: '公式成图——插入当前 TikZ 图',
      overlayMode: 'TikZ 插入模式',
      overlayHint: '生成图后，把自包含的 TikZ 片段插入当前打开图的视图中心。',
      close: '关闭',
      insertTikz: '插入当前 TikZ 图',
      inserting: '插入中…',
      insertHint: '把自包含的 TikZ 片段插入当前打开图的视图中心。',
      insertNoTarget: '未连接 TikZ 编辑器。请先在 TikZ 编辑器中打开一张图，再从那里打开公式成图。',
      insertBlockedInvalid: '请先修正源码中的错误，再插入。',
      insertFailed: '插入失败：{reason}',
      insertFailedGeneric: '插入失败。',
      insertBadFragment: '绘图引擎没有为当前源码返回 TikZ 片段。',
      insertDone: '已插入当前 TikZ 图。',
      copiedTikz: '已把 TikZ 复制到剪贴板。',
      copyFailed: '无法自动复制，请改用“下载 TikZ”。',
      downloadedSvg: '已下载 {file}。',
      downloadedTikz: '已下载 {file}。',
      downloadFailed: '当前浏览器无法开始下载。',
      preview: '预览',
      previewAlt: '公式成图预览',
      paperKicker: '信号流图',
      untitled: '未命名图',
      previewLoading: '正在生成预览…',
      previewEmpty: '预览会随输入显示在这里。',
      previewInvalidTitle: '暂无预览',
      previewInvalidEmpty: '修正左侧的错误后即可看到图。',
      previewEngineTitle: '无法预览',
      previewEngineEmpty: '绘图引擎加载失败。请确认插件 Host 已挂载，然后重试。',
      metaLine: '{nodes} 个节点 · {dffs} 个 DFF · {inputs} 个输入 → {outputs} 个输出',
      metaStale: '预览已过期',
      metaUpdating: '更新中…',
      staleBanner: '预览已过期——当前源码有错误，显示的是上一次有效的图。',
      staleEngineBanner: '预览已过期——引擎加载失败，显示的是上一次有效的图。',
    }

    const PAGE_CSS = `
.dsh-fd-page {
  display: flex; flex-direction: column; flex: 1 1 auto; height: 100%; min-height: 0; box-sizing: border-box;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);
}
.dsh-fd-head {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 10px 18px; flex: none; flex-wrap: wrap;
  padding: 12px 16px 11px; border-bottom: 1px solid var(--dsw-alias-border-l1);
}
.dsh-fd-head-main { min-width: 0; flex: 1 1 280px; }
.dsh-fd-title { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -0.01em; white-space: nowrap; }
.dsh-fd-subtitle { margin: 3px 0 0; font-size: 12px; line-height: 1.45; color: var(--dsw-alias-label-secondary); }
.dsh-fd-head-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; min-width: 0; }
.dsh-fd-ws { display: inline-flex; align-items: center; gap: 6px; min-width: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dsh-fd-ws-label { white-space: nowrap; }
.dsh-fd-select {
  height: 28px; max-width: 340px; min-width: 150px; padding: 0 8px; border-radius: 6px; font: inherit; font-size: 12px;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2);
}
.dsh-fd-select:disabled { opacity: 0.6; }
.dsh-fd-engine {
  display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 8px; border-radius: 999px;
  font-size: 11px; line-height: 1; white-space: nowrap; color: var(--dsw-alias-label-secondary);
  background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1);
}
.dsh-fd-engine.is-ready { color: var(--dsw-alias-state-success-primary); }
.dsh-fd-engine.is-error { color: var(--dsw-alias-state-error-primary); }
.dsh-fd-engine-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none; }
.dsh-fd-engine.is-loading .dsh-fd-engine-dot { background: var(--dsw-alias-label-tertiary); }
.dsh-fd-engine .dsh-fd-btn { height: 22px; padding: 0 6px; font-size: 10.5px; }
.dsh-fd-notice {
  display: flex; align-items: center; gap: 10px; flex: none; padding: 8px 16px; font-size: 12px; line-height: 1.5;
  border-bottom: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
}
.dsh-fd-notice.is-error { color: var(--dsw-alias-state-error-primary); }
.dsh-fd-notice-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.dsh-fd-body {
  display: grid; grid-template-columns: minmax(320px, 420px) minmax(0, 1fr); align-items: start; gap: 14px;
  flex: 1 1 auto; min-height: 0; overflow: auto; padding: 14px 16px 20px; box-sizing: border-box;
}
.dsh-fd-col-left { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.dsh-fd-col-right { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.dsh-fd-section { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
.dsh-fd-section-head { display: flex; align-items: baseline; gap: 8px; }
.dsh-fd-h3 { margin: 0; font-size: 11px; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; color: var(--dsw-alias-label-secondary); }
.dsh-fd-count { font-size: 10.5px; font-weight: 600; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); border-radius: 999px; padding: 1px 6px; }
.dsh-fd-muted-line { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dsh-fd-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.dsh-fd-chip {
  height: 26px; padding: 0 10px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11.5px;
  cursor: pointer; white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis;
}
.dsh-fd-chip:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.dsh-fd-chip.is-active { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); font-weight: 600; }
.dsh-fd-example-hint { margin: 0; font-size: 11.5px; line-height: 1.5; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.dsh-fd-inline-error { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-state-error-primary); }
.dsh-fd-inline-error-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.dsh-fd-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.dsh-fd-label { font-size: 11px; font-weight: 650; letter-spacing: 0.06em; text-transform: uppercase; color: var(--dsw-alias-label-secondary); }
.dsh-fd-textarea {
  width: 100%; min-height: 280px; box-sizing: border-box; resize: vertical; padding: 10px 11px; border-radius: 8px;
  font: 12.5px/1.65 "JetBrains Mono", "DejaVu Sans Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2);
  tab-size: 2; white-space: pre; overflow: auto; caret-color: var(--dsw-alias-brand-primary);
}
.dsh-fd-textarea::placeholder { color: var(--dsw-alias-label-tertiary); }
.dsh-fd-field-hint { margin: 0; font-size: 11px; line-height: 1.45; color: var(--dsw-alias-label-tertiary); }
.dsh-fd-diag-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.dsh-fd-diag-item { padding: 7px 9px; border-radius: 7px; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-left-width: 3px; }
.dsh-fd-diag-item.is-error { border-left-color: var(--dsw-alias-state-error-primary); }
.dsh-fd-diag-item.is-warning { border-left-color: var(--dsw-alias-state-warn-primary); }
.dsh-fd-diag-top { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-bottom: 2px; }
.dsh-fd-diag-sev { font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
.dsh-fd-diag-item.is-error .dsh-fd-diag-sev { color: var(--dsw-alias-state-error-primary); }
.dsh-fd-diag-item.is-warning .dsh-fd-diag-sev { color: var(--dsw-alias-state-warn-primary); }
.dsh-fd-diag-code { font: 10.5px/1.4 "JetBrains Mono", "DejaVu Sans Mono", ui-monospace, monospace; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); border-radius: 4px; padding: 1px 5px; }
.dsh-fd-diag-loc { font-size: 10.5px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.dsh-fd-diag-msg { margin: 0; font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.dsh-fd-help { border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.dsh-fd-help > summary { list-style: none; display: flex; align-items: center; gap: 8px; cursor: pointer; padding: 8px 10px; font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-secondary); user-select: none; }
.dsh-fd-help > summary::-webkit-details-marker { display: none; }
.dsh-fd-help > summary::before { content: '▸'; font-size: 10px; color: var(--dsw-alias-label-tertiary); }
.dsh-fd-help[open] > summary::before { content: '▾'; }
.dsh-fd-help-body { display: flex; flex-direction: column; gap: 10px; padding: 2px 11px 12px; border-top: 1px solid var(--dsw-alias-border-l1); }
.dsh-fd-help-group { display: flex; flex-direction: column; gap: 5px; }
.dsh-fd-help-title { margin: 8px 0 0; font-size: 11px; font-weight: 650; color: var(--dsw-alias-label-secondary); letter-spacing: 0.04em; text-transform: uppercase; }
.dsh-fd-help-row { display: flex; flex-direction: column; gap: 2px; font-size: 11.5px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dsh-fd-help-codes { display: flex; flex-wrap: wrap; gap: 4px 5px; align-items: center; }
.dsh-fd-code { font: 11px/1.5 "JetBrains Mono", "DejaVu Sans Mono", ui-monospace, monospace; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); border-radius: 4px; padding: 0 5px; white-space: pre-wrap; overflow-wrap: anywhere; }
.dsh-fd-help-desc { margin: 0; }
.dsh-fd-actions { display: flex; align-items: flex-end; flex-wrap: wrap; gap: 8px; }
.dsh-fd-name { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 0 1 170px; }
.dsh-fd-name-label { font-size: 10.5px; font-weight: 650; letter-spacing: 0.05em; text-transform: uppercase; color: var(--dsw-alias-label-secondary); }
.dsh-fd-input { height: 28px; width: 100%; box-sizing: border-box; padding: 0 8px; border-radius: 6px; font: inherit; font-size: 12px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l2); }
.dsh-fd-btn {
  height: 28px; padding: 0 10px; border-radius: 6px; font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2);
}
.dsh-fd-btn:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.dsh-fd-btn:disabled { opacity: 0.55; cursor: default; }
.dsh-fd-btn.is-primary { color: var(--dsw-alias-label-primary-foreground); background: var(--dsw-alias-button-primary-fill); border-color: var(--dsw-alias-button-primary-fill); }
.dsh-fd-btn.is-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); filter: brightness(1.04); }
.dsh-fd-btn.is-small { height: 24px; padding: 0 8px; font-size: 11px; }
.dsh-fd-btn:focus-visible, .dsh-fd-select:focus-visible, .dsh-fd-input:focus-visible, .dsh-fd-textarea:focus-visible,
.dsh-fd-chip:focus-visible, .dsh-fd-help > summary:focus-visible, .dsh-fd-more-row:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px;
}
.dsh-fd-save-hint { margin: 0; font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsh-fd-status { font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.dsh-fd-status:empty { display: none; }
.dsh-fd-status.is-ok { color: var(--dsw-alias-state-success-primary); }
.dsh-fd-status.is-warn { color: var(--dsw-alias-state-warn-primary); }
.dsh-fd-status.is-error { color: var(--dsw-alias-state-error-primary); }
.dsh-fd-banner { display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; border-radius: 8px; font-size: 12px; line-height: 1.5; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l2); overflow-wrap: anywhere; }
.dsh-fd-banner.is-warn { color: var(--dsw-alias-state-warn-primary); }
.dsh-fd-banner.is-error { color: var(--dsw-alias-state-error-primary); }
.dsh-fd-banner-dot { flex: none; width: 7px; height: 7px; margin-top: 5px; border-radius: 50%; background: currentColor; }
/* The paper card is deliberately fixed white paper with near-black ink (DESIGN.md §2.4/§3); all chrome around it uses --dsw-alias-* tokens. */
.dsh-fd-paper {
  position: relative; display: flex; flex-direction: column; min-width: 0; overflow: hidden;
  background: #ffffff; color: #111111; border: 1px solid var(--dsw-alias-border-l2); border-radius: 12px;
  box-shadow: 0 6px 20px color-mix(in srgb, var(--dsw-alias-label-primary) 10%, transparent);
}
.dsh-fd-paper.is-empty { min-height: 360px; }
.dsh-fd-paper-head { flex: none; padding: 18px 22px 0; text-align: center; }
.dsh-fd-paper-kicker { font-size: 9.5px; font-weight: 700; letter-spacing: 0.2em; text-transform: uppercase; color: #8a919c; }
.dsh-fd-paper-title { margin: 5px 0 0; font-family: Georgia, "Times New Roman", "Songti SC", "Noto Serif CJK SC", serif; font-size: 21px; font-weight: 600; line-height: 1.25; color: #111111; overflow-wrap: anywhere; }
.dsh-fd-paper.is-empty .dsh-fd-paper-title { color: #8a919c; }
.dsh-fd-paper-rule { position: relative; height: 1px; margin: 12px auto 0; max-width: 420px; background: linear-gradient(90deg, rgba(17, 17, 17, 0), #c9ced6 18%, #c9ced6 82%, rgba(17, 17, 17, 0)); }
.dsh-fd-paper-rule::after { content: ''; position: absolute; top: -2px; left: 50%; width: 5px; height: 5px; margin-left: -2.5px; background: #c9ced6; transform: rotate(45deg); }
.dsh-fd-paper-scroll { flex: 1 1 auto; min-width: 0; overflow: auto; padding: 16px 20px 22px; box-sizing: border-box; }
.dsh-fd-paper-image { display: block; max-width: 100%; height: auto; margin: 0 auto; user-select: none; }
.dsh-fd-paper.is-stale .dsh-fd-paper-image { opacity: 0.42; filter: grayscale(0.3); }
.dsh-fd-paper-empty { flex: 1 1 auto; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; padding: 8px 24px 30px; text-align: center; }
.dsh-fd-ghost { width: min(300px, 78%); height: auto; color: #d5d9e0; margin-bottom: 4px; }
.dsh-fd-empty-title { margin: 0; font-size: 13px; font-weight: 600; color: #5f6670; }
.dsh-fd-empty-hint { margin: 0; max-width: 42ch; font-size: 12px; line-height: 1.55; color: #8a919c; }
.dsh-fd-empty-action { margin-top: 8px; }
.dsh-fd-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; margin: 0; font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dsh-fd-pill { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 999px; font-size: 10px; font-weight: 600; letter-spacing: 0.02em; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); border: 1px solid var(--dsw-alias-border-l1); }
.dsh-fd-pill.is-warn { color: var(--dsw-alias-state-warn-primary); }
.dsh-fd-insert-hint { margin: 0; font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.dsh-fd-insert-hint.is-warn { color: var(--dsw-alias-state-warn-primary); }
/* Overlay host: full-screen dialog inside the frame-wide shell.overlay layer. */
.dsh-fd-overlay {
  position: absolute; inset: 0; z-index: 100; display: flex; align-items: center; justify-content: center;
  padding: 18px; box-sizing: border-box; background: var(--dsw-alias-bg-mask-3);
}
.dsh-fd-overlay-card {
  display: flex; flex-direction: column; width: min(1480px, 100%); height: min(960px, 100%); min-width: 0; min-height: 0;
  overflow: hidden; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l2); border-radius: 14px;
  box-shadow: 0 24px 80px color-mix(in srgb, var(--dsw-alias-label-primary) 24%, transparent);
}
.dsh-fd-overlay-head {
  display: flex; align-items: center; gap: 10px; flex: none; padding: 8px 10px 8px 16px;
  border-bottom: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
}
.dsh-fd-overlay-kicker {
  flex: none; font-size: 10.5px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; color: var(--dsw-alias-brand-primary);
  white-space: nowrap;
}
.dsh-fd-overlay-hint {
  flex: 1 1 auto; min-width: 0; font-size: 11.5px; line-height: 1.4; color: var(--dsw-alias-label-secondary);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.dsh-fd-overlay-close { flex: none; }
.dsh-fd-overlay-body { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; min-height: 0; }
.dsh-fd-overlay-body > .dsh-fd-page { flex: 1 1 auto; height: auto; min-height: 0; }
.dsh-fd-more-row {
  display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; border: 0; border-radius: 6px;
  background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; cursor: pointer; text-align: left;
}
.dsh-fd-more-row:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-fd-more-row.is-active { color: var(--dsw-alias-brand-primary); }
.dsh-fd-more-icon { display: inline-flex; flex: none; color: var(--dsw-alias-label-secondary); }
.dsh-fd-more-row.is-active .dsh-fd-more-icon { color: var(--dsw-alias-brand-primary); }
.dsh-fd-more-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dsh-fd-more-check { margin-left: auto; flex: none; color: var(--dsw-alias-brand-primary); font-size: 12px; }
@media (max-width: 900px) {
  .dsh-fd-body { grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 12px 12px 18px; }
  .dsh-fd-head { padding: 10px 12px; }
  .dsh-fd-notice { padding: 8px 12px; }
  .dsh-fd-textarea { min-height: 220px; }
  .dsh-fd-select { max-width: 240px; min-width: 120px; }
  .dsh-fd-paper-head { padding: 16px 16px 0; }
  .dsh-fd-paper-scroll { padding: 12px 12px 16px; }
  .dsh-fd-paper-title { font-size: 18px; }
  .dsh-fd-overlay { padding: 0; }
  .dsh-fd-overlay-card { width: 100%; height: 100%; border: 0; border-radius: 0; }
  .dsh-fd-overlay-hint { display: none; }
}
@media (max-width: 560px) {
  .dsh-fd-actions { align-items: stretch; }
  .dsh-fd-name { flex: 1 1 100%; }
  .dsh-fd-actions > .dsh-fd-btn { flex: 1 1 auto; }
  .dsh-fd-select { max-width: 100%; }
}
`

    /** A small original three-input → block → operator glyph for the sidebar row. */
    function PanelGlyph(props) {
      const size = typeof props?.size === 'number' ? props.size : 16
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('path', { d: 'M4 2v3M8 2v3M12 2v3', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
        h('rect', { x: 2.4, y: 5, width: 11.2, height: 4.4, rx: 1.2, stroke: 'currentColor', strokeWidth: 1.2 }),
        h('path', { d: 'M8 9.4v1.1', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
        h('circle', { cx: 8, cy: 12.6, r: 2.1, stroke: 'currentColor', strokeWidth: 1.2 }))
    }

    /** Decorative ghost diagram shown inside the paper before a preview exists. */
    function GhostDiagram() {
      return h('svg', { className: 'dsh-fd-ghost', viewBox: '0 0 320 156', fill: 'none', 'aria-hidden': 'true', focusable: 'false' },
        h('g', { stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
          h('path', { d: 'M96 12v14M160 12v14M224 12v14' }),
          h('path', { d: 'M160 78v10' }),
          h('path', { d: 'M160 136v10' })),
        h('g', { fill: 'currentColor' },
          h('circle', { cx: 96, cy: 10, r: 2.4 }),
          h('circle', { cx: 160, cy: 10, r: 2.4 }),
          h('circle', { cx: 224, cy: 10, r: 2.4 })),
        h('rect', { x: 100, y: 30, width: 120, height: 44, rx: 10, fill: '#ffffff', stroke: 'currentColor', strokeWidth: 1.8 }),
        h('circle', { cx: 160, cy: 113, r: 22, fill: '#ffffff', stroke: 'currentColor', strokeWidth: 1.8 }),
        h('path', { d: 'M150 103l20 20M170 103l-20 20', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
        h('path', { d: 'M155 142l5 5 5-5', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    /**
     * Pick the registered workspace that contains a session working directory.
     * The longest matching path wins (`/workspace/project` over `/workspace`).
     * @param {Array<{path: string}>} workspaces - registered workspaces.
     * @param {string} cwd - a Session's working directory.
     * @returns {string} the matching workspace path, or ''.
     */
    function pickWorkspaceForCwd(workspaces, cwd) {
      if (typeof cwd !== 'string' || cwd === '' || !Array.isArray(workspaces)) return ''
      let best = ''
      for (const workspace of workspaces) {
        if (workspace === null || workspace === undefined || typeof workspace.path !== 'string') continue
        const path = workspace.path
        if (path === '') continue
        if (cwd === path || cwd.startsWith(path.endsWith('/') ? path : `${path}/`)) {
          if (path.length > best.length) best = path
        }
      }
      return best
    }

    /**
     * Collapse a display name into a single safe basename for downloads,
     * mirroring the Host save route's rules (no slashes, no leading dot,
     * Unicode letters/digits allowed, fallback `formula-diagram`).
     * @param {string} input
     * @returns {string}
     */
    function sanitizeName(input) {
      let text = String(input ?? '').trim().replace(/\.(tex|svg|fd)$/i, '')
      text = text.replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^[.-]+|[.-]+$/g, '')
      if (text.length > 80) text = text.slice(0, 80).replace(/[.-]+$/g, '')
      return text === '' ? DEFAULT_NAME : text
    }

    /**
     * Keep only well-formed example records from `lib/examples.mjs`.
     * @param {any} module - the imported examples module.
     * @returns {Array<{id:string,name:string,nameEn:string,hint:string,hintEn:string,source:string}>}
     */
    function normalizeExamples(module) {
      const list = module !== null && module !== undefined && Array.isArray(module.EXAMPLES) ? module.EXAMPLES : []
      const out = []
      const seen = new Set()
      for (const raw of list) {
        if (raw === null || typeof raw !== 'object' || typeof raw.source !== 'string') continue
        let id = typeof raw.id === 'string' && raw.id !== '' ? raw.id : `example-${out.length + 1}`
        if (seen.has(id)) continue
        seen.add(id)
        const name = typeof raw.name === 'string' && raw.name !== '' ? raw.name : id
        const nameEn = typeof raw.nameEn === 'string' && raw.nameEn !== '' ? raw.nameEn : name
        out.push({
          id,
          name,
          nameEn,
          hint: typeof raw.hint === 'string' ? raw.hint : '',
          hintEn: typeof raw.hintEn === 'string' ? raw.hintEn : '',
          source: raw.source,
        })
      }
      return out
    }

    /** Pick the localized example name; falls back to English, then Chinese, then the id. */
    function exampleLabel(example, language) {
      return pickLocalized(example?.name, example?.nameEn, language, example?.id ?? '')
    }

    /** Pick the localized example hint. */
    function exampleHint(example, language) {
      return pickLocalized(example?.hint, example?.hintEn, language, '')
    }

    function pickLocalized(zhValue, enValue, language, fallback) {
      const preferZh = language === 'zh'
      const primary = preferZh ? zhValue : enValue
      if (typeof primary === 'string' && primary !== '') return primary
      const other = preferZh ? enValue : zhValue
      if (typeof other === 'string' && other !== '') return other
      return fallback
    }

    /** Normalize the `/api/workspaces` list. */
    function normalizeWorkspaces(list) {
      if (!Array.isArray(list)) return []
      const out = []
      const seen = new Set()
      for (const raw of list) {
        if (raw === null || typeof raw !== 'object') continue
        const path = typeof raw.path === 'string' ? raw.path : ''
        if (path === '' || seen.has(path)) continue
        seen.add(path)
        out.push({
          path,
          title: typeof raw.title === 'string' && raw.title !== '' ? raw.title : path,
          source: typeof raw.source === 'string' ? raw.source : '',
        })
      }
      return out
    }

    /** Normalize diagnostics from core (errors and warnings). */
    function normalizeDiagnostics(list) {
      if (!Array.isArray(list)) return []
      const out = []
      for (const raw of list) {
        if (typeof raw === 'string') {
          out.push({ severity: 'error', code: 'diagnostic', message: raw, line: 0, column: 0 })
          continue
        }
        if (raw === null || typeof raw !== 'object') continue
        out.push({
          severity: raw.severity === 'warning' ? 'warning' : 'error',
          code: typeof raw.code === 'string' && raw.code !== '' ? raw.code : 'diagnostic',
          message: typeof raw.message === 'string' ? raw.message : String(raw.message ?? ''),
          line: Number.isInteger(raw.line) && raw.line > 0 ? raw.line : 0,
          column: Number.isInteger(raw.column) && raw.column > 0 ? raw.column : 0,
        })
      }
      return out
    }

    /** Normalize core's meta, accepting numeric counts or arrays for inputs/outputs. */
    function normalizeMeta(meta) {
      const hasMeta = meta !== null && typeof meta === 'object'
      const source = hasMeta ? meta : {}
      const countOf = value => (Array.isArray(value) ? value.length : Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0)
      const sizeOf = value => (Number.isFinite(value) && value > 0 ? value : 0)
      return {
        hasMeta,
        title: typeof source.title === 'string' ? source.title.trim() : '',
        nodeCount: countOf(source.nodeCount),
        dffCount: countOf(source.dffCount),
        inputCount: countOf(source.inputs),
        outputCount: countOf(source.outputs),
        width: sizeOf(source.width),
        height: sizeOf(source.height),
      }
    }

    /** Reject anything that is not a standalone SVG document before it reaches the <img> preview. */
    function isSvgDocument(value) {
      if (typeof value !== 'string') return false
      const trimmed = value.trim()
      if (trimmed === '' || trimmed.length > 32 * 1024 * 1024) return false
      return /^(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*|<!DOCTYPE[^>]*>\s*)*<svg[\s>]/i.test(trimmed) && trimmed.endsWith('</svg>')
    }

    /** Encode a renderer SVG as a data URL for the isolated <img> preview. */
    function svgToDataUrl(svg) {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(String(svg))}`
    }

    /** Normalize a failed request (or any thrown value) into a plain record. */
    function failureInfo(error) {
      const source = error !== null && error !== undefined ? error : {}
      return {
        network: source.code === 'network' || source.status === undefined,
        status: Number.isInteger(source.status) ? source.status : 0,
        code: typeof source.code === 'string' ? source.code : '',
        message: String(source.message ?? source ?? ''),
        files: Array.isArray(source.files) ? source.files : [],
        diagnostics: Array.isArray(source.diagnostics) ? source.diagnostics : [],
      }
    }

    /** Localize a failed Host API call (auth fence, missing route, network). */
    function failureText(info, t) {
      if (info === null || info === undefined) return ''
      if (info.network) return t('apiUnreachable', { detail: info.message !== '' ? info.message : t('networkError') })
      if (info.status === 401 || info.status === 403) {
        return info.code !== '' ? t('requestFailedWith', { message: info.message }) : t('authRequired')
      }
      if (info.status === 404) return t('apiUnavailable')
      return info.message !== '' ? t('requestFailedWith', { message: info.message }) : t('requestFailed', { status: info.status })
    }

    /** Pull `{path}` strings out of a save/409 `files` list (objects or strings). */
    function savedFilePaths(files) {
      if (!Array.isArray(files)) return []
      const out = []
      for (const entry of files) {
        const path = typeof entry === 'string'
          ? entry
          : entry !== null && typeof entry === 'object' && typeof entry.path === 'string' ? entry.path : ''
        if (path !== '' && !out.includes(path)) out.push(path)
      }
      return out
    }

    /** Human-readable line/column for one diagnostic. */
    function diagnosticLocation(diagnostic, t) {
      const line = Number.isInteger(diagnostic?.line) && diagnostic.line > 0 ? diagnostic.line : 0
      const column = Number.isInteger(diagnostic?.column) && diagnostic.column > 0 ? diagnostic.column : 0
      if (line > 0 && column > 0) return t('atLineColumn', { line, column })
      if (line > 0) return t('atLine', { line })
      return ''
    }

    /** Read one localStorage value without letting blocked storage crash the panel. */
    function readStored(key) {
      try {
        return typeof window !== 'undefined' && window !== null && window.localStorage ? window.localStorage.getItem(key) || '' : ''
      } catch {
        return ''
      }
    }

    /** Write one localStorage value without letting blocked storage crash the panel. */
    function writeStored(key, value) {
      try {
        if (typeof window !== 'undefined' && window !== null && window.localStorage) window.localStorage.setItem(key, value)
      } catch {
        // Private-mode storage failures are not worth a UI error.
      }
    }

    /**
     * Call one Host API route and unwrap its JSON envelope. A 409 save conflict
     * is thrown with `status`, `code` and `files` intact so the caller can ask
     * for overwrite confirmation; the auth fence's plain-text 401/403 is turned
     * into a status-only failure.
     * @param {string} path - route below `/x-formula-diagram/api`.
     * @param {{method?: string, body?: string}} [init]
     * @returns {Promise<any>} the `ok: true` payload.
     */
    async function apiRequest(path, init) {
      let response
      try {
        response = await fetch(API + path, {
          method: init?.method ?? 'GET',
          ...(init?.body !== undefined ? { body: init.body } : {}),
          headers: {
            accept: 'application/json',
            ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}),
          },
          credentials: 'same-origin',
          cache: 'no-store',
        })
      } catch (error) {
        const failure = new Error(String(error?.message ?? error ?? ''))
        failure.code = 'network'
        throw failure
      }
      let text = ''
      try {
        text = await response.text()
      } catch {
        text = ''
      }
      let data = null
      if (text !== '') {
        try {
          data = JSON.parse(text)
        } catch {
          data = null
        }
      }
      if (response.ok === true && data !== null && data.ok === true) return data
      const failure = new Error(data !== null && typeof data.message === 'string' ? data.message : '')
      failure.status = response.status
      failure.code = data !== null && typeof data.code === 'string' ? data.code : ''
      if (data !== null && Array.isArray(data.files)) failure.files = data.files
      if (data !== null && Array.isArray(data.diagnostics)) failure.diagnostics = data.diagnostics
      throw failure
    }

    // ---------------------------------------------------------------------
    // Runtime module loading (test seam: tests may swap the importer/timing)
    // ---------------------------------------------------------------------

    let importModule = url => import(url)
    let coreLoader = null
    let coreAttempts = 0
    let examplesLoader = null
    let examplesAttempts = 0
    let debounceMs = DEFAULT_DEBOUNCE_MS

    /**
     * Load the generator core. The default is a plain dynamic import of
     * `/x-formula-diagram/lib/core.mjs`; the Host serves it with no-store.
     * Failures stay cached until an explicit retry, so a broken Host cannot
     * trigger a request storm on every keystroke.
     */
    function loadCore() {
      if (coreLoader === null) {
        const url = coreAttempts === 0 ? CORE_URL : `${CORE_URL}?retry=${coreAttempts}`
        coreLoader = Promise.resolve().then(() => importModule(url))
      }
      return coreLoader
    }

    function resetCoreLoader() {
      coreLoader = null
      coreAttempts += 1
    }

    /** Load the shared examples module (same retry/caching rules as the core). */
    function loadExamples() {
      if (examplesLoader === null) {
        const url = examplesAttempts === 0 ? EXAMPLES_URL : `${EXAMPLES_URL}?retry=${examplesAttempts}`
        examplesLoader = Promise.resolve().then(() => importModule(url))
      }
      return examplesLoader
    }

    function resetExamplesLoader() {
      examplesLoader = null
      examplesAttempts += 1
    }

    /** Test seam: replace the dynamic importer and clear both loader caches. */
    function __setModuleImporter(importer) {
      importModule = typeof importer === 'function' ? importer : url => import(url)
      coreLoader = null
      coreAttempts = 0
      examplesLoader = null
      examplesAttempts = 0
    }

    /** Test seam: shorten/lengthen the live-preview debounce. */
    function __setDebounceMs(ms) {
      debounceMs = Number.isFinite(ms) ? Math.min(5000, Math.max(0, Math.floor(ms))) : DEFAULT_DEBOUNCE_MS
    }

    /** Test seam: restore production importer, debounce and loader caches. */
    function __resetForTests() {
      __setModuleImporter(null)
      debounceMs = DEFAULT_DEBOUNCE_MS
    }

    // ---------------------------------------------------------------------
    // Browser side effects (all guarded; failures become feedback, not throws)
    // ---------------------------------------------------------------------

    /** Copy text with navigator.clipboard and a hidden-textarea fallback. */
    async function copyToClipboard(text) {
      try {
        const clip = typeof navigator !== 'undefined' && navigator !== null ? navigator.clipboard : null
        if (clip !== null && clip !== undefined && typeof clip.writeText === 'function') {
          await clip.writeText(text)
          return true
        }
      } catch {
        // Permission/secure-context failure: fall through to execCommand.
      }
      try {
        if (typeof document === 'undefined' || document === null || typeof document.createElement !== 'function') return false
        if (document.body === null || document.body === undefined || typeof document.body.appendChild !== 'function') return false
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.top = '-1000px'
        area.style.left = '-1000px'
        area.style.opacity = '0'
        document.body.appendChild(area)
        let copied = false
        try {
          if (typeof area.select === 'function') area.select()
          if (typeof area.setSelectionRange === 'function') area.setSelectionRange(0, text.length)
          copied = typeof document.execCommand === 'function' && document.execCommand('copy') === true
        } finally {
          if (typeof area.remove === 'function') area.remove()
          else if (typeof document.body.removeChild === 'function') document.body.removeChild(area)
        }
        return copied
      } catch {
        return false
      }
    }

    /** Download one text file through a Blob object URL. */
    function downloadText(filename, text, mime) {
      try {
        if (typeof Blob !== 'function' || typeof URL === 'undefined' || URL === null || typeof URL.createObjectURL !== 'function') return false
        if (typeof document === 'undefined' || document === null || typeof document.createElement !== 'function') return false
        if (document.body === null || document.body === undefined || typeof document.body.appendChild !== 'function') return false
        const blob = new Blob([text], { type: mime })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = filename
        anchor.rel = 'noopener'
        anchor.style.display = 'none'
        document.body.appendChild(anchor)
        let clicked = false
        try {
          if (typeof anchor.click === 'function') {
            anchor.click()
            clicked = true
          }
        } finally {
          if (typeof anchor.remove === 'function') anchor.remove()
          else if (typeof document.body.removeChild === 'function') document.body.removeChild(anchor)
          setTimeout(() => {
            try {
              if (typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url)
            } catch {
              // Revoking is best-effort cleanup.
            }
          }, 1000)
        }
        return clicked
      } catch {
        return false
      }
    }

    /** The TikZ editor's insert bridge, or null when no editable figure is open there. */
    function getInsertApi() {
      if (typeof window === 'undefined' || window === null) return null
      const insert = window[INSERT_API]
      return typeof insert === 'function' ? insert : null
    }

    // ---------------------------------------------------------------------
    // Components
    // ---------------------------------------------------------------------

    /**
     * One row of the sidebar's More menu: opens the Formula Diagram main panel.
     * The owner passes the menu dismissal callback; the injected face supplies
     * `openPanel` (ctx.layout.selectPanel). Owner row callbacks and panel info
     * are supported when present so the row also behaves well in a plain harness.
     */
    function FoldedPanelRow(props) {
      const safe = props === null || props === undefined ? {} : props
      const t = typeof safe.t === 'function' ? safe.t : key => EN[key] ?? key
      const dismiss = typeof safe.onDismiss === 'function' ? safe.onDismiss : () => {}
      const openInjected = typeof safe.openPanel === 'function' ? safe.openPanel : null
      const openOwner = typeof safe.onOpen === 'function' ? safe.onOpen : null
      let active = false
      if (typeof safe.usePanelInfo === 'function') {
        active = safe.usePanelInfo(info => info !== null && info !== undefined && info.activePanelId === PANEL_ID) === true
      } else if (Array.isArray(safe.entries)) {
        active = safe.entries.some(entry => entry !== null && entry !== undefined && entry.id === PANEL_ID && entry.active === true)
      }
      const open = () => {
        dismiss()
        if (openInjected !== null) openInjected()
        else if (openOwner !== null) openOwner(PANEL_ID)
      }
      return h(Fragment, null,
        h('style', null, PAGE_CSS),
        h('button', {
          type: 'button',
          className: 'dsh-fd-more-row' + (active ? ' is-active' : ''),
          'aria-current': active ? 'page' : undefined,
          onClick: open,
        },
        h('span', { className: 'dsh-fd-more-icon', 'aria-hidden': 'true' }, h(PanelGlyph, { size: 16 })),
        h('span', { className: 'dsh-fd-more-label' }, t('panel')),
        active ? h('span', { className: 'dsh-fd-more-check', 'aria-hidden': 'true' }, '✓') : null))
    }

    /**
     * The Formula Diagram main panel: example chips, source editor, diagnostics,
     * syntax help, action bar, and the paper preview. Props are composed by the
     * main slot; `t` is the locale binder, `useLocale`/`useSessions` are
     * standard hooks (the locale hook comes from this entry's inject face).
     * @param {object} props
     */
    function FormulaDiagramPage(props) {
      const safeProps = props === null || props === undefined ? {} : props
      const t = typeof safeProps.t === 'function' ? safeProps.t : key => EN[key] ?? key

      // Overlay mode (the shell.overlay host passes `overlay`): the same page with an
      // extra Insert-into-TikZ action. The normal main panel never sets this prop.
      const overlay = safeProps.overlay !== null && safeProps.overlay !== undefined && typeof safeProps.overlay === 'object' ? safeProps.overlay : null
      const overlayMode = overlay !== null
      const insertReady = overlay !== null && overlay.insertReady === true

      // Active language for the bilingual example names/hints. Injected as
      // `hooks.locale` by the main registration; without it, English is used.
      const activeLocale = typeof safeProps.useLocale === 'function'
        ? safeProps.useLocale(snapshot => (snapshot !== null && snapshot !== undefined && typeof snapshot.active === 'string' ? snapshot.active : ''))
        : ''
      const language = activeLocale.toLowerCase().startsWith('zh') ? 'zh' : 'en'

      // The current Session's cwd preselects the matching workspace on first open.
      const sessionCwd = typeof safeProps.useSessions === 'function'
        ? safeProps.useSessions(state => {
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

      const [source, setSource] = useState('')
      const [name, setName] = useState(DEFAULT_NAME)
      const [examples, setExamples] = useState([])
      const [examplesPhase, setExamplesPhase] = useState('loading')
      const [examplesError, setExamplesError] = useState(null)
      const [examplesAttempt, setExamplesAttempt] = useState(0)
      const [engine, setEngine] = useState({ phase: 'loading', error: '' })
      const [engineAttempt, setEngineAttempt] = useState(0)
      const [renderState, setRenderState] = useState({ phase: 'idle', diagnostics: [] })
      const [lastGood, setLastGood] = useState(null)
      const [workspaces, setWorkspaces] = useState([])
      const [workspacesPhase, setWorkspacesPhase] = useState('loading')
      const [workspacesError, setWorkspacesError] = useState(null)
      const [apiAttempt, setApiAttempt] = useState(0)
      const [root, setRoot] = useState('')
      const [outputDir, setOutputDir] = useState(DEFAULT_OUTPUT_DIR)
      const [status, setStatus] = useState(null)
      const [saving, setSaving] = useState(false)
      const [inserting, setInserting] = useState(false)

      const sessionCwdRef = useRef('')
      sessionCwdRef.current = sessionCwd
      const sourceRef = useRef(source)
      sourceRef.current = source
      const sourceTouchedRef = useRef(false)
      const nameRef = useRef(name)
      nameRef.current = name
      const autoNameRef = useRef(DEFAULT_NAME)
      const rootRef = useRef(root)
      rootRef.current = root
      const renderSeqRef = useRef(0)
      const savingRef = useRef(false)
      const insertingRef = useRef(false)

      /** Load the engine module; state says ready/error even while previews are still pending. */
      useEffect(() => {
        let cancelled = false
        setEngine(previous => (previous.phase === 'loading' && previous.error === '' ? previous : { phase: 'loading', error: '' }))
        loadCore().then(core => {
          if (cancelled) return
          if (core === null || core === undefined || typeof core.renderSource !== 'function') {
            setEngine({ phase: 'error', error: t('engineBadModule') })
            return
          }
          setEngine({ phase: 'ready', error: '' })
        }, error => {
          if (cancelled) return
          setEngine({ phase: 'error', error: String(error?.message ?? error) })
        })
        return () => {
          cancelled = true
        }
      }, [engineAttempt])

      /**
       * Live preview: debounce the current source, then render through the
       * loaded core. Effect cleanup + a monotonic sequence number discard any
       * result whose source is no longer current (race guard). A failed render
       * leaves `lastGood` untouched so the stale preview stays visible.
       */
      useEffect(() => {
        // Wait for the initial examples load before rendering an empty source, so a slow
        // examples module cannot flash a spurious "empty source" diagnostic on first open.
        if (source === '' && examplesPhase === 'loading') return undefined
        let cancelled = false
        const seq = ++renderSeqRef.current
        const timer = setTimeout(() => {
          void (async () => {
            setRenderState({ phase: 'rendering', diagnostics: [] })
            try {
              const core = await loadCore()
              if (cancelled || seq !== renderSeqRef.current) return
              if (core === null || core === undefined || typeof core.renderSource !== 'function') {
                throw new Error(t('engineBadModule'))
              }
              let result
              try {
                result = core.renderSource(source, { format: 'both' })
              } catch (error) {
                result = {
                  ok: false,
                  diagnostics: [{ severity: 'error', code: 'internal/error', message: String(error?.message ?? error) }],
                }
              }
              if (cancelled || seq !== renderSeqRef.current) return
              if (result === null || typeof result !== 'object' || result.ok !== true) {
                setRenderState({ phase: 'invalid', diagnostics: normalizeDiagnostics(result?.diagnostics) })
                return
              }
              const svg = typeof result.svg === 'string' && isSvgDocument(result.svg) ? result.svg : ''
              const tikz = typeof result.tikz === 'string' ? result.tikz : ''
              if (svg === '') {
                setRenderState({
                  phase: 'error',
                  diagnostics: [{ severity: 'error', code: 'engine/output', message: t('engineBadOutput') }],
                })
                return
              }
              setLastGood({ svg, tikz, meta: normalizeMeta(result.meta) })
              setRenderState({ phase: 'ok', diagnostics: normalizeDiagnostics(result.diagnostics) })
            } catch (error) {
              if (cancelled || seq !== renderSeqRef.current) return
              setRenderState({
                phase: 'error',
                diagnostics: [{ severity: 'error', code: 'engine/load', message: String(error?.message ?? error) }],
              })
            }
          })()
        }, debounceMs)
        return () => {
          cancelled = true
          clearTimeout(timer)
        }
      }, [source, engineAttempt, examplesPhase])

      /** Load the examples module and pick the first example unless the user already typed. */
      useEffect(() => {
        let cancelled = false
        setExamplesPhase('loading')
        setExamplesError(null)
        loadExamples().then(module => {
          if (cancelled) return
          const list = normalizeExamples(module)
          if (list.length === 0) {
            setExamples([])
            setExamplesPhase('error')
            setExamplesError({ kind: 'empty' })
            if (!sourceTouchedRef.current && sourceRef.current === '') {
              sourceRef.current = STARTER_SOURCE
              setSource(STARTER_SOURCE)
            }
            return
          }
          setExamples(list)
          setExamplesPhase('ready')
          if (!sourceTouchedRef.current && (sourceRef.current === '' || sourceRef.current === STARTER_SOURCE)) {
            const first = list[0]
            sourceRef.current = first.source
            setSource(first.source)
            if (nameRef.current.trim() === '' || nameRef.current === autoNameRef.current) {
              autoNameRef.current = first.id
              nameRef.current = first.id
              setName(first.id)
            }
          }
        }, error => {
          if (cancelled) return
          setExamples([])
          setExamplesPhase('error')
          setExamplesError({ kind: 'failure', message: String(error?.message ?? error) })
          if (!sourceTouchedRef.current && sourceRef.current === '') {
            sourceRef.current = STARTER_SOURCE
            setSource(STARTER_SOURCE)
          }
        })
        return () => {
          cancelled = true
        }
      }, [examplesAttempt])

      /** Load workspaces (and the Host's output directory hint for the save note). */
      useEffect(() => {
        let cancelled = false
        setWorkspacesPhase('loading')
        setWorkspacesError(null)
        ;(async () => {
          const [healthOutcome, workspaceOutcome] = await Promise.allSettled([apiRequest('/health'), apiRequest('/workspaces')])
          if (cancelled) return
          if (healthOutcome.status === 'fulfilled') {
            const value = healthOutcome.value
            const dir = value !== null && typeof value === 'object' ? value.outputDir : ''
            if (typeof dir === 'string' && dir !== '') setOutputDir(dir)
          }
          if (workspaceOutcome.status !== 'fulfilled') {
            setWorkspaces([])
            setWorkspacesPhase('error')
            setWorkspacesError(failureInfo(workspaceOutcome.reason))
            return
          }
          const value = workspaceOutcome.value
          const list = normalizeWorkspaces(value !== null && typeof value === 'object' ? value.workspaces : null)
          setWorkspaces(list)
          setWorkspacesPhase('ready')
          if (list.length === 0) {
            rootRef.current = ''
            setRoot('')
            return
          }
          const stored = readStored(ROOT_KEY)
          const storedValid = stored !== '' && list.some(workspace => workspace.path === stored)
          const cwdMatch = pickWorkspaceForCwd(list, sessionCwdRef.current)
          const next = storedValid ? stored : (cwdMatch !== '' ? cwdMatch : list[0].path)
          rootRef.current = next
          setRoot(next)
          writeStored(ROOT_KEY, next)
        })()
        return () => {
          cancelled = true
        }
      }, [apiAttempt])

      // ---- handlers (plain functions recreated per render; current state is captured) ----

      function changeSource(next) {
        const value = typeof next === 'string' ? next : String(next ?? '')
        sourceTouchedRef.current = true
        sourceRef.current = value
        setSource(value)
        setStatus(null)
      }

      function changeName(next) {
        const value = typeof next === 'string' ? next : String(next ?? '')
        nameRef.current = value
        setName(value)
        setStatus(null)
      }

      function changeRoot(next) {
        const value = typeof next === 'string' ? next : ''
        rootRef.current = value
        setRoot(value)
        writeStored(ROOT_KEY, value)
        setStatus(null)
      }

      function chooseExample(example) {
        if (example === null || example === undefined || typeof example.source !== 'string') return
        sourceTouchedRef.current = true
        sourceRef.current = example.source
        setSource(example.source)
        // Keep a user-chosen file name; only follow the example while the name is still automatic/empty.
        if (nameRef.current.trim() === '' || nameRef.current === autoNameRef.current) {
          autoNameRef.current = example.id
          nameRef.current = example.id
          setName(example.id)
        }
        setStatus(null)
      }

      function retryEngine() {
        resetCoreLoader()
        setEngineAttempt(value => value + 1)
        setStatus(null)
      }

      function retryExamples() {
        resetExamplesLoader()
        setExamplesAttempt(value => value + 1)
      }

      function retryWorkspaces() {
        setApiAttempt(value => value + 1)
      }

      async function copyTikz() {
        if (renderState.phase !== 'ok' || lastGood === null || lastGood.tikz === '') return
        const copied = await copyToClipboard(lastGood.tikz)
        setStatus(copied
          ? { tone: 'ok', text: t('copiedTikz') }
          : { tone: 'error', text: t('copyFailed') })
      }

      function downloadOutput(kind) {
        if (renderState.phase !== 'ok' || lastGood === null) return
        const base = sanitizeName(nameRef.current)
        if (kind === 'svg') {
          const content = lastGood.svg
          const file = `${base}.svg`
          const ok = content !== '' && downloadText(file, content, 'image/svg+xml;charset=utf-8')
          setStatus(ok ? { tone: 'ok', text: t('downloadedSvg', { file }) } : { tone: 'error', text: t('downloadFailed') })
        } else {
          const content = lastGood.tikz
          const file = `${base}.tex`
          const ok = content !== '' && downloadText(file, content, 'application/x-tex;charset=utf-8')
          setStatus(ok ? { tone: 'ok', text: t('downloadedTikz', { file }) } : { tone: 'error', text: t('downloadFailed') })
        }
      }

      async function saveToWorkspace() {
        if (savingRef.current || renderState.phase !== 'ok' || workspacesPhase !== 'ready') return
        const workspaceRoot = rootRef.current
        if (workspaceRoot === '') return
        const currentSource = sourceRef.current
        const requestedName = nameRef.current
        savingRef.current = true
        setSaving(true)
        setStatus(null)
        try {
          let data
          try {
            data = await apiRequest('/save', {
              method: 'POST',
              body: JSON.stringify({ root: workspaceRoot, source: currentSource, name: requestedName, overwrite: false }),
            })
          } catch (error) {
            const info = failureInfo(error)
            if (info.status === 409 && info.code === 'exists') {
              const existing = savedFilePaths(info.files)
              const message = existing.length > 0
                ? t('overwriteConfirm', { files: existing.join(', ') })
                : t('overwriteConfirmNoFiles')
              const approved = typeof window !== 'undefined' && window !== null && typeof window.confirm === 'function'
                ? window.confirm(message)
                : true
              if (!approved) {
                setStatus({ tone: 'warn', text: t('overwriteCancelled') })
                return
              }
              data = await apiRequest('/save', {
                method: 'POST',
                body: JSON.stringify({ root: workspaceRoot, source: currentSource, name: requestedName, overwrite: true }),
              })
            } else {
              throw error
            }
          }
          const saved = savedFilePaths(data !== null && data !== undefined ? data.files : null)
          setStatus({
            tone: 'ok',
            text: saved.length > 0 ? t('savedFiles', { files: saved.join(', ') }) : t('saved'),
          })
        } catch (error) {
          const info = failureInfo(error)
          let text
          if (info.network) {
            text = t('apiUnreachable', { detail: info.message !== '' ? info.message : t('networkError') })
          } else if (info.status === 401 || info.status === 403) {
            text = info.code !== ''
              ? t('saveFailed', { message: info.message !== '' ? info.message : t('requestFailed', { status: info.status }) })
              : t('authRequired')
          } else if (info.status === 404) {
            text = t('apiUnavailable')
          } else {
            text = t('saveFailed', {
              message: info.message !== '' ? info.message : t('requestFailed', { status: info.status }),
            })
          }
          setStatus({ tone: 'error', text })
        } finally {
          savingRef.current = false
          setSaving(false)
        }
      }

      /**
       * Insert the current source into the open TikZ figure as a self-contained
       * fragment: regenerate with `renderSource(source, {fragment:true})`, then hand
       * it to the TikZ editor's global insert bridge. `{ok:true}` closes the overlay;
       * failures stay open and show why in the status line. The bridge is re-read at
       * click time because the editor can lose its figure while the overlay is open.
       */
      async function insertIntoTikz() {
        if (overlay === null || insertingRef.current) return
        if (renderState.phase !== 'ok') {
          setStatus({ tone: 'warn', text: t('insertBlockedInvalid') })
          return
        }
        if (getInsertApi() === null) {
          setStatus({ tone: 'warn', text: t('insertNoTarget') })
          return
        }
        const currentSource = sourceRef.current
        insertingRef.current = true
        setInserting(true)
        setStatus(null)
        try {
          const core = await loadCore()
          if (core === null || core === undefined || typeof core.renderSource !== 'function') {
            setStatus({ tone: 'error', text: t('insertFailed', { reason: t('engineBadModule') }) })
            return
          }
          let result
          try {
            result = await core.renderSource(currentSource, { fragment: true })
          } catch (error) {
            result = {
              ok: false,
              diagnostics: [{ severity: 'error', code: 'internal/error', message: String(error?.message ?? error) }],
            }
          }
          if (result === null || typeof result !== 'object' || result.ok !== true) {
            const diagnostics = normalizeDiagnostics(result?.diagnostics)
            const first = diagnostics.find(item => item.severity === 'error') ?? diagnostics[0]
            setStatus({
              tone: 'error',
              text: first !== undefined && first.message !== ''
                ? t('insertFailed', { reason: first.message })
                : t('insertFailedGeneric'),
            })
            return
          }
          const fragment = typeof result.fragment === 'string' ? result.fragment : ''
          if (fragment.trim() === '') {
            setStatus({ tone: 'error', text: t('insertBadFragment') })
            return
          }
          const insert = getInsertApi()
          if (insert === null) {
            setStatus({ tone: 'warn', text: t('insertNoTarget') })
            return
          }
          let outcome
          try {
            outcome = await insert({ tikz: fragment, anchor: { x: 0, y: 0 }, group: true })
          } catch (error) {
            outcome = { ok: false, reason: String(error?.message ?? error) }
          }
          if (outcome !== null && typeof outcome === 'object' && outcome.ok === true) {
            const onClose = typeof overlay.onClose === 'function' ? overlay.onClose : null
            if (onClose !== null) {
              insertingRef.current = false
              setInserting(false)
              onClose()
            } else {
              setStatus({ tone: 'ok', text: t('insertDone') })
            }
            return
          }
          const reason = outcome !== null && typeof outcome === 'object' && typeof outcome.reason === 'string' && outcome.reason !== ''
            ? outcome.reason
            : ''
          setStatus({ tone: 'error', text: reason !== '' ? t('insertFailed', { reason }) : t('insertFailedGeneric') })
        } catch (error) {
          setStatus({ tone: 'error', text: t('insertFailed', { reason: String(error?.message ?? error) }) })
        } finally {
          insertingRef.current = false
          setInserting(false)
        }
      }

      // ---- derived view state ----

      const activeExample = examples.find(example => example.source === source) ?? null
      const previewSrc = useMemo(() => (lastGood === null ? '' : svgToDataUrl(lastGood.svg)), [lastGood])
      const diagnostics = renderState.diagnostics
      const exporting = renderState.phase === 'ok' && lastGood !== null
      const stale = lastGood !== null && (renderState.phase === 'invalid' || renderState.phase === 'error')
      const staleTone = renderState.phase === 'error' ? 'error' : 'warn'
      const rendering = renderState.phase === 'idle' || renderState.phase === 'rendering'
      const canSave = exporting && !saving && workspacesPhase === 'ready' && root !== ''
      const canCopy = exporting && lastGood !== null && lastGood.tikz !== ''
      const canDownloadSvg = exporting && lastGood !== null && lastGood.svg !== ''
      const canDownloadTikz = exporting && lastGood !== null && lastGood.tikz !== ''
      const exportBlockedHint = exporting ? '' : t('saveBlockedInvalid')
      const saveTitle = saving
        ? t('saving')
        : !exporting
          ? t('saveBlockedInvalid')
          : workspacesPhase !== 'ready' || root === ''
            ? t('saveBlockedNoWorkspace')
            : t('save')
      const copyTitle = exporting ? (canCopy ? t('copyTikz') : t('tikzUnavailable')) : exportBlockedHint
      const downloadSvgTitle = exporting ? t('downloadSvg') : exportBlockedHint
      const downloadTikzTitle = exporting ? (canDownloadTikz ? t('downloadTikz') : t('tikzUnavailable')) : exportBlockedHint
      const canInsert = overlayMode && insertReady && !inserting && renderState.phase === 'ok'
      const insertTitle = !overlayMode
        ? ''
        : inserting
          ? t('inserting')
          : !insertReady
            ? t('insertNoTarget')
            : !exporting
              ? t('insertBlockedInvalid')
              : t('insertTikz')
      const insertHintText = !overlayMode ? '' : (!insertReady ? t('insertNoTarget') : (!exporting ? t('insertBlockedInvalid') : t('insertHint')))
      const insertBlocked = overlayMode && (!insertReady || !exporting)
      const saveDir = outputDir.endsWith('/') ? outputDir : `${outputDir}/`
      const workspaceSelectDisabled = workspacesPhase !== 'ready' || workspaces.length === 0
      const workspacesPlaceholder = workspacesPhase === 'loading' ? t('workspaceLoading') : t('workspacePlaceholder')

      // ---- header ----

      const head = h('header', { className: 'dsh-fd-head' },
        h('div', { className: 'dsh-fd-head-main' },
          h('h2', { className: 'dsh-fd-title' }, t('title')),
          h('p', { className: 'dsh-fd-subtitle' }, t('subtitle'))),
        h('div', { className: 'dsh-fd-head-controls' },
          h('label', { className: 'dsh-fd-ws' },
            h('span', { className: 'dsh-fd-ws-label' }, t('workspace')),
            h('select', {
              className: 'dsh-fd-select',
              value: root,
              disabled: workspaceSelectDisabled,
              onChange: event => changeRoot(event !== null && event !== undefined && event.target ? event.target.value : ''),
            },
            root === '' || workspaces.length === 0
              ? h('option', { value: '' }, workspacesPlaceholder)
              : null,
            workspaces.map(workspace => h('option', { key: workspace.path, value: workspace.path, title: workspace.path },
              workspace.title !== workspace.path ? `${workspace.title} — ${workspace.path}` : workspace.path)))),
          h('div', {
            className: 'dsh-fd-engine is-' + engine.phase,
            role: 'status',
            title: engine.error !== '' ? engine.error : undefined,
          },
          h('span', { className: 'dsh-fd-engine-dot', 'aria-hidden': 'true' }),
          h('span', { className: 'dsh-fd-engine-text' },
            engine.phase === 'ready' ? t('engineReady') : engine.phase === 'error' ? t('engineUnavailable') : t('engineLoading')),
          engine.phase === 'error'
            ? h('button', { type: 'button', className: 'dsh-fd-btn is-small dsh-fd-engine-retry', onClick: retryEngine }, t('retry'))
            : null)))

      const notice = workspacesPhase === 'error'
        ? h('div', { className: 'dsh-fd-notice is-error', role: 'alert' },
          h('span', { className: 'dsh-fd-notice-text' }, t('workspaceLoadFailed', { message: failureText(workspacesError, t) })),
          h('button', { type: 'button', className: 'dsh-fd-btn is-small dsh-fd-api-retry', onClick: retryWorkspaces }, t('retry')))
        : workspacesPhase === 'ready' && workspaces.length === 0
          ? h('div', { className: 'dsh-fd-notice is-info', role: 'status' },
            h('span', { className: 'dsh-fd-notice-text' }, t('noWorkspace')))
          : null

      // ---- left column: examples, editor, diagnostics, help ----

      let examplesBody
      if (examplesPhase === 'loading') {
        examplesBody = h('p', { className: 'dsh-fd-muted-line' }, t('examplesLoading'))
      } else if (examplesPhase === 'error') {
        const message = examplesError !== null && examplesError.kind === 'empty'
          ? t('examplesEmpty')
          : t('examplesLoadFailed', { message: examplesError !== null && typeof examplesError.message === 'string' ? examplesError.message : '' })
        examplesBody = h('div', { className: 'dsh-fd-inline-error', role: 'alert' },
          h('span', { className: 'dsh-fd-inline-error-text' }, message),
          h('button', { type: 'button', className: 'dsh-fd-btn is-small dsh-fd-examples-retry', onClick: retryExamples }, t('retry')))
      } else {
        examplesBody = h('div', { className: 'dsh-fd-chips' },
          examples.map(example => {
            const label = exampleLabel(example, language)
            const hint = exampleHint(example, language)
            const isActive = example.source === source
            return h('button', {
              key: example.id,
              type: 'button',
              className: 'dsh-fd-chip' + (isActive ? ' is-active' : ''),
              'aria-pressed': isActive,
              title: hint !== '' ? hint : label,
              onClick: () => chooseExample(example),
            }, label)
          }))
      }
      const activeHint = activeExample !== null ? exampleHint(activeExample, language) : ''
      const examplesSection = h('section', { className: 'dsh-fd-section dsh-fd-examples', 'aria-label': t('examples') },
        h('div', { className: 'dsh-fd-section-head' }, h('h3', { className: 'dsh-fd-h3' }, t('examples'))),
        examplesBody,
        examplesPhase === 'error' && source === STARTER_SOURCE
          ? h('p', { className: 'dsh-fd-muted-line' }, t('examplesStarterNote'))
          : null,
        activeHint !== '' ? h('p', { className: 'dsh-fd-example-hint' }, activeHint) : null)

      const editorSection = h('section', { className: 'dsh-fd-section dsh-fd-editor', 'aria-label': t('editor') },
        h('label', { className: 'dsh-fd-field' },
          h('span', { className: 'dsh-fd-label' }, t('editor')),
          h('textarea', {
            className: 'dsh-fd-textarea',
            value: source,
            rows: 14,
            spellCheck: false,
            autoCapitalize: 'off',
            autoCorrect: 'off',
            wrap: 'off',
            placeholder: t('editorPlaceholder'),
            onChange: event => changeSource(event !== null && event !== undefined && event.target ? event.target.value : ''),
          })),
        h('p', { className: 'dsh-fd-field-hint' }, t('editorHint')))

      const diagnosticsSection = h('section', { className: 'dsh-fd-section dsh-fd-diag', 'aria-label': t('diagnostics') },
        h('div', { className: 'dsh-fd-section-head' },
          h('h3', { className: 'dsh-fd-h3' }, t('diagnostics')),
          diagnostics.length > 0 ? h('span', { className: 'dsh-fd-count' }, String(diagnostics.length)) : null),
        diagnostics.length === 0
          ? h('p', { className: 'dsh-fd-muted-line' }, rendering ? t('diagnosticsPending') : t('diagnosticsNone'))
          : h('ul', { className: 'dsh-fd-diag-list' },
            diagnostics.map((diagnostic, index) => {
              const location = diagnosticLocation(diagnostic, t)
              return h('li', { key: `${diagnostic.code}-${index}`, className: 'dsh-fd-diag-item is-' + diagnostic.severity },
                h('div', { className: 'dsh-fd-diag-top' },
                  h('span', { className: 'dsh-fd-diag-sev' }, diagnostic.severity === 'warning' ? t('severityWarning') : t('severityError')),
                  h('code', { className: 'dsh-fd-diag-code' }, diagnostic.code),
                  location !== '' ? h('span', { className: 'dsh-fd-diag-loc' }, location) : null),
                h('p', { className: 'dsh-fd-diag-msg' }, diagnostic.message))
            })))

      const helpRows = (titleKey, rows) => h('div', { className: 'dsh-fd-help-group' },
        h('h4', { className: 'dsh-fd-help-title' }, t(titleKey)),
        rows.map((row, index) => h('div', { key: `${titleKey}-${index}`, className: 'dsh-fd-help-row' },
          h('div', { className: 'dsh-fd-help-codes' },
            row.codes.map((code, codeIndex) => h('code', { key: codeIndex, className: 'dsh-fd-code' }, code))),
          h('p', { className: 'dsh-fd-help-desc' }, t(row.key)))))
      const helpSection = h('details', { className: 'dsh-fd-help' },
        h('summary', null, t('helpSummary')),
        h('div', { className: 'dsh-fd-help-body' },
          helpRows('helpStatementsTitle', [
            { codes: ['y = x + a*y[n-1]'], key: 'helpDef' },
            { codes: ['q <= expr'], key: 'helpReg' },
            { codes: ['(u, v, Tr) = matrix_mult(t)'], key: 'helpMulti' },
            { codes: ['D(x)', 'delay(x)', 'dff(x)', 'reg(x)'], key: 'helpDff' },
          ]),
          helpRows('helpOpsTitle', [
            { codes: ['a + b', 'a - b', 'a * b', 'a / b'], key: 'helpArith' },
            { codes: ['a^2', 'a^(1/2)', 'sqrt(x)', 'inv_square(x)'], key: 'helpPowers' },
            { codes: ['f(a, b)'], key: 'helpCalls' },
          ]),
          helpRows('helpDirectivesTitle', [
            { codes: ['@title "Root solver"'], key: 'helpTitle' },
            { codes: ['@inputs a, b', '@outputs y, z'], key: 'helpPorts' },
            { codes: ['@label y = "2^{nd} order\\nroot"'], key: 'helpLabel' },
            { codes: ['# comment'], key: 'helpComments' },
            { codes: ['y = x + a*y[n-1]'], key: 'helpFeedback' },
          ])))

      const leftColumn = h('div', { className: 'dsh-fd-col-left' },
        examplesSection,
        editorSection,
        diagnosticsSection,
        helpSection)

      // ---- right column: actions, status, stale banner, paper, meta ----

      const actionBar = h('div', { className: 'dsh-fd-actions' },
        h('label', { className: 'dsh-fd-name' },
          h('span', { className: 'dsh-fd-name-label' }, t('nameLabel')),
          h('input', {
            className: 'dsh-fd-input dsh-fd-name-input',
            type: 'text',
            value: name,
            placeholder: t('namePlaceholder'),
            spellCheck: false,
            autoComplete: 'off',
            onChange: event => changeName(event !== null && event !== undefined && event.target ? event.target.value : ''),
          })),
        overlayMode
          ? h('button', {
            type: 'button',
            className: 'dsh-fd-btn is-primary dsh-fd-insert',
            disabled: !canInsert,
            title: insertTitle,
            onClick: () => {
              void insertIntoTikz()
            },
          }, inserting ? t('inserting') : t('insertTikz'))
          : null,
        h('button', {
          type: 'button',
          className: 'dsh-fd-btn' + (overlayMode ? '' : ' is-primary') + ' dsh-fd-save',
          disabled: !canSave,
          title: saveTitle,
          onClick: () => {
            void saveToWorkspace()
          },
        }, saving ? t('saving') : t('save')),
        h('button', {
          type: 'button',
          className: 'dsh-fd-btn dsh-fd-copy',
          disabled: !canCopy,
          title: copyTitle,
          onClick: () => {
            void copyTikz()
          },
        }, t('copyTikz')),
        h('button', {
          type: 'button',
          className: 'dsh-fd-btn dsh-fd-download-svg',
          disabled: !canDownloadSvg,
          title: downloadSvgTitle,
          onClick: () => downloadOutput('svg'),
        }, t('downloadSvg')),
        h('button', {
          type: 'button',
          className: 'dsh-fd-btn dsh-fd-download-tikz',
          disabled: !canDownloadTikz,
          title: downloadTikzTitle,
          onClick: () => downloadOutput('tikz'),
        }, t('downloadTikz')))

      const statusIsError = status !== null && status.tone === 'error'
      const statusRegion = h('div', {
        className: 'dsh-fd-status' + (status !== null ? ' is-' + status.tone : ''),
        role: statusIsError ? 'alert' : 'status',
        'aria-live': statusIsError ? 'assertive' : 'polite',
      }, status !== null ? status.text : '')

      // The key is chosen before the translate call so the literal-key scan in
      // tests sees every dictionary key used by this component.
      const staleBannerKey = staleTone === 'error' ? 'staleEngineBanner' : 'staleBanner'
      const staleBanner = stale
        ? h('div', { className: 'dsh-fd-banner is-' + staleTone, role: 'status' },
          h('span', { className: 'dsh-fd-banner-dot', 'aria-hidden': 'true' }),
          h('span', { className: 'dsh-fd-banner-text' }, t(staleBannerKey)))
        : null

      const paperTitle = lastGood !== null && lastGood.meta.title !== '' ? lastGood.meta.title : t('untitled')
      let emptyTitle = t('previewLoading')
      let emptyHint = t('previewEmpty')
      let emptyAction = null
      if (renderState.phase === 'error' || engine.phase === 'error') {
        emptyTitle = t('previewEngineTitle')
        emptyHint = t('previewEngineEmpty')
        emptyAction = h('button', {
          type: 'button',
          className: 'dsh-fd-btn is-small dsh-fd-preview-retry',
          onClick: retryEngine,
        }, t('retry'))
      } else if (renderState.phase === 'invalid') {
        emptyTitle = t('previewInvalidTitle')
        emptyHint = t('previewInvalidEmpty')
      }

      const imageStyle = { display: 'block', height: 'auto', maxWidth: '100%', margin: '0 auto' }
      let imageWidth
      let imageHeight
      if (lastGood !== null && lastGood.meta.width > 0) {
        imageWidth = Math.round(lastGood.meta.width)
        imageStyle.width = `${lastGood.meta.width}px`
        imageStyle.minWidth = `${Math.min(lastGood.meta.width, PREVIEW_MIN_WIDTH)}px`
      }
      if (lastGood !== null && lastGood.meta.height > 0) imageHeight = Math.round(lastGood.meta.height)

      const paper = h('div', {
        className: 'dsh-fd-paper' + (stale ? ' is-stale' : '') + (lastGood === null ? ' is-empty' : ''),
        'aria-busy': lastGood !== null && rendering ? 'true' : undefined,
      },
      h('div', { className: 'dsh-fd-paper-head' },
        h('div', { className: 'dsh-fd-paper-kicker' }, t('paperKicker')),
        h('h3', { className: 'dsh-fd-paper-title' }, paperTitle),
        h('div', { className: 'dsh-fd-paper-rule', 'aria-hidden': 'true' })),
      lastGood !== null
        ? h('div', { className: 'dsh-fd-paper-scroll' },
          h('img', {
            className: 'dsh-fd-paper-image',
            src: previewSrc,
            alt: `${paperTitle} — ${t('previewAlt')}`,
            width: imageWidth,
            height: imageHeight,
            style: imageStyle,
            draggable: false,
          }))
        : h('div', { className: 'dsh-fd-paper-empty' },
          h(GhostDiagram, null),
          h('p', { className: 'dsh-fd-empty-title' }, emptyTitle),
          h('p', { className: 'dsh-fd-empty-hint' }, emptyHint),
          emptyAction !== null ? h('div', { className: 'dsh-fd-empty-action' }, emptyAction) : null))

      const metaLine = lastGood !== null && lastGood.meta.hasMeta
        ? h('div', { className: 'dsh-fd-meta' },
          h('span', { className: 'dsh-fd-meta-text' }, t('metaLine', {
            nodes: lastGood.meta.nodeCount,
            dffs: lastGood.meta.dffCount,
            inputs: lastGood.meta.inputCount,
            outputs: lastGood.meta.outputCount,
          })),
          stale ? h('span', { className: 'dsh-fd-pill is-warn' }, t('metaStale')) : null,
          rendering ? h('span', { className: 'dsh-fd-pill' }, t('metaUpdating')) : null)
        : null

      const insertHintLine = overlayMode
        ? h('p', { className: 'dsh-fd-insert-hint' + (insertBlocked ? ' is-warn' : '') }, insertHintText)
        : null

      const rightColumn = h('section', { className: 'dsh-fd-col-right', 'aria-label': t('preview') },
        actionBar,
        insertHintLine,
        h('p', { className: 'dsh-fd-save-hint' }, t('saveHint', { dir: saveDir })),
        statusRegion,
        staleBanner,
        paper,
        metaLine)

      return h(Fragment, null,
        h('style', null, PAGE_CSS),
        h('div', { className: 'dsh-fd-page' },
          head,
          notice,
          h('div', { className: 'dsh-fd-body' }, leftColumn, rightColumn)))
    }

    /**
     * Frame-wide overlay host (`shell.overlay`): always mounted, publishes
     * `window.__DSH_FORMULA_DIAGRAM_OPEN__` / `__DSH_FORMULA_DIAGRAM_CLOSE__`, and
     * renders the Formula Diagram page inside a full-screen dialog only while open.
     * The page stays mounted (state preserved) while open; closing unmounts it.
     * The header close button and Escape close the dialog; while open, the page
     * scroll is locked and the TikZ editor insert bridge is polled (plus refreshed
     * on window focus) so the Insert action enables/disables with the editor.
     */
    function FormulaOverlayHost(props) {
      const safe = props === null || props === undefined ? {} : props
      const t = typeof safe.t === 'function' ? safe.t : key => EN[key] ?? key
      const [open, setOpen] = useState(false)
      const [insertReady, setInsertReady] = useState(false)

      // Publish the globals for the TikZ editor; clean up only if they are still ours.
      useEffect(() => {
        if (typeof window === 'undefined' || window === null) return undefined
        const openApi = () => {
          // Seed the insert-availability flag in the same update as `open`, so the
          // first open frame already reflects the current TikZ editor bridge.
          setInsertReady(getInsertApi() !== null)
          setOpen(true)
        }
        const closeApi = () => {
          setOpen(false)
        }
        window[OPEN_API] = openApi
        window[CLOSE_API] = closeApi
        return () => {
          if (window[OPEN_API] === openApi) {
            try {
              delete window[OPEN_API]
            } catch {
              try {
                window[OPEN_API] = undefined
              } catch {
                // A non-configurable global is left alone.
              }
            }
          }
          if (window[CLOSE_API] === closeApi) {
            try {
              delete window[CLOSE_API]
            } catch {
              try {
                window[CLOSE_API] = undefined
              } catch {
                // A non-configurable global is left alone.
              }
            }
          }
        }
      }, [])

      // While open: track the insert bridge, close on Escape, and lock page scroll.
      useEffect(() => {
        if (!open) return undefined
        const refresh = () => {
          const next = getInsertApi() !== null
          setInsertReady(previous => (previous === next ? previous : next))
        }
        refresh()
        const timer = setInterval(refresh, 500)
        const onFocus = () => refresh()
        const onKeyDown = event => {
          if (event !== null && event !== undefined && event.key === 'Escape' && event.defaultPrevented !== true) setOpen(false)
        }
        let restoreOverflow = null
        try {
          if (typeof document !== 'undefined' && document !== null && document.body && document.body.style) {
            restoreOverflow = document.body.style.overflow
            document.body.style.overflow = 'hidden'
          }
        } catch {
          restoreOverflow = null
        }
        if (typeof window !== 'undefined' && window !== null) {
          window.addEventListener('focus', onFocus)
          window.addEventListener('keydown', onKeyDown)
        }
        return () => {
          clearInterval(timer)
          if (typeof window !== 'undefined' && window !== null) {
            window.removeEventListener('focus', onFocus)
            window.removeEventListener('keydown', onKeyDown)
          }
          if (restoreOverflow !== null) {
            try {
              document.body.style.overflow = restoreOverflow
            } catch {
              // best-effort restore
            }
          }
        }
      }, [open])

      if (!open) return null
      const close = () => {
        setOpen(false)
      }
      return h(Fragment, null,
        h('style', null, PAGE_CSS),
        h('div', {
          className: 'dsh-fd-overlay',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': t('overlayTitle'),
        },
        h('div', { className: 'dsh-fd-overlay-card' },
          h('div', { className: 'dsh-fd-overlay-head' },
            h('span', { className: 'dsh-fd-overlay-kicker' }, t('overlayMode')),
            h('span', { className: 'dsh-fd-overlay-hint', title: t('overlayHint') }, t('overlayHint')),
            h('button', {
              type: 'button',
              className: 'dsh-fd-btn is-small dsh-fd-overlay-close',
              'aria-label': t('close'),
              title: t('close'),
              onClick: close,
            }, h('span', { 'aria-hidden': 'true' }, '×'), ' ', t('close'))),
          h('div', { className: 'dsh-fd-overlay-body' },
            h(FormulaDiagramPage, {
              t,
              useLocale: safe.useLocale,
              useSessions: safe.useSessions,
              overlay: { onClose: close, insertReady },
            })))))
    }

    /** Contribute the folded sidebar row and the main panel it opens. */
    function apply(ctx) {
      const safeCtx = ctx !== null && ctx !== undefined ? ctx : {}
      safeCtx.effect(() => safeCtx.locale.register(NS, { en: EN, zh: ZH }), 'formula-diagram: dictionaries')
      const t = safeCtx.locale.bind(NS)
      // The locale snapshot is an observable; the main entry injects it as
      // `hooks.locale`, which the renderer binds as a `useLocale` selector hook
      // for the bilingual example names. Omitted if the service is not observable.
      const localeSource = safeCtx.locale !== null && typeof safeCtx.locale === 'object'
        && typeof safeCtx.locale.getSnapshot === 'function' && typeof safeCtx.locale.subscribe === 'function'
        ? safeCtx.locale
        : null
      safeCtx.slots.inject('sidebar.panellist.actions', () => safeCtx.slots.register({
        name: 'sidebar.panellist.actions',
        id: PANEL_ID,
        order: -13,
        locale: NS,
        inject: () => ({
          openPanel: () => {
            if (safeCtx.layout !== null && safeCtx.layout !== undefined && typeof safeCtx.layout.selectPanel === 'function') {
              safeCtx.layout.selectPanel(PANEL_ID)
            }
          },
        }),
      }, FoldedPanelRow))
      safeCtx.slots.inject('main', () => safeCtx.slots.register({
        name: 'main',
        key: PANEL_ID,
        locale: NS,
        inject: () => (localeSource !== null ? { hooks: { locale: localeSource } } : {}),
      }, props => h(FormulaDiagramPage, { ...props, t: props.t ?? t })))
      // Frame-wide overlay host: always mounted, hidden until the TikZ editor (or
      // anything else) calls window.__DSH_FORMULA_DIAGRAM_OPEN__().
      safeCtx.slots.inject('shell.overlay', () => safeCtx.slots.register({
        name: 'shell.overlay',
        id: OVERLAY_ID,
        order: OVERLAY_ORDER,
        locale: NS,
        inject: () => (localeSource !== null ? { hooks: { locale: localeSource } } : {}),
      }, FormulaOverlayHost))
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply,
      __internals: {
        EN,
        ZH,
        NS,
        PANEL_ID,
        OVERLAY_ID,
        OVERLAY_ORDER,
        OPEN_API,
        CLOSE_API,
        INSERT_API,
        API,
        LIB,
        CORE_URL,
        EXAMPLES_URL,
        ROOT_KEY,
        DEFAULT_OUTPUT_DIR,
        DEFAULT_NAME,
        DEFAULT_DEBOUNCE_MS,
        PREVIEW_MIN_WIDTH,
        STARTER_SOURCE,
        PAGE_CSS,
        PanelGlyph,
        GhostDiagram,
        FoldedPanelRow,
        FormulaDiagramPage,
        FormulaOverlayHost,
        getInsertApi,
        pickWorkspaceForCwd,
        sanitizeName,
        normalizeExamples,
        exampleLabel,
        exampleHint,
        normalizeWorkspaces,
        normalizeDiagnostics,
        normalizeMeta,
        isSvgDocument,
        svgToDataUrl,
        failureInfo,
        failureText,
        savedFilePaths,
        diagnosticLocation,
        copyToClipboard,
        downloadText,
        loadCore,
        loadExamples,
        resetCoreLoader,
        resetExamplesLoader,
        __setModuleImporter,
        __setDebounceMs,
        __resetForTests,
      },
    }
  },
})

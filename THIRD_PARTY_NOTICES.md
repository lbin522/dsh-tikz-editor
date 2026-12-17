# Third-party notices

This bundle vendors a locally patched build of **TikZ Editor** and the
visual-projection scripts produced for this task. Nothing here is installed by
the bundle itself; the plugin manager links this directory into the DSH profile.

## TikZ Editor (web build)

- Project: **TikZ Editor — WYSIWYG editor for TikZ diagrams**
- Upstream: <https://tikz.dev/editor> / <https://github.com/DominikPeters/tikz-editor>
- Version: **1.4.1**
- License: **MIT** (full text: `THIRD_PARTY_NOTICES.tikz-editor.LICENSE`)
- Vendored: `editor-dist/` — a locally patched production web build, Vite base
  `/editor/web/` (40 MB, 250 files including the plugin's `popout.*` window).
  The build is served by the plugin's static route.
- Local modifications:
  - `patches/cjk-fallback-node-text.patch` (5 hunks,
    `packages/core/src/text/tex-node-text-engine.ts`). It makes TikZ node text
    emit browser fallback glyphs for missing CJK fonts while keeping Latin/math
    TeX shaping; two extra hunks pass the node-text profile into
    `renderTexParagraphSvgBody` so CJK is not silently dropped. This is a local
    compatibility patch, **not upstream**.
  - `patches/workspace-layout-test-api.patch` (3 hunks,
    `packages/app/src/ui/App.tsx`). It exposes `setWorkspaceLayout` on the
    existing automation API so the standalone window can apply the editor's
    built-in Canvas Only / Default layout for a larger editing canvas.
  - `patches/stencil-insertion-test-api.patch` (127 lines,
    `packages/app/src/ui/App.tsx`). It adds `insertSnippetsAtViewCenter` (uses
    the existing view-centre insertion bridge, wraps each stencil in a scope,
    applies a `pasteStatements` edit action, and auto-selects the inserted
    statements) and `getSelectedSourceInfo` (source text, world centre and
    world bounds of the current selection — bounds feed the auto N/E/S/W
    `sel-*` anchors in the selection-to-stencil flow). Baseline for this diff is
    the previously patched `App.tsx`; it does not change projection or sentinel
    code.
- Build provenance: rebuilt from the workspace source on 2026-12-17 15:06 CST
  with all three patches; `index.html` SHA-256
  `fd9bc6c8fe8936ec843df0c0ab3b870e25906e86a254dffab57f467d283abf0f`
  (entry chunk `assets/index-DYy3Fs4Q.js`, app chunk
  `assets/index-DvvO3AEL.js`, 250 files / 223 assets). The earlier CJK-only
  build snapshot is at `.scratch/team/editor-eval/dist/web-dist-patched-cjk`
  and is superseded by this build.
- The build exposes `window.__TIKZ_EDITOR_APP_TEST_API__` (production App; not
  DEV-gated). The DSH panel uses `setSource` / `getSource` as the v1 bridge for
  loading and saving workspace files; the popout window uses
  `setWorkspaceLayout` for Canvas Only / Default layout, both UIs use
  `insertSnippetsAtViewCenter` for stencil insertion, and both selection-save
  flows use `getSelectedSourceInfo`. These are internal automation seams: pin
  the build and smoke-test when upgrading the editor.
- `editor-dist/popout.html`, `popout.css`, `popout.js`: authored for this task
  (not upstream) — the standalone full-window controller that drives the
  patched editor build and the Host API, including the collapsible stencil
  sidebar and custom-stencil form.
- `lib/stencils/catalog.mjs` and `docs/stencils.md` (+ its PNGs
  `stencils-gallery.png`, `stencils-connectors.png`,
  `stencils-popout-palette.png`, `stencils-popout-live.png`): authored for this
  task (not upstream) — 26 built-in stencil definitions including named
  connection-point anchors, JSON5-subset catalog parser/serializer,
  custom-stencil endpoint pure logic, connector/selection documentation, and
  rendered evidence. The sample workspace catalog
  `design_solution/figures/tikz/stencils.json5` is also authored for this task
  and is safe to delete.
- `lib/stencils/starter.json5`: bundled starter copy of the same sample user
  catalog, served automatically when a workspace has no `stencils.json5` and
  then materialized into the workspace on the first add/delete.
- `lib/styles/*.sty` (`icfig`, `icblocks`, `icpatterns`, `icwire`, `lineart`,
  `bchfig`) and `lib/styles/README.md`: fallback copies of the user's
  `tikz-figures` skill/project style libraries, bundled so the editor can
  project figures without a project style directory or installed skill. They are
  not upstream packages; only the owner of those libraries may redistribute
  them. The editor uses them as a last-resort projection fallback; real builds
  never use this directory directly.
- `skill/tikz-figures/` (`SKILL.md`, `assets/*.sty`, `assets/template-*.tex`,
  `references/`, `scripts/`) and the added `skill/install.sh`,
  `skill/README.md`: bundled copy of the user's standalone `tikz-figures`
  Agent Skill for DSH, Claude Code and other Agent Skills-compatible agents.
  `SKILL.md` declares `license: MIT`; the style libraries and templates are the
  same ones referenced above. The packaged copy excludes the source editor
  swap file `.SKILL.md.swp`. Its scripts default to this host's `/opt/eda/...`
  tool paths (override via environment), and the optional
  `diagram-design` `self_check.py` is not bundled. Only the owner may
  redistribute the skill and style assets.

## Visual projection scripts

- `lib/visual/project.py`, `lib/visual/flatten.py`: authored for this task by
  the `editor-eval` teammate (visual projection harness for the user's
  `tikz-figures` skill figures), then extended locally (Lead + projection-dev):
  cross-project `.sty` lookup, 3-variable/other loop expansion, editor sentinel,
  and macro-flattening. `project.py` writes the
  `editor-only shim: generated by scripts/project.py` marker that the Host
  requires on every visual save. `sync.py` and `build-tex.sh` are vendored as
  reference-only harness helpers (not invoked by the plugin). The inverse
  splice lives in `lib/core.mjs` and matches `sync.py` (the production save also
  strips the editor sentinel).
- `lib/visual/flatten_macros.py`: authored for this task (not upstream) — safe
  flattening of line-art, body-local drawn macros, and `icfig`/`icblocks`/
  `icpatterns` component calls into explicit TikZ scopes, including
  `\icstate`/`\icbitfield` handling. It also carries legacy-figure
  compatibility rewrites (pgfmath shift preambles, integer range `\foreach`,
  numeric `\ifnum`, legacy `\vwire` jump wires, `tabular` table nodes → plain
  parbox rows) for the old `bch15_5-1214` figures, and body-only conversion of
  flattened `\coordinate (name)` anchors into invisible coordinate nodes so
  the editor exposes them to connector snapping. Used only by the editor
  projection; real builds keep their macro packages, and a save persists the
  converted body.
- `lib/visual/lineart-visual.tex`: authored for this task (not upstream) —
  editor-only, direct-coordinate replacements for the full line-art drawing
  macro set (`\lgxor`, `\lgand`, `\lgor`, `\lgnand`, `\lgnor`, `\lgnxor`,
  `\lginv`, `\lgbuf`, `\lgtri`, `\lgtg`, `\lxor`, `\lmux`, `\lportin`,
  `\lportout`, `\lportinout`, `\ltap`, `\ldff`, `\ldffe`, `\ldlatch`,
  `\ldfg*`) plus `\textbar`. The figure bodies keep their real macro calls; only
  the editor preview uses these definitions.
- `lib/visual/README.md` records the source paths and freeze point.

Both components are used locally and remain under their respective licenses.

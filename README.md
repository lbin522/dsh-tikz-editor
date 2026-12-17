# TikZ Editor — DSH Web plugin (`@local/tikz-editor`)

A self-contained DSH bundle that adds a visual TikZ figure editor to the
existing Web GUI. It is **v1**, frozen for the first trial: a Host half mounts
the editor build and workspace/projection/build routes on DSH's own web server
(no extra port), and a plain-JS Client half adds a sidebar entry and a full main
panel. Nothing is installed by this directory itself.

> **Status on this host (2026-12-17):** installed into the `web` profile with
> `plugin_manager install_bundle` from this directory; the profile links
> `@local/tikz-editor` here. **Refresh the DSH page once** to load the new Client
> entry. Routes are live at `/x-tikz-editor/api/*` (auth-gated) and the patched
> editor is served at `/editor/web/`. No figure file was changed by the install.
> A pre-trial copy of the figure tree is at
> `../../.scratch/figures-backup-20261217/`.
>
> **Packaging for Git / other machines:** see [INSTALL.md](INSTALL.md) for
> runtime dependencies, portable install commands, the Git upload checklist and
> what is bundled (26 built-in stencils, a starter custom-stencil catalog,
> fallback style/component libraries, the cross-agent `skill/tikz-figures/`
> skill, and the MIT `LICENSE`) versus not bundled (TeX toolchain, project build
> scripts). The skill can be installed for DSH, Claude Code or other Agent
> Skills-compatible agents; the visual editor itself remains a DSH plugin.
>
> **Trial fix (2026-12-17 11:11):** the panel bridge shadowed its Host API
> helper (`api is not a function`), so selecting a figure never loaded it. The
> bridge handle is now separate; the editor build was rebuilt with a
> `setWorkspaceLayout` automation method, and a full-window **独立窗口** view
> was added. Refresh once after updating.
>
> **Algorithm figure rendering (2026-12-17 11:30):** the algorithm/line-art
> figures were visually scrambled because `lineart.sty` positions components with
> `\pgfmathparse`/`\let`, which the editor's textual macro expansion does not
> reproduce. The projection now overrides the six used line-art macros
> (`\lgxor`, `\lgand`, `\lgor`, `\lportin`, `\lportout`, `\ldffe`) with
> direct-coordinate definitions in an editor-only shim and expands 3-variable
> `\foreach` loops. The figure body keeps its macro calls, so the real build is
> unchanged. Result: `chien/algo` 0 parse/semantic errors and close to the real
> render; `syn/algo` and `loc/algo` render correctly with 2 residual parse
> warnings from full-width parentheses in two labels. **独立窗口 / 保存 / 构建**
> flow is unchanged.
>
> **Editing / cross-project update (2026-12-17 14:15):**
>
> - **Cross-project styles + builds.** The projection now searches the
>   figure's own directory and conventional project style locations
>   (`figures/tikz/src`, `figures/tikz/style`, `design_solution/...`, plus the
>   installed skill assets), so figures from other projects (e.g. the old
>   `bch15_5-1214` layout whose `.sty` files live in `figures/tikz/src`) render
>   instead of showing raw LaTeX. Build auto-detects a project's
>   `build_fig.sh` (source-path argument) or `build.sh` (figure-name argument)
>   and finds outputs in next-to-figure, `preview/`, or `build/` layouts.
>   Verified against `bch15_5-1214` and `rm0481_i3c_v2`. The file picker also
>   hides `project_mgmt`, `history`, `archive` and `tmp` copies.
> - **Shape tool fixed.** Every skill figure ends with
>   `\icpaperbackground[6mm]` (no semicolon). The editor treated a newly
>   inserted element as part of that statement, so Shape appeared to do nothing
>   ("Could not identify the inserted element"). The projection now appends an
>   empty-path sentinel after the body; `POST /api/visual/save` removes it. Shape
>   click/drag insertion works again (verified in the real editor).
> - **Component macros are draggable.** All line-art macros, body-local
>   drawing macros (`\muxtwo`, `\muxfour`, old `\dreg`/`\dmux`…), and the
>   `icfig`/`icblocks`/`icpatterns` component macros used by the templates are
>   flattened **in the editor projection** into explicit TikZ inside
>   `\begin{scope}` groups. Gates/DFFs/MUXes/blocks/legends therefore become
>   ordinary objects; a component is a draggable scope group. A child click
>   selects the child; press **Esc** to step up to the group (or use the Objects
>   tree), then drag / arrow-key nudge the whole component. Inserted stencils are
>   selected as a group immediately. `--no-flatten-macros` keeps the pre-flatten
>   baseline. **Saving an algorithm/template figure persists the flattened body**
>   (valid TikZ; original preamble and real macro package stay untouched).
> - **Stencil library (图元库).** A side palette in the popout window and a
>   `图件/图元` tab in the embedded panel list 21 built-in components (blocks,
>   ports, gates, DFF/latch, MUXes, buffers, tap/junction) plus user stencils.
>   Clicking inserts an explicit, self-contained component at the view centre as
>   a selected, draggable scope group. Custom stencils can be added/deleted in
>   the popout form or edited in `design_solution/figures/tikz/stencils.json5`;
>   see [docs/stencils.md](docs/stencils.md).
> - **Verification.** Current project: all 10 figures 0 parse/0 semantic.
>   `rm0481_i3c_v2`: all 5 figures 0/0. Legacy `bch15_5-1214`: all 19 figures
>   parse-clean (17/19 also 0/0; `loc/datapath` and `loc/uarch_algo` retain 2
>   semantic errors each from a white paper-fill using `current bounding box`);
>   legacy `syn/datapath` and `syn/uarch_algo` now render compactly after
>   table-node handling. Legacy `chien/uarch_algo` and `chien/datapath` are
>   0/0/0 after the `\vwire` jump-wire fix (all missing lines restored).
>   Flattened roundtrip + real XeLaTeX builds pass for chien/syn/loc, gallery,
>   and the legacy syn/chien figures. Tests: 31 core + 13 catalog + 4 connector
>   + 5 client + 52 legacy projection checks.
>
> **Missing-wire fix, connection points, and stencil additions (2026-12-17 15:30):**
>
> - **Missing wires in legacy `chien/uarch_algo.tex` fixed.** Its `\vwire`
>   macro (vertical wires with jump arcs) uses `\xdef`/`\foreach`/
>   `\pgfmathsetmacro`, so it was skipped and eight wire groups were absent.
>   A pattern-validated special flattening now emits the same segments and
>   arcs. Legacy `chien/uarch_algo` and `chien/datapath` are 0 parse / 0 semantic
>   / 0 SVG; real path and command-token counts now match the original build.
> - **Macro anchors are exposed as connection points.** `\coordinate (name) ...`
>   inside flattened components becomes an invisible coordinate node, so the
>   editor's `nodeAnchorTargets` include real ports (`t1q-q`, `and-out`, …;
>   current `chien/algo` exposes 98 names). A line endpoint referencing such a
>   name follows when the component scope is moved (verified by core geometry
>   tests: moving `t1q` by 5 mm moves its wire endpoint by exactly 5 mm).
> - **New built-ins (26 total now):** `adder` (circle with +), `multiplier`
>   (circle with ×), `d-register` (box with D), `anchor-point` (visible
>   connection point), and `mux2-compact` (compact 2:1 selector); `mux2`/`mux4`
>   were already present.
> - **Selection → stencil:** the popout palette now has a prominent
>   **＋ 将选中内容存为图元** action; it fills the add-stencil form from the
>   current selection and (optionally) appends four invisible edge anchors
>   `sel-north/east/south/west`. The embedded panel also has a save-selection
>   action.
> - **Visio-like connectors verified.** Built-in stencils now carry invisible
>   named port anchors. With the native **Line (L)** / **Arrow (A)** tool,
>   hovering reveals anchor circles and the endpoint snaps to `(anchorName)`;
>   a real test produced `\draw[->] (and-out) -- (or-in1);`. Dragging the AND
>   group moved the connector start while the OR end stayed attached; inserting
>   a second AND auto-renamed its anchors (`and-in3`/`and-out2`) and the first
>   connector kept following. Save + real XeLaTeX build passed. Node shapes
>   drawn with the Shape tool already support the standard TikZ anchors
>   (`north/south/east/west/...`); custom stencils can include
>   `\node[coordinate, inner sep=0pt] (name) at (x,y) {};`.
> - **Verification:** all 34 projections (10 current + 5 rm0481 + 19 legacy
>   1214) are parse-clean; 31 core/host/client tests, 13 catalog tests, 4
>   connector tests, 5 embedded-stencil tests, 52 legacy-projection checks, the
>   connector (14/14) and selection-to-stencil (15/15) UI tests, and real builds
>   pass. See `docs/stencils.md` and `docs/stencils-connectors.png`.

## Formula Diagram integration (v0.2, 2026-12-18)

- The main panel header now has a **公式成图 / Formula diagram** button next to
  Build, shown only while the embedded editor bridge is ready and a figure is
  selected. It opens the installed `@local/formula-diagram` overlay through
  `window.__DSH_FORMULA_DIAGRAM_OPEN__()`; if that plugin is not enabled the
  panel shows a localized error instead of failing silently.
- While ready for a selected figure, the panel publishes a synchronous
  `window.__DSH_TIKZ_EDITOR_INSERT__` handler:
  `{tikz: string, anchor?: {x:number,y:number}, group?: boolean}` →
  `{ok:true}` or `{ok:false, reason}`. It validates the payload, calls the
  editor's existing `insertSnippetsAtViewCenter([tikz], {anchor, group:
  group !== false})`, marks the panel dirty when the source changed, shows a
  transient note, and never throws. The global is removed when the bridge is
  lost, the figure changes or the panel unmounts — only if it is still ours.
- The **独立窗口** (popout) page is deliberately unchanged: it has no formula
  button and no insert bridge. The button is also not disabled during save/build;
  a stale projection can appear if you insert mid-build.
- Only `client.js` changed for this integration (+176/−1; Host/editor build
  untouched). The formula side's own README/INSTALL and
  the formula repo ([lbin522/dsh-formula-diagram](https://github.com/lbin522/dsh-formula-diagram)):
  its `README.md`/`INSTALL.md`, `docs/review-verifier.md` and
  `docs/evidence/tikz-integration/` describe the overlay,
  insert contract, harness evidence and the live-click-through limitation.
  Refresh the DSH page after updating; existing save/build/stencil behaviour is
  unchanged (formula integration harness 23/23, 8/8 mutants; editor client
  tests pass).

## Formula Diagram plugin in this repo (v0.2.0, 2026-12-18)

This repository also contains the **Formula Diagram** DSH Web plugin in
[`dsh-formula-diagram/`](dsh-formula-diagram/): it turns math/dataflow
expressions into black-and-white signal-flow diagrams (with DFF reset/enable/
multibit controls, feedback, multi-output blocks), previews them live, exports
SVG/TikZ, and inserts a self-contained TikZ fragment into the current TikZ
editor figure.

- The **TikZ editor** at this repo root was updated to **v0.1.1** with the
  formula overlay/insert bridge (button **公式成图 / Formula diagram** in the
  main panel header). Only `client.js` changed (+176/−1); popout is unchanged.
- The **Formula Diagram** plugin lives in `dsh-formula-diagram/` and is at
  **v0.2.0**. Its `README.md`, `INSTALL.md`, `DESIGN.md`, `CHANGELOG.md`, tests,
  reference renders and evidence (including `integrations/tikz-editor/` and
  `docs/evidence/tikz-integration/`) live there.
- Install both from a clone (refresh the DSH page once):

  ```bash
  git clone https://github.com/lbin522/dsh-tikz-editor.git
  dsh plugin --profile web add "$PWD/dsh-tikz-editor"                       # TikZ editor (root)
  dsh plugin --profile web add "$PWD/dsh-tikz-editor/dsh-formula-diagram"   # Formula Diagram
  ```

  GitHub Releases carry `dsh-tikz-editor-0.1.1.tar.gz` and
  `dsh-formula-diagram-0.2.0.tar.gz`. A GitHub Actions workflow sample is at
  `ci/test.yml` (Formula Diagram only — Tectonic compile tests skip when
  Tectonic is absent); copy it to `.github/workflows/test.yml` to enable it.
  Live authenticated click-through of the
  overlay/insert path is still a manual check; see the Formula Diagram README
  and `dsh-formula-diagram/docs/review-verifier.md`.

## What the user gets

- Sidebar **More** menu → **TikZ 图编辑器** (or *TikZ Editor*) opens a full-width
  main panel. The workspace picker preselects the project that contains the
  current Session's cwd; the left column lists the workspace's `.tex` figures.
- Selecting a figure opens it in the **patched TikZ Editor web build**
  (`editor-dist/`, same origin at `/editor/web/`). The editor receives an
  *editor-only projection* of the figure: inlined style/macro shim plus the
  `tikzpicture` body, with coordinates/`\foreach` forms the editor cannot parse
  rewritten to equivalent valid TikZ. **Labels are approximate.**
- Panel buttons **保存到项目** and **构建/真实预览**:
  - Save reads the editor's live source and calls `POST /api/visual/save`. The
    Host requires the projection marker, extracts the first `tikzpicture` body,
    and splices it into the **current original file**; preamble, `\usepackage`
    lines, comments and everything outside the body stay byte-identical.
  - Build saves first, runs the project build script (default
    `design_solution/figures/tikz/build_fig.sh`) server-side, and shows the
    **real SVG/PNG preview inline** plus the build log and an "open preview in
    new tab" link. This build is the authoritative rendering.
- **独立窗口 / Open in new window**: opens a separate browser window for the
  selected figure (`/editor/web/popout.html`), with a compact toolbar and no DSH
  sidebar. The window has its own file selector, Save / Build buttons and a
  large canvas; it starts in the editor's **Canvas Only** layout and its
  **默认布局** button switches to the Default layout (source + inspector) when
  you need to edit TeX or styles. Actual build preview opens as a full-window
  overlay; Ctrl+S inside the popout is redirected to Save-to-project.
- Unsaved edits are detected by comparing the editor's live source with the last
  loaded/saved source; switching files/workspaces asks before discarding.
- If a figure cannot be projected (e.g. no `tikzpicture`), the panel opens the
  original source instead and warns that Save writes the whole `.tex`.

Use the panel's Save/Build buttons (or the popout's own toolbar). The editor's
own File → Save still triggers a browser download in the web build; that
downloaded copy is not written back to the project.

## Using the `tikz-figures` components (图元)

- **Stencil side palette (图元库)** — the primary way to reuse components. The
  popout has a collapsible left palette; the embedded DSH panel has `图件` /
  `图元` tabs. Click a component to insert it at the current view centre as a
  selected, draggable `scope` group. See [docs/stencils.md](docs/stencils.md) for
  the full guide, built-in list, and catalog format.
  - **26 built-ins:** blocks (`block`, `register`, `d-register`), ports
    (`port-in`, `port-out`), tap/junction, connection point (`anchor-point`),
    gates (AND/OR/XOR/INV/NAND/NOR/XNOR), sequential (`dff`, `dff-en`,
    `d-latch`), datapath (`mux2`, `mux2-compact`, `mux4`, `adder`,
    `multiplier`, `buf`, `tri`, `tg`). `adder` is the circle with +, `multiplier`
    is the circle with ×, and `d-register` is the simple box with D.
  - All built-ins are explicit self-contained TikZ (`\draw`/`\fill`/`\node`),
    no component macros and no project styles, so they compile in any figure
    and are immediately editable.
  - Custom components: popout → **＋ 添加自定义图元** or the prominent
    **＋ 将选中内容存为图元** (fills the form from the current selection;
    optionally appends `sel-north/east/south/west` edge anchors), or edit
    `<workspace>/design_solution/figures/tikz/stencils.json5` directly (JSON5
    comments/trailing commas accepted). The current workspace contains one
    removable example entry. If a workspace has **no** `stencils.json5` yet,
    the plugin serves the bundled starter `lib/stencils/starter.json5`
    (the same removable example) so the palette is never empty of custom
    examples; the first add/delete materializes it into the workspace file.
    The embedded panel has its own **＋ 将选中内容存为图元** action; the full
    form (category/new category, fill/clear) and deletion remain popout/JSON5
    features.
  - Glyph previews are symbolic, and there is no drag-from-palette-to-point:
    click inserts at the view centre, then drag.
- **Connection points and connectors (Visio-like).** Built-in stencils carry
  invisible named anchor nodes at their ports (for example AND:
  `and-in1/and-in2/and-out`; OR: `or-in1/or-in2/or-out`; DFF: `dff-d/dff-clk/
  dff-q/...`; MUX: `mux2-in0/mux2-in1/mux2-sel/mux2-out`). To connect:
  choose the native **Line (L)** or **Arrow (A)** tool, hover near a port until
  the anchor circle appears, then drag to another port; the editor writes the
  endpoint as `(anchorName)` (e.g. `\draw[->] (and-out) -- (or-in1);`). Moving
  the component group (click it and drag; use **Esc** to step up from a child)
  moves the connector with it. Inserting another copy of the same stencil
  auto-renames clashing anchors (`and-in3`, `and-out2`, ...) and existing
  connectors keep following. Real XeLaTeX builds resolve cross-scope anchor
  names. This was verified end-to-end in the popout: anchor hover, arrow snap
  to both ends, group drag moving the start while the end stayed attached,
  duplicate-copy renaming, save, and real build.
  - Flattened macro components expose their port coordinates as coordinate
    nodes too (current `chien/algo` exposes 98 anchor names such as `t1q-q`),
    so existing wires and new connectors can reference them; moving a component
    scope moves its wires (core tests confirm the 5 mm shift maps 1:1).
  - Node shapes drawn with the Shape tool already have TikZ's standard anchors
    (`north/south/east/west/...`), so they can be connected without extra setup.
    For custom shapes/stencils, add
    `\node[coordinate, inner sep=0pt] (name) at (x,y) {};` inside the scope, use
    the `anchor-point` stencil, or let **＋ 将选中内容存为图元** append the four
    `sel-*` anchors. The whole component and its anchor nodes must move
    together (keep them in the same scope) for lines to follow.
- **Existing component macros.** When a figure is opened, the projection
  resolves its style packages (`.sty` next to the figure, project
  `figures/tikz/src|style`, `design_solution/...`, installed skill assets, then
  the plugin's bundled fallback in `lib/styles/`) and imports the
  `tikzset`/`newcommand` definitions (`icfig`, `icblocks`, `bchfig`, `lineart`,
  `icpatterns`; `icwire` is still omitted). The original `.tex` preamble and
  `.sty` files remain the source of truth for the real build. The bundled
  `lib/styles/` copies (`icfig`, `icblocks`, `icpatterns`, `icwire`, `lineart`,
  `bchfig`) make a downloaded plugin able to project skill-style figures even
  when the recipient has no project styles or `tikz-figures` skill installed;
  they are **not** added to TeX's build search path, so real builds still need
  the styles in the project (or copy them from `lib/styles/`).
  - All line-art drawing macros used by the skill (`\lgxor`, `\lgand`, `\lgor`,
    `\lgnand`, `\lgnor`, `\lgnxor`, `\lginv`, `\lgbuf`, `\lgtri`, `\lgtg`,
    `\lxor`, `\lmux`, `\lportin`, `\lportout`, `\lportinout`, `\ltap`, `\ldff`,
    `\ldffe`, `\ldlatch`, `\ldfg*`) have direct-coordinate overrides in
    `lib/visual/lineart-visual.tex`.
  - Drawing macro calls (line-art, body-local `\newcommand` drawing macros such
    as `\muxtwo`/`\muxfour`, and `icfig`/`icblocks`/`icpatterns` components plus
    legends) are flattened into explicit TikZ scopes by default so they are
    selectable and draggable. Clicking a child selects the child; **Esc** steps
    up to the component scope (the Objects tree can also select it), then drag or
    arrow-nudge moves the whole component. Use `project.py --no-flatten-macros`
    to keep the pre-flatten view. Legacy `bch15_5-1214` figures are supported
    through fallback rewrites: pgfmath shift preambles, integer range `\foreach`,
    numeric `\ifnum`, and (only in `syn/datapath` / `syn/uarch_algo`) legacy
    `tabular` table nodes. Those conversions are persisted by a save; see
    Limitations for the table-alignment trade-off.
  - **Save semantics:** saving a flattened figure writes the explicit TikZ body
    back (macro call sites become scopes, expanded loops stay expanded). The
    preamble, `\usepackage` lines, comments and real build still use the
    original packages. Keep a copy if you want to preserve the original compact
    macro source.
  - To use a style on a new node, apply its style name (`rg`, `opb`, `pin`, `wa`,
    `ic-store`, ...) in the editor's Styles/Inspector or type it in the source
    pane; the saved figure's original package defines it at build time.
- The installed skill's gallery/template files are **not** listed unless they
  are inside the workspace. Project templates (e.g. `_template-gallery.tex`) are
  listed and now render cleanly; the palette covers component insertion without
  needing the gallery. `icwire` macros (`\icpin`, `\icwire`, ...) are not
  projected yet.

## Cross-agent skill (`skill/tikz-figures/`)

The distribution also bundles the standalone **`tikz-figures` Agent Skill**
(`skill/tikz-figures/`: `SKILL.md`, five style libraries, five templates,
`references/`, and `scripts/`). It is not tied to DSH: install it into DSH's
`~/.dsh/skills/` (or project `.agents/skills/`), Claude Code's
`~/.claude/skills/`, or any Agent Skills-compatible agent's skills root with
`sh skill/install.sh <target>` (see `skill/README.md`). Non-DSH agents can use
the skill to generate and revise TikZ sources; only DSH provides the visual
editor in this package. The skill declares MIT in its `SKILL.md`; the style and
template assets are copies of the user's `tikz-figures` skill (see
`THIRD_PARTY_NOTICES.md`).

## Files

| Path | Role |
|---|---|
| `index.js` | Host plugin: registers `/x-tikz-editor/api/*` and the editor static route on `ctx.webServer`; every request first passes `ctx.connection.requestRejection` (browser auth + Host/Origin fence). Builds use `ctx.subprocess` when present. |
| `lib/core.mjs` | Shared handler: workspace discovery, file list/read/write, raw previews, projection, build (auto-detected script + output discovery), stencil catalog endpoints, static assets, path/root containment. Also used by the standalone server. |
| `lib/stencils/catalog.mjs` | Pure stencil catalog: 26 built-ins with named port anchors, JSON5-subset parser/serializer, sanitize/merge/add/remove for the workspace catalog. |
| `client.js` | Plain-JS Client plugin (`window.__ModuleLoader__.load`): sidebar row + `main` panel, workspace prefill via the standard `useSessions` hook, file list + **图件/图元 tabs**, iframe, Save/Build bridge through `window.__TIKZ_EDITOR_APP_TEST_API__`, inline preview, and the **独立窗口** button. |
| `editor-dist/` | Patched TikZ Editor web build (Vite base `/editor/web/`), plus the plugin-owned `popout.html` / `popout.css` / `popout.js` full-window editor and stencil sidebar. See `THIRD_PARTY_NOTICES.md`. |
| `editor-dist/popout.*` | Standalone window controller: file selector, projection loading, Save/Build, real-preview overlay, Canvas Only/Default layout switch, collapsible stencil sidebar with add/delete/fill-from-selection. |
| `lib/visual/` | Vendored projection harness (fixed path, no user-supplied scripts): `project.py` + `flatten.py` + `flatten_macros.py` (legacy/project macro flattening), `lineart-visual.tex` (direct-coordinate overrides for the full line-art set), plus reference helpers. |
| `lib/stencils/` | Built-in stencil definitions and user-catalog handling; `starter.json5` is the bundled example user catalog used when a workspace has no catalog. See `docs/stencils.md`. |
| `lib/styles/` | Bundled fallback copy of the `tikz-figures` style/component libraries (`icfig`, `icblocks`, `icpatterns`, `icwire`, `lineart`, `bchfig`); projection-only fallback, not installed into TeX's build path. |
| `skill/tikz-figures/` | Standalone Agent Skill bundle (`SKILL.md`, style assets, templates, references, build scripts). Install with `sh skill/install.sh` for DSH, Claude Code or other Agent Skills-compatible agents; see `skill/README.md`. |
| `skill/install.sh`, `skill/README.md` | Skill installer helper and cross-agent installation/dependency notes. |
| `patches/` | Local editor patches: CJK node-text fallback, `setWorkspaceLayout` automation API, and `stencil-insertion-test-api.patch` (`insertSnippetsAtViewCenter` / `getSelectedSourceInfo`). |
| `docs/` | Trial/verification screenshots and `stencils.md` (图元库 guide, catalog format, API, app-rebuild notes). |
| `editor/` | Built-in source-editor stub (plumbing fallback only; not used by the shipped config). |
| `cordis.patch.yml` | Bundle row `tikz-editor` with the default config. |
| `locale/`, `icon.svg` | Plugin Manager title/description and icon. |

## Install

**For external downloaders, read [INSTALL.md](INSTALL.md)** — it lists the
runtime/build dependencies and the portable Git/local install steps. Short
version:

1. Clone/copy the bundle to a durable directory; **no npm install or build step
   is needed** (the patched `editor-dist` is committed, and the plugin declares
   no npm dependencies/install scripts).
2. Install it into a DSH profile with either:

   ```bash
   # From the checkout (or directly from GitHub, pinning a commit):
   dsh plugin --profile web add "$PWD"
   dsh plugin --profile web add "github:<owner>/<repo>#<commit>"
   ```

   or with the DSH agent tool:
   `plugin_manager` → `action: install_bundle`, `target:
   /absolute/path/to/dsh-tikz-editor` (or the pinned git spec).

   Package name `@local/tikz-editor`, row id `tikz-editor`, bundle patch
   `./cordis.patch.yml`. The bundle declares no dependencies and no install
   scripts, so no build approvals are needed.
3. Read the install result. `application: applied` (or an equivalent
   saved-state outcome) means live. A **new** bundle activates through HMR;
   **replacing** an already-installed copy needs `remove_bundle` first (or a DSH
   restart for older versions). Refresh the DSH page once (`F5`) if the sidebar
   entry is not visible within a few seconds; session state survives the
   refresh.
4. Verify: Settings → Plugins shows **TikZ Editor** with its description/icon.
   Open sidebar **More** → **TikZ 图编辑器**; the panel should list the current
   workspace's `.tex` files. Open any figure; the visual editor loads,
   **保存到项目** writes only the body, and **构建/真实预览** runs the project
   build script (if one exists).

On this host the bundle is installed with `plugin_manager` from
`/root/prj/bch15_5-1215/tools/dsh-tikz-editor`; the profile records it as a
`link:` dependency. For a public release see the naming/licensing checklist in
[INSTALL.md](INSTALL.md).

## Rollback

- Fastest: Settings → Plugins → disable **TikZ Editor** (or
  `plugin_manager` → `set_bundle` enabled=false for `@local/tikz-editor`), then
  refresh the page. No restart needed for disable.
- Remove: `plugin_manager` → `remove_bundle`, target `@local/tikz-editor`;
  refresh. The copied plugin directory can then be deleted.
- Rollback never touches figure files. Only an explicit panel Save changes the
  selected `.tex` body; a Build additionally rewrites that figure's `.svg`/
  `preview/*.png` through the project script. The host profile's own
  `cordis.patch.yml` is not edited by this bundle (the bundle patch layer is
  installed by the plugin manager).

## Configuration

The row `tikz-editor` in `cordis.patch.yml` (a matching override in the profile
replaces the whole `config`, so copy all fields you want to keep):

| Field | Default | Meaning |
|---|---|---|
| `editorPath` | `/editor/web/` | URL path of the editor build; matches the Vite base of `editor-dist/`. (The stub in `editor/` expects `/x-tikz-editor/editor/`.) |
| `editorDir` | `./editor-dist` | Editor build directory, relative to the plugin dir or absolute. |
| `buildScript` | `design_solution/figures/tikz/build_fig.sh` | Preferred build script relative to each workspace root. If it does not exist, the host auto-detects a project build script (`build_fig.sh` taking a source path, or `build.sh` taking a figure name with sources in `src/`). |
| `buildTimeoutMs` | `120000` | Build timeout. |
| `pythonPath` | `python3` | Interpreter for the fixed projection script. On this host `/usr/local/python39/bin/python3` (3.9.18) under the service PATH. |
| `stencilCatalogPath` | `design_solution/figures/tikz/stencils.json5` | Workspace-relative user stencil catalog (`.json5`/`.json`); read by GET `/stencils`, written by the popout add/delete form. |
| `extraRoots` | `[]` | Additional allowed workspace roots beside registered workspaces. |

Other fields (`visualTimeoutMs`, `maxFileBytes`, `maxVisualBytes`, list/read/write
extension sets, skip dirs) are normalized in `lib/core.mjs`. Default skip dirs
now include generated/archival copies: `build`, `preview`, `dist`, `out`,
`.scratch`, `.git`, `node_modules`, `history`, `project_mgmt`, `archive`, `tmp`.
The projection CLI accepts `--no-flatten-macros`; the server currently uses the
default (flattening on).

## Host API (all under the connection trust fence)

| Route | Purpose |
|---|---|
| `GET /x-tikz-editor/api/health` | version, `editorPath`, `buildScript`, `visual: true` |
| `GET /x-tikz-editor/api/workspaces` | canonical registered workspaces + configured extras |
| `GET /x-tikz-editor/api/files?root=` | `.tex` files under a workspace (bounded; skips hidden/generated/archival dirs, including `project_mgmt`/`history`) |
| `GET /x-tikz-editor/api/file?root=&path=` | text read + `mtimeMs` (original source) |
| `POST /x-tikz-editor/api/file` | raw whole-file save with `expectedMtimeMs` conflict check |
| `GET /x-tikz-editor/api/visual?root=&path=` | **projection**: `{source, mtimeMs, originalMtimeMs, visual:true, marker}`; style lookup across project dirs, component flattening, sentinel |
| `POST /x-tikz-editor/api/visual/save` | marker check + body splice into original, stripping the sentinel; `{root,path,source,expectedMtimeMs}` → `{mtimeMs,bytes}` |
| `POST /x-tikz-editor/api/build` | run the configured or auto-detected project build script (async); returns exit/log/duration, `build.script`/`scriptMode`, and discovered SVG/PNG output paths |
| `GET /x-tikz-editor/api/stencils?root=` | built-in + workspace stencil catalog (`{categories,stencils,catalogPath,corrupt,warnings,...}`) |
| `POST /x-tikz-editor/api/stencils` | add/replace a user stencil `{root,name,category?,categoryLabel?,description?,glyph?,tikz,id?,anchor?}`; persists the workspace JSON5 |
| `POST /x-tikz-editor/api/stencils/delete` | remove a user stencil `{root,id}`; built-ins are immutable |
| `GET /x-tikz-editor/api/raw?root=&path=` | bytes for `.svg/.png/.pdf` previews; SVG carries a sandbox CSP |
| `GET /editor/web/*` | static patched editor build (JS `text/javascript`, wasm, fonts, workers) |

## Security model

- **Authentication:** every route calls `ctx.connection.requestRejection` first
  — the same browser-auth cookie + Host/Origin fence the shipped routes use. The
  standalone fallback uses an optional shared token cookie (required for a
  non-loopback bind).
- **Roots:** `root` must canonicalize to a registered DSH workspace or a
  configured extra root. No arbitrary directory can be requested.
- **Paths:** relative, resolved inside the root, `..`/absolute/NUL/backslash
  rejected; reads re-check `realpath`; writes require an existing regular,
  non-symlink file and an allowed source extension (`.tex`/`.tikz`).
- **Build:** only scripts resolved inside the chosen workspace root are run. The
  configured path is preferred; otherwise the host walks up from the figure
  looking for `build_fig.sh`/`build.sh` in conventional locations. A path-mode
  script gets `<absolute .tex>` and cwd root; a name-mode script gets the figure
  basename and cwd the script directory. Both run under a timeout and never take
  a command from the request. Output discovery is read-only under the root.
- **Projection:** only the vendored fixed script is executed; its source is the
  confined figure path; output goes to an owned temp directory that is removed.
- **Visual save:** rejects sources without the projection marker, extracts only
  the first `tikzpicture` environment, strips the editor-only sentinel, and
  splices into the current original (never writes the shim to project files).
  External edits are caught by the mtime conflict (409), with an explicit
  overwrite confirmation in the panel.
- **Stencil catalog writes:** only `.json5`/`.json` under the chosen root; the
  host rejects symlink targets/non-regular files and directories that resolve
  outside the root, validates/sanitizes user TikZ, and never overwrites a
  malformed catalog (GET still serves built-ins with `corrupt:true`).
- **Same-origin editor:** the patched editor build executes with the DSH page's
  origin (as any same-origin iframe does). The build is local, pinned and
  vendored; no CDN script is injected by this plugin.

## Known limitations / risks

- **Approximate visual view.** The projection is not the compiled figure.
  Labels may shift; final authority is **构建/真实预览**.
- **`\foreach` expansion** is used for loops the editor cannot parse or whose
  bodies call flattenable macros: non-ASCII lists, ≥3 variables, and loops that
  contain macro calls. Saving persists the expansion (valid TikZ; loop structure
  is not reconstructed). `{a,...,b}` range lists and `[count=…]` are not expanded;
  calls inside stay macro-expanded/read-only. Adjacent inline math is rewritten
  (`$a$$b$` → `$a${}$b$`), as are perpendicular coordinates for the editor.
- **Editor's own Save** downloads a copy; use the panel/popout buttons to write
  back to the project.
- **Fidelity / editor coverage.** The current 10 project figures all render
  with 0 parse and 0 semantic diagnostics; algorithm bodies are flattened and
  were round-tripped and built for real. All 5 `rm0481_i3c_v2` figures are 0/0.
  All 19 legacy `bch15_5-1214` figures are parse-clean; 17/19 are 0/0 and
  `loc/datapath`/`loc/uarch_algo` retain 2 semantic errors each: they end with
  an inline `pgfonlayer` white paper fill using `current bounding box`, which
  the editor omits (the real build still draws it; no foreground lines/labels
  are affected). Legacy `chien/uarch_algo` and `chien/datapath` previously had
  missing wire groups because the legacy `\vwire` macro uses `\xdef`/`\foreach`/
  `\pgfmathsetmacro`; a special flattening now emits its vertical jump wires
  (eight calls per figure), matching the real render. Legacy `syn/datapath` and
  `syn/uarch_algo` use a `\csname` indirection for their page background and
  have their legacy `tabular` notes converted; `syn/uarch` tables are
  untouched. Other known approximations: fsm self-loop arcs, raw `\;`/`\&`
  text, and CJK metric differences. The projection shim is editor-only and
  never committed. Verify anything suspect via **构建/真实预览**.
- **Legacy table conversion.** In `syn/datapath` and `syn/uarch_algo` (old
  1214 project), the table-only `tabular` nodes are replaced in the projection
  by a `\parbox` of plain rows so the editor does not render them as one
  3000–4900 pt line. Saving such a figure persists that replacement: cells and
  text are preserved, the box size is ~original, and the real figure still
  compiles, but column alignment in those two legacy tables is lost in the
  saved source. Regular `p{}` cells or tables with extra node text are left
  untouched. `--no-flatten-macros` does not rescue the legacy pgfmath macros
  (they are only flattened); use the Build preview for those old files.
- **Flattening/table conversion changes what a save persists.** For
  algorithm/template figures, macro call sites become explicit scopes and
  expanded loops stay expanded in the saved body; macro definitions may remain
  in the body. Legacy pgfmath preamble rewrites, `\ifnum` evaluation, range
  loops, and table conversions also persist. The real preamble and `.sty` files
  are unchanged. A small figure can grow from ~7 KB to ~29 KB.
  `--no-flatten-macros` is the editor-side escape hatch. Keep a copy of the
  original source if macro structure or table alignment matters.
- **Stencil UI limits.** Built-in palette previews are symbolic glyphs, not
  mini-renders. Clicking inserts at the view centre; there is no
  drag-from-palette-to-a-specific-point (drag the inserted group afterwards).
  Both the popout and the embedded panel have
  **＋ 将选中内容存为图元**; the full add form (category/new category,
  fill-from-selection, auto `sel-*` anchors) and deletion are popout/JSON5-only.
  The embedded panel supports search, insert and save-selection-with-prompt.
  One synthetic 43-insert burst (~110 ms apart) once dropped a dispatch; normal
  clicks/drag and the tested flows are fine. Stencil styling is self-contained,
  so it intentionally does not inherit project theme tokens.
- **Connection-point details.** Port anchors are invisible coordinate nodes;
  the native Line/Arrow tool snaps to the nearest node anchor (so keep ports
  away from large title/text nodes whose anchor set can dominate). Anchor nodes
  must stay in the same scope/group as the component to move with it; auto
  `sel-*` anchors are written in explicit `pt` so they do not rescale with a
  figure's `x`/`y` unit settings. Custom stencils can include
  `\node[coordinate, inner sep=0pt] (name) at (x,y) {};`; the `anchor-point`
  built-in is a visible helper dot with the anchor `anchor-point`.
- **Headless pointer-mapping caveat (test browser only).** The automation
  Firefox 115 here has a real `getScreenCTM()` bug with CSS-translated
  ancestors: when the canvas translate is non-zero, pointer→world mapping is
  offset (this can look like snapping to the wrong node). The connector UI test
  therefore ran with the canvas translate set to 0 and passed 14/14; the host
  browser (Firefox 140) cannot be driven by our CDP tooling, so it was not
  re-verified there. If you see an offset while panning in your browser, the
  fix belongs in the editor's pointer mapping (rect+viewBox) and is not yet
  applied.
- **Test-API bridge.** The editor build exposes an internal
  `window.__TIKZ_EDITOR_APP_TEST_API__` used for source read/write, layout
  switching, and view-centre stencil insertion. Pin this build; if a future
  editor drops a method, the panel disables that action with a warning.
- **Live DSH verification:** routes, auth fence, projection/save/build/stencil
  APIs, served client bundle and editor static assets were re-verified after
  the final plugin reload; `/api/visual` returns flattened chien/algo, the old
  file list is filtered, and `/api/build` shows auto-detected script/outputs.
  The popout flow and stencil insertion/drag were exercised end-to-end in
  headless Firefox (standalone server and DSH-serving server assets), and the
  embedded panel's stencil tab was verified with client tests/harness and the
  live `/api/stencils` route. The DSH shell itself could not be driven by the
  headless Firefox 115 here (`Intl.Segmenter` is unavailable), so the embedded
  panel's visual layout was not re-screenshot after HMR; refresh the page and
  report if a panel control misbehaves. The earlier `api is not a function`
  shadowing bug is fixed and covered by a regression check.
- **Canvas Only layout / independent window:** the popout opens with the
  editor's built-in Canvas Only workspace. That layout is persisted in the
  editor's localStorage and shared with the embedded editor, so the embedded
  editor may open with source/inspector hidden next time; its View → Workspace
  menu or the popout's 默认布局 button switches back. The popout is a browser
  window (`window.open`), not an OS-level desktop app; allow pop-ups for the
  DSH origin. The real-preview overlay covers the canvas until closed.
- **Skill assets are not in the file picker** and `icwire` is omitted from the
  projection; see “Using the tikz-figures components” above.
- Large assets (40 MB editor dist) load locally; no CDN. Firefox 115.12 ESR
  loaded the patched dist cleanly in editor-eval's test. LAN/tunnel access goes
  through DSH's existing :3080 origin; the new routes are not a separate port.
- Python 3.9+ is required for projection. If `python3` is missing, `/api/visual`
  returns a `projection-failed` error and the panel falls back to raw source
  editing.

## Tests

From `/root/prj/bch15_5-1215/.scratch/team/dsh-integration`:

```bash
node --test test/*.test.mjs                  # 31 core/host/client tests
node --test ../stencils/stencils.test.mjs    # 13 catalog/endpoint tests (26 built-ins + anchors)
node --test ../stencils/connectors.test.mjs  # 4 anchor/rename/line-follow tests
node --test ../stencils/client-tools.test.mjs # 5 embedded-panel stencil tests
python3 ../../proj-dev/legacy-tests.py       # 52 legacy projection checks
node test/smoke-real-workspace.mjs   # read-only: lists 10 figures and reads one real .tex
node test/smoke-real-visual.mjs      # read-only: projects all 10 real figures
node test/smoke-editor-dist.mjs plugin/editor-dist  # assets, MIME, test APIs present
```

Additional checks done for this update (scratch, not all in the suite):
projections of all 34 figures (10 current + 5 rm0481 + 19 legacy) are
parse-clean; flattened roundtrip + real XeLaTeX builds passed for the algorithm
figures, gallery, legacy syn/chien figures and a synthetic edge-case figure;
standalone server build auto-detection passed for current, old 1214, and rm0481
(`build_fig.sh` path mode and `build.sh` name mode). Popout UI tests: connector
workflow **14/14** (anchor hover, arrow snap both ends, group drag line-follow,
duplicate-copy anchor rename, save, real build), selection→stencil **15/15**
(new built-ins/MUX search, selection save with anchors + auto `sel-*`,
re-insert/rename, delete, build), and palette E2E **12/12** for the first
version. The embedded panel's stencil tab/selection action is covered by client
tests/harness; the DSH shell itself could not be driven by the headless Firefox
115 here.

See `../REPORT.md` for the full architecture analysis, option comparison,
environment facts and install/rollback rationale.

## Provenance

TikZ Editor: MIT, DominikPeters/tikz-editor v1.4.1, locally patched for CJK node
text, the `setWorkspaceLayout` automation method, and the view-centre stencil
insertion/selection test APIs (see `THIRD_PARTY_NOTICES.md`, `patches/`,
`editor-dist/`). Projection scripts: authored in this workspace by the
`editor-eval` teammate and extended by the Lead and `projection-dev`; frozen
copy in `lib/visual/`. Stencil catalog/UI and the `popout.*` window are
plugin-owned (not upstream); see `docs/stencils.md`.

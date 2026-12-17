# Changelog

## 0.2.0 — 2026-12-18

### Added

- **DFF reset / enable / clock / width**: `q <= expr with en=..., rst=..., clk=..., width=...`
  and `DFF(d, ...)` / `dff` / `reg` / `D` / `delay` named options; `@clock` default
  label; extended 112×88 DFF symbol with EN/RST pins, bus slashes and `[W-1:0]`.
  Control pins are labels only; width is an annotation (no bus semantics).
- **Reference hand-drawn style** (`@style reference`): bundled Comic Neue Bold
  (OFL) embedded into SVG, text-mode `comicneue` in standalone TikZ, glyph-path
  labels in insert fragments; sharp corners, thicker strokes, stroked ×/+/−,
  larger labels and geometry. Clean style output is byte-identical to 0.1.0.
- **Custom input port sides** (`@ports target = top, left, right, auto`):
  side input ports for mul/add/block nodes, including feedback edges entering
  side ports; up to 3 inputs per side. Outputs stay bottom/right.
- **TikZ editor integration**: formula overlay (`shell.overlay`, full-screen),
  TikZ editor header button and `window.__DSH_TIKZ_EDITOR_INSERT__` bridge;
  insert the fragment generated from the current source at the view centre.
- **Fragment API**: `renderSource(source, { fragment: true }).fragment` returns a
  centred, self-contained TikZ fragment (no preamble, no libraries).
- **Hand glyph paths**: `lib/hand-font.mjs` / `lib/hand-paths.mjs` (font metrics,
  embedded font data, outlines, TikZ path conversion) with Tectonic compile tests.
- **New example** `dff-controls`; `root-solver` now uses `@style reference` and
  six `@ports` hints. Seven examples total.
- **Docs / release**: README, INSTALL, DESIGN §7, review report, UI harness
  screenshots, TikZ editor integration evidence, CHANGELOG, CI workflow sample,
  release tarball with sha256.

### Fixed

- v0.1 verifier defects: math-label `~` → `\sim{}`, C0 controls rejected in
  labels/titles, symlinked output directory rejected (403, nothing written).
- Control-pin display now treats the whole suffix after the first `_` as one
  subscript (`i_clk` → i + subscript `clk`, `rst_n` → rst + subscript `n`).
- DFF controls: RST is at the bottom centre and gets a +16 px corridor below RST
  layers; adaptive clock label position; side-port columns staggered by rank.

### Known limitations

See README §7. In short: control pins are not networks; width is not a bus;
`@ports` is input-only and ≤3 per side; `root1`/`root2` remain layered rather
than on one row; the hand face covers Latin only; standalone reference TikZ
needs `comicneue`; live authenticated DSH click-through was not automated.

## 0.1.0 — 2026-12-17

Initial release: math/dataflow DSL → layered black-and-white signal-flow
diagrams; DFFs via `[n-k]`, `<=`, `D()`, feedback loops, multi-output blocks,
CSE, constants; clean SVG/TikZ export, live DSH Web panel, save/copy/download,
CLI, 589 tests, and independent review.

# Changelog

## 0.1.1 — 2026-12-18

- **Formula Diagram integration**: main panel header **公式成图 / Formula diagram**
  button (shown only while the embedded editor bridge is ready and a figure is
  selected), opens the formula overlay via `window.__DSH_FORMULA_DIAGRAM_OPEN__`.
- Publishes `window.__DSH_TIKZ_EDITOR_INSERT__` while ready for a selected
  figure: `{tikz, anchor?, group?}` → `{ok:true}` / `{ok:false, reason}`; inserts
  at the view centre through `insertSnippetsAtViewCenter`, marks dirty when the
  source changed, shows a transient note, and cleans up only its own global.
- New EN/ZH locale keys and additive `__internals` exports (`FORMULA_OPEN_API`,
  `INSERT_API`, `insertFragmentViaBridge`, `createInsertHandler`,
  `exposeInsertApi`). Popout (**独立窗口**) is unchanged and has no formula button.
- Only `client.js` changed (+176/−1); Host, editor build, save/build/stencils
  unchanged. Harness: 23/23 tests, 8/8 mutants caught; see the formula repo's
  `docs/evidence/tikz-integration/`.

## 0.1.0 — 2026-12-17

Initial release: visual TikZ editor panel, workspace/figure picker, embedded
editor build, save/build routes, stencils, cross-agent `tikz-figures` skill.

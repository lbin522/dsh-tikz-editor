# TikZ Editor integration for Formula Diagram v0.2

Formula Diagram's overlay can insert a self-contained TikZ fragment into the
currently open TikZ editor figure. That needs two small additions in the
**TikZ editor** bundle (`@local/tikz-editor`):

1. a **公式成图 / Formula diagram** header button that calls
   `window.__DSH_FORMULA_DIAGRAM_OPEN__()`;
2. a synchronous `window.__DSH_TIKZ_EDITOR_INSERT__` bridge that inserts a
   fragment at the view centre, marks the panel dirty and cleans up after
   itself.

Only `client.js` of the TikZ editor changes (+176/−1). Its Host routes, editor
build, popout window, save/build/stencil behaviour are untouched. The popout
(**独立窗口**) deliberately has no formula button or insert bridge.

## Option A — install the updated companion plugin (recommended)

This repository is a two-plugin monorepo: the **TikZ editor** is at the repo
root and **Formula Diagram** is in `dsh-formula-diagram/`. The TikZ editor
root has been updated to v0.1.1 with this integration already applied. From
the repository root:

```bash
dsh plugin --profile web add "$PWD"                       # TikZ editor (root)
dsh plugin --profile web add "$PWD/dsh-formula-diagram"   # Formula Diagram
# or, with the plugin manager:
# plugin_manager -> install_bundle  target: /absolute/path/dsh-tikz-editor
# plugin_manager -> install_bundle  target: /absolute/path/dsh-tikz-editor/dsh-formula-diagram
```

Refresh the DSH page, open a `.tex` figure in the TikZ editor's main panel, and
click **公式成图**.

## Option B — apply the patch to an existing TikZ editor v0.1.0

The patch is against the original `client.js` from
`dsh-tikz-editor-0.1.0` (the TikZ editor root in this repository before v0.1.1).
From the TikZ editor repository root:

```bash
git apply /path/to/formula-integration.patch
# or: patch -p1 < /path/to/formula-integration.patch
```

Refresh the page after updating. If your `client.js` has diverged from 0.1.0,
apply the two changes by hand using the patch as a reference (the button, the
insert handler, the effect that publishes/cleans up the global, the locale
keys and `__internals` exports).

## Verification

- Formula-side contract tests: `tests/client-load.test.mjs` (overlay, payload,
  gating, failure, cleanup; 24 tests).
- TikZ-editor-side harness (not part of the repository test suite; full report
  and artifacts under `docs/evidence/tikz-integration/`): 23/23 helper/panel
  tests, 8/8 injected mutants caught, and fragment-in-host Tectonic compiles
  for root-solver / dff-controls / iir-feedback.
- Live click-through in an authenticated DSH page was **not** automated in the
  build environment; refresh the page and verify the button → overlay → insert
  → dirty/note → save path by hand.

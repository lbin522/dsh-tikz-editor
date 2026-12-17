# TikZ editor integration evidence

Archival evidence for the Formula Diagram ↔ TikZ editor integration (v0.2):

- `REPORT.md` — implementation and verification report from the TikZ editor
  task (button, insert bridge, dirty/note, cleanup, harness, mutation tests).
- `helpers.test.mjs`, `panel.test.mjs` — the harness used in the development
  environment. They default to the dev workspace paths; set `TIKZ_CLIENT` and
  the workspace path (or adjust) if you want to rerun them against a checkout of
  the companion `dsh-tikz-editor` repository. They are **not** part of the
  plugin's `node --test tests/*.test.mjs` suite.
- `host/` — Tectonic compiles of generated fragments wrapped in a minimal
  `[x=1mm,y=1mm]` host figure.
- `mutants/`, `mutation-results.txt`, `run-mutants.sh` — mutation checks (8/8).

The repository's own automated tests cover the formula overlay and insert
contract (`tests/client-load.test.mjs`); live authenticated click-through was
not automated.

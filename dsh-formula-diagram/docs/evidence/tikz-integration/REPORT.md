> **Shared evidence copy.** Copied from the working directory `/tmp/tikz-formula-integration` at the Lead's request on 2026-12-18; not shipped. This directory is runnable: `node --test helpers.test.mjs panel.test.mjs` (client under test is read from the repo path, or set `TIKZ_CLIENT=...`) and `./run-mutants.sh` (~75 s, writes `mutation-results.txt`). Host compile artifacts are in `host/` (`host-*.tex` + `out/host-*.pdf` / `.png` / Tectonic logs; `fragment-*.tex` are the inserted inputs).

# task-12 report — Formula v0.2 TikZ editor integration (tikz-dev)

Date: 2026-12-18 (Asia/Shanghai)
Write scope: `tools/dsh-tikz-editor/client.js` only. No other TikZ editor file was modified; the
popout page (`editor-dist/popout.html` / `popout.js`) was not touched and does not load `client.js`.
The installed plugin is a symlink (`~/.dsh/profiles/web/node_modules/@local/tikz-editor` →
`tools/dsh-tikz-editor`), so the edited file is already the installed source; a Host/client reload
may still be required to serve the new bundle to the GUI.

## 1. What changed

`git diff --stat` in `tools/dsh-tikz-editor`: `client.js | 177 +++++++++++++++++++++++++-` (176 insertions, 1 deletion).

### 1.1 Header button "公式成图" / "Formula diagram"

- Location: main panel header (`TikzEditorPage`), after the Build button.
- Rendered only when `bridge === 'ready' && selected !== ''` — i.e. editor bridge ready and a figure
  selected. It is not rendered on the popout page (separate `popout.html`/`popout.js`) nor for the
  built-in stub editor / no-figure state.
- Markup: `button.dsh-tikz-btn`, label `t('formulaDiagram')`, `title=t('formulaDiagramHint')`,
  `aria-haspopup="dialog"`, `onClick=openFormulaDiagram`.
- `openFormulaDiagram`:
  - `typeof window.__DSH_FORMULA_DIAGRAM_OPEN__ !== 'function'` → `setError(t('formulaUnavailable'))`
    (existing error strip, role=alert). Nothing is called.
  - otherwise `setError('')` and calls `window.__DSH_FORMULA_DIAGRAM_OPEN__()` with **no arguments**
    (ui-dev's host is synchronous and returns `undefined`).
  - Defensive: a synchronous throw sets `t('formulaOpenFailed') + message`; a returned thenable's
    rejection sets the same error (no unhandled rejection). A successful call clears the error.
- No CSS additions; it reuses `.dsh-tikz-btn` (and `.dsh-tikz-error`/`.dsh-tikz-note` for messages).

### 1.2 `window.__DSH_TIKZ_EDITOR_INSERT__`

Exposed by a React `useEffect` keyed on `[bridge, selected]`:

- Published only when `bridge === 'ready' && selected !== '' && bridgeRef.current !== null`.
- Cleanup runs on effect deps change (bridge loss, figure/workspace change) and on unmount, and
  deletes the global **only if `window.__DSH_TIKZ_EDITOR_INSERT__ === handler`** (the function this
  panel published). A foreign/replaced handler is left untouched.
- The handler is synchronous and never throws. Exact behavior:

| Situation | Return | Side effects |
|---|---|---|
| `payload` not a non-null object, or `typeof payload.tikz !== 'string'` | `{ok:false, reason:'The insert request must contain a TikZ string.'}` | editor not called; no dirty/note |
| bridge gone at call time (`bridgeRef.current == null`) | `{ok:false, reason:'The TikZ editor bridge is not ready.'}` | none |
| editor lacks `insertSnippetsAtViewCenter` (older build) | `{ok:false, reason:'The embedded editor does not support view-centre insertion.'}` | none |
| editor returns `{ok:true, ...}` | **exactly** `{ok:true}` | panel error cleared; `setDirty(true)` iff `editor.getSource() !== baselineRef.current`; positive note shown (6 s timer) |
| editor returns `{ok:false, reason:'...'}` | `{ok:false, reason}` (non-empty string passed through; otherwise `'The editor could not insert the snippet.'`) | no dirty/note; panel error strip untouched |
| editor throws | `{ok:false, reason:String(err.message ?? err)}` | no dirty/note |

- Bridge call is exactly:
  `editor.insertSnippetsAtViewCenter([payload.tikz], { anchor: payload.anchor ?? { x: 0, y: 0 }, group: payload.group !== false })`.
  `payload` and `anchor` are not mutated; `tikz` is passed untrimmed (empty/whitespace strings reach
  the editor, which answers `{ok:false, reason:'No TikZ snippets were provided.'}`).
- `group` is `true` unless the value is exactly `false`; `anchor` defaults only for `null`/`undefined`.
- Dirty: only ever sets `true` (when the live source differs from the last loaded/saved baseline);
  never sets it false. The existing 700 ms bridge poll still syncs dirty anyway.
- Positive note: `t('formulaInserted')` in a `.dsh-tikz-note` with `role="status"` under the visual-raw
  warning; auto-clears after 6000 ms, and is cleared by `resetBridge` (figure/workspace switch,
  reload). It appears under the overlay once the overlay closes on success.
- The returned object from the editor is stripped to `{ok:true}`; no `selectedSourceIds` etc. leak
  (matches the contract agreed with ui-dev).
- Exposure timing: one effect tick after the bridge becomes ready (not inside `attachBridge`). ui-dev
  polls every 500 ms and on focus, so the overlay's Insert button enables promptly.
- Verified against the real bundled editor: `editor-dist/assets/index-DvvO3AEL.js` defines
  `insertSnippetsAtViewCenter(snippets, options)` accepting `string[]` plus `{anchor, group}`, and
  returns `{ok:true, selectedSourceIds, grouped, delta}` or `{ok:false, reason}` — same shape this
  integration handles. The real editor wraps each snippet in `\begin{scope}...\end{scope}` (when
  `group !== false`) and translates by `viewCenter − anchor`; with `anchor {0,0}` the fragment origin
  lands at the view centre, as the contract requires.

### 1.3 Locale keys added (EN + ZH; dictionaries remain key-for-key identical, 64 keys each)

| Key | EN | ZH |
|---|---|---|
| `formulaDiagram` | `Formula diagram` | `公式成图` |
| `formulaDiagramHint` | `Generate a formula diagram and insert it into the current figure.` | `生成公式成图并插入当前图件。` |
| `formulaUnavailable` | `Formula Diagram plugin is not enabled. Enable the Formula Diagram plugin, then try again.` | `公式成图插件未启用。请启用“公式成图”插件后重试。` |
| `formulaOpenFailed` | `Could not open Formula Diagram: ` | `无法打开公式成图：` |
| `formulaInserted` | `Formula diagram inserted at the view centre and selected — drag to move.` | `公式成图已插入到视图中心并选中，可直接拖动。` |

### 1.4 Internals added (for tests; additive)

`__internals` now also exports `FORMULA_OPEN_API`, `INSERT_API`, `insertFragmentViaBridge`,
`createInsertHandler`, `exposeInsertApi` (alongside the existing keys). `__DSH_FORMULA_DIAGRAM_OPEN__`
and `__DSH_TIKZ_EDITOR_INSERT__` are held in constants `FORMULA_OPEN_API` / `INSERT_API`.

## 2. Validation performed

All test artifacts live under `/tmp/tikz-formula-integration/`.

1. **Syntax**: `node --check tools/dsh-tikz-editor/client.js` → OK.
2. **Helper unit tests** — `helpers.test.mjs` (17 tests, `node --test`): EN/ZH key parity and v0.2
   strings, payload validation (including arrays, numbers, missing/non-string tikz), anchor/group
   forwarding and defaults, payload non-mutation, empty-string passthrough, success stripping,
   editor failure/throw/hostile-getter normalisation, `createInsertHandler` dirty/note behavior
   (differs vs equal source, live baseline, getSource/onDirty/onInserted throwing, failed insert no
   side effects, bridge-null), `exposeInsertApi` ownership/idempotence/non-configurable fallback, and
   a static check that the popout page does not load `client.js` or know the formula globals.
3. **Panel harness tests** — `panel.test.mjs` (6 tests): drives the real `TikzEditorPage` from
   `client.js` with a stateful hooks runtime (useState/useRef/useEffect deps+cleanup/useMemo/
   useCallback), mocked Host API and a mock `__TIKZ_EDITOR_APP_TEST_API__` with an iframe:
   - pre-bridge: no formula button, no global insert API;
   - selecting a figure + attaching: button title/aria, global API function;
   - button: absent plugin → localized alert; success → called once/no args, error cleared; sync
     throw and async rejection → localized `formulaOpenFailed` + message; clearing on next success;
   - insert: sync `{ok:true}`, exact call args, dirty appears, status note appears and clears on its
     6000 ms timer, dirty remains, explicit anchor/group pass-through, `group:0`/`null` → true;
   - failures: editor reason passthrough, editor throw, invalid payloads, missing capability,
     no dirty/note/alert;
   - lifecycle: reload (bridge loss) removes API and hides button; reattach re-exposes both;
     overwritten global + unmount leaves the sentinel; fresh mount + unmount deletes the API;
   - no effect threw during the run.
   **Result: 23/23 tests pass** (`helpers.test.mjs` + `panel.test.mjs`).
4. **Mutation sensitivity** — `run-mutants.sh` mutates the real source into `mutants/*.js` (with
   `{"type":"module"}` to match the plugin package) and reruns the 23 tests. All 8 mutants are caught
   (see `mutation-results.txt`): A no-expose (4 fails), B no-dirty (1), C group default (4),
   D anchor default (4), E button always shown (2), F cleanup without ownership check (2),
   G open disabled (1), H no cleanup (2).
5. **Existing editor regressions**:
   - `.scratch/team/stencils/client-stencil-harness.mjs` → PASS (stencil tab render, catalog, search,
     bridge-gated insert buttons, save-selection gating).
   - `node --test .scratch/team/stencils/client-tools.test.mjs` → 5/5 pass (CSS tokens, manifests,
     no Harness imports, bridge separation).
6. **Inserted-fragment compile (Tectonic)** — using the current formula engine
   (`renderSource(source, {fragment:true})`) and host figures with `[x=1mm,y=1mm]`; the fragment was
   wrapped in `\begin{scope}...\end{scope}` exactly as the editor's paste does, alongside existing
   host nodes:
   - `root-solver` (reference/hand style, 105,164-byte fragment, 62 even-odd glyph fills) → Tectonic OK
   - `dff-controls` (clean, DFF en/rst/width) → Tectonic OK
   - `iir-feedback` (clean, DFF feedback loop) → Tectonic OK
   Files: `host/host-*.tex`, `host/out/host-*.pdf`, `host/out/host-*.png`; visually inspected the
   root-solver and dff-controls PNGs: hand-drawn reference look + hand glyph labels and DFF controls
   render correctly inside the host figure.
   Note: this validates the fragment in a host figure, not the browser paste; the paste call itself was
   exercised against a mock of `insertSnippetsAtViewCenter` matching the real editor bundle signature.

## 3. Residual risk / not done

1. **No live DSH browser click-through by me.** Verification of the real overlay→button→insert chain
   needs the Host/client reload (lead) and a reloaded GUI. Recommend a manual/headless Firefox pass:
   open TikZ editor panel → select figure → click "公式成图" → Insert → overlay closes, dirty marker +
   note appear → Save/Build includes the fragment.
2. **Real editor paste not executed in a browser here.** The bridge signature/return shapes were read
   from `editor-dist/assets/index-DvvO3AEL.js`; if a stale editor iframe build lacked
   `insertSnippetsAtViewCenter`, the API returns the human-readable "does not support view-centre
   insertion" reason and the overlay stays open (ui-dev disables the button while the global is
   absent, so a missing capability mid-session is the only path to that message).
3. **Coordinate-unit assumption**: the fragment is centred at (0,0) and assumes `[x=1mm,y=1mm]`.
   Inserting into a figure with different units or a view centre on top of existing content will
   mis-scale/overlap; the pasted snippet is selected and draggable in the editor. The API merely
   forwards `anchor` (default `{0,0}`); overlay supplies `{x:0,y:0}`.
4. **Raw-fallback figures**: insertion works on the raw `tikzpicture` source via the same
   `pasteStatements` path, but this mode was not exercised in the harness (the harness uses /visual).
5. **Busy state**: the formula button is not disabled while a save/build is running (spec only gates on
   bridge ready + selected). Inserting during a build yields a stale build preview until the next
   build, while dirty/note make the new edit visible. Low risk; easy follow-up if desired.
6. **Note language**: like the existing stencil note, a note already shown keeps its language if the
   locale switches during its 6 s lifetime. Failure reasons are English-only by agreement with
   ui-dev (overlay displays `Insert failed: <reason>`).
7. **Two panel instances** (not a real layout): last writer wins; cleanup never removes a foreign
   handler. If the older instance unmounts last, the newer handler stays.
8. **Overlay API timing**: `__DSH_FORMULA_DIAGRAM_OPEN__` must be on the same `window` as the TikZ
   editor panel (shell overlay in the same document). If ui-dev mounted the overlay in a different
   frame, the button would correctly report "plugin is not enabled"; current design is same-window.

## 4. Contract summary for ui-dev (already messaged and confirmed)

- Call `window.__DSH_TIKZ_EDITOR_INSERT__({tikz: fragment, anchor: {x:0,y:0}, group: true})`.
- It returns `{ok:true}` exactly on success, or `{ok:false, reason}` with a human-readable English
  sentence (e.g. `No TikZ snippets were provided.`, `The insert request must contain a TikZ string.`).
- It is synchronous, never throws, marks dirty when the source changed, and is removed as soon as
  the bridge/figure is lost (the overlay's 500 ms poll/focus re-check will disable the button).
- `window.__DSH_FORMULA_DIAGRAM_OPEN__` is called with no args; sync throw and rejected thenable are
  both tolerated and surfaced as `formulaOpenFailed`.

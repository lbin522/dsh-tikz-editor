# Independent adversarial review — verifier (task-6)

> **证据路径说明**：本报告保留开发/复核时的本机路径（如 `.scratch/...`、`/opt/eda/...`、`<workspace>`）作为证据记录；发布仓库不包含 `.scratch` 与 `/opt` 目录。UI 截图见 `docs/ui-harness-*.png`；TikZ 编辑器集成 harness 报告与编译产物见 `docs/evidence/tikz-integration/`。

Reviewer: `verifier` teammate. Scope: independent verification of the finished
`@local/formula-diagram` plugin against the user's request and the documented
contract; **no runtime files were edited** (`client.js`, `lib/*`, `index.js`,
`package.json`, README/DESIGN/INSTALL untouched). Added only
`tests/review-verifier.test.mjs` and this report. Evidence scratch files live
outside the plugin at `.scratch/verify/`.

## 1. What was run and observed

| Check | Result |
|---|---|
| `node --test tests/*.test.mjs` (before review tests) | **579 pass / 0 fail** (parse 444, lower 71, layout 18, e2e 20, server 9, client 17) — confirmed |
| `node --test tests/review-verifier.test.mjs` | 10 tests: **7 pass, 3 todo** (open defects V1–V3 below) |
| Full suite incl. review tests | **589 tests, 586 pass, 0 fail, 3 todo**, exit 0 |
| CLI `--version`, `--list-examples`, `--check` for all 6 examples | OK; 6 examples listed, default `root-solver`; JSON metadata valid |
| CLI `--out` for all 6 examples, then Tectonic compile | **all 6 PDFs built, exit 0** (root-solver 495×758, iir 244×482, fir 409×637, pipeline 314×488, expr 405×468, explicit 350×496) |
| CLI output vs committed docs | `docs/engine-root-solver.svg` and `docs/engine-iir-feedback.svg` are **byte-identical** (sha256) to freshly generated CLI output; docs PNGs regenerated 00:19, after the 00:15 layout fix |
| Reference example vs user reference image | **topologically isomorphic** (see §2) |
| Independent layout checker over 66 valid source programs (6 examples + 60 edge cases; one probe was an intentionally malformed input) | 66/66 clean on my own invariants (wire coverage, port endpoints, orthogonality, no wire through node shape, no node overlap, junction dots exactly at same-signal fan-out splits, no dot at plain crossings, feedback class + outer channel, forward-Q acyclic, margins) |
| Adversarial input battery | see §3–§5 |
| TikZ injection + special-character labels | safe for `& < > % # _ ^ { } $ ~ | \` in **text** labels and in source comments; `\end{tikzpicture}` in labels/comments/title does not escape (1 real `\end{tikzpicture}` in code); compiles |
| Live read-only routes (`http://127.0.0.1:3080`) | `/x-formula-diagram`, `/api/health`, `/api/workspaces`, `/api/save`, `/lib/core.mjs`, `/lib/examples.mjs`, unknown paths under the prefix → **all 401 unauthenticated**; an unknown top-level path → **404** |
| Profile install | `~/.dsh/profiles/web/package.json` lists `"@local/formula-diagram": "link:dsh-formula-diagram"` and the bundle in `dsh.profile.bundles`; `node_modules/@local/formula-diagram` symlinks to the working tree |
| Package metadata/icon/locale | `package.json` name/version/exports/files/bin/dsh bundle+client fields present; `icon.svg` valid SVG (64×64, role=img, no scripts/href); `locale/en.json` + `zh.json` valid JSON with `meta.title`/`meta.description` |
| Client Slots live inspect (`Slots.listSubTree`) | **timed out after 10 s** ("Open or reconnect the Harness page") — no connected browser page from this session; I could not independently re-confirm the client slot occupancy (Lead/UI-dev evidence stands; see residual risk) |
| UI screenshots (component harness, not live DSH) | `docs/ui-harness-*.png` has 12 shots; viewed `ok.png`: real `client.js` + real engine, examples/editor/diagnostics left, workspace selector, name input, actions, white paper preview with the root-solver figure, "Engine ready". Not a DSH page |

## 2. Reference example vs. the user's image

The user image (`.scratch/ref_top.png` / `ref_bottom.png`, traced by pixel rows)
is: `f1`→inv square **and** s-multiplier; `f0`→p-multiplier **and** u-multiplier;
`f2`→p-multiplier **and** inv; inv(f2) fan-out→s- and u-multipliers;
p = f0·f2; t = inv_sq·p → matrix_mult(t); r1b→root1, r2b→root2, Tr direct;
u→square root→2nd order root.

The built-in `root-solver` example produces exactly this Graph (verified with
`renderSource(..., {debug:true})`):

- inputs `f1, f0, f2` → labels `f_1`, `f_0`, `f_2` (italic math, SVG tspans);
- `inv_square(f1)` composite block; `s = f1*inv(f2)`; `u = f0*inv(f2)`;
- exactly **one** `inv` block (`inv(f2)`) whose output fans out to two `×` nodes;
- `p = f0*f2`; `t = inv_sq*p`; `matrix_mult(t)` one block with **3 outputs**
  `s10_0, s10_1, s10_2` wired to root1 ×, root2 ×, and Tr output;
- `root1 = s*r1b`, `root2 = root1*r2b`, `root2nd = sqrt(u)` (`square root` block);
- outputs in reference order/labels: `root 1`, `root 2`, `Tr`, `2^{nd} order\nroot`.

Rendered SVG/PNG: B/W paper+ink only, rounded blocks, circle ×/+ with open-V
arrowheads, junction dots on the 5 real fan-outs (f1, f0, f2, inv(f2), root1),
no dot at plain crossings, labels `f_1/f_0/f_2`, `root 1`, `root 2`, `Tr`,
`2^nd order` over `root`, matrix block with 3 arrows leaving the bottom.
Intentional differences from the reference (documented in README §2): all
outputs share one bottom row (the reference lifts `2nd order root`), and the
wire routing is orthogonal/auto rather than hand-routed (e.g. f0's branch to the
right multiplier crosses inv(f2)'s horizontal wire once, no dot; f1's branch
runs left of inv square). Topology/labels are faithful; not pixel-identical.

Other examples verified visually and structurally: `iir-feedback` (Q→×→+→D
loop, D left / Q right, clk triangle, feedback on the outer right channel),
`fir-delay` (x DFF chain, 2 DFFs, taps), `pipeline-register` (D from MAC, Q to
output, **no** feedback), `explicit-dff` (`D(x)`, `D(q)` chain), `simple-expression`
(`/`→inv block + ×, `d^2`→square). `q <= q`, `y = D(y)` and multi-loop cases
render valid self-loops/feedback (checked via layout invariants), including the
multi-DFF case that prompted the 00:15 fix.

## 3. Defects found (open; not fixed by verifier)

### V1 — TikZ compile failure: `~` before a letter in a math-role label — **Low/Medium** (real breakage, narrow trigger)
- **Repro:** `y = x + 1\n@inputs x\n@outputs y\n@label x = "a~b"` → `renderSource` returns `ok:true`; TikZ line contains `{$a\simb$}`.
- **Result:** Tectonic compile fails: `Undefined control sequence` (`\simb`). SVG is fine.
- **Cause:** `lib/render-tikz.mjs` `MATH_ESCAPES['~'] = '\\sim'` (no `{}`), so a following letter is swallowed into the control sequence. `^`/`|` already emit `\hat{}`/`\vert{}` and are safe; text-role `~` emits `\textasciitilde{}` and is safe.
- **Fix suggestion (lead):** `'\\sim{}'`; add a Tectonic-compile regression for a math label with `~` before a letter. `tests/review-verifier.test.mjs` has a `todo` test for this.
- **Note:** README §3.4's escaped-character list omits `~`; DESIGN §2.5 says labels are escaped and the document must compile, so this is a contract break.

### V2 — Raw C0 control characters in labels/titles pass through — **Low** (invalid SVG / uncompilable TikZ, rare input)
- **Repro:** `y = x + 1\n@label y = "A\u0001B"\n@title "T\u0001U"\n@outputs y` (also U+0000, U+000B, U+000C, U+001F).
- **Result:** `renderSource` → `ok:true`; the raw control character is embedded in the SVG `<title>`/`aria-label`/`<text>` and TikZ. Verified with Python XML parser: **SVG is not well-formed XML 1.0** for U+0000/01/0B/0C/1F; `sharp`/librsvg refuses to rasterize. Tectonic compile fails (`Text line contains an invalid character`) for U+0000, U+0001, U+000B; U+000C compiles. The client's `isSvgDocument` only checks start/end, so the panel would report success and show a broken `<img>`.
- **Fix suggestion:** strip/replace C0 controls (except `\t`) in `escapeXml`/renderers, or reject them in label/title/tokenizer strings. The same control char in a **source comment** is harmless for TeX (compiled exit 0), so the header comment is not the issue.
- `tests/review-verifier.test.mjs` has a `todo` test.

### V3 — Symlinked output directory escapes the workspace root — **Low** (path confinement gap; requires attacker-controlled workspace content + user save click)
- **Repro:** workspace `<root>/design_solution/figures/formula` is a symlink to a directory outside `<root>`; `POST /api/save {root, source:"y = x + 1", name:"escape"}` returns 200 and writes `escape.tex`/`escape.svg` **outside** the root (verified: realpath of saved file is `/tmp/.../outside/escape.tex`). Response `files[].path` still claims `design_solution/figures/formula/escape.tex`.
- **Cause:** `lib/server.mjs` `isWithin(root, outDir)` is lexical only; `mkdir(outDir,{recursive:true})` follows an existing symlink before writing.
- **Fix suggestion:** `realpath` the existing output directory (or each ancestor) after `mkdir` and re-check confinement; or refuse symlinked output dirs. `tests/review-verifier.test.mjs` has a `todo` test.
- Not reachable via `name`/`root`/`lib` traversal — those are all safely blocked (see §4).

## 4. Adversarial probes that passed

- **Injection:** SVG escapes `< > & " '` in titles/aria/labels/desc; no `<script>/<foreignObject>/onload/onerror/href`/CSS vars; only `http://www.w3.org/2000/svg` URL. TikZ escapes `\ { } $ & # % _ ~ ^ < > |` in text labels; `\end{tikzpicture}` / `\end{document}` / `%` in labels, titles and source comments stay data; only one real `\end{tikzpicture}` in code; compiles. `@title "line1\nline2"` only embeds line 1 in the header.
- **Malformed syntax:** `x =`, `= x`, `x`, unbalanced `()/{}`, `a + * b`, `1e999`, `0x10`, `1_000`, `//`, `@` in expressions, bad/unknown directives, duplicate directives/labels, non-string labels/titles, unterminated strings, bad escapes, trailing commas → clean `parse/*` errors with 1-based line/column.
- **Delays/size:** `x[n-16]` → 2056×2018, 16 DFFs, OK; `x[n-17]` → `lower/too-large`; `x[n-1000000000]`, `x[n-9007199254740991]` → `lower/too-large`; `[n-999999999999999999999]` → `parse/invalid-index`; `[n+1]`, `[m]`, `[n-1.5]`, `[0]` → `parse/invalid-index`; `x[n-0]` = alias. Layout guard hit: 60-input sum (5007×6435), 50 taps (height 5448), 300-char label (width 3757), 48-DFF chain (6043×5832), deep power chain (500 deep, 1.5 s, rejected), 100k-char identifier (1.14M px wide, rejected in 23 ms). `lower/too-large` at >3000 statements and >4000 nodes. 1 MB comment and 100k spaces parse in ≤3 ms. 500-deep nesting (`(`, unary, `^`, calls, braces) → `parse/too-deep`; 450 parens OK; 100k-operand chain → graceful `lower/too-large` (RangeError caught), no hang.
- **Prototype names:** `__proto__`, `constructor`, `toString`, `hasOwnProperty`, `valueOf`, `prototype`, `then` as variables, inputs, tuple targets, function names, `<=` targets and `@label` names → all work, no `Object.prototype`/`Array.prototype` pollution, labels correct (`@label __proto__="P"` applies), debug result JSON-serialisable. JSON body `"__proto__":{"polluted":true}` does not pollute. Parser keeps labels in a `Map` and returns `Object.fromEntries`.
- **Output count/order:** `@outputs` order is exact; tuple targets map left-to-right to block output ports (`s2_0, s2_1, s2_2`); `@outputs` duplicates are a `parse/bad-directive`; unknown/undefined outputs → `lower/unknown-output`; `@inputs` missing live → `lower/missing-input`; extra/defined `@inputs` → warning + omitted; unknown label → `unused-label`; internal label → `label-on-internal`; dead code → `dead-code`; no outputs → `lower/no-outputs`; CSE applies to add/sub/mul/neg/inv/sqrt/square/inv_square/power (all spellings share one node: `inv(x)`, `1/x`, `x^-1`, `recip(x)`; `sqrt`, `x^(1/2)`, `x^0.5`, `square_root`; `x^2` + `square(x)`), not to arbitrary functions, multi-output blocks or DFFs; `x^2` and `x*x` stay distinct; delay chains share per base (`x[n-1]+x[n-1]` → 1 DFF); explicit `D(x)` not shared with `x[n-1]`.
- **DFF/loop edge cases:** `y = y`, `y = y[n]`, `y = +y`, `a=b; b=a` → `alias-cycle`; `y = x+y`, `a=b+x; b=a+y` → `combinational-loop`; `y = y[n-1]`, `y = D(y)`, `y = D(y)+x`, `q <= q`, `q <= q+x`, `y = x + D(y)`, coupled `y/z` loops, 3-DFF and 4-DFF loops, `q <=` + `[n-1]` Q fan-out → accepted and laid out with correct feedback flags; feedback leaves Q (right port), target at/above DFF layer, lane outside all boxes; forward-Q graph acyclic; all graph edges present; junctions only on same-signal fan-out splits (independent checker, 66 valid programs).
- **Host handler (independent loopback):** auth fence runs before routing (unknown paths also 401); 401 vs 404; static lib only basename `*.mjs` (traversal/`%00`/extra path → 404), `text/javascript; charset=utf-8`, `no-store`, HEAD 200 no body, `server.mjs` is served after auth (not secret); POST content-type required (415), bad JSON/array/null → 400, source >512 KiB → 413, body >2 MiB → 413, invalid source → 422 + diagnostics, 409 `exists` + `files` (only `.tex`/`.svg` list), `overwrite:true` only (string `"true"` still 409), bad roots (`/etc`, `root/..`, number, relative) → 400/403; names `../../etc/evil` → `etc-evil`, `..` → title-derived name, `.hidden` → `hidden`, `.tex` suffix stripped, 80-char cap, Unicode kept; no files written for 422; errors are JSON.
- **Docs/CLI:** `--svg -` keeps stdout pure; `--check` JSON valid; exit codes 0/1/2 as documented (bad source 1, usage 2); `--out` writes `<dir>/<name>.{svg,tex}`; `--check-stdin` works; unknown example exits 2.

## 5. Docs claims vs. reality (inaccuracies / overclaims)

1. **README §5 / §3.4 "TikZ ... 可使用默认字体的 ASCII/Latin/Greek 标签":** with Tectonic default fonts, Greek is silently dropped: `α = β + 1` → `Missing character ... ("3B1) in font cmmi12`, output label `α` "Missing character ... U+03B1 in font lmsans12"; `@label x = "é_1"` (math) drops `é` in cmmi12. Exit code is 0, only warnings, so the `.tex` compiles but the glyphs are blank. **Do not claim Greek (or any non-ASCII) support in TikZ.** The adjacent "含中文...需要配置 CJK 字体才能编译成功" is also imprecise: a CJK label compiles **exit 0** with `Missing character` warnings and blank glyphs, not a compile failure (verified `@label y = "根号 1"`). README's "含非 ASCII 标签时建议用 SVG" is the honest recommendation; the Greek/Latin claim and "needs font config to compile" wording should be corrected.
2. **DESIGN §1.1 / §1.5 code table:** `y[1] = x` is rejected by the parser as `parse/invalid-index`, not `lower/lhs-index` (only `y[n-k]` reaches lower and gives `lower/lhs-index`; `y[n+1]` is `parse/invalid-index`). User-visible error is clear; docs/code assignment should be corrected or the parser relaxed. README §3.3 only says "unsupported", so README is fine.
3. **README §5 / DESIGN §2.5 source comment:** only the first **400** source lines are embedded (`% … (N more source lines)`); README says the header keeps the source without mentioning the cap. Verified with a 404-line source (401 comment lines + 2 statements + trailing newline): the header ends with `% … (4 more source lines)` and still compiles; README does not mention this cap.
4. **README §3.2 "内置算术...会 CSE":** CSE is operand-order sensitive (`a = x+y; b = y+x` produces two adders); not promised otherwise, but "CSE" is slightly stronger than reality. Worth one clause.
5. **README "579 tests / 579 pass":** after adding `tests/review-verifier.test.mjs` the suite is **589 tests, 586 pass, 0 fail, 3 todo** (the three open defects). If the defects are fixed and the `todo` flags removed, 589 pass.
6. **README verification status / live:** my independent read-only route checks confirm 401 for all plugin routes and 404 for unknown top-level paths, and the profile link/install; but `Slots.listSubTree` timed out for me (no connected page), so I cannot independently confirm the live slot occupancy. No live authenticated browser actions were performed by me either; the "not verified live" caveat in README remains correct and should stay.
7. **Minor UX:** `x^(1/3)` renders a block labelled `power 0.333333333333` (12-decimal truncation) — mathematically imprecise-looking and wide; not promised otherwise. Unused aliases to a live input (`a = x` never used) do not emit `dead-code` (alias resolves to the live input node); aliases that resolve to a dead combinational node do. `safeName` on `x.tex.svg` yields `x.tex` → `x.tex.tex` (harmless).

## 6. Residual risks / not verified

- **Live DSH UI:** no authenticated browser control. Sidebar "More" row click, opening the main panel, real save-to-workspace click, overwrite confirm, CSP/theme context in the real shell remain unverified by the verifier. Evidence is component-level (real `client.js` + real engine + real theme CSS; mock Host API) and matches what README says. `Slots.listSubTree` inspect timed out for me.
- **CJK/Greek/emoji/any non-ASCII in TikZ:** compiles (exit 0) but glyphs are missing; only SVG is safe for arbitrary Unicode. This contradicts the Greek/Latin sentence in README.
- **Multi-feedback readability:** in a 2-loop/3-DFF case the outer feedback lanes can cross each other (plain crossing, no dot) because lanes are assigned by source DFF rather than target order; no box crossing and no wrong junction. Cosmetic; consider lane ordering by target x if polishing.
- **Root-solver layout** is topologically faithful but not pixel-identical (documented): only one bottom output row; a few wire crossings differ from the reference. Acceptable per README §2.
- **Auth model:** fence is delegated to `connection.requestRejection`; verified at handler unit level and live 401. Same-origin/CORS/Host checks were not exercised beyond the fence tests.
- **No live install/restart** was performed by the verifier; runtime files were not modified.

## 7. Review test count

`tests/review-verifier.test.mjs`: **10 tests — 7 pass, 3 `todo`** (V1 tilde math label, V2 C0 controls, V3 symlinked output dir; each `todo` states the expected fix and will pass once fixed and the `todo` flag is removed). Full suite: **589 tests, 586 pass, 0 fail, 3 todo**, exit 0.


## 8. Lead follow-up — resolution (post-review)

The three open defects were fixed by the Lead after this review; the verifier's
`todo` regression tests were un-todo'd and all pass. Runtime changes are limited
to three small, localized fixes:

| Finding | Fix | Evidence |
|---|---|---|
| **V1** `~` in math-role label emitted `\sim` before a letter | `lib/render-tikz.mjs` math escape now emits `\sim{}` | `tests/review-verifier.test.mjs` passes; `a~b` TikZ compiles with Tectonic (exit 0) |
| **V2** raw C0 controls in `@label`/`@title` produced broken SVG/TikZ | `lib/parse.mjs` `decodeDirectiveString` rejects raw C0 controls (except tab; `\n` escape remains valid) with `parse/bad-label` or `parse/bad-directive` | regression test expects `ok:false`; all 5 probes rejected; existing parser tests unchanged/green |
| **V3** symlinked output dir allowed save outside workspace | `lib/server.mjs` resolves the deepest existing ancestor before mkdir, refuses canonical output dirs outside root with 403 `outside-root`, and uses the canonical dir for writes | regression test accepts 403; no file is created outside root; normal save tests still pass |

Documentation corrections made at the same time:

- "ASCII/Latin/Greek" TikZ font claim corrected: default TeX fonts only
  guarantee ASCII/Latin; Greek/CJK/emoji compile (exit 0) but render as missing
  glyphs unless the user configures fonts. SVG is Unicode safe. README §5 now
  states this, and "needs config to compile" was changed to "needs config to
  display".
- `y[1] = ...` is now documented as `parse/invalid-index`; only `y[n]` /
  `y[n-k]` index syntax reaches lower (`y[n-k]` → `lower/lhs-index`).
- The 400-line source-comment cap is documented in README §5 and DESIGN §2.5.
- CSE operand-order sensitivity and the `~`/escape list are documented.
- README/DESIGN now include the symlink-output restriction; INSTALL's security
  and test sections mention the review regression tests.

Test state after fixes: **589 tests, 589 pass, 0 fail, 0 todo** (the verifier's
10 review tests are now all regular tests). The live-browser caveat in §6 still
applies: no authenticated DSH page actions/screenshots were performed; the Lead
did confirm live slot occupancy and the 401-vs-404 route fence earlier in the
session. Minor non-defect notes in §5.7 (`x^(1/3)` label precision, alias-only
dead-code warning, `x.tex.svg` naming) were accepted as cosmetic for v0.1 and
are documented here rather than changed.

---

# v0.2 independent verification (task-13, 2026-12-18)

Reviewer: `verifier`. Scope: Formula Diagram v0.2 + TikZ editor integration. No runtime files
edited; this section and evidence under `.scratch/verify/v02*` are the only additions (no new
test file — the three v0.1 review tests in `tests/review-verifier.test.mjs` are now non-todo
and pass).

## Commands / results

| Check | Result |
|---|---|
| `node --test tests/*.test.mjs` (full suite, re-run at hand-off) | **767 tests / 767 pass / 0 fail / 0 todo** (first run during review: 759; layout-dev added 8 layout tests while the review was in flight; final re-run after that: 767/767) |
| `node cli.mjs --list-examples` | 7 examples: root-solver (reference + @ports), iir-feedback, fir-delay, pipeline-register, simple-expression, explicit-dff, dff-controls (@clock + DFF options) |
| CLI `--out` all 7 → compare to `docs/engine-*.svg` | **byte-identical** for all 7 (5 clean examples, reference root-solver, clean dff-controls) |
| Tectonic standalone compile of all 7 examples | **7/7 exit 0** (root-solver 575×866; iir 244×482; fir 409×637; pipeline 314×488; expr 405×468; explicit 350×496; dff-controls 279×644) |
| Fragment `renderSource(ex, {fragment:true})` for root-solver / dff-controls / iir | root-solver **105,512 chars**, glyph paths only (62 `\fill[black, even odd rule]`, 0 `\node`), no preamble/scope/`\usepackage`/`arrows.meta`; dff-controls 5,972 chars / 12 `\node`; iir 3,673 / 6 `\node` |
| Fresh fragments inserted into a minimal `[x=1mm,y=1mm]` host figure + Tectonic | **3/3 exit 0, 0 errors, 0 missing chars** (also recompiled the evidence `host/host-*.tex`: 3/3 exit 0) |
| Independent layout checker (v0.1 checker; wire coverage, ports, orthogonality, no wire through shape, node overlap, junction dots exactly at same-signal splits, feedback/outer channel, forward-Q acyclic, margins) on all 7 examples | **7/7 clean**; side-port hints (root-solver 6) match graph `inputSides` and wires end at the side ports; DFF fields/geometry OK |
| Parser/lower probe battery (74 cases: named args, `with`, `@style/@clock/@ports`, DFF options, conflicts, precedence, C0 controls) | 74/74 match the documented v0.2 contract (my 3 initial "mismatches" were wrong expectations: `@ports` same-target differing lists are `lower/bad-ports`; loop detection precedes `@ports`; `@outputs` selection follows `@ports` — all match DESIGN §7.2/README §3.4) |
| Reference-style label injection/specials (`& < > % # _ ^ { } $ ~ | \end{tikzpicture}`), reference `a~b`, reference DFF (`en/rst/width/clock`), ref-cjk/greek/emoji | standalone compile 0 errors; ASCII-special compiles cleanly with 0 missing chars; CJK/Greek/emoji compile exit 0 with `Missing character` warnings (documented); host fragment for ASCII-special/ref-dff compiles clean; CJK/Greek/emoji fragments fall back to `\node` text and compile with missing glyphs (README documented) |
| `clean` style unchanged | clean examples' SVG byte-identical to v0.1 `docs/engine-*.svg`; clean fragment uses `\node` text; `fragment` key absent unless requested; `{fragment:true, format:'svg'|'tikz'}` keeps requested format plus `fragment` |
| TikZ editor integration harness (`helpers.test.mjs`, `panel.test.mjs` in `docs/evidence/tikz-integration/`) | 23/23 pass on 2 consecutive combined runs + isolated; see flake note below |
| Live read-only | `/x-formula-diagram`, `/api/health`, `/lib/core.mjs`, `/lib/hand-font.mjs`, `/lib/render-tikz-fragment.mjs`, unknown path under prefix, `/x-tikz-editor/api/health` → **401** unauthenticated; unknown top-level path → **404**; profile links for both plugins present and symlink to working trees; package version **0.2.0**, core `VERSION` 0.2.0; icon valid; locale en/zh valid |

## Confirmed strengths

- **Reference rendering vs the user image:** root-solver is an `@style reference` diagram with
  the embedded Comic Neue Bold face, sharp rectangles/wire corners, stroked ×/+, larger arrows and
  junction dots, hand labels for both math and text roles, and custom input ports: `p = top,right`
  (f2 enters from the right), `t = left,top`, `s = top,right`, `u = top,left`, `root1/root2 =
  left,top`. Topology remains exactly the reference's (f1→inv_sq+s; f0→p+u; f2→p+inv; shared
  inv(f2)→s/u; matrix_mult 3 outputs→root1/root2/Tr; u→square root→2nd order root); labels
  f_1/f_0/f_2, root 1/root 2/Tr/2^nd order\nroot. Root2 stacks below root1 and outputs share one
  bottom row — the documented, deliberate auto-layout differences. Visual inspection of
  `docs/engine-root-solver.png` confirms the hand-drawn look and side-port arrows.
- **DFF controls:** dff-controls renders a 112×88 box, EN stub left with name, RST stub bottom
  with name, `[7:0]`, bus slashes on D/Q, clock triangle + clock label; base DFFs stay 100×68;
  `[n-k]` chains get default clock/no controls; per-DFF `clk=`/`clock=` overrides.
- **Hand font/glyph paths:** reference fragment contains only glyph-path fills for supported
  Latin labels; unsupported characters fall back to text nodes; 42 fills for a special-heavy
  label; fragment compiles in host; standalone reference uses comicneue and compiles.
- **Integration contracts (code + tests):** `shell.overlay` registration `formula-diagram.overlay`
  publishes `__DSH_FORMULA_DIAGRAM_OPEN__`/`_CLOSE__` and cleans up only its own function; overlay
  is opened from the editor button only when bridge ready + figure selected; insert button is
  gated on fresh valid render + live insert API, regenerates the fragment from current source,
  calls `insert({tikz, anchor:{x:0,y:0}, group:true})` (105,512-char real payload for the
  reference example), closes on `{ok:true}`, stays open with role=alert/diagnostic on failure;
  bridge re-read at click; cleanup double-checked; editor bridge validates string payload,
  defaults anchor/group, marks dirty iff source changed, returns `{ok:false,reason}` on failure,
  never throws, deletes only its own global; popout untouched. No `dangerouslySetInnerHTML`/
  `innerHTML` in the overlay/insert path.
- **Security/regressions:** C0 controls now rejected in `@label`/`@title` (tab/DEL allowed);
  `~` before a letter in a math label now emits `\sim{}` and compiles; symlinked output dir now
  returns **403 outside-root** and writes nothing (independently re-verified); prototype names,
  auth fence, traversal and request limits still hold (v0.1 checks; review tests pass).

## Findings (open; Lead to decide/fix)

### F1 — **Medium (docs/artifact): documented v0.2.0 tarball does not exist**
`INSTALL.md` §1 (line 37) says `tools/` contains `dsh-formula-diagram-0.2.0.tar.gz` with a matching
`.sha256`. At review time `tools/` contains only `dsh-formula-diagram-0.1.0.tar.gz` (+ `.sha256`,
created 00:35, package version 0.1.0, **no** `hand-font.mjs`/`render-tikz-fragment.mjs`/`hand-paths.mjs`/
`assets/fonts`/`dff-controls`). A user following INSTALL cannot find the file. Fix: build/pack
`dsh-formula-diagram-0.2.0.tar.gz` + sha256 (with `assets/fonts`, new libs, docs) or remove the
claim from INSTALL.

### F2 — **Medium (docs accuracy): README §8 verification section is stale v0.1 text**
README §8 still states **"当前：589 tests / 589 pass（parse 444、lower 71、layout 18、e2e 20、server 9、client 17、review 10）"**,
"解析/语义/布局/渲染的 **589** 项测试", and "全部 **6** 个示例" / "覆盖 **12** 个状态". Actual at
review: **767 tests / 767 pass** (759 at first run, then 8 layout tests added by layout-dev; 7 examples; overlay harness: 10 scenarios per README §9 and
`docs/ui-harness-*.png` has 10 files). README §8 also does not mention the
new `shell.overlay` occupant in the live-registration paragraph. Update the counts (and per-file
breakdown) after layout tests settle.

### F3 — **Low (user-visible label rendering): underscores in DFF control names are label markup with a one-character subscript**
Repro: built-in `dff-controls` example (`@clock i_clk`, `rst = rst_n`, `en = en`), or
`q = DFF(x, clk = i_clk)` / `clk = my_clk` / `en = clk_en`. SVG (and TikZ/fragment) render the
clock as `i` + subscript `c` + `lk` — visually **`i_c lk`** (only the first character after `_`
is subscripted); `my_clk` → `my_c lk`; `clk_en` → `clk_e n`; `rst_n` → `rst` + subscript `n`.
The values are bare identifiers, so users cannot write `i_{clk}` to get the intended
full-suffix subscript. README's own `@clock i_clk` example and the shipped `dff-controls`
diagram show the awkward `i_c lk`. The tests compute geometry from the markup-parsed string so
they pass. Suggested fix: treat control names like `autoInputLabel` (whole `_suffix` as
subscript) or literal (escape `_`); or explicitly document the markup rule for control names.
Severity Low: purely cosmetic label text, consistent across SVG/TikZ/fragment.

### F4 — **Low (test-only): harness panel test flaked once under concurrent load**
Running `node --test helpers.test.mjs panel.test.mjs` once produced 22/23 with
`panel: cleanup on bridge loss, re-exposure on reattach, and only-if-ours on unmount` failing;
the same test passes isolated (6/6) and in two subsequent combined runs (23/23 each). Real
timers/6 s note/polling under parallel load is the likely cause; not reproduced. Not a runtime
defect, but don't treat this harness as deterministic in CI without a retry or fake timers.

## Residual risk / not verified

- No authenticated browser click-through: sidebar More → overlay open, real TikZ editor button
  click, real insertion into a live figure, save/overwrite, CSP/theme context, and live
  `shell.overlay`/sidebar/main slot occupancy were **not** independently re-confirmed by me this
  round. `Slots.listSubTree` timed out in v0.1 with no connected page; I did not bypass auth.
  Live route 401/404 + profile/version checks pass; harness evidence (Firefox component harness,
  real client/core/theme, mock Host/editor bridge) is consistent with README's "not live DSH".
- Clicking "insert" with the real editor bridge at a 105 KB glyph-path fragment is tested via
  mock signature + host compile, not a real browser editor paste; raw-editor save-mode insertion
  path and formula-button disable during save/build remain untested (documented in DESIGN §7.5).
- Non-ASCII labels (Greek/CJK/emoji) still lose glyphs in standalone/fragment TikZ with default
  fonts (exit 0 + warnings) and in reference SVG rely on system fallback; README now documents
  this accurately (verified). librsvg/SVG viewers ignoring embedded fonts remain a known
  limitation.
- `--example` count, clean byte-identity and fragment sizes are stable as of this run; if
  layout-dev adds more layout tests after this review, re-run the suite and update F2's count.

## Lead follow-up after the v0.2 review

Recorded after the verifier completed task-13 (runtime files were frozen except for F3;
the verifier's 767/767 run was the last state before this follow-up):

- **F1 fixed (artifact).** Built `tools/dsh-formula-diagram-0.2.0.tar.gz` plus
  `dsh-formula-diagram-0.2.0.tar.gz.sha256`; 77 archive entries, including
  `lib/hand-font.mjs`, `lib/hand-paths.mjs`, `lib/render-tikz-fragment.mjs`,
  `assets/fonts/` (TTF + OFL + build script), `THIRD_PARTY_NOTICES.md`, the new tests,
  both new engine previews and the new UI harness screenshots. Extracted-copy smoke:
  `node cli.mjs --version` → 0.2.0; 7 examples; parse+lower+e2e+hand-paths
  698/698 pass. (The extract smoke does not replace the full in-tree suite.)
- **F2 fixed (docs).** README §8 now records **767/767** with the per-file breakdown
  (parse 566, lower 94, layout 26, e2e 21, server 9, client 24, review 10,
  hand-paths 17), 7 examples, 10 overlay harness scenarios, the v0.2 verifier
  findings and `shell.overlay` occupancy. §6/§7/§9 and DESIGN §7 were updated for
  v0.2; INSTALL describes the 0.2.0 tarball and the editor integration.
- **F3 fixed (user-visible control labels).** Added `controlLabelMarkup` in
  `lib/text.mjs` and used it in `dffControlGeometry` and the DFF clock-width
  computation. Control-pin fields stay raw identifiers, but display uses the whole
  suffix after the first `_` as one subscript: `i_clk` → i + subscript `clk`,
  `rst_n` → rst + subscript `n`, `clk_en` → clk + subscript `en`; names without `_`
  are unchanged; leading `_` gives an empty-base subscript; trailing `_` stays
  literal. SVG/TikZ/fragment stay consistent. Layout tests were updated; the
  `dff-controls` engine preview was regenerated; README/DESIGN document the rule
  and its limits (no literal underscore in a control name). This is the only
  post-review runtime change; full suite re-run: **767/767**. Host was reloaded
  with `set_bundle` (applied), `shell.overlay` shows `formula-diagram.overlay`
  active, and all 7 docs SVGs still match a fresh render byte-for-byte.
- **F4** (external TikZ-editor harness flake under parallel load) is left as
  reported: it is not part of the repository test suite; isolated and repeated
  combined runs passed 23/23.
- **Not verified** (unchanged): no authenticated live click-through of the sidebar
  entry, overlay open, real TikZ editor button, real 105 KB fragment paste, save, or
  CSP/theme context. The available evidence is component-level (headless Firefox
  harness, mock editor insert bridge), editor-bridge harness tests, host-figure
  Tectonic compiles, and read-only live route/slot checks.

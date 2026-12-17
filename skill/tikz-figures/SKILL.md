---
name: tikz-figures
description: Create publication-quality technical figures on Linux with TikZ/XeLaTeX — architecture/block diagrams, textbook black-and-white line-art schematics (AND/XOR gates, adders, mult-mod chains), and state machines. Covers a content-first, token-efficient pipeline (Tectonic XeLaTeX → dvisvgm SVG → accessibility self-check → PNG preview), semantic design tokens, reusable style/component libraries (icfig.sty, lineart.sty), environment bootstrap on old-glibc distros, and the concrete LaTeX pitfalls that otherwise waste iterations. Use when the user asks for 框图/架构图/电路线稿/状态机/算法结构图, TikZ/LaTeX figures, print-quality vector diagrams, or complains that drawing via HTML/SVG is too token-expensive.
license: MIT
metadata:
  version: "1.0"
---

# TikZ Figures

Publication-grade technical figures from **content-first** LaTeX sources: the source file
holds semantics (nodes/edges/labels), a style library holds the skin, and a build script
produces PDF + SVG + PNG deterministically.

Default output per figure: `build/<name>.pdf` (print), `build/<name>.svg`
(self-contained web/doc, glyphs as paths), `build/<name>.png` (human preview), plus an
accessibility self-check.

---

## 0. TL;DR workflow

```bash
# one-time per project
sh <skill>/scripts/new-figure.sh .

# per figure
cd path/to/figures/tikz
$EDITOR src/<name>.tex       # metadata header + content only
sh build.sh <name>           # ~2s warm cache; PDF+SVG+PNG+self-check
```

A good figure source is **60–110 lines**. If it grows past ~150 lines of coordinates,
extract a style/component (see §5) instead of hand-placing more nodes.

---

## 1. When to use this skill — and when not

Use TikZ for:

- architecture / micro-architecture / datapath block diagrams (exact alignment matters);
- textbook black-and-white structure line art: AND/XOR gates, adders, mux, register,
  coefficient taps, bit-width annotations;
- state machines, algorithm structure diagrams, anything destined for a spec, review,
  paper, or slide that needs vector output and reproducible regeneration.

Do **not** use TikZ for:

| Need | Better tool |
|---|---|
| 45+ editorial/marketing viz types, branded HTML hero diagrams | `diagram-design` skill (HTML+inline SVG) |
| Timing / protocol waveforms (clock, valid/ready, handshake) | WaveDrom (`wavedrom` CLI) |
| Real simulation waveforms | GTKWave / VCD screenshot |
| Auto-layout graphs (networks, dependency graphs, big FSM where hand placement is pointless) | graphviz `dot` |
| Quick throwaway sketches in markdown | Mermaid |

TikZ wins when you need a *document-grade asset*; it loses when you need *auto-layout*
or *branded layout types*.

---

## 2. Environment (Linux, including old glibc)

Canonical setup on CentOS 7 / glibc 2.17 — full detail in
[`references/environment.md`](references/environment.md):

| Component | Why | Default path |
|---|---|---|
| **Tectonic** (XeTeX engine) | TeX Live 2026's `xelatex` needs GLIBC ≥ 2.27; Tectonic ships conda-forge builds compatible with glibc 2.17 | `/opt/eda/envs/textools/bin/tectonic` |
| **dvisvgm** (from TeX Live) | `dvisvgm`'s binary does not need the newer glibc | `/opt/eda/texlive/2026/bin/x86_64-linux/dvisvgm` |
| **Noto Sans CJK SC** OTF | Chinese labels must not fall back to 文泉驿; extracted from Debian `fonts-noto-cjk` | `/opt/eda/fonts/noto/NotoSansCJKsc-*.otf` |
| Tectonic cache | bundle files are downloaded on demand once | `/opt/eda/texlive-cache/tectonic` |

`assets/icfig.sty` detects the Noto path and falls back to Fandol (bundled with TeX Live /
Tectonic), so the source tree stays portable. On a normal modern distro, `tectonic` from a
package repo and `dvisvgm` from `texlive-*` are enough — no conda needed.

---

## 3. Project layout & build contract

```
figures/tikz/
├── build.sh              # generic builder (this skill's scripts/build.sh)
├── postprocess_svg.py    # injects role/aria/<title>/<desc>
├── src/
│   ├── icfig.sty         # editorial skin + design tokens
│   ├── lineart.sty       # black-and-white schematic skin + gate/adder macros
│   ├── _template-arch.tex
│   ├── _template-fsm.tex
│   ├── _template-lineart.tex
│   └── <name>.tex        # one file per figure
└── build/                # generated: <name>.pdf/.svg/.png + check/<name>.html
```

Source metadata header (required by `build.sh`, becomes the SVG accessibility metadata):

```latex
%!TITLE:  图的短标题（≤60 字符，写入 SVG <title>）
%!DESC:   一句话内容说明（写入 <desc>）
%!PREFIX: kebab-case-id（SVG title/desc 的 id 前缀）
```

`build.sh <name>` pipeline: `tectonic` (XeLaTeX) → PDF → `dvisvgm --pdf --no-fonts
--optimize` → `postprocess_svg.py` → wrap in HTML → `diagram-design` `self_check.py`
(optional but recommended) → `pdftoppm` PNG at 150 dpi.

Environment overrides: `TECTONIC=`, `DVISVGM=`, `PDFTOPPM=`, `PY=`, `SELF_CHECK=`,
`TECTONIC_CACHE_DIR=`.

---

## 4. Design systems (two skins, pick per figure type)

### 4.1 Editorial skin — `icfig.sty` (colored, document/architecture figures)

Semantic tokens (aligned with the `diagram-design` style guide):

| Role | Value | Use |
|---|---|---|
| `icpaper` / `icpaperii` | `#F5F5F5` / `#ECECEC` | page / storage-node fill |
| `icink` | `#2D3142` | text, primary strokes |
| `icmuted` / `icsoft` | `#4F5D75` / `#5A6580` | default arrows / sublabels |
| `icaccent` | `#BF4520` | **1–2 focal elements only** |
| `icrule` | `#BFC0C0` | zone borders |

Node styles: `ic-store` (sequential/FF, grey), `ic-backend` (combinational, faint tint),
`ic-focal` (shared/focal resource, accent border + tint), `ic-zone` (background region,
use with `fit=` inside `[on background layer]`).

Text macros: `\icname{}` (bold), `\icsub{}` (mono small technical sublabel), `\ictech{}`,
`\icnum{}`, `\icsep` (middle dot).

Edges: `ic-data` (solid), `ic-cfg` (dashed), `ic-en` (fine dotted), `ic-bus` (thick).
Labels: `ic-elabel` (opaque paper mask — never let a label sit unmasked on a stroke).

Ports/header: `ic-port`, `ic-portnote`, `ic-title` (serif), `ic-hdr` / `ic-hdrr` (mono
tracking lines). Background: `\icpaperbackground[6mm]` as the last command in the figure.
Layers: `paperbg` < `background` < `main` (already declared in `icfig.sty`).

### 4.2 Line-art skin — `lineart.sty` (textbook black & white schematics)

- styles: `lw`, `lwire`, `lmath`, `llabel`, `lbox`, `ldot`, `lxor`;
- `\lgand{<name>}{<x>}{<y>}` draws a proper US AND gate (flat left edge + semicircle) and
  exposes anchors `<name>-in1`, `<name>-in2`, `<name>-out`;
- `\lxor{<name>}{<x>}{<y>}` draws a circle-plus adder, anchors `<name>.east/west/north/south`.

These are hand-drawn paths on purpose: TikZ's `and gate US` shape does not size reliably
and the classic symbols are trivial to draw exactly.

Both skins require `\begin{tikzpicture}[x=1mm, y=1mm]` (or explicit `mm` units).

### 4.3 Component & pattern layer — `icblocks.sty`, `icpatterns.sty`

| File | Layer | Contents |
|---|---|---|
| `icblocks.sty` | semantic components | role styles (`ic-reg/ic-cnt/ic-fsm/ic-mux/ic-add/ic-cmp/ic-hs/ic-shared`), `\icblk`/`\icblkii`, `\icportin`/`\icportout`, `\icbusout`, `\iczone`/`\iczonelabel`, `\icfigtitle`/`\icrightnote` |
| `lineart.sty` | schematic components | gates `\lgand/\lgor/\lgxor/\lgnand/\lgnor/\lgnxor/\lginv/\lgbuf/\lgtri`; switch level `\lgtg/\lmux/\lxor/\ltap`; **flip-flops/latches** `\ldff/\ldffe/\ldlatch`; **DFG** `\ldfgop/\ldfgadd/\ldfgmul/\ldfgdelay/\ldfgconst/\ldfgconstd/\ldfgfork`; I/O tags `\lportin/\lportout/\lportinout` |
| `icpatterns.sty` | structural patterns | state row (`\icstatesreset`/`\icstate` + `\icstatehead`/`\icstatedesc`), `\icbitfield{msb/lsb/name,...}` |

Usage snippets:

```latex
\icstatesreset
\icstate[st-idle]{IDLE}{\icstatehead{IDLE}{000}\\[2pt]\icstatedesc{复位态}}
\icstate{RUN}{\icstatehead{RUN}{001}\\[2pt]\icstatedesc{执行中}}

\lgand{g0}{7}{-20}      % anchors: g0-in1 / g0-in2 / g0-out
\lgxor{g1}{40}{-20}     % NAND/NOR/XNOR: same API, -out lies outside the bubble
\lginv{g2}{0}{-40}      % g2-in / g2-out
\lgtg{g3}{40}{-40}      % transmission gate: g3-in / g3-out / g3-c / g3-cb
\lportin{pi}{90}{-40}{DIN}   \lportout{po}{120}{-40}{DOUT}   % -conn anchors
\lportinout{px}{150}{-40}{IO}                              % -connl / -connr
\ldff{ff}{0}{-70}       % DFF: -d/-clk/-set/-clr/-q/-qn
\ldfgop{dop}{40}{-70}{Mult-mod}   \ldfgadd{da}{70}{-70}   \ldfgmul{dm}{92}{-70}
\ldfgdelay{dz}{114}{-70}{$z^{-1}$}   \ldfgfork{df}{136}{-70}
\lxor{x0}{15.5}{-32}    % node x0 with east/west/north
\icbitfield{-25}{-200}{15/12/type, 11/8/data, 7/4/err, 3/0/reserved}
```

**Library discipline** (this is what keeps the library from becoming a liability):

1. **Rule of three** — promote a component to the library on its third occurrence;
   before that, inline it in the figure.
2. Macros expose only the parameters that vary; anchors follow `<id>-in1/-in2/-out`
   and standard `.east/.west/.north`.
3. No colours/font sizes inside macros — always semantic tokens from `icfig.sty`.
4. **`gallery.tex` is the regression test**: every macro must appear once in it, and
   `sh build.sh gallery` must pass after any library change. It doubles as the stencil
   palette (the TikZ equivalent of a Visio stencil sheet).
5. No external SVG/Visio stencil imports and no "shape zoo": TikZ primitives replace
   the asset pack; the library exists for consistency and correctness, not for shape count.

### 4.4 Rules that make figures look intentional

1. **Accent budget**: one (rarely two) accent-colored element; everything else ink/muted.
2. **Orthogonal routing**: `-|` / `|-` elbows, `rounded corners=1.5pt` on paths or none;
   a straight `<line>` only when both ends share x or y. Long skip edges go above or below
   the main row, never through boxes.
3. **Label masks**: every edge label has `fill=` the page/box color behind it.
4. **Zones behind content**: zones on the background layer, labels at the zone's top-left.
5. **Consistency**: same gap (e.g. `right=11mm of`), same type ramp, same arrow width.
6. **Legend as a bottom strip**, never floating inside the drawing.
7. **Complexity budget**: ≤9 nodes per diagram → split overview + detail; ≤12 arrows.

---

## 5. Recipes

Full worked sources (copy-paste ready) are in [`references/recipes.md`](references/recipes.md).

### 5.1 Architecture block diagram

Start from `_template-arch.tex`: datapath chain with `right=11mm of`, zone boxes via
`fit`, ports left/right, legend strip, header. Datapath edges get `ic-data`; configuration
`ic-cfg`; enables from a control row `ic-en`. Output buses use a single `ic-bus` stub plus
a vertical spine and field labels (cleaner than five stacked arrows).

### 5.2 State machine

Start from `_template-fsm.tex`. Layout: states in one row (`x = 0, 62, 124, ...`),
transitions horizontal, guard labels above the arrows, return transition below
(`OUT.south -- (OUT.south |- 0,-22) -- (IDLE.south |- 0,-22) -- (IDLE.south)`), initial
dot to the left (`-30,0`) with a label. **Self-loop**: use two bezier controls above the
node's north edge, not `to[out=...,in=...,looseness=4]` (that explodes across a wide box):

```latex
\draw[trans] ([xshift=-6mm]S.north)
  .. controls +(0,13mm) and +(0,13mm) .. ([xshift=6mm]S.north);
```

### 5.3 Textbook line art (gates + adders + taps)

Start from `_template-lineart.tex`. Pattern for repeated columns:

```latex
\foreach \t/\idx/\yname in {-8/0/{$a_0$}, 32/1/{$a_1$}, ...} {
  \lgand{g\idx}{\t+8}{-20}
  \lxor{x\idx}{\t+16}{-32}
  \draw[lwire] (\t,0) -- (\pgfmathresult ...)   % tap → gate input 1
  ...
}
```

Use `\dots`/`$\cdots$` **inside** the repeated chain (break the wire, then continue after
the dots) — never leave an ellipsis floating at the end of a chain.

### 5.4 Library first

Before writing geometry, check `references/recipes.md` §E and the gallery: blocks,
ports, bus breakouts, zones, gates, adders, DFF/MUX, state rows and bit-fields already
exist. A figure that composes library macros is 50–90 lines; a figure that hand-draws
everything is 120–200 lines and drifts in style.

### 5.5 Math and CJK in labels

- Math: `$S_j$`, `$\alpha^{3k}$`, `$\rightarrow$`, `$\times$`, `$\Delta$`, `\textsuperscript{2}`.
- CJK works directly (xeCJK + Noto); no extra markup needed. One space of CJK/Latin gap is
  inserted automatically by `\xeCJKsetup{CJKecglue=...}` in `icfig.sty`.
- Escape `_ & % # $ { }` in text mode. Port names like `i_valid` are `i\_valid`.

---

## 6. Token economy (why this is cheap)

The expensive part of AI-drawn figures is **iterating on coordinates**, not writing content:

| Approach | Marginal cost |
|---|---|
| Hand-writing SVG/TikZ coordinates from scratch | 3–8k tokens/figure + 3–8k per "make it prettier" round, high breakage rate |
| This skill (template + content + 2s rebuild loop) | 0.3–1.5k tokens/figure, 2–4 build rounds, no coordinate math |

Rules:

1. **Content in the .tex, geometry in the styles/templates.** Only touch coordinates when
   layout genuinely changes.
2. Prefer relative placement (`right=11mm of prev`) and `\foreach` columns; never absolute
   pixel math for a repeating structure.
3. **Don't read the rendered SVG back** (it is 100–650 KB → expensive and useless);
   inspect `build/<name>.png` once per iteration (1 image ≈ 1–2k tokens) and use
   `self_check` for structural validation.
4. One figure = one source file. When a second figure shares >30% geometry, extract a
   component first.
5. Batch edits: fix all visible issues in one round, then rebuild.

---

## 7. Pitfalls that silently ruin a figure

Top 10 here; the full list with fixes is [`references/pitfalls.md`](references/pitfalls.md).

1. **Unit trap**: TikZ default unit is **1 cm**. Use `[x=1mm, y=1mm]` or write `12mm`.
   Wrong units produce a giant canvas with a tiny drawing (the most expensive mistake:
   looks like "everything broke").
2. `_ & % #` in text mode must be escaped (`\_`, `\&`, `\%`, `\#`).
3. `\textperiodcentered` needs `textcomp`; use `\icsep` (math `\cdot`) instead.
4. Layer ordering: content on `on background layer` is painted in declaration order — a
   paper-background fill declared last **covers** earlier zones. `icfig.sty` declares
   `paperbg` under `background` for this reason.
5. `fit` nodes must be created inside the `[on background layer]` scope, otherwise they
   hide the content.
6. TikZ's `and gate US` shape does not respond to `minimum width/height` predictably —
   hand-draw the gate (`\lgand`).
7. Wide self-loops: `looseness=4` across a 40 mm box yields a 60 mm loop overlapping the
   header. Use two bezier controls over the north edge.
8. `LaTeX Font Warning: size substituted` for math at exotic sizes is harmless — ignore.
9. `dvisvgm --no-fonts` converts glyphs to paths: self-contained (no font dependency) but
   large (CJK figures ~0.3–0.7 MB). Embedding fonts does **not** shrink CJK SVGs — keep
   the path variant.
10. Tectonic's first compile downloads bundle files head-by-head (minutes; not hung).
    Point `TECTONIC_CACHE_DIR` at a writable dir and keep it.

---

## 8. Before shipping (checklist)

- [ ] `sh build.sh <name>` exits 0 and `self_check` passes.
- [ ] Source header has `%!TITLE / %!DESC / %!PREFIX`; SVG has `role="img"` +
      `aria-labelledby` + `<title>` + `<desc>`.
- [ ] Accent used on ≤2 elements.
- [ ] No arrow crosses a non-endpoint box; no two parallel routes share a stroke;
      every edge label masked.
- [ ] Labels centered in their gap, no clipping at the canvas edge (background has 6 mm
      margin via `\icpaperbackground`).
- [ ] Low-res preview (`build/<name>.png`) inspected; text legible when scaled to the
      target column width.
- [ ] If this figure has a reviewed source of truth (json5/dot/mmd), keep it in sync or
      declare which one is authoritative — never silently double-source.
- [ ] If a library macro was added/changed: `gallery` compiles and shows it; the
      gallery page was visually inspected.

---

## 9. Files in this skill

```
SKILL.md
references/environment.md     # install, old-glibc workaround, fonts, troubleshooting
references/design-system.md   # tokens, type ramp, node/edge treatments, layout rules
references/recipes.md         # 3 full worked figures + new-figure workflow
references/pitfalls.md        # complete pitfall catalogue with fixes
assets/icfig.sty              # editorial skin (tokens + base styles)
assets/icblocks.sty           # editorial components (blocks/ports/bus/zones/header)
assets/lineart.sty            # B&W schematic components (gates/adder/DFF/MUX/tap)
assets/icpatterns.sty         # structural patterns (state row, bit-field)
assets/template-arch.tex      # block-diagram skeleton
assets/template-fsm.tex       # state-machine skeleton
assets/template-lineart.tex   # gate/adder line-art skeleton
assets/template-gallery.tex   # component gallery / regression page
scripts/build.sh              # PDF → SVG → self-check → PNG builder
scripts/postprocess_svg.py    # accessibility metadata injector
scripts/new-figure.sh         # scaffold figures/tikz in a project
scripts/setup-env.sh          # idempotent environment bootstrap/inspection
```

# Design system for TikZ technical figures

Two skins ship with this skill. Pick one per figure; never mix them in one drawing.

| Skin | File | Look | Used for |
|---|---|---|---|
| **Editorial** | `assets/icfig.sty` | colored, rounded, semantic tokens, one accent | architecture / datapath / state-machine figures in specs and reviews |
| **Line-art** | `assets/lineart.sty` | pure black on white, gates & adders | textbook-style structure schematics (papers, algorithm appendices) |

Both require `\usepackage{icfig}` (lineart loads it itself) and `\begin{tikzpicture}[x=1mm, y=1mm]`.

---

## 1. Color tokens (editorial skin)

| Role | Value | Meaning / use |
|---|---|---|
| `icpaper` | `#F5F5F5` | page background; label mask fill |
| `icpaperii` | `#ECECEC` | sequential / storage node fill |
| `icink` | `#2D3142` | primary text, primary strokes |
| `icmuted` | `#4F5D75` | default arrows, secondary labels |
| `icsoft` | `#5A6580` | third-level text, technical sublabels |
| `icaccent` | `#BF4520` | **focal only** — max 1–2 elements per figure |
| `iclink` | `#2E5AA8` | external / interface edges |
| `icrule` | `#BFC0C0` | zone borders, baselines |

Derived: `icaccenttint` (accent @ 9 % over paper), `icbodytint` (ink @ 4 %), `icruletint`
(ink @ 18 %). Never inline hex in a figure — add a role/token instead.

Contrast contract (from the diagram-design style guide): regular text ≥ 4.5:1, large text
≥ 3:1, essential non-text marks ≥ 3:1 against the adjacent fill. The shipped values pass on
`icpaper`.

---

## 2. Type ramp

| Role | Macro / style | Font | Size | Color |
|---|---|---|---|---|
| Figure title | `ic-title` | Nimbus Roman (serif) | 12 pt | `icink` |
| Technical header line | `ic-hdr`, `ic-hdrr` | Inconsolata (mono) | 5.8 pt | `icmuted` |
| Zone label | `ic-zonelabel` | mono, uppercase | 5.6 pt | `icsoft` |
| Node name | `\icname` | Helvet bold (sans) | 7.4 pt | `icink` |
| Node sublabel | `\icsub` | mono | 5.6 pt | `icsoft` |
| Edge label | `ic-elabel` | mono | 5.2 pt | `icsoft` |
| Port name | `ic-port` | mono | 6.2 pt | `icink` |
| Port note | `ic-portnote` | sans | 5.2 pt | `icsoft` |
| Footer note | — | sans | 6.8–9.5 pt | `icsoft` |

State machines use a slightly larger ramp (`\sname` 9.4 pt bold, `\scode` 7 pt mono,
`\sdesc` 6.7 pt sans) because each state is a focal object.

Line-art skin: `lmath` 11 pt math, `llabel` 9 pt, `lbox` 10 pt mono.

**Never** use a monospace face as a blanket "technical" font: mono is only for ports,
commands, encodings, widths. Names go in the sans face.

---

## 3. Node treatments (editorial skin)

| Style | Fill | Stroke | Meaning |
|---|---|---|---|
| `ic-store` | `icpaperii` | `icmuted` 0.45 pt | sequential logic, registers, FSMs, counters |
| `ic-backend` | `icbodytint` | `icmuted` 0.45 pt | combinational logic |
| `ic-focal` | `icaccenttint` | `icaccent` 0.75 pt | shared/focal resource (e.g. the single GF multiplier) |
| `ic-zone` | `icink!2!icpaper` | `icruletint` 0.55 pt | background region (use `fit=`) |

Geometry: rounded corners ≤ 2 pt (not pills), inner xsep ≈ 3 pt, ysep ≈ 2.2 pt,
minimum height 8.4 mm. Uniform look comes from consistent *padding*, not from uniform size —
let long sublabels widen the box, and align rows by centerline.

State boxes: 41 × 17 mm minimum, corner 2.5 pt; initial state gets the accent stroke/tint
and the initial dot.

---

## 4. Edge treatments

| Style | Stroke | Pattern | Meaning |
|---|---|---|---|
| `ic-data` | `icmuted` 0.55 pt | solid | data / control flow |
| `ic-cfg` | `icmuted` 0.5 pt | dashed `on 1.7 off 1.2` | configuration / reset |
| `ic-en` | `icsoft` 0.8 pt | dotted `on 0.35 off 1.9`, round cap | state enable / sparse control |
| `ic-bus` | `icmuted` 1.05 pt | solid | bus / multi-field bundle |
| `trans` (FSM) | `icmuted` 0.75 pt | solid, stealth 1.5 mm | state transition |

Rules:

1. **Orthogonal only** between off-axis endpoints (`-|`, `|-`); a diagonal is allowed only
   for state-machine transitions where the semantics is a graph edge.
2. Long skip edges go **above** or **below** the main row, never through a box.
3. Every edge label carries `fill=` the local background (`icpaper` / `white`).
4. Parallel routes must be offset ≥ 12 mm or merged.
5. One arrow style per meaning; do not reuse dashed for two different semantics.

---

## 5. Layout rules that read as "designed"

- **Chain gap**: 9–11 mm between datapath blocks; derive from label width, not aesthetics.
- **Zone padding**: `inner sep=5mm` around fitted content; zone label inset 2.5 mm.
- **Page bleed**: `\icpaperbackground[6mm]` at the end → 6 mm paper margin, no clipped strokes.
- **Header**: title on the left, one technical line under it, optional right-aligned line
  spanning to the zone's right edge (`(hdrl.north east -| zone.north east)`).
- **Legend**: horizontal strip below the drawing, line styles first, then fills.
- **Complexity budget**: ≤ 9 nodes, ≤ 12 arrows, ≤ 2 accents. Above that, split into
  overview + detail.
- **Row alignment**: rows share a common baseline coordinate (`at (<ref> |- 0,<y>mm)`);
  never rely on `.south` of nodes with different heights.
- **Deliberate emptiness**: keep 6–10 mm between the last row and the legend/footer; a
  crowded edge looks like a bug.

---

## 6. Line-art conventions

| Element | Geometry | Notes |
|---|---|---|
| AND gate | 11 × 11 mm, flat left edge + semicircle right | `\lgand{name}{x}{y}` |
| XOR adder | circle Ø 8.4 mm + plus | `\lxor{name}{x}{y}` |
| Wire | 0.8 pt black | `lwire`, round cap |
| Shape outline | 0.85 pt black | `lw`, white fill to mask wires |
| Junction dot | Ø 1.5 mm filled | `ldot` |
| Box | min height 9 mm, mono 10 pt | `lbox` (e.g. "Mult-mod") |
| Labels | math 11 pt; `β(α)`, `a_i`, `c(α)` | italic math, never bold |
| Ellipsis | `$\cdots$` **inside** the chain (break wire → dots → continue) | not at the tail |

Line art is black-on-white by design (print/review); do not add accent colors.

---

## 7. Component macros (library layer)

### 7.1 Editorial components — `icblocks.sty`

| Macro / style | Use |
|---|---|
| `ic-reg`, `ic-cnt`, `ic-fsm`, `ic-mem` | sequential-role aliases (`ic-store`) |
| `ic-mux`, `ic-add`, `ic-cmp`, `ic-hs` | combinational-role aliases (`ic-backend`) |
| `ic-shared` | focal shared resource (`ic-focal`) |
| `\icblk[style]{id}{name}{sub}` | 2-line block; standard node anchors |
| `\icblkii[style]{id}{name}{sub1}{sub2}` | 3-line block |
| `\icportin[arrow]{id}{node}{text}` / `\icportout[arrow]{id}{node}{text}` | port 8–9 mm outside the block + arrow |
| `\icbusout{node}{f1,f2,...}` | one bus arrow + spine + field labels (cleaner than 5 stacked arrows) |
| `\iczone{id}{(a)(b)(c)}` (inside background scope) / `\iczonelabel{id}{TEXT}` | fitted zone + top-left label |
| `\icfigtitle{zone}{title}{techline}` / `\icrightnote{zone}{text}` | header block above a zone |

### 7.2 Schematic components — `lineart.sty`

| Macro | Geometry | Anchors |
|---|---|---|
| `\lgand{name}{x}{y}` | AND gate 11×11 mm, flat left + semicircle | `name-in1`, `name-in2`, `name-out` |
| `\lgor` / `\lgnor` | OR (concave back, pointed tip) / + bubble | `name-in1`, `name-in2`, `name-out` |
| `\lgxor` / `\lgnxor` | XOR (OR + back arc) / + bubble | `name-in1`, `name-in2`, `name-out` |
| `\lgnand` | AND + bubble | `name-in1`, `name-in2`, `name-out` |
| `\lginv` / `\lgbuf` | NOT (triangle + bubble) / buffer (triangle) | `name-in`, `name-out` |
| `\lgtri` | tri-state buffer, active-high enable at bottom | `name-in`, `name-out`, `name-en` |
| `\lgtg` | transmission gate: box + switch glyph, control pins top C̄ / bottom C | `name-in`, `name-out`, `name-c`, `name-cb` |
| `\lportin{name}{x}{y}{label}` | I/O tag pointing right, 11.5×7 mm; wire connects at the **tip** (signal enters circuit) | `name-conn` |
| `\lportout{name}{x}{y}{label}` | same tag; wire connects at the **flat left edge** (signal leaves circuit) | `name-conn` |
| `\lportinout{name}{x}{y}{label}` | hexagon (points both sides) | `name-connl`, `name-connr` |
| `\ldff{name}{x}{y}` | D-FF standard symbol: 16×22 mm box, D (upper left), Clk with edge clock-triangle (lower left), async SET (top), async CLR (bottom), Q and Q̄ (right) | `-d`, `-clk`, `-set`, `-clr`, `-q`, `-qn` (+ legacy `-in`/`-out`) |
| `\ldffe{name}{x}{y}` | same symbol + EN pin below Clk | + `-en` |
| `\ldlatch{name}{x}{y}` | D latch, 16×18 mm: D / EN (level, **no** clock triangle) / Q / Q̄ — **no SET/CLR pins** | `-d`, `-en`, `-q`, `-qn` |
| `\lxor{name}{x}{y}` | ⊕ adder Ø 8.4 mm | node `name` (east/west/north/south) |
| `\ldff{name}{x}{y}` | DFF 12×12 mm with clock triangle | `name-in`, `name-out`, `name-clk` |
| `\lmux{name}{x}{y}` | 2:1 MUX trapezoid 12×11 mm | `name-in0`, `name-in1`, `name-sel`, `name-out` |
| `\ltap{x}{y0}{y1}` | junction dot at (x,y0) + wire down to y1 | — |

All macros evaluate simple expressions (`\t+7`) with pgfmath before attaching `mm`, so
they are safe inside `\foreach`.

### 7.3 DFG / dataflow components (architectural conventions)

A small, fixed vocabulary — operations are nodes, arithmetic is circled symbols:

| Macro | Symbol | Note |
|---|---|---|
| `\ldfgop{name}{x}{y}{Mult-mod}` | rounded rectangle 15×9 mm | operator node (name inside) |
| `\ldfgadd{name}{x}{y}` | circle Ø 10 mm; `+` strokes are drawn rim-to-rim (geometric, not a glyph) | adder |
| `\ldfgmul{name}{x}{y}` | circle Ø 10 mm; `×` strokes are drawn rim-to-rim (geometric, not a glyph) | multiplier |
| `\ldfgdelay{name}{x}{y}{$z^{-1}$}` | 8×8 mm square | register / delay (use `D` or `$z^{-1}$` as label) |
| `\ldfgconst{name}{x}{y}{$c_0$}` | 8×8 mm square | constant (square variant) |
| `\ldfgconstd{name}{x}{y}{1}` | diamond 11×8 mm | constant (diamond variant) |
| `\ldfgfork{name}{x}{y}` | filled dot Ø 2 mm | data fork / distribution point |
| `\lmux{name}{x}{y}` | trapezoid | 2:1 MUX (reused from switch level) |

DFG edges are usually drawn with `lwire` plus small stealth arrowheads; forks use
`\ldfgfork` (or `ldot`) at every split. No zones/legend on DFG sheets — keep them
minimal, the arithmetic symbols carry the meaning.

### 7.4 Structural patterns — `icpatterns.sty`

| Macro | Use |
|---|---|
| `\icstatesreset` + `\icstate[style]{id}{body}` | FSM states spaced 62 mm on a row; `style` is `st` or `st-idle` |
| `\icstatehead{NAME}{001}` / `\icstatedesc{line}` | state name + encoding / description line |
| `\icbitfield{x}{y}{msb/lsb/name, ...}` | register/memory bit-field map, 2.4 mm per bit |

### 7.5 Gallery rule

`template-gallery.tex` renders one instance of every macro. It is **the** acceptance page
and regression test: library changes that break layout show up there immediately. Keep it
short (one page), keep it current, run it after every library edit.

## 8. Accessibility contract (checked by `self_check.py`)

- `<svg role="img" aria-labelledby="<prefix>-title <prefix>-desc">`;
- `<title>` first child of `<svg>`, `<desc>` right after it, ids prefixed;
- `postprocess_svg.py` injects these from the `%!TITLE/%!DESC/%!PREFIX` comments;
- never inline remote assets or scripts in the generated SVG.

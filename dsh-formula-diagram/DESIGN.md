# Formula Diagram — design contract (v0.2)

A DSH Web plugin that turns a small **math/dataflow language** into a clean
black-and-white signal-flow diagram (the visual family of the user's reference:
inputs at the top, rectangle blocks / circle operators, outputs at the bottom,
orthogonal wires, junction dots, D flip-flops with feedback).

This file is the contract between the five parts:

```
source ──parse.mjs──▶ Program ──lower.mjs──▶ Graph ──layout.mjs──▶ Layout ──render-svg.mjs──▶ SVG
                                                                    └─render-tikz.mjs──▶ TikZ
```

`lib/core.mjs` orchestrates them and is the only entry point used by the UI,
the CLI and the host save route.

v0.2 adds DFF reset/enable/width attributes and clock labels, a hand-drawn
`@style reference` profile, per-node custom input port sides (`@ports`), an
insertable TikZ fragment (`render-tikz-fragment.mjs`), and a formula overlay
that inserts into the current TikZ editor figure. The v0.1 contract below is
kept; §7 records every v0.2 extension and precedence rule. Where §1–§6 and §7
disagree, §7 (and the parser/lower/layout source comments) wins.

## 1. Input language

Input is UTF-8 text. Lines are statements or directives; blank lines and `#`
comments (outside double-quoted strings) are ignored. `//` is **not** a comment.
Identifiers: Unicode letters, `_`, digits after the first character
(`f_1`, `root2nd`, `α`, `f0`). Numeric literals: `2`, `3.5`, `1e-3` (sign is a
unary operator, not part of the literal).

### 1.1 Statements

```
y = x + a*y[n-1]          # combinational definition; [n-k] inserts k DFFs
y[n] = x + a*y[n-1]       # same; [n] on the LHS is allowed and is only a reminder
q <= x + a*q              # register definition: q is the DFF Q output, RHS is D
(u, v, Tr) = matrix_mult(t)   # tuple destructuring: one multi-output block
[u, v] = my_block(x)          # brackets are accepted as tuple syntax too
```

- Every LHS name may be defined once. Targets of one statement must be distinct.
- `<=` is allowed only with one bare identifier target (no tuple, no `[n]`).
  The parser accepts these forms and lower rejects them with
  `lower/register-tuple` / `lower/register-indexed`.
- `=` with a tuple target requires the RHS to be exactly one function call. A
  tuple is only a destructuring form; tuple values cannot be nested/returned.
  Indexed tuple targets are rejected with `lower/lhs-index`.
- LHS index syntax is accepted only as `[n]` (a reminder) or `[n-k]`; `[n-k]`
  reaches lower and is rejected with `lower/lhs-index`. Numeric or malformed
  indexes such as `y[1] = ...`, `y[m] = ...` are rejected by the parser as
  `parse/invalid-index` (they never reach lower).
- A pure self-alias (`y = y`, `y = y[n]`) is an `alias-cycle`; a self-reference
  through a real operation is a `combinational-loop`.
- A pair `[n - k]` (spaces allowed; also `[n-k]`, `[n]`) is a **delay**:
  `v[n-k]` means "the value of current signal `v` passed through k DFFs".
  Future indices (`n+1`), other index expressions and LHS indices other than
  `[n]` are errors. Indexing is only a postfix operator on an identifier.
- `[n-k]` on any signal (free input, combinational definition, register Q,
  block output, DFF output) is allowed. Delays are cached per base signal: two
  occurrences of `v[n-1]` share one DFF. The same logical signal reached through
  two aliases may get two DFF chains (acceptable; docs say so).
- A self-reference at offset 0 (e.g. `y = y + x` or `y <= y + x` with `=`) is a
  combinational loop and must be reported as an error, not drawn. A *pure*
  self-alias (`y = y`, `y = y[n]`) is reported as `lower/alias-cycle`.
- For `y = x + a*y[n-1]` the alias `y` is the current result of the adder; the
  DFF's D is that current result and its Q feeds the `y[n-1]` branch. This is the
  canonical feedback form.
- For `q <= expr`, Q is the current `q` and D is the RHS; references to `q` in
  the RHS mean Q. Output labels for `q` attach to Q.
- `D(x)`, `delay(x)`, `dff(x)`, `DFF(x)`, `reg(x)` are explicit one-cycle DFF
  primitives and return Q. They are allowed anywhere an expression is allowed.
  Each call creates its own register (no CSE); `D` is not a reserved variable
  name unless called.
- v0.2 DFF attributes: a DFF call accepts named arguments after its positional
  D argument — `DFF(d, en=en, rst=rst_n, clk=i_clk, width=8)` — and a `<=`
  statement accepts a trailing `with` option list — `q <= expr with en=en,
  rst=rst_n, width=8`. Option/positional syntax is general; lowering accepts
  named args/`with` only for DFF primitives and rejects them elsewhere
  (`lower/bad-option`). `en`/`rst`/`clk` values are bare identifiers used as pin
  labels (not references, never inputs/wires); `width` is an integer-valued
  numeric literal 1..256 (default 1); `rst|reset` and `clk|clock` are aliases;
  duplicates/unknown/bad values are `lower/bad-option`; `@clock` sets the default
  clock label for every DFF and `[n-k]` chain. `[n-k]` chains always have
  width 1, no en/rst, and the current default clock.
- Named call arguments: `f(pos..., name=expr, ...)`; positional args must come
  before named ones. AST carries `namedArgs` (omitted when none). `with` is a
  keyword only immediately after a `<=` RHS; elsewhere it is an ordinary
  identifier. `<=` options live in `statement.options` (omitted when none).
- A variable used before the statement that defines it is allowed (aliases are
  resolved at the end). This includes forward references between equations.
  Cycles are detected after resolution; DFF nodes break cycles, combinational
  cycles are errors.
- A free variable (one never on a LHS) is an input port, whether or not it is
  indexed/delayed.

### 1.2 Expressions

Precedence, weakest to strongest: `+ -`, `* /`, unary `+ -`, `^` (right
associative), postfix `[index]`, primary. `{...}` may be used like `(...)` for
grouping, so `x^{-1}` and `x^{1/2}` work. Function calls: `name(a, b, ...)`;
zero arguments are allowed. v0.2 also allows named call arguments after the
positional ones (`f(a, en=e)`); only DFF primitives consume them (see 1.1/§7).

Built-in lowering (all operands are expressions):

| Syntax | Lowering |
|---|---|
| `a * b` | circle `×` with two inputs |
| `a / b` | `a * inv(b)`; `inv` is an `inv` block, CSE'd (so `sqrt(f0/f2)` and `f1/f2` share one `inv(f2)`) |
| `1 / b` | `inv(b)` block |
| `a + b`, `a - b` | circle `+` / `−`; unary `-a` is a one-input `−` circle |
| `a ^ 2` | block `square` |
| `a ^ 3` | block `cube` |
| `a ^ -1` | block `inv` |
| `a ^ (1/2)` | block `square root` (`square` / `root` on two lines) |
| `a ^ k` (other numeric constant) | block `power k` |
| `a ^ b` (symbolic exponent) | block `pow` with inputs `a, b` |
| `sqrt(x)` / `square_root(x)` | block `square root` |
| `square(x)` | block `square` |
| `inv(x)` / `recip(x)` | block `inv` |
| `inv_square(x)` / `invsq(x)` | block `inv square` (two lines, divider, composite style) |
| any other function `f(a, ...)` (single output) | block labelled from `f` (underscores → spaces) |
| `(u, v, ...) = f(a, ...)` | one block with N outputs, labelled from `f`; each target is one output |
| `D(x)` etc. | DFF node with D = x, Q = result |

- Numeric literals used as operands are **local constant pins** (drawn as a
  short labelled stub, not as a top input). A statement whose whole RHS is
  constant creates a small `const` source node.
- `a / b` is syntax sugar; the diagram shows `inv` block + `×` circle, exactly
  like the reference.
- Built-in arithmetic and `square`/`inv`/`sqrt`/`inv_square`/power blocks are
  common-subexpression-eliminated. CSE keys are operand-order sensitive (no
  commutative normalisation: `x+y` and `y+x` are two adders). Arbitrary user
  functions and multi-output blocks are not CSE'd. DFFs are never CSE'd.
- For `a^b` with a non-numeric exponent, the exponent expression may contain
  arbitrary logic; the block has two top inputs.
- Unary `+` is folded away. Constant numeric folding is only used to recognise
  special exponents; a numeric expression like `2*3` is not folded otherwise.
- A bare numeric literal as an input to `+ - * /` etc. is fine. For a
  multi-output block, constants may be arguments too.

### 1.3 Directives

Directive lines start with `@` (leading spaces allowed; the `@` is required, and
the line after it must be a known directive):

```
@title "Root solver datapath"
@inputs f1, f0, f2
@outputs root1, root2, Tr, root2nd
@label root1 = "root 1"
@label root2 = "root 2"
@label root2nd = "2^{nd} order\nroot"
@style reference                 # clean (default) | reference
@clock i_clk                     # default DFF clock label (default clk)
@ports p = top, right            # input sides of the node producing p
@ports t = left, top
```

- `@title "..."`: metadata only (`Graph.title`); not drawn inside the figure.
- `@inputs a, b`: exact ordered input list. Every **live** free input must be
  listed (error if one is missing); listed names that are not live free inputs
  are omitted with a warning. Without it, inputs are all live free variables in
  order of first use in the source.
- `@outputs a, b`: exact ordered output list; names must be defined (error
  otherwise). Without it, outputs are all LHS names not referenced by another
  statement's RHS (a variable's references inside its own statement do not
  count), in order of definition (tuple targets left-to-right). If the
  resulting list is empty, error `no-outputs`.
- `@label name = "text"`: display label for an input or output variable. A
  label may contain `_`/`^` sub/superscript markup (see 1.4) and `\n` for a
  line break. Unknown labels are ignored with a warning; labels for internal
  variables have no effect (warning).
- Unknown directives, duplicate `@inputs`/`@outputs`, duplicate `@label` for
  one name, malformed directives, and non-string label values are errors.
- `@title`/`@label` strings reject raw C0 control characters (except tab;
  newlines come from the `\n` escape) with `parse/bad-directive` /
  `parse/bad-label`: such text cannot be represented in XML 1.0 or safely by
  TeX, and silently dropping it would hide a broken label. `\n` remains valid.
- v0.2 directives: `@style clean|reference` (default `clean`), `@clock <ident>`
  (default `clk`), and `@ports <target> = <side>[, <side>...]` with sides
  `top|left|right|auto` (repeatable, one target per line). `@style`/`@clock`
  duplicates are `parse/duplicate-directive`; malformed values/extra tokens are
  `parse/bad-directive`. @ports targets are validated in lowering: they must
  be definitions whose producing node is `mul`/`add`/`block` (tuple targets
  address the block; aliases/inputs/DFF/consts/unknown → `lower/bad-ports`);
  at least one and at most node.inputs.length sides; missing trailing entries
  default to `top`; `auto`→`top`; multiple names of the same (CSE-shared) node
  must agree. `inputSides` is attached only to hinted nodes. Output sides are
  not customisable. Dead/unselected valid targets are accepted with no effect.
- Directives may appear anywhere; all are collected before lowering. Only
  `@title` and `@label` values are double-quoted strings; `@inputs`/`@outputs`/
  `@style`/`@clock`/`@ports` are bare identifiers.

### 1.4 Labels and roles

Two roles:

- **input** (math): variables. Auto label: trailing digits become a subscript
  (`f0` → `f_{0}`, `root1` → `root_{1}`); `_suffix` is already markup; a plain
  name stays as-is. Rendered italic serif in SVG and math mode in TikZ.
- **output** (text): auto label converts `_` to a space and separates trailing
  digits from letters (`root1` → `root 1`, `root_2` → `root 2`); other names
  unchanged. Rendered upright in the UI sans font.

`@style reference` switches every node/wire label (both roles) to the
bundled Comic Neue Bold hand face, upright, weight 400; clean keeps the role
fonts above. Reference text covers ASCII + Latin-1 only; other scripts fall
back to the system/TeX fallback or (fragments) a bold sans text node.

`@label` replaces the auto label; it still uses the port's role font. Labels
are markup: `_`/`^` followed by `{...}` or one character makes a subscript /
superscript; everything else is literal. `\n` is a line break (the quoted
directive string supports `\n`, `\"`, `\\`). Output labels may wrap into several
lines (explicit `\n`; the UI may additionally soft-wrap at spaces). The core
must not drop any label text; SVG uses `<title>`/`aria-label` with the plain
text.

### 1.5 Diagnostics

Errors throw a `FormulaError` (`lib/errors.mjs`) with `code`, `message`, 1-based
`line`, `column`. Lowering warnings are collected in `Graph.diagnostics`.
Codes used by tests and the UI (message wording may evolve):

- `parse/*`: `unexpected-token`, `unexpected-eof`, `invalid-index`,
  `invalid-lhs`, `bad-directive`, `bad-label`, `duplicate-directive`,
  `unterminated-string`, `bad-character`, `too-deep` (nesting guard),
  `bad-number` (non-finite literal)
- `lower/*`: `duplicate-definition`, `tuple-requires-call`,
  `tuple-targets-count`, `register-tuple`, `register-indexed`,
  `lhs-index`, `unsupported-call`, `combinational-loop`, `unknown-output`,
  `missing-input`, `no-outputs`, `empty`, `alias-cycle`, `too-large`
- `layout/too-large`: core-level guard after layout when the diagram would be
  wider than 3600 px or taller than 5000 px (not produced by lower).
- warnings: `unused-input`, `unused-label`, `dead-code`, `label-on-internal`

## 2. Module APIs

All modules are ESM, no dependencies, no Node built-ins in `parse/lower/layout/
render-*` (so they run in the browser). `core.mjs` is also dependency-free so
the Host can import it.

### 2.1 `lib/parse.mjs`

```js
export function parseSource(source /* string */) // -> Program; throws FormulaError
```

AST (JSDoc types in the file are authoritative):

```js
Program = {
  title: string,
  directives: {
    inputs: string[] | null,
    outputs: string[] | null,
    labels: Record<string, string>,   // name -> raw label markup (with \n already decoded)
    style: 'clean'|'reference'|null, // v0.2 @style
    clock: string|null,              // v0.2 @clock
    ports: Array<{ name, sides: string[], line, column }>, // v0.2 @ports (always an array)
  },
  statements: Statement[],
}
Statement = {
  kind: 'assign',
  targets: Array<{ name: string, index: {offset: number} | null, line, column }>,
  op: '=' | '<=',
  expr: Expr,
  options?: Array<{ name, value: Expr, line, column }>, // v0.2 `with` on <= (omitted when absent)
  line, column,
}
Expr =
  | { kind:'num', raw:string, value:number, line, column }
  | { kind:'var', name:string, index:{offset:number}|null, line, column }
  | { kind:'call', name:string, args:Expr[],
      namedArgs?: Array<{ name, value: Expr, line, column }>, // v0.2 (omitted when absent)
      line, column }
  | { kind:'unary', op:'+'|'-', arg:Expr, line, column }
  | { kind:'binary', op:'+'|'-'|'*'|'/'|'^', left:Expr, right:Expr, line, column }
```

Tuple targets appear as `targets.length > 1` (a one-element `(a) = f()` is
allowed as a single-target parenthesized LHS). `index.offset` is the delay `k`
(0 for `[n]`); the parser normalizes `[n - k]` and rejects everything else.
The parser must be robust to arbitrary input (bounded length, no catastrophic
backtracking; a simple recursive-descent parser is fine). It must not execute
or import anything.

### 2.2 `lib/lower.mjs`

```js
export function lowerProgram(program /* Program */) // -> Graph; throws FormulaError
```

Graph (all signal ids are plain strings; refs are either `{signal: id}` or
`{const: text}`):

```js
Graph = {
  title: string,
  style: 'clean'|'reference',  // v0.2 from @style (default clean)
  clock: string,               // v0.2 default DFF clock label (@clock or 'clk')
  nodes: GraphNode[],          // includes input / const / op / block / dff nodes
  inputs: Array<{ name, label, labelKind:'math', signal }>,   // ordered
  outputs: Array<{ name, label, labelKind:'text', signal }>,  // ordered
  diagnostics: Diagnostic[],   // warnings only
  meta: { nodeCount, dffCount, inputCount, outputCount, ... },
}
GraphNode =
  | { id, kind:'input', label, labelKind:'math', inputs:[], outputs:[signal] }
  | { id, kind:'const', label, inputs:[], outputs:[signal] }
  | { id, kind:'mul', symbol:'×', inputs:[Ref, Ref], outputs:[signal],
      inputSides?: Array<'top'|'left'|'right'> }   // v0.2 @ports (only when hinted)
  | { id, kind:'add', symbol:'+'|'−', inputs:[Ref] | [Ref, Ref], outputs:[signal],
      inputSides?: Array<'top'|'left'|'right'> }
  | { id, kind:'block', labelLines:string[], blockStyle?:'plain'|'composite',
      inputs:Ref[], outputs:[signal, ...],        // outputs.length >= 1
      inputSides?: Array<'top'|'left'|'right'> }
  | { id, kind:'dff', inputs:[Ref], outputs:[signal],
      clock: string, width: number, en?: string, rst?: string }  // v0.2 fields
Ref = { signal: string } | { const: string }
```

- Every node id is unique; every signal is produced by exactly one node.
- `inputs` are ordered left-to-right (top input order).
- `blockStyle:'composite'` currently means `['inv','square']` with a divider;
  all other blocks are `'plain'`. `labelLines` for `square root` are
  `['square','root']`, for `matrix mult` `['matrix mult']`, etc. (from
  `text.mjs`'s `humanizeFunction`).
- Inputs are also `Graph.inputs` entries in the requested order; labels are
  already resolved (auto or `@label`) and `labelKind:'math'`.
- Outputs are the ordered leaf/claimed signals; labels resolved with
  `labelKind:'text'`. Output signals may be any node output (including Q of a
  DFF or an input's signal if an alias is used).
- Liveness: nodes not needed to compute any selected output are removed
  (`dead-code` warning). Live input nodes not listed in `@inputs` are a
  `missing-input` error; listed-but-dead inputs are omitted with warning.
- `combinational-loop` must be detected after alias resolution and DFF
  insertion: cycles that contain no DFF are errors; cycles through DFF are
  fine. Report the involved variable(s) in the message.
- Guard size: e.g. > 4000 nodes or > 3000 statements → `lower/too-large`.
  A single `[n-k]` delay chain with k > 16 is also `lower/too-large` before
  expansion (so every accepted delay fits the core layout-size guard below);
  very large safe integer offsets arrive from the parser and must be guarded
  here.
- CSE per 1.2; delay chains per 1.1. All node refs in the returned Graph are
  resolved to real signal ids (no alias ids, no unresolved refs).
- v0.2: every DFF node carries `clock` and `width`; `en`/`rst` only when set.
  They are labels, never inputs/nodes/wires. `inputSides` only appears on
  mul/add/block nodes with a valid @ports hint. Option/`with` validation and
  lower/bad-ports precedence are specified in §7.

### 2.3 `lib/layout.mjs`

```js
export function layoutGraph(graph /* Graph */) // -> Layout
```

Layout is pure, deterministic, dependency-free. It must handle:
- layered top-to-bottom DAG: input row (layer 0), op/block/DFF nodes, output row
  (last layer). Long edges are split through **dummy waypoints** so a wire never
  crosses a node box. Inputs and outputs keep their requested left-to-right
  order.
- DFF Q edges: classify forward vs feedback. Feedback edges are routed outside
  the node area (right-side outer channel, then back left into the target's
  top/left port), with no crossing of node boxes. DFF nodes with feedback Q
  outputs are ordered last in their layer to keep the right edge clear. The
  feedback route starts at Q's right-side port. Forward Q edges are normal
  layered edges (still starting from the right port).
- DFF D input is the **left-side port**; all other node inputs are top ports.
  DFF Q is the **right-side port**; all other outputs are bottom ports.
  v0.2: nodes may carry `inputSides` (top/left/right) for **input** ports; the
  target's side port is approached through the ±12px gap outside its edge.
  Outputs remain bottom/right. `@ports` side input placement and routing must
  keep the invariants (orthogonal, no wire through a node box, dots only on
  fan-out splits, feedback targets supported). DFF controls (en/rst/clock/
  width) are **symbol labels only**; their geometry is computed once by
  `dffControlGeometry` and shared by SVG/TikZ/fragment.
- Fan-out from one output port shares one trunk down to the corridor below its
  layer; a filled junction dot is placed at the split. Never draw a dot at a
  plain crossing. Multiple output ports of a multi-output block are spread
  along the block's bottom edge.
- Output row labels are centered under/above their wires; input labels above
  the input stem. All wires are orthogonal (rounded corners are drawn by the
  renderer; layout emits polyline points). Arrowheads are at the target port.
- Constants (local pins): no graph edge; layout emits `constants` entries and
  renderers draw a short stub + label.
- Auto-sizing: text width/height estimates go through `text.mjs`
  (`measureLabel`, `{font:'hand'}` for reference). Clean profile: circle
  diameter 54px; block padding 18px, min height 50, min width 96, line height
  24; DFF base 100×68; fonts port 22/block 18/symbol 20/const 18. Reference
  profile (v0.2): circle 64; block padding 26, min height 62, min width 120,
  line height 34; extended DFF 112×88 (any en/rst, width>1, or custom clock);
  fonts port 28/block 26/symbol 24/const 20, hand metrics. Clean output must
  remain byte-identical to v0.1; reference adds sharp geometry and larger gaps.
- Coordinate assignment should align connected nodes and keep fan-out/wires
  readable. A barycenter ordering + a few medial/priority alignment passes is
  enough; no need for a general graph-layout library. Keep wide diagrams under
  ~1600px when possible; do not clip.
- Must not throw on valid graphs; for very large graphs it may return a
  bounded/overflow layout but core has a size guard before layout.

Layout shape (renderers rely on this; keep it explicit and document additions):

```js
Layout = {
  width: number, height: number, title: string,
  style: 'clean'|'reference',   // v0.2
  nodes: Array<{
    id: string, kind: 'input'|'output'|'const'|'mul'|'add'|'block'|'dff',
    x: number, y: number, w: number, h: number,
    shape: 'none'|'circle'|'rect',
    labelLines?: string[], label?: string, labelKind?: 'math'|'text',
    symbol?: string, blockStyle?: 'plain'|'composite',
    fontSize?: number,
    // v0.2: layout does NOT copy Graph.inputSides; it consumes it when placing
    // ports (node.ports[].side reflects the result). DFF extras clock/width/en/rst
    // are copied from Graph.
    ports: {
      inputs: Array<{ x:number, y:number, side:'top'|'left'|'right' }>,
      outputs: Array<{ x:number, y:number, side:'bottom'|'right' }>,
    },
  }>,
  // exactly one output node per Graph.outputs entry, in order, kind:'output'
  // exactly one input node per Graph.inputs entry, in order, kind:'input'
  wires: Array<{
    id: string,
    points: Array<{x:number,y:number}>,   // source port ... target port, orthogonal
    targetNode: string, targetPort: number, sourceNode: string, sourcePort: number,
    arrow: true,                            // arrowhead at the last point
    feedback: boolean,                      // routed on the outer channel
    signal: string,
  }>,
  junctions: Array<{x:number,y:number}>,
  constants: Array<{ nodeId: string, port: number, side:'top'|'left', text: string,
                     x:number, y:number, stub: Array<{x:number,y:number}> }>,
  // optional for tests/debug: layers, nodes positions...
}
```

Port coordinates in nodes are absolute page coordinates. Input port side is
`top` except DFF's D (`left`); output side is `bottom` except DFF's Q (`right`).
For 'input' nodes the output port is at the bottom of the text; for 'output'
nodes the input port is at the top of the text. `const` nodes are source nodes
(only for a wholly-constant RHS) and have a bottom output port.

### 2.4 `lib/render-svg.mjs`

```js
export function renderSvg(layout /* Layout */) // -> string, standalone <svg ...>...</svg>
```

- Self-contained SVG: XML declaration optional but `xmlns`, `viewBox`, width,
  height, white background rectangle, `<title>`/`<desc>`, and `role="img"`.
- White paper (#ffffff), near-black ink (#111111). No theme colors; the plugin
  shows it on a paper card. (The rest of the plugin UI uses DSH theme tokens.)
- Clean line-art: rounded block rectangles (radius ~8px), 2–2.5px strokes,
  open-V arrowheads, circular op nodes, filled dots r≈3.5px, light rounded
  corners (~4px) on wire bends.
- Labels: input math italic serif, output/nodes upright Open Sans fallback
  stack; sub/superscripts via tspan `dy`/smaller font; `\n` lines.
- DFF: rectangle with D (top-left), Q (top-right), edge-trigger triangle on the
  left/bottom-left, `clk` text; D port left, Q port right. Draw an accessible
  label inside `<g>` (`aria-label="D flip-flop"` or a `<title>`).
- Escape all text and attribute values with `escapeXml`; never interpolate raw
  source or labels. User-controlled text must not break the SVG.
- Include no external fonts/scripts/links; no `<foreignObject>`; no CSS variables.
- v0.2 reference style (`Layout.style==='reference'`): sharp rectangles/wire
  corners (rx 0), 2.6px strokes, open-V arrowheads 12/6, dots r 4.4, stroked
  ×/+/− symbols at 0.48r (clean 0.36r); all node/wire labels use
  `FONT_HAND`, weight 400, upright; embed `HAND_FONT_CSS` (Comic Neue Bold as
  a data URI) once in a `<style>` near the top; root gets `data-style="reference"`.
  Clean style output is byte-identical to v0.1 (no `<style>`, no data-style).
  Page title/desc are accessible metadata only (the HTML panel draws the visible
  title); reference image has no printed title.

### 2.5 `lib/render-tikz.mjs`

```js
export function renderTikz(layout /* Layout */, options /* {source?} */) // -> string
```

- Complete compilable document: `\documentclass[border=6mm]{standalone}`,
  `\usepackage{tikz}`, `\usepackage{amsmath}`, `\usetikzlibrary{arrows.meta}`.
  Use explicit mm coordinates from Layout (scale ~0.24mm per px; document the
  constant). y is flipped.
- Styles: black 1.35pt lines, rounded block corners ~2mm, open `Straight Barb`
  arrowheads, white fills, fonts `\sffamily`. DFF includes D/Q labels and a
  clock triangle. Constants are short stubs with labels. Junction dots filled.
- Labels: math role → `$...$` with proper sub/superscripts; text role →
  escaped text with `\textsubscript{}` / `\textsuperscript{}` and `\\` for line
  breaks inside an `align=center` node. Escape LaTeX specials correctly.
- The generated document must compile under the project's TeX toolchain (or
  report a clear limitation). Include a short comment header with the title,
  generator version, and source lines (commented; at most 400 source lines, with
  a `% … (N more source lines)` note after that). Do not rely on project `.sty`
  files so the `.tex` is portable.
- Only ASCII/Latin labels are guaranteed by the default TeX fonts. Non-ASCII
  labels (Greek, CJK, emoji) may still compile but render as missing glyphs
  unless the user adds font configuration; docs must say so (SVG is Unicode
  safe). `~` in math-role labels must be emitted as `\sim{}` (delimited) so a
  following letter is not swallowed into the macro name.
- A `%` in source must never escape the comment; a `\end{...}` in labels must
  be escaped (labels are escaped; comments strip `%`/newlines).
- v0.2 reference style: add `\usepackage[sfdefault]{comicneue}`; all node/wire
  labels become text-mode Comic Neue Bold (`\sffamily\bfseries`) with
  `\textsubscript`/`\textsuperscript` (no math italic); stroke constants mirror
  SVG (1.6pt line, sharp corners, arrow 2.4mm/2.2mm, dot 1.06mm, stroked op
  symbols). Follow `dffControlGeometry` for DFF pins/controls; controls are
  labels only.
- v0.2 fragment: `lib/render-tikz-fragment.mjs` exports
  `renderTikzFragment(layout)`; returns only TikZ statements (no preamble,
  `tikzpicture`, `arrows.meta`, custom styles), y-up, centred on (0,0), mm units
  for target `[x=1mm,y=1mm]`. Arrowheads are explicit open V lines. Clean labels
  are text nodes; reference labels are Comic Neue glyph fill paths from
  `lib/hand-paths.mjs` (font-independent; fallback to bold sans for uncovered
  chars). Must compile when wrapped in `\begin{scope}...\end{scope}` inside a
  standard `tikzpicture`.

### 2.6 `lib/text.mjs`

Shared, lead-owned. Exports:

```js
export function parseLabelMarkup(text) // -> [{kind:'base'|'sub'|'sup', text}]
export function plainLabel(text)        // -> string with markup removed (for aria/title)
export function measureLabel(text, role, fontSize, options?) // -> {width, height, lineWidths}; \n splits; options.font='hand' uses Comic Neue advances
export function autoInputLabel(name)    // -> markup string
export function autoOutputLabel(name)   // -> markup string
export function controlLabelMarkup(name) // v0.2: DFF control-pin display (i_clk → i_{clk})
export function humanizeFunction(name)  // -> { lines: string[], blockStyle:'plain'|'composite' }
export function escapeXml(text)         // -> &amp; etc.
export const FONT_SANS, FONT_MATH, FONT_HAND
```

`measureLabel` handles multiple lines and returns total height plus max width;
clean is approximate (char-class based); hand uses the bundled Comic Neue Bold
advance table (`hand-font.mjs`). `measureLabel` is used only for sizing/layout;
renderers use real fonts/paths. Hand metrics are exact for covered Latin; other
scripts fall back to approximate widths. `lib/hand-font.mjs` exports the font
data URI/CSS, family stack, advance table, `handAdvanceEm`, `handSupportsText`;
`lib/hand-paths.mjs` exports glyph outlines, `handLabelBaselines`,
`handMarkupWidth`, `handTextToTikzPaths` and `handPathSupportsText`.

### 2.7 `lib/core.mjs`

```js
export const VERSION // 0.2.0
export function renderSource(source, options = {}) // -> Result
Result = {
  ok: boolean,
  diagnostics: Diagnostic[],
  svg?: string, tikz?: string, fragment?: string, // fragment only when options.fragment === true
  meta?: { title, inputs, outputs, nodeCount, dffCount, width, height, style },
  // optional with { debug:true }: graph, layout, program
}
```

- `parseSource` → `lowerProgram` → `layoutGraph` → `renderSvg` / `renderTikz`.
- `options.format`: `'both'` (default), `'svg'`, `'tikz'`; omitted formats are
  absent. `options.titleFallback`? not needed.
- All expected user errors are caught into `{ok:false, diagnostics:[...]}`;
  unit tests may call modules directly and catch FormulaError. Unexpected
  internal errors are also reported as `internal/error` diagnostics.
- After layout, core rejects diagrams wider than 3600 px or taller than 5000 px
  with `layout/too-large` (before either renderer runs); lower's per-chain delay
  cap (16) keeps accepted delay chains inside this bound.
- `options.debug` adds `program`, `graph`, `layout` (JSON-safe).
- `options.fragment: true` additionally returns a centred, self-contained TikZ
  fragment (v0.2) for insertion; main outputs are still produced according to
  `format`. Invalid source still yields `{ok:false, diagnostics}` without
  `fragment`.
- `tikz` gets `options.source` embedded in the header comment when provided.

### 2.8 `lib/server.mjs` and `index.js`

- `lib/server.mjs`: `createFormulaDiagramHandler({listWorkspaces, authenticate, logger})`
  returns the Node request handler mounted at `/x-formula-diagram/`.
  Routes:
  - `GET /x-formula-diagram/api/health` → `{ok:true, version, apiPrefix}`
  - `GET /x-formula-diagram/api/workspaces` → `{ok:true, workspaces:[{path,title,source}]}`
  - `GET /x-formula-diagram/lib/<file>.mjs` → served from the plugin's `lib/`
    (only `*.mjs` basename, no traversal, `text/javascript; charset=utf-8`,
    `cache-control: no-store`). Needed so the Client can dynamic-import
    `core.mjs` and `examples.mjs`.
  - `POST /x-formula-diagram/api/save` with JSON
    `{root, source, name, overwrite?: boolean}`:
    validate root against workspaces, `source` string ≤ 512 KiB, `name`
    sanitized to a basename matching `[A-Za-z0-9_\-\u4e00-\u9fff][A-Za-z0-9_.\-\u4e00-\u9fff]*`
    (no slashes, no leading dot; fallback `formula-diagram`), render both,
    write `<root>/design_solution/figures/formula/<name>.tex` and `.svg`
    (create dirs). The output directory must canonicalize inside the root: a
    pre-existing symlink on the output path is rejected with HTTP 403
    (`code:'outside-root'`) before any file is written; the check is done on the
    deepest existing ancestor before mkdir and again on the final realpath. If
    either target exists and `overwrite` is not true → HTTP 409
    `{ok:false, code:'exists', files}`. Return `{ok:true, files:[{path,bytes}], title, width,height}`.
    Write atomically enough (write temp then rename in the real output dir) and
    never escape root.
  - Auth fence first (401/403); JSON errors `{ok:false, code, message}`; body
    limit; content-type application/json required for POST.
  - Unknown route → 404.
- `index.js`: plugin row module with `inject = ['webServer','connection']`;
  registers handler at prefix `/x-formula-diagram` and mounts the workspace
  registry lookup + auth fence, exactly like the TikZ editor plugin's
  `index.js`. `plugin_manager` installs it as a bundle.
- Save output directory is fixed to `design_solution/figures/formula/` for v1
  (UI states this). A config field could later override it.

### 2.9 `client.js` (DSH Web panel)

- Plain-JS DSH Client plugin loaded by `window.__ModuleLoader__.load({id:
  '@local/formula-diagram', factory(require){...}})`.
- Uses only `react` from the module table and DSH theme tokens
  (`--dsw-alias-*`); no external imports.
- Registers `sidebar.panellist.actions` row (id `formula-diagram`, label
  `公式成图 / Formula diagram`, order -13, in the More menu) and a `main` panel
  with key `formula-diagram`.
- Loads core by `await import('/x-formula-diagram/lib/core.mjs')` and examples
  from `/x-formula-diagram/lib/examples.mjs` (both served by the Host).
- Layout:
  - Header: title, a short subtitle, workspace selector (for saving), load
    state / errors.
  - Left: example chips, textarea editor (monospace, fixed min height),
    diagnostics list, collapsible syntax help.
  - Right: action bar (name input, Save to workspace, Copy TikZ, Download SVG,
    Download TikZ), white paper card with inline SVG preview (or empty state),
    small meta line (nodes, DFFs, inputs → outputs), maybe copy/save status.
  - Live generation with a short debounce; invalid input keeps the last good
    preview? Prefer show diagnostics and keep last good preview dimmed, or
    show error only. Decide: keep last valid SVG visible, mark "preview is
    stale" when current source is invalid; if no previous preview, empty state.
  - Examples from `lib/examples.mjs`: reference-like root solver, IIR feedback,
    pipeline register, multi-output matrix, simple expression. First example
    selected initially.
  - Save: POST `/x-formula-diagram/api/save` with {root, source, name}; confirm
    overwrite on 409; show saved paths.
  - Downloads via Blob; copy via navigator.clipboard with fallback/feedback.
  - Responsive: single column under ~900px; preview scrolls horizontally for
    wide diagrams; SVG max-width 100%.
- Locale: register a `formulaDiagram` namespace with en/zh dictionaries; all
  visible strings go through the locale service. Panel can use `props.t`.
- Must guard against race conditions (debounced render, stale async results)
  and never inject unsanitized HTML: the SVG is generated by the escaped
  renderer and shown through an `<img>` data URL (never inserted as HTML or via
  `dangerouslySetInnerHTML`). Use `useMemo`/state appropriately.
- Verify no console errors with a mock harness; note that final visual
  verification needs a connected browser.
- v0.2 overlay / insert: `apply` also registers `shell.overlay` entry
  `formula-diagram.overlay` (always mounted; full-screen dialog reusing the
  page). It publishes sync idempotent `window.__DSH_FORMULA_DIAGRAM_OPEN__`
  (and optional `__DSH_FORMULA_DIAGRAM_CLOSE__`) while mounted, removing only
  its own functions on unmount; Escape/Close closes; body scroll locks while
  open; page state preserved while open, page unmounted on close. Overlay-only
  primary action **Insert into current TikZ figure** is enabled only with a
  fresh valid render and a live `window.__DSH_TIKZ_EDITOR_INSERT__`; it calls
  `renderSource(source, {fragment:true})`, then
  `INSERT_API({tikz: fragment, anchor:{x:0,y:0}, group:true})`; `{ok:true}`
  closes, failures/`{ok:false,reason}`/diagnostics stay open with an error.
  Bridge availability is checked at open, focus, every 500 ms, and at click.
  Normal main-panel behavior is unchanged (no Insert button there).

### 2.10 `cli.mjs` and `lib/examples.mjs`

- CLI usage:
  ```
  node cli.mjs input.fd [--svg out.svg] [--tikz out.tex] [--name foo]
  node cli.mjs --example root-solver --svg out.svg --tikz out.tex
  node cli.mjs --list-examples
  ```
  Default stdout: SVG when no output path is given? Simpler: require at least
  one of `--svg`, `--tikz`, `--check`; `--check` validates and prints JSON meta.
  Exit 0 success, 1 user error (print diagnostics), 2 usage/internal.
- `examples.mjs`: export `EXAMPLES = [{id, name, nameEn, hint, hintEn, source}]`,
  shared by UI and CLI. Seven examples in v0.2: `root-solver` (now
  `@style reference` + `@ports` hints, hand style, reference topology),
  `iir-feedback`, `fir-delay`, `pipeline-register`, `simple-expression`,
  `explicit-dff`, `dff-controls` (DFF en/rst/width 8 + `@clock i_clk`).
- CLI `--list-examples` shows all; `--check` returns source metadata. The CLI
  does not emit fragments (fragments are for the editor overlay); `renderSource`
  supports `{fragment:true}` for programmatic use.

## 3. Style target (reference)

The user's template is a white, hand-drawn-ish black-line block diagram:
- top input labels (`f_1`, `f_0`, `f_2`) with short arrows/stems;
- rounded rectangles for named functions, circles with a diagonal cross for
  multiplication;
- long orthogonal wires with junction dots at fan-outs, no dots at plain
  crossings;
- multi-output blocks with several arrows leaving the bottom;
- output labels directly below the producing branches (`root 1`, `root 2`,
  `Tr`, `2nd order root`), in a larger sans font;
- no shading, no color, no extra legend; white paper.

v0.2 adds `@style reference`: Comic Neue Bold hand face, sharp rectangles and
wire bends, thicker strokes, stroked ×/+/−, larger labels, and `@ports` for
side input entries; the default `root-solver` example uses it. Our layout still
puts all outputs in one bottom row and layers dependent outputs (`root1` then
`root2`) vertically, so it is closer in *style* and port directions but not a
pixel copy of the reference (which puts root1/root2 on one row and
`2nd order root` slightly higher). The `clean` style remains the v0.1 vector
look with rounded corners and humanist sans.

## 4. Verification / test matrix

- `parse.test.mjs`: every syntax form, directives, labels, errors, CRLF,
  comments, unicode, malformed input, no hangs on adversarial input.
- `lower.test.mjs`: DFF forms (`[n-k]`, `<=`, `D()`), feedback, forward refs,
  CSE, tuple blocks, constants, liveness, inference, errors, alias resolution,
  combinational loops, CSE of inv in divisions.
- `layout.test.mjs`: deterministic, no wire crosses a node box (except ports),
  all wires orthogonal, DFF feedback wires stay outside node boxes, output
  labels present, no overlaps of node boxes, on reference example and DFF
  examples; ports on borders.
- `e2e.test.mjs`: reference source → expected node/label counts, SVG contains
  labels, DFF symbol SVG for feedback example, TikZ contains document and block
  labels; no raw `<` injection for label markup.
- `server.test.mjs`: health, workspaces, static lib, save/overwrite and path
  confinement, auth fence (fake authenticate), 409, bad JSON, oversized body.
- `client-load.test.mjs`: mock `window.__ModuleLoader__` loads the factory,
  registers locales and overlay host; covers panel states, save/copy/download,
  overlay open/close globals, insert gating/payload/success/failure, cleanup,
  and real-engine fragment equality.
- `hand-paths.test.mjs`: glyph coverage vs HAND_ADVANCE, outlines/bbox/advance,
  centering/baselines, sub/sup, unit/yUp/origin, fallback, Tectonic compile
  with counters, mm fragment compile.
- `review-verifier.test.mjs`: independent review (v0.1) + v0.2 follow-up
  (see docs/review-verifier.md); reference topology, DFF, layout invariants,
  injection, auth/limits, V1–V3 regressions.
- `visual`: engine previews under `docs/engine-*.png` (root-solver now reference,
  clean examples byte-identical to v0.1; new dff-controls) and the UI harness
  screenshots (`docs/ui-harness-*.png`, component-level headless Firefox; NOT
  live DSH).
- Integration/headless: formula client overlay + mock TikZ insert bridge in
  Firefox; TikZ editor helper/panel harness in /tmp; fragment-in-host Tectonic
  compile for root-solver/dff-controls/iir-feedback; live install slots/routes
  and an honest note that a real DSH click-through screenshot is not available.
- Live: install bundle, inspect `sidebar.panellist.actions` for the new row,
  check plugin metadata/icon via plugin manager/inspection, verify the Host
  routes through the live authenticated page if browser control is available;
  otherwise report the limitation honestly.

## 5. Ownership / write scopes

| Owner | Files |
|---|---|
| lead | `DESIGN.md`, `package.json`, `cordis.patch.yml`, `index.js`, `lib/core.mjs`, `lib/server.mjs`, `lib/text.mjs`, `lib/errors.mjs`, `lib/examples.mjs`, `lib/render-tikz.mjs`, `lib/render-tikz-fragment.mjs`, `lib/hand-font.mjs`, `cli.mjs`, `locale/*.json`, `icon.svg`, README/INSTALL, `tests/e2e.test.mjs`, `tests/server.test.mjs`, `docs/*`, `assets/fonts/*`, `THIRD_PARTY_NOTICES.md` |
| syntax-dev | `lib/parse.mjs`, `tests/parse.test.mjs` |
| lower-dev | `lib/lower.mjs`, `tests/lower.test.mjs` |
| layout-dev | `lib/layout.mjs`, `lib/render-svg.mjs`, `tests/layout.test.mjs`, engine previews under `docs/` |
| font-dev | `lib/hand-paths.mjs`, `tests/hand-paths.test.mjs` (v0.2) |
| ui-dev | `client.js`, `tests/client-load.test.mjs` |
| tikz-dev | companion `dsh-tikz-editor/client.js` (button + insert bridge; v0.2) |
| verifier | read-only review + additional tests under `tests/review-*.test.mjs`, reports |

Do not edit files outside your scope; coordinate via the Lead. If a contract
change is needed, state it in your report and let the Lead update DESIGN.md.

## 6. Non-goals for v0.2

- Analog / schematic symbols (transistors, resistors), Verilog netlists, or
  arbitrary LaTeX math input (e.g. full LaTeX equations). The language is a
  dataflow/equation DSL, not a CAS.
- Automatic symbolic simplification, factorisation, or solving.
- Multi-bit buses, bit slicing, clock/reset networks, enables, or scan. DFFs
  are one-bit abstract registers with an implicit shared clock (D, Q, clk).
- Arbitrary vector/matrix algebra; `matrix_mult` is a labelled multi-output
  black box (its arguments are data inputs; outputs come from destructuring).
- Page layout / figure captions / multi-figure documents.
- Editing the generated SVG interactively in the TikZ Editor (the saved `.tex`
  opens there, but the generator stays separate).

## 7. v0.2 addendum (normative decisions)

### 7.1 Parser / AST

- `call.namedArgs` entries are `{name, value, line, column}` at the NAME token;
  omitted entirely when none. Positional args must precede named args; a
  positional after a named one is `parse/unexpected-token` (reported at the
  first token of the positional arg, including an incomplete trailing one).
  Duplicate names pass through for lowering. `f()` still has `args: []`.
- `statement.options` entries use the same shape and positions; the field is
  omitted when there is no `with`. `with` is lower-case-only and recognized
  only immediately after a `<=` RHS on the same line; it is an ordinary
  identifier in every expression position and as an option name/value.
  `q <= with` is a variable RHS; `q <= with = 1` errors at `=`; `q <= with with
  en = en` is valid. `with` on `=` statements is `parse/unexpected-token` at
  the `with`.
- `@style` and `@clock` duplicates are `parse/duplicate-directive` at the
  second `@`, checked before value validation. `@ports` is repeatable, one
  target per line; sides are `top|left|right|auto`; duplicate targets/sides and
  duplicate side words pass through to lower (which merges/validates). @ports
  malformed/EOL errors are `parse/bad-directive`; call/`with` list EOL errors
  are `parse/unexpected-eof`.
- Raw C0 controls (U+0000–0008, 000B, 000C, 000E–001F) in `@title`/`@label`
  strings are rejected with `parse/bad-directive`/`parse/bad-label` at the
  opening quote; tab, `\n` escape and DEL remain allowed.
- `Program.directives` is always `{inputs, outputs, labels, style, clock,
  ports}`. Parse test count: 566 (444 v0.1 + 122 v0.2).

### 7.2 Lowering

- Graph always has `style` and `clock`; clean/default graphs have no
  `inputSides` and no DFF `en`/`rst`, but every DFF has `clock`/`width`.
- DFF aliases: `D`, `delay`, `dff`, `DFF`, `reg`. Exactly one positional D
  argument; wrong positional arity is `lower/unsupported-call` even with named
  args. Named args/`with` are accepted only for DFF primitives; named args on
  other calls, `with` options on non-`<=`, unknown/duplicate logical options,
  invalid option values/shapes are `lower/bad-option` (option-name token; call
  token for named args on non-DFF). Logical option aliases: `rst|reset`,
  `clk|clock`; `en`/`rst`/`clk` values must be bare `var` (grouping parentheses
  are transparent) and are labels only (not resolved, not inputs, not
  references); undefined names are fine. `width` is an integer-valued numeric
  literal 1..256 (`8`, `8.0`, `1e1` accepted; `2+2`, `-1`, var, call, 0, 257,
  8.5 rejected). `@clock` supplies the default; per-DFF `clk=` overrides.
  `[n-k]` chains: default clock, width 1, no en/rst. `q <= ... with ...` and
  `q = DFF(...)` build the DFF with options; `q` self-reference in the RHS
  resolves to its Q as before.
- Control-pin display: DFF `en`/`rst`/`clock` fields keep the raw identifier,
  but every renderer (and the shared `dffControlGeometry`, including width
  measurement) displays them via `controlLabelMarkup`: the first `_` splits
  base/subscript with the whole remainder as one subscript (`i_clk` →
  `i_{clk}`, `rst_n` → `rst_{n}`, `clk_en` → `clk_{en}`); names without `_` are
  unchanged; a leading `_` becomes an empty-base subscript; a trailing `_` stays
  literal. This avoids the one-character-subscript ambiguity of ordinary label
  markup (`i_clk` recently rendered i + subscript c + lk) without changing the
  stored names. Literal underscores are not available in control labels
  (control names are identifiers); users can use `@label` for data signals or
  hand-edit TikZ. Geometry widths use the displayed markup, so long names still
  widen the extended DFF clock label.
- `@ports`: target must be a defined non-alias variable whose producing node is
  `mul`/`add`/`block` (tuple targets address their block). Alias, unknown,
  free input, DFF, const, or non-mul/add/block → `lower/bad-ports` at the
  target token. 1..node.inputs.length sides; missing trailing entries → top;
  `auto` → top. Multiple hints for the same (CSE-shared) node must normalize
  identically, otherwise `lower/bad-ports`. Hints on dead/unselected valid
  targets are accepted and dropped with the node (no warning). Precedence:
  combinational-loop detection → @ports → output/input selection. Invalid
  @style/@clock values from hand-built ASTs are `lower/bad-option` defensively.
- `inputSides` is emitted only for hinted mul/add/block nodes, full length,
  values top/left/right. Output sides are fixed.
- 94 lowering tests (v0.1 71 + v0.2 23); parser/lower boundary is exercised
  both hand-built AST and `parseSource` tests.

### 7.3 Layout / SVG / TikZ / fragment

- Shared DFF geometry lives in `layout.mjs#dffControlGeometry` (base 100×68,
  D/Q ports at (x∓50, y−10), clock triangle 0.23h; extended 112×88 for
  en/rst/width>1/custom clock, D/Q at (x∓56, y−24), clock triangle 0.10h,
  clock label x=left+max(0.28w, 0.11w+6+labelWidth/2), width text at y−0.12h,
  bus slashes, EN stub left at y+0.34h, RST stub bottom centre x+0.5w; EN/RST
  tags and names have both centerY and baselineY; etc.). SVG, standalone TikZ
  and the insert fragment must all call the helper rather than duplicate
  constants.
- Reference style constants: SVG stroke 2.6, arrow 12/6, dot 4.4, sharp
  corners, circle 64, block minW 120/pad 26/line 34/minH 62/composite 92, gaps
  56/26/18, lane 30/16, fonts 28/26/24/20, DFF fonts 16/12/12/10.5/13; op
  symbol half 0.48r (clean 0.36r). TikZ mirrors with 1.6pt line, arrow
  2.4mm/2.2mm, dot 1.06mm, sharp corners; clean constants unchanged.
- `@ports` routing: side port at the target's edge (circle rim / block edge /
  const pin); approach through the gap column ±12px outside the target edge;
  feedback edges may enter side ports. Outputs stay bottom/right. Writers found
  this safe for arbitrary targets in tests; current residual limitations are
  cosmetic crossings only. No same-layer forward edges: a dependency always
  increases layer, so `root1 → root2` vertically stacks them.
- SVG reference embeds `HAND_FONT_CSS` (bold Latin TTF data URI) once and uses
  `FONT_HAND` weight 400 upright; root `data-style="reference"`; clean SVG is
  byte-identical to v0.1 (verified against the committed engine SVGs).
- TikZ reference adds `\usepackage[sfdefault]{comicneue}` and labels in
  text-mode bold hand face; standalone uses `arrows.meta`; fragment uses
  explicit open-V arrowheads. Reference op symbols are strokes in both.
- Fragment (`renderSource(..., {fragment:true}).fragment`): centre at (0,0),
  y-up, mm numbers (target `[x=1mm,y=1mm]`), no preamble/styles/libraries.
  Reference labels are per-glyph `\fill[black, even odd rule]` glyph paths
  (`hand-paths.mjs`); clean labels are `\node` text. Sub/sup positions and
  centering match SVG (`center:true` for input/output labels; DFF/control
  labels use baseline = centerY+0.35*fs; block lines at 24/34px spacing).
  Reference root-solver fragment is ~105 KB (size is the cost of
  font-independence); clean fragments stay small.

### 7.4 UI / integration

- Formula `client.js` additionally registers `shell.overlay`
  `formula-diagram.overlay` (order 100) and publishes
  `window.__DSH_FORMULA_DIAGRAM_OPEN__`/`__DSH_FORMULA_DIAGRAM_CLOSE__` while
  mounted; overlay is full-screen dialog, Escape/Close, scroll lock, page state
  preserved while open, reset on close. Insert action only in overlay; it is
  gated on a fresh valid render and a live insert API; it regenerates the
  fragment from current source and calls
  `window.__DSH_TIKZ_EDITOR_INSERT__({tikz, anchor:{x:0,y:0}, group:true})`.
  Success closes; failure stays open with role=alert; diagnostics from
  fragment generation are surfaced. Bridge availability is refreshed at open,
  focus, every 500ms, and at click. No HTML injection.
- TikZ editor `client.js` v0.2: header button "公式成图"/"Formula diagram" shown
  only when bridge ready and a figure is selected; calls the formula open API;
  missing API → localized error; sync throw/rejected thenable → localized error.
  Publishes `__DSH_TIKZ_EDITOR_INSERT__` while bridge ready+selected:
  `{tikz, anchor?, group?}` → validates string, uses
  `insertSnippetsAtViewCenter([tikz], {anchor: anchor ?? {x:0,y:0}, group:
  group !== false})`, returns `{ok:true}` or `{ok:false, reason}`, marks dirty
  iff source differs, transient 6s note, never throws; cleanup on
  bridge/figure/unmount only if still its own function. Popout untouched (no
  button/insert bridge).
- Overlay is mock-verified in headless Firefox (10 scenarios, 0 console
  errors; real client/core/examples/fragments + DSH theme CSS; Host API/TikZ
  editor background+mock insert bridge). Real DSH click-through remains a
  manual check after Host reload + page refresh.

### 7.5 Test/verification state at v0.2 hand-off

- Final full-suite counts and evidence are recorded in the hand-off report and
  README §8; independent verifier review was run after integration and its
  findings are recorded in `docs/review-verifier.md` (v0.2 section).
- No live authenticated browser screenshot/click-through is claimed. Known
  residual risks: real TikZ editor paste of a 105KB glyph-path fragment (mock
  signature + host compile tested), popout not integrated, raw-editor save mode
  insertion path untested, formula button not disabled during save/build,
  English reason strings in the insert error line, and librsvg/other SVG
  viewers ignoring embedded fonts (browser Firefox verified).

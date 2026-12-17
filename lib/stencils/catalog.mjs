/**
 * Built-in stencil catalog for the TikZ editor side palette.
 *
 * Every stencil is a self-contained snippet of *explicit* TikZ primitives
 * (`\draw`, `\fill`, `\node`): no custom component macros, no styles from
 * `lineart.sty` / `icfig.sty`, no named nodes or coordinates.  That keeps the
 * inserted statements individually selectable and draggable in the editor and
 * safe to compile in any figure (the project's `[x=1mm, y=1mm]` convention is
 * assumed for the sizes, exactly like the `tikz-figures` line-art kit; the
 * geometry is centred near the origin so a stencil can be dropped at the
 * view centre by translating it in world coordinates).
 *
 * The user catalog is a JSON5 file inside the workspace
 * (`design_solution/figures/tikz/stencils.json5` by default).  The host
 * merges it over this built-in list; see `parseUserCatalog` and
 * `serializeUserCatalog` below.  This module is pure (no I/O, no Host
 * imports) so it can be unit-tested and reused by the standalone server.
 */

/** Workspace-relative location of the user catalog (JSON5; comments allowed). */
export const DEFAULT_CATALOG_PATH = 'design_solution/figures/tikz/stencils.json5'

/** Category id used for user stencils that do not name a category. */
export const CUSTOM_CATEGORY_ID = 'custom'

/** Ordered built-in categories. */
/** Ordered built-in categories. */
export const BUILTIN_CATEGORIES = [
  { id: 'basic', label: '基础图元', glyph: '▭' },
  { id: 'gates', label: '逻辑门', glyph: '&' },
  { id: 'mux', label: 'MUX 多路选择器', glyph: 'MUX' },
  { id: 'sequential', label: '时序单元', glyph: 'DFF' },
  { id: 'datapath', label: '数据通路 / 运算与缓冲', glyph: '▷' },
]

/** Largest accepted custom stencil body in bytes. */
export const MAX_STENCIL_TIKZ_BYTES = 60 * 1024

/** Largest accepted custom stencil name / description length. */
export const MAX_NAME_LENGTH = 60
export const MAX_DESCRIPTION_LENGTH = 240

/**
 * Inline line-art options shared by every built-in stencil.
 * Mirrors `lineart.sty`'s `lw` (0.85 pt ink stroke, white body) without
 * depending on any loaded style.  `draw=black` is intentional: the figure's
 * `ic-fig` style may tint text, but a component must render identically in
 * every figure, so the stencil carries its own paint.
 */
const INK = 'draw=black, line width=0.85pt'
const BODY = `${INK}, fill=white`
const WIRE = 'draw=black, line width=0.8pt'
const LABEL = 'font=\\scriptsize'
const TINY = 'font=\\ttfamily\\scriptsize'

/**
 * Invisible connection-point nodes ("Visio connection points").
 *
 * Each port of a built-in stencil is a named coordinate node:
 *
 *   \node[coordinate, inner sep=0pt] (and-in1) at (-5.5,2.5) {};
 *
 * The nodes render nothing and take no space, but TikZ Editor's semantic
 * engine registers them as node anchor targets (`nodeAnchorTargets`), so the
 * native Line / Arrow tool snaps a connector endpoint onto them and writes
 * `(and-in1)` into the source.  The connector then follows the stencil when
 * its scope group is dragged (the reference is resolved against the node's
 * current position).  The editor renames clashing names on paste
 * (`and-in1` -> `and-in3`), and the real XeLaTeX build resolves names across
 * scopes, so connectors drawn at the figure root still compile.
 *
 * @param {...[string, number, number]} ports - `[anchorName, x, y]` tuples.
 * @returns {string} one `\node` line per port, joined by newlines.
 */
const PORTS = (...ports) => ports
  .map(([name, x, y]) => `\\node[coordinate, inner sep=0pt] (${name}) at (${x},${y}) {};`)
  .join('\n')

/**
 * One built-in entry.  `anchor` is the stencil-local point that should land on
 * the canvas view centre when the stencil is inserted (TikZ coordinate units;
 * `{x: 0, y: 0}` for every built-in because their geometry is origin-centred).
 * @param {object} entry - catalog fields.
 * @returns {object} a frozen catalog entry.
 */
function builtin(entry) {
  return Object.freeze({
    anchor: { x: 0, y: 0 },
    source: 'builtin',
    builtin: true,
    removable: false,
    ...entry,
  })
}

/** @type {ReadonlyArray<object>} Built-in reusable components (explicit TikZ + named connection anchors). */
export const BUILTIN_STENCILS = Object.freeze([
  /* ── 基础图元 ─────────────────────────────────────────────────────── */
  builtin({
    id: 'block',
    name: '通用功能块',
    category: 'basic',
    glyph: '▭',
    description: '圆角矩形功能块，中心在原点，约 20×9 mm；双击文字可改名。端口：block-in (-10,0) / block-out (10,0)。',
    tikz: String.raw`\draw[${INK}, fill=white, rounded corners=1.6pt] (-10,-4.5) rectangle (10,4.5);
\node[${LABEL}] at (0,0) {BLOCK};` + '\n' + PORTS(
      ['block-in', -10, 0],
      ['block-out', 10, 0],
    ),
  }),
  builtin({
    id: 'register',
    name: '寄存器块',
    category: 'basic',
    glyph: 'REG',
    description: '寄存器/存储块：左侧 D、EN 与右侧 Q 端口引线，中心在原点，约 20×9 mm。端口：register-in (-14,2.2) / register-en (-14,-2.2) / register-out (14,2.2)。',
    tikz: String.raw`\draw[${BODY}] (-10,-4.5) rectangle (10,4.5);
\draw[${WIRE}] (-14,2.2) -- (-10,2.2);
\draw[${WIRE}] (-14,-2.2) -- (-10,-2.2);
\draw[${WIRE}] (10,2.2) -- (14,2.2);
\node[${LABEL}] at (0,0) {REG};
\node[${LABEL}, anchor=west] at (-9.3,2.2) {D};
\node[${LABEL}, anchor=west] at (-9.3,-2.2) {EN};
\node[${LABEL}, anchor=east] at (9.3,2.2) {Q};` + '\n' + PORTS(
      ['register-in', -14, 2.2],
      ['register-en', -14, -2.2],
      ['register-out', 14, 2.2],
    ),
  }),
  builtin({
    id: 'd-register',
    name: 'D 方框（简单寄存器）',
    category: 'basic',
    glyph: 'D',
    description: '方框里一个 D：14×8 矩形 + 左右引脚，最简 D 寄存器/延时块。端口：d-register-in (-11,0) / d-register-out (11,0)。',
    tikz: String.raw`\draw[${BODY}] (-7,-4) rectangle (7,4);
\draw[${WIRE}] (-11,0) -- (-7,0);
\draw[${WIRE}] (7,0) -- (11,0);
\node[${LABEL}] at (0,0) {D};` + '\n' + PORTS(
      ['d-register-in', -11, 0],
      ['d-register-out', 11, 0],
    ),
  }),
  builtin({
    id: 'port-in',
    name: '输入端口',
    category: 'basic',
    glyph: 'IN',
    description: '右尖五边形输入标签，中心在原点。连接点：port-in-conn (5.75,0) 右尖 / port-in-back (-5.75,0) 左平边。',
    tikz: String.raw`\draw[${BODY}] (-5.75,3.5) -- (2.25,3.5) -- (5.75,0) -- (2.25,-3.5) -- (-5.75,-3.5) -- cycle;
\node[${TINY}] at (-1.35,0) {IN};` + '\n' + PORTS(
      ['port-in-conn', 5.75, 0],
      ['port-in-back', -5.75, 0],
    ),
  }),
  builtin({
    id: 'port-out',
    name: '输出端口',
    category: 'basic',
    glyph: 'OUT',
    description: '右尖五边形输出标签，中心在原点。连接点：port-out-conn (-5.75,0) 左平边 / port-out-tip (5.75,0) 右尖。',
    tikz: String.raw`\draw[${BODY}] (-5.75,3.5) -- (2.25,3.5) -- (5.75,0) -- (2.25,-3.5) -- (-5.75,-3.5) -- cycle;
\node[${TINY}] at (-1.35,0) {OUT};` + '\n' + PORTS(
      ['port-out-conn', -5.75, 0],
      ['port-out-tip', 5.75, 0],
    ),
  }),
  builtin({
    id: 'tap',
    name: '抽头点（带引线）',
    category: 'basic',
    glyph: '●',
    description: '实心连接点加向下 4 单位引线。连接点：tap-join (0,0) 圆点 / tap-out (0,-4) 引线末端。',
    tikz: String.raw`\fill[black] (0,0) circle (0.8);
\draw[${WIRE}] (0,0) -- (0,-4);` + '\n' + PORTS(
      ['tap-join', 0, 0],
      ['tap-out', 0, -4],
    ),
  }),
  builtin({
    id: 'junction',
    name: '连接点 / 结点',
    category: 'basic',
    glyph: '●',
    description: '单个实心连接点（直径 1.6 单位），用于导线交汇处。连接点：junction-center (0,0)。',
    tikz: String.raw`\fill[black] (0,0) circle (0.8);` + '\n' + PORTS(
      ['junction-center', 0, 0],
    ),
  }),
  builtin({
    id: 'anchor-point',
    name: '连接点（可见锚点）',
    category: 'basic',
    glyph: '⊙',
    description: '可见小圆点 + 命名锚点 anchor-point (0,0)：给自定义图形或导线交汇处添加连接点；把整组拖到端口处，再用 Line/Arrow 工具靠近吸附即可连线，移动时连线跟随。',
    tikz: String.raw`\fill[black] (0,0) circle (0.6);` + '\n' + PORTS(
      ['anchor-point', 0, 0],
    ),
  }),

  /* ── 逻辑门（ANSI 符号，本体约 11×11 mm）──────────────────────────── */
  builtin({
    id: 'and',
    name: 'AND 与门',
    category: 'gates',
    glyph: '&',
    description: '两输入与门。连接点：and-in1 (-5.5,2.5) / and-in2 (-5.5,-2.5) / and-out (5,0)。',
    tikz: String.raw`\draw[${BODY}] (-5.5,-5.5) -- (-5.5,5.5) -- (-0.5,5.5) arc(90:-90:5.5) -- (-5.5,-5.5) -- cycle;` + '\n' + PORTS(
      ['and-in1', -5.5, 2.5],
      ['and-in2', -5.5, -2.5],
      ['and-out', 5, 0],
    ),
  }),
  builtin({
    id: 'or',
    name: 'OR 或门',
    category: 'gates',
    glyph: '≥1',
    description: '两输入或门。连接点：or-in1 (-4.2,2.5) / or-in2 (-4.2,-2.5) / or-out (5.2,0)。',
    tikz: String.raw`\draw[${BODY}] (-5.5,5.5) .. controls (-3.3,3.5) and (-3.3,-3.5) .. (-5.5,-5.5) .. controls (-2.0,-4.8) and (3.6,-2.8) .. (5.2,0) .. controls (3.6,2.8) and (-2.0,4.8) .. (-5.5,5.5) -- cycle;` + '\n' + PORTS(
      ['or-in1', -4.2, 2.5],
      ['or-in2', -4.2, -2.5],
      ['or-out', 5.2, 0],
    ),
  }),
  builtin({
    id: 'xor',
    name: 'XOR 异或门',
    category: 'gates',
    glyph: '=1',
    description: '两输入异或门（OR 本体 + 左侧附加弧线）。连接点：xor-in1 (-5.4,2.5) / xor-in2 (-5.4,-2.5) / xor-out (5.2,0)。',
    tikz: String.raw`\draw[${INK}] (-6.8,5.5) .. controls (-4.6,3.5) and (-4.6,-3.5) .. (-6.8,-5.5);
\draw[${BODY}] (-5.5,5.5) .. controls (-3.3,3.5) and (-3.3,-3.5) .. (-5.5,-5.5) .. controls (-2.0,-4.8) and (3.6,-2.8) .. (5.2,0) .. controls (3.6,2.8) and (-2.0,4.8) .. (-5.5,5.5) -- cycle;` + '\n' + PORTS(
      ['xor-in1', -5.4, 2.5],
      ['xor-in2', -5.4, -2.5],
      ['xor-out', 5.2, 0],
    ),
  }),
  builtin({
    id: 'inv',
    name: 'INV 反相器',
    category: 'gates',
    glyph: '1',
    description: '反相器（三角形 + 输出反相圈）。连接点：inv-in (-5.5,0) / inv-out (6.6,0)。',
    tikz: String.raw`\draw[${BODY}] (-5.5,-5.5) -- (-5.5,5.5) -- (4.5,0) -- cycle;
\draw[${BODY}] (5.55,0) circle (1.05);` + '\n' + PORTS(
      ['inv-in', -5.5, 0],
      ['inv-out', 6.6, 0],
    ),
  }),
  builtin({
    id: 'nand',
    name: 'NAND 与非门',
    category: 'gates',
    glyph: '&̄',
    description: '两输入与非门（AND + 输出反相圈）。连接点：nand-in1 (-5.5,2.5) / nand-in2 (-5.5,-2.5) / nand-out (7.1,0)。',
    tikz: String.raw`\draw[${BODY}] (-5.5,-5.5) -- (-5.5,5.5) -- (-0.5,5.5) arc(90:-90:5.5) -- (-5.5,-5.5) -- cycle;
\draw[${BODY}] (6.05,0) circle (1.05);` + '\n' + PORTS(
      ['nand-in1', -5.5, 2.5],
      ['nand-in2', -5.5, -2.5],
      ['nand-out', 7.1, 0],
    ),
  }),
  builtin({
    id: 'nor',
    name: 'NOR 或非门',
    category: 'gates',
    glyph: '≥1̄',
    description: '两输入或非门（OR + 输出反相圈）。连接点：nor-in1 (-4.2,2.5) / nor-in2 (-4.2,-2.5) / nor-out (7.3,0)。',
    tikz: String.raw`\draw[${BODY}] (-5.5,5.5) .. controls (-3.3,3.5) and (-3.3,-3.5) .. (-5.5,-5.5) .. controls (-2.0,-4.8) and (3.6,-2.8) .. (5.2,0) .. controls (3.6,2.8) and (-2.0,4.8) .. (-5.5,5.5) -- cycle;
\draw[${BODY}] (6.25,0) circle (1.05);` + '\n' + PORTS(
      ['nor-in1', -4.2, 2.5],
      ['nor-in2', -4.2, -2.5],
      ['nor-out', 7.3, 0],
    ),
  }),
  builtin({
    id: 'xnor',
    name: 'XNOR 同或门',
    category: 'gates',
    glyph: '=1̄',
    description: '两输入同或门（XOR + 输出反相圈）。连接点：xnor-in1 (-5.4,2.5) / xnor-in2 (-5.4,-2.5) / xnor-out (7.3,0)。',
    tikz: String.raw`\draw[${INK}] (-6.8,5.5) .. controls (-4.6,3.5) and (-4.6,-3.5) .. (-6.8,-5.5);
\draw[${BODY}] (-5.5,5.5) .. controls (-3.3,3.5) and (-3.3,-3.5) .. (-5.5,-5.5) .. controls (-2.0,-4.8) and (3.6,-2.8) .. (5.2,0) .. controls (3.6,2.8) and (-2.0,4.8) .. (-5.5,5.5) -- cycle;
\draw[${BODY}] (6.25,0) circle (1.05);` + '\n' + PORTS(
      ['xnor-in1', -5.4, 2.5],
      ['xnor-in2', -5.4, -2.5],
      ['xnor-out', 7.3, 0],
    ),
  }),

  /* ── MUX 多路选择器 ───────────────────────────────────────────────── */
  builtin({
    id: 'mux2',
    name: 'MUX 2:1（二选一）',
    category: 'mux',
    glyph: 'MUX',
    description: '二选一多路选择器（梯形，传统 \\lmux 样式）：输入 0/1 在左，选择端 s 在底，输出在右。连接点：mux2-in0 (-6,2.75) / mux2-in1 (-6,-2.75) / mux2-sel (0,-5.5) / mux2-out (5,0)。',
    tikz: String.raw`\draw[${BODY}] (-6,5.5) -- (-6,-5.5) -- (5,-3) -- (5,3) -- cycle;
\node[${LABEL}, anchor=east] at (-6.8,2.75) {0};
\node[${LABEL}, anchor=east] at (-6.8,-2.75) {1};
\node[${LABEL}, anchor=north] at (0,-5.9) {s};` + '\n' + PORTS(
      ['mux2-in0', -6, 2.75],
      ['mux2-in1', -6, -2.75],
      ['mux2-sel', 0, -5.5],
      ['mux2-out', 5, 0],
    ),
  }),
  builtin({
    id: 'mux2-compact',
    name: 'MUX 2:1 紧凑型',
    category: 'mux',
    glyph: 'MUX',
    description: '紧凑二选一选择器（8×8 mm 梯形，带 0/1/s 小标注）：适合密集数据通路。连接点：mux2-compact-in0 (-4,2.2) / mux2-compact-in1 (-4,-2.2) / mux2-compact-sel (0,-4) / mux2-compact-out (3.5,0)。',
    tikz: String.raw`\draw[${BODY}] (-4,4) -- (-4,-4) -- (3.5,-2.2) -- (3.5,2.2) -- cycle;
\node[${LABEL}, anchor=east] at (-4.6,2.2) {0};
\node[${LABEL}, anchor=east] at (-4.6,-2.2) {1};
\node[${LABEL}, anchor=north] at (0,-4.0) {s};` + '\n' + PORTS(
      ['mux2-compact-in0', -4, 2.2],
      ['mux2-compact-in1', -4, -2.2],
      ['mux2-compact-sel', 0, -4.0],
      ['mux2-compact-out', 3.5, 0],
    ),
  }),
  builtin({
    id: 'mux4',
    name: 'MUX 4:1（四选一）',
    category: 'mux',
    glyph: 'MUX',
    description: '四选一多路选择器（梯形）：输入 0–3 在左，选择端 s1 s0 在底，输出在右。连接点：mux4-in0 (-7,8.25) / mux4-in1 (-7,2.75) / mux4-in2 (-7,-2.75) / mux4-in3 (-7,-8.25) / mux4-sel1 (-1.5,-9.6) / mux4-sel0 (1.5,-9.6) / mux4-out (6,0)。',
    tikz: String.raw`\draw[${BODY}] (-7,11) -- (-7,-11) -- (6,-6) -- (6,6) -- cycle;
\node[${LABEL}, anchor=east] at (-7.8,8.25) {0};
\node[${LABEL}, anchor=east] at (-7.8,2.75) {1};
\node[${LABEL}, anchor=east] at (-7.8,-2.75) {2};
\node[${LABEL}, anchor=east] at (-7.8,-8.25) {3};
\node[${LABEL}, anchor=north] at (0,-9.2) {s1\,s0};` + '\n' + PORTS(
      ['mux4-in0', -7, 8.25],
      ['mux4-in1', -7, 2.75],
      ['mux4-in2', -7, -2.75],
      ['mux4-in3', -7, -8.25],
      ['mux4-sel1', -1.5, -9.6],
      ['mux4-sel0', 1.5, -9.6],
      ['mux4-out', 6, 0],
    ),
  }),

  /* ── 时序单元 ─────────────────────────────────────────────────────── */
  builtin({
    id: 'dff',
    name: 'DFF（D 触发器）',
    category: 'sequential',
    glyph: 'DFF',
    description: 'D 触发器符号：D/CLK 在左，Q/Q̄ 在右，SET/CLR 在上下。连接点：dff-d (-13,5.5) / dff-clk (-13,-1) / dff-set (0,16) / dff-clr (0,-16) / dff-q (13,3.4) / dff-qn (13,-3.4)。',
    tikz: String.raw`\draw[${BODY}] (-8,-11) rectangle (8,11);
\draw[${WIRE}] (-13,5.5) -- (-8,5.5);
\draw[${WIRE}] (-13,-1) -- (-8,-1);
\draw[${WIRE}] (-8,1.4) -- (-6.2,-1) -- (-8,-3.4);
\draw[${WIRE}] (0,11) -- (0,16);
\draw[${WIRE}] (0,-11) -- (0,-16);
\draw[${WIRE}] (8,3.4) -- (13,3.4);
\draw[${WIRE}] (8,-3.4) -- (13,-3.4);
\node[${LABEL}, anchor=west] at (-7.0,5.5) {D};
\node[${LABEL}, anchor=north] at (0.4,9.9) {SET};
\node[${LABEL}, anchor=south] at (0.4,-9.9) {CLR};
\node[${LABEL}, anchor=east] at (6.9,3.4) {Q};
\node[${LABEL}, anchor=east] at (6.9,-3.4) {$\overline{Q}$};
\node[${LABEL}, anchor=east] at (-13.5,-1) {CLK};` + '\n' + PORTS(
      ['dff-d', -13, 5.5],
      ['dff-clk', -13, -1],
      ['dff-set', 0, 16],
      ['dff-clr', 0, -16],
      ['dff-q', 13, 3.4],
      ['dff-qn', 13, -3.4],
    ),
  }),
  builtin({
    id: 'dff-en',
    name: 'DFF + EN（带使能触发器）',
    category: 'sequential',
    glyph: 'DFF-EN',
    description: '带使能的 D 触发器：D/CLK/EN 在左，Q/Q̄ 在右，SET/CLR 在上下。连接点：dff-en-d (-13,5.5) / dff-en-clk (-13,-1) / dff-en-en (-13,-6.5) / dff-en-set (0,16) / dff-en-clr (0,-16) / dff-en-q (13,3.4) / dff-en-qn (13,-3.4)。',
    tikz: String.raw`\draw[${BODY}] (-8,-11) rectangle (8,11);
\draw[${WIRE}] (-13,5.5) -- (-8,5.5);
\draw[${WIRE}] (-13,-1) -- (-8,-1);
\draw[${WIRE}] (-8,1.4) -- (-6.2,-1) -- (-8,-3.4);
\draw[${WIRE}] (-13,-6.5) -- (-8,-6.5);
\draw[${WIRE}] (0,11) -- (0,16);
\draw[${WIRE}] (0,-11) -- (0,-16);
\draw[${WIRE}] (8,3.4) -- (13,3.4);
\draw[${WIRE}] (8,-3.4) -- (13,-3.4);
\node[${LABEL}, anchor=west] at (-7.0,5.5) {D};
\node[${LABEL}, anchor=north] at (0.4,9.9) {SET};
\node[${LABEL}, anchor=south] at (0.4,-9.9) {CLR};
\node[${LABEL}, anchor=east] at (6.9,3.4) {Q};
\node[${LABEL}, anchor=east] at (6.9,-3.4) {$\overline{Q}$};
\node[${LABEL}, anchor=east] at (-13.5,-1) {CLK};
\node[${LABEL}, anchor=east] at (-13.5,-6.5) {EN};` + '\n' + PORTS(
      ['dff-en-d', -13, 5.5],
      ['dff-en-clk', -13, -1],
      ['dff-en-en', -13, -6.5],
      ['dff-en-set', 0, 16],
      ['dff-en-clr', 0, -16],
      ['dff-en-q', 13, 3.4],
      ['dff-en-qn', 13, -3.4],
    ),
  }),
  builtin({
    id: 'd-latch',
    name: 'D 锁存器（EN）',
    category: 'sequential',
    glyph: 'LAT',
    description: 'D 锁存器：D/EN 在左，Q/Q̄ 在右，无 SET/CLR；框 16×18 mm。连接点：d-latch-d (-13,5.5) / d-latch-en (-13,-1) / d-latch-q (13,3.4) / d-latch-qn (13,-3.4)。',
    tikz: String.raw`\draw[${BODY}] (-8,-9) rectangle (8,9);
\draw[${WIRE}] (-13,5.5) -- (-8,5.5);
\draw[${WIRE}] (-13,-1) -- (-8,-1);
\draw[${WIRE}] (8,3.4) -- (13,3.4);
\draw[${WIRE}] (8,-3.4) -- (13,-3.4);
\node[${LABEL}, anchor=west] at (-7.0,5.5) {D};
\node[${LABEL}, anchor=east] at (6.9,3.4) {Q};
\node[${LABEL}, anchor=east] at (6.9,-3.4) {$\overline{Q}$};
\node[${LABEL}, anchor=east] at (-13.5,-1) {EN};` + '\n' + PORTS(
      ['d-latch-d', -13, 5.5],
      ['d-latch-en', -13, -1],
      ['d-latch-q', 13, 3.4],
      ['d-latch-qn', 13, -3.4],
    ),
  }),

  /* ── 数据通路 / 运算与缓冲 ────────────────────────────────────────── */
  builtin({
    id: 'adder',
    name: '加法器 / 异或（○ 内 +）',
    category: 'datapath',
    glyph: '⊕',
    description: '圆环内加号（GF(2) 加法器/异或节点，传统 \\ldfgadd 样式）：直径 10 mm。连接点：adder-in1 (-4.33,2.5) / adder-in2 (-4.33,-2.5) / adder-out (5,0)。',
    tikz: String.raw`\draw[${BODY}] (0,0) circle (5);
\draw[${INK}] (-5,0) -- (5,0);
\draw[${INK}] (0,-5) -- (0,5);` + '\n' + PORTS(
      ['adder-in1', -4.33, 2.5],
      ['adder-in2', -4.33, -2.5],
      ['adder-out', 5, 0],
    ),
  }),
  builtin({
    id: 'multiplier',
    name: '乘法器 / 常数乘（○ 内 ×）',
    category: 'datapath',
    glyph: '⊗',
    description: '圆环内叉号（常数乘法/数据流乘节点，传统 \\ldfgmul 样式）：直径 10 mm。连接点：multiplier-in1 (-4.33,2.5) / multiplier-in2 (-4.33,-2.5) / multiplier-out (5,0)。',
    tikz: String.raw`\draw[${BODY}] (0,0) circle (5);
\draw[${INK}] (-3.54,-3.54) -- (3.54,3.54);
\draw[${INK}] (-3.54,3.54) -- (3.54,-3.54);` + '\n' + PORTS(
      ['multiplier-in1', -4.33, 2.5],
      ['multiplier-in2', -4.33, -2.5],
      ['multiplier-out', 5, 0],
    ),
  }),
  builtin({
    id: 'buf',
    name: 'BUF 缓冲器',
    category: 'datapath',
    glyph: '▷',
    description: '同相缓冲器（三角形）。连接点：buf-in (-5.5,0) / buf-out (4.5,0)。',
    tikz: String.raw`\draw[${BODY}] (-5.5,-5.5) -- (-5.5,5.5) -- (4.5,0) -- cycle;` + '\n' + PORTS(
      ['buf-in', -5.5, 0],
      ['buf-out', 4.5, 0],
    ),
  }),
  builtin({
    id: 'tri',
    name: '三态缓冲器（TRI）',
    category: 'datapath',
    glyph: 'TRI',
    description: '高有效使能的三态缓冲器。连接点：tri-in (-5.5,0) / tri-out (4.5,0) / tri-en (-1.8,-8.5)。',
    tikz: String.raw`\draw[${BODY}] (-5.5,-5.5) -- (-5.5,5.5) -- (4.5,0) -- cycle;
\draw[${WIRE}] (-1.8,-3.5) -- (-1.8,-8.5);` + '\n' + PORTS(
      ['tri-in', -5.5, 0],
      ['tri-out', 4.5, 0],
      ['tri-en', -1.8, -8.5],
    ),
  }),
  builtin({
    id: 'tg',
    name: '传输门（TG）',
    category: 'datapath',
    glyph: 'TG',
    description: 'CMOS 传输门：方框 14×10 mm，左右数据端，上方 C̄、下方 C 控制脚。连接点：tg-in (-7,0) / tg-out (7,0) / tg-cb (0,8.5) / tg-c (0,-8.5)。',
    tikz: String.raw`\draw[${BODY}] (-7,-5) rectangle (7,5);
\draw[${WIRE}] (-4.6,0) -- (-1.2,0);
\draw[${WIRE}] (1.2,0) -- (4.6,0);
\draw[${WIRE}] (-1.2,0) -- (1.5,2.4);
\draw[${WIRE}] (0,5) -- (0,8.5);
\draw[${WIRE}] (0,-5) -- (0,-8.5);
\node[${LABEL}, anchor=west] at (0.7,6.4) {$\bar{C}$};
\node[${LABEL}, anchor=west] at (0.7,-6.4) {$C$};` + '\n' + PORTS(
      ['tg-in', -7, 0],
      ['tg-out', 7, 0],
      ['tg-cb', 0, 8.5],
      ['tg-c', 0, -8.5],
    ),
  }),
])

/** Look up one built-in stencil by id. @param {string} id - stencil id. */
export function findBuiltinStencil(id) {
  return BUILTIN_STENCILS.find(entry => entry.id === id) ?? null
}

/* ------------------------------------------------------------------------- */
/* JSON5 subset parser                                                        */
/* ------------------------------------------------------------------------- */

/**
 * Parse the JSON5 subset the user catalog uses: comments (`//`, `/* *\/`),
 * trailing commas, single-quoted strings, unquoted object keys, and numbers.
 * This is deliberately self-contained (no dependency) and strict enough to
 * report the offending offset on malformed input.
 * @param {string} text - file contents.
 * @returns {unknown} parsed value.
 */
export function parseJson5(text) {
  const source = String(text)
  let index = 0

  /** Throw a positioned parse error. @param {string} message - why. */
  const fail = message => {
    throw new Error(`${message} (offset ${index})`)
  }

  /** Skip whitespace and comments. */
  const skip = () => {
    for (;;) {
      const ch = source[index]
      if (ch === undefined) return
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v' || ch === '\uFEFF') {
        index += 1
        continue
      }
      if (ch === '/' && source[index + 1] === '/') {
        index += 2
        while (index < source.length && source[index] !== '\n' && source[index] !== '\r') index += 1
        continue
      }
      if (ch === '/' && source[index + 1] === '*') {
        const end = source.indexOf('*/', index + 2)
        if (end < 0) fail('unterminated block comment')
        index = end + 2
        continue
      }
      return
    }
  }

  /** Parse one string literal. @returns {string} value. */
  const parseString = () => {
    const quote = source[index]
    index += 1
    let out = ''
    for (;;) {
      const ch = source[index]
      if (ch === undefined || ch === '\n' || ch === '\r') fail('unterminated string')
      if (ch === quote) {
        index += 1
        return out
      }
      if (ch !== '\\') {
        out += ch
        index += 1
        continue
      }
      index += 1
      const esc = source[index]
      index += 1
      if (esc === undefined) fail('unterminated escape')
      switch (esc) {
        case 'n': out += '\n'; break
        case 'r': out += '\r'; break
        case 't': out += '\t'; break
        case 'b': out += '\b'; break
        case 'f': out += '\f'; break
        case 'v': out += '\v'; break
        case '0': out += '\0'; break
        case 'x': {
          const hex = source.slice(index, index + 2)
          if (!/^[0-9a-fA-F]{2}$/.test(hex)) fail('bad \\x escape')
          out += String.fromCharCode(parseInt(hex, 16))
          index += 2
          break
        }
        case 'u': {
          const hex = source.slice(index, index + 4)
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('bad \\u escape')
          out += String.fromCharCode(parseInt(hex, 16))
          index += 4
          break
        }
        case '\n': break
        case '\r':
          if (source[index] === '\n') index += 1
          break
        default: out += esc
      }
    }
  }

  /** Parse a number literal. @returns {number} value. */
  const parseNumber = () => {
    const rest = source.slice(index)
    const match = /^[+-]?(?:0[xX][0-9a-fA-F]+|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/.exec(rest)
    if (match === null) fail('bad number')
    index += match[0].length
    return Number(match[0])
  }

  /** Parse one value. @returns {unknown} value. */
  const parseValue = () => {
    skip()
    const ch = source[index]
    if (ch === undefined) fail('unexpected end of input')
    if (ch === '{') return parseObject()
    if (ch === '[') return parseArray()
    if (ch === '"' || ch === "'") return parseString()
    if (ch === '-' || ch === '+' || ch === '.' || (ch >= '0' && ch <= '9')) return parseNumber()
    const word = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(index))
    if (word === null) fail('unexpected character')
    index += word[0].length
    if (word[0] === 'true') return true
    if (word[0] === 'false') return false
    if (word[0] === 'null') return null
    if (word[0] === 'Infinity') return Infinity
    if (word[0] === 'NaN') return NaN
    return fail(`unexpected identifier ${word[0]}`)
  }

  /** Parse an object literal. @returns {Record<string, unknown>} value. */
  const parseObject = () => {
    const out = {}
    index += 1
    for (;;) {
      skip()
      if (source[index] === '}') {
        index += 1
        return out
      }
      let key
      if (source[index] === '"' || source[index] === "'") {
        key = parseString()
      } else {
        const word = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(source.slice(index))
        if (word === null) fail('expected an object key')
        key = word[0]
        index += key.length
      }
      skip()
      if (source[index] !== ':') fail('expected ":" after object key')
      index += 1
      out[key] = parseValue()
      skip()
      if (source[index] === ',') {
        index += 1
        continue
      }
      if (source[index] === '}') {
        index += 1
        return out
      }
      fail('expected "," or "}" in object')
    }
  }

  /** Parse an array literal. @returns {unknown[]} value. */
  const parseArray = () => {
    const out = []
    index += 1
    for (;;) {
      skip()
      if (source[index] === ']') {
        index += 1
        return out
      }
      out.push(parseValue())
      skip()
      if (source[index] === ',') {
        index += 1
        continue
      }
      if (source[index] === ']') {
        index += 1
        return out
      }
      fail('expected "," or "]" in array')
    }
  }

  const value = parseValue()
  skip()
  if (index < source.length) fail('unexpected trailing content')
  return value
}

/* ------------------------------------------------------------------------- */
/* User catalog model                                                         */
/* ------------------------------------------------------------------------- */

/** Default category label for an unknown category id. */
function categoryLabelFor(id) {
  const builtin = BUILTIN_CATEGORIES.find(category => category.id === id)
  if (builtin) return builtin.label
  if (id === CUSTOM_CATEGORY_ID) return '自定义图元'
  return id
}

/**
 * Normalize one user stencil body: accept either raw TikZ statements or a
 * whole `tikzpicture` (or even a standalone document) and keep only the
 * statements.  Editor artifacts (`\icpaperbackground` and the trailing
 * sentinel) are stripped so a body copied from the editor inserts cleanly.
 * @param {unknown} raw - candidate TikZ text.
 * @returns {{ok: true, tikz: string} | {ok: false, message: string}} outcome.
 */
export function sanitizeStencilTikz(raw) {
  if (typeof raw !== 'string') return { ok: false, message: 'TikZ 代码必须是文本' }
  let text = raw.replace(/\r\n?/g, '\n').replace(/\0/g, '').trim()
  if (text === '') return { ok: false, message: 'TikZ 代码不能为空' }
  if (Buffer.byteLength(text, 'utf8') > MAX_STENCIL_TIKZ_BYTES) {
    return { ok: false, message: `TikZ 代码过长（上限 ${Math.round(MAX_STENCIL_TIKZ_BYTES / 1024)} KB）` }
  }
  // A whole figure/document pasted by the user: keep the first tikzpicture body.
  const beginAt = text.indexOf('\\begin{tikzpicture}')
  if (beginAt >= 0) {
    const openEnd = beginAt + '\\begin{tikzpicture}'.length
    const endAt = text.indexOf('\\end{tikzpicture}', openEnd)
    if (endAt < 0) return { ok: false, message: '找到 \\begin{tikzpicture} 但没有对应的 \\end{tikzpicture}' }
    let bodyStart = openEnd
    // Optional options `[..]` may sit between `\begin{tikzpicture}` and the body;
    // they are figure-level settings, not statements, so they are dropped.
    while (bodyStart < endAt && (text[bodyStart] === ' ' || text[bodyStart] === '\t')) bodyStart += 1
    if (text[bodyStart] === '[') {
      let depth = 0
      let at = bodyStart
      for (; at < endAt; at += 1) {
        if (text[at] === '[' && text[at - 1] !== '\\') depth += 1
        else if (text[at] === ']' && text[at - 1] !== '\\') {
          depth -= 1
          if (depth === 0) {
            bodyStart = at + 1
            break
          }
        }
      }
    }
    text = text.slice(bodyStart, endAt)
  } else if (text.includes('\\documentclass') || text.includes('\\begin{document}') || text.includes('\\end{tikzpicture}')) {
    return { ok: false, message: '请提供 TikZ 语句，或一个完整的 tikzpicture 环境（不要只贴导言区）' }
  }
  // Editor-only artifacts that must not be stored in a reusable stencil.
  text = text
    .replace(/^[ \t]*%[ \t]*==[ \t]*tikz-editor: end sentinel[^\n]*\n?/gm, '')
    .replace(/^[ \t]*\\icpaperbackground(?:\[[^\]]*\])?[ \t]*\n?/gm, '')
    .replace(/^[ \t]*\\path;[ \t]*\n?/gm, '')
    .trim()
  if (text === '') return { ok: false, message: '去掉导言/哨兵后没有可用的 TikZ 语句' }
  if (text.includes('\\begin{tikzpicture}') || text.includes('\\end{tikzpicture}')) {
    return { ok: false, message: '自定义图元只能包含图内语句，不能嵌套 tikzpicture 环境' }
  }
  if (text.includes('\\documentclass') || text.includes('\\begin{document}') || text.includes('\\end{document}')) {
    return { ok: false, message: '自定义图元不能包含文档级命令（\\documentclass / document 环境）' }
  }
  return { ok: true, tikz: text }
}

/** Validate and normalize one user stencil entry. */
function normalizeUserEntry(raw, index, warnings) {
  const at = `stencils[${index}]`
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push(`${at} 不是对象，已忽略`)
    return null
  }
  const name = typeof raw.name === 'string' ? raw.name.trim() : ''
  if (name === '') {
    warnings.push(`${at} 缺少 name，已忽略`)
    return null
  }
  if (name.length > MAX_NAME_LENGTH) {
    warnings.push(`${at} 的 name 超过 ${MAX_NAME_LENGTH} 字符，已忽略`)
    return null
  }
  const sanitized = sanitizeStencilTikz(raw.tikz)
  if (!sanitized.ok) {
    warnings.push(`${at}（${name}）的 tikz 无效：${sanitized.message}`)
    return null
  }
  const rawId = typeof raw.id === 'string' ? raw.id.trim().toLowerCase() : ''
  const id = /^[a-z0-9][a-z0-9_-]{0,47}$/.test(rawId) ? rawId : ''
  const category = typeof raw.category === 'string' && raw.category.trim() !== ''
    ? raw.category.trim().slice(0, 40)
    : CUSTOM_CATEGORY_ID
  if (category === CUSTOM_CATEGORY_ID && raw.category !== undefined && typeof raw.category === 'string' && raw.category.trim() === '') {
    warnings.push(`${at}（${name}）的 category 为空，已归入“自定义图元”`)
  }
  const anchor = { x: 0, y: 0 }
  if (raw.anchor !== undefined) {
    if (raw.anchor !== null && typeof raw.anchor === 'object' && !Array.isArray(raw.anchor)
      && Number.isFinite(Number(raw.anchor.x)) && Number.isFinite(Number(raw.anchor.y))) {
      anchor.x = Number(raw.anchor.x)
      anchor.y = Number(raw.anchor.y)
    } else if (Array.isArray(raw.anchor) && raw.anchor.length === 2
      && Number.isFinite(Number(raw.anchor[0])) && Number.isFinite(Number(raw.anchor[1]))) {
      anchor.x = Number(raw.anchor[0])
      anchor.y = Number(raw.anchor[1])
    } else {
      warnings.push(`${at}（${name}）的 anchor 不是 {x,y}，已使用原点`)
    }
  }
  return {
    id,
    name,
    category,
    description: typeof raw.description === 'string' ? raw.description.trim().slice(0, MAX_DESCRIPTION_LENGTH) : '',
    glyph: typeof raw.glyph === 'string' && raw.glyph.trim() !== '' ? raw.glyph.trim().slice(0, 6) : '',
    anchor,
    tikz: sanitized.tikz,
    source: 'user',
    builtin: false,
    removable: true,
  }
}

/**
 * Parse the workspace user catalog.
 * @param {string} text - JSON5 file contents.
 * @returns {{entries: Array<object>, categoryLabels: Record<string, string>, warnings: string[]}} result.
 * @throws {Error} when the JSON5 itself is malformed.
 */
export function parseUserCatalog(text) {
  const value = parseJson5(text)
  const warnings = []
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('图元库文件顶层必须是对象：{ "stencils": [...] }')
  }
  const rawEntries = value.stencils
  if (rawEntries !== undefined && !Array.isArray(rawEntries)) {
    throw new Error('图元库文件的 stencils 必须是数组')
  }
  const categoryLabels = {}
  if (value.categories !== undefined) {
    if (value.categories !== null && typeof value.categories === 'object' && !Array.isArray(value.categories)) {
      for (const [key, label] of Object.entries(value.categories)) {
        if (typeof label === 'string' && label.trim() !== '') categoryLabels[key] = label.trim().slice(0, 40)
      }
    } else {
      warnings.push('categories 必须是 { 分类id: 显示名 } 对象，已忽略')
    }
  }
  const entries = []
  const seen = new Set(BUILTIN_STENCILS.map(entry => entry.id))
  for (let index = 0; index < (rawEntries ?? []).length; index += 1) {
    const entry = normalizeUserEntry(rawEntries[index], index, warnings)
    if (entry === null) continue
    if (entry.id === '') {
      entry.id = nextUserId(seen)
    } else if (seen.has(entry.id)) {
      warnings.push(`stencils[${index}] 的 id "${entry.id}" 与已有图元重复，已改用 "${nextUserId(seen)}"`)
      entry.id = nextUserId(seen)
    }
    seen.add(entry.id)
    entries.push(entry)
  }
  return { entries, categoryLabels, warnings }
}

/** Pick the next free `user-N` id. @param {Set<string>} taken - ids in use. */
function nextUserId(taken) {
  let n = 1
  while (taken.has(`user-${n}`)) n += 1
  return `user-${n}`
}

/**
 * Build the merged catalog the API returns and the palette renders.
 * @param {{entries: Array<object>, categoryLabels: Record<string, string>, warnings: string[]}} user - parsed user catalog.
 * @returns {{categories: Array<object>, stencils: Array<object>, warnings: string[]}} merged view.
 */
export function mergeCatalog(user) {
  const stencils = [...BUILTIN_STENCILS.map(entry => ({ ...entry, anchor: { ...entry.anchor } }))]
  for (const entry of user.entries) {
    // A user entry may deliberately override a built-in id? No: ids are unique
    // across the catalog (parseUserCatalog already renames collisions).
    stencils.push({ ...entry, anchor: { ...entry.anchor } })
  }
  const categories = BUILTIN_CATEGORIES.map(category => ({ ...category, builtin: true }))
  const known = new Set(categories.map(category => category.id))
  for (const entry of user.entries) {
    if (known.has(entry.category)) continue
    known.add(entry.category)
    const label = user.categoryLabels[entry.category]
      ?? (entry.category === CUSTOM_CATEGORY_ID ? '自定义图元' : entry.category)
    categories.push({ id: entry.category, label, glyph: '★', builtin: false })
  }
  for (const [id, label] of Object.entries(user.categoryLabels)) {
    if (known.has(id)) continue
    known.add(id)
    categories.push({ id, label, glyph: '★', builtin: false })
  }
  return { categories, stencils, warnings: [...user.warnings] }
}

/**
 * Serialize the user catalog back to a commented, human-editable JSON5 file.
 * Order is preserved: existing entries keep their position, new entries append.
 * @param {Array<object>} entries - user entries (source 'user').
 * @param {Record<string, string>} [categoryLabels] - extra category display names.
 * @returns {string} file text.
 */
export function serializeUserCatalog(entries, categoryLabels = {}) {
  const stencils = entries.map(entry => {
    const out = {
      id: entry.id,
      name: entry.name,
      category: entry.category,
      description: entry.description || '',
      tikz: entry.tikz,
    }
    if (entry.glyph) out.glyph = entry.glyph
    if (entry.anchor && (entry.anchor.x !== 0 || entry.anchor.y !== 0)) out.anchor = { x: entry.anchor.x, y: entry.anchor.y }
    return out
  })
  const body = { categories: { ...categoryLabels }, stencils }
  const header = [
    '// TikZ 图元库 — 用户自定义图元（编辑器侧栏“添加自定义图元”会写回此文件）。',
    '// 这是 JSON5：支持 // 注释、尾逗号、单引号字符串、不带引号的键名；可手工编辑。',
    '// 每条图元：{ id?, name, category?, description?, glyph?, anchor?: {x,y}, tikz }',
    '//   tikz 为图内的显式 TikZ 语句（\\draw / \\node / \\fill 等，可含多条语句），不要写导言区；',
    '//   也可以贴完整 tikzpicture，保存时会自动只取其中的语句（并去掉编辑器哨兵/\\icpaperbackground）。',
    '//   anchor 是图元参考点在画布世界坐标（pt）中的位置，默认 (0,0)：图元以原点为中心绘制时不用填；',
    '//   「从当前选中内容填入」保存时会自动记录选区中心。',
    '//   category 可用内置分类 basic / gates / sequential / datapath，或任意新分类（在 categories 里起中文名）。',
    '',
  ].join('\n')
  return `${header}${JSON.stringify(body, null, 2)}\n`
}

/**
 * Add one user stencil to a parsed catalog (mutates and returns a new entry).
 * @param {{entries: Array<object>, categoryLabels: Record<string, string>, warnings: string[]}} catalog - parsed user catalog.
 * @param {{name: unknown, category?: unknown, description?: unknown, tikz: unknown, id?: unknown, glyph?: unknown, anchor?: unknown}} input - request fields.
 * @returns {{ok: true, entry: object, replaced: boolean} | {ok: false, message: string}} outcome.
 */
export function addUserStencil(catalog, input) {
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (name === '') return { ok: false, message: '请填写图元名称' }
  if (name.length > MAX_NAME_LENGTH) return { ok: false, message: `名称不能超过 ${MAX_NAME_LENGTH} 个字符` }
  const sanitized = sanitizeStencilTikz(input.tikz)
  if (!sanitized.ok) return { ok: false, message: sanitized.message }
  const category = typeof input.category === 'string' && input.category.trim() !== ''
    ? input.category.trim().slice(0, 40)
    : CUSTOM_CATEGORY_ID
  if (category === CUSTOM_CATEGORY_ID) {
    // Built-in category for user entries defaults to the custom bucket.
  }
  const anchor = { x: 0, y: 0 }
  if (input.anchor !== null && typeof input.anchor === 'object' && !Array.isArray(input.anchor)) {
    if (Number.isFinite(Number(input.anchor.x))) anchor.x = Number(input.anchor.x)
    if (Number.isFinite(Number(input.anchor.y))) anchor.y = Number(input.anchor.y)
  }
  const taken = new Set([...BUILTIN_STENCILS.map(entry => entry.id), ...catalog.entries.map(entry => entry.id)])
  const requestedId = typeof input.id === 'string' ? input.id.trim().toLowerCase() : ''
  let id = ''
  let replaced = false
  if (/^[a-z0-9][a-z0-9_-]{0,47}$/.test(requestedId) && !BUILTIN_STENCILS.some(entry => entry.id === requestedId)) {
    id = requestedId
    const existingIndex = catalog.entries.findIndex(entry => entry.id === id)
    replaced = existingIndex >= 0
  } else {
    id = nextUserId(taken)
  }
  const entry = {
    id,
    name,
    category,
    description: typeof input.description === 'string' ? input.description.trim().slice(0, MAX_DESCRIPTION_LENGTH) : '',
    glyph: typeof input.glyph === 'string' && input.glyph.trim() !== '' ? input.glyph.trim().slice(0, 6) : '',
    anchor,
    tikz: sanitized.tikz,
    source: 'user',
    builtin: false,
    removable: true,
  }
  if (replaced) {
    const at = catalog.entries.findIndex(existing => existing.id === id)
    catalog.entries[at] = entry
  } else {
    catalog.entries.push(entry)
  }
  return { ok: true, entry, replaced }
}

/**
 * Remove one user stencil by id.
 * @param {{entries: Array<object>}} catalog - parsed user catalog.
 * @param {unknown} rawId - requested id.
 * @returns {{ok: true, entry: object} | {ok: false, message: string}} outcome.
 */
export function removeUserStencil(catalog, rawId) {
  const id = typeof rawId === 'string' ? rawId.trim().toLowerCase() : ''
  if (id === '') return { ok: false, message: '缺少要删除的图元 id' }
  const at = catalog.entries.findIndex(entry => entry.id === id)
  if (at < 0) return { ok: false, message: `图元库中没有自定义图元 "${id}"` }
  const [entry] = catalog.entries.splice(at, 1)
  return { ok: true, entry }
}

/** Export the label helper for callers that build responses from raw ids. */
export { categoryLabelFor }

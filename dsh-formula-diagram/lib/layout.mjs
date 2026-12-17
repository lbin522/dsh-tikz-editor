/**
 * Formula Diagram — deterministic, dependency-free layered auto-layout.
 *
 * `layoutGraph(graph)` turns the semantic Graph (DESIGN.md §2.2) into a page
 * Layout (DESIGN.md §2.3) that both renderers consume. The pipeline is a small
 * Sugiyama-style layered layout:
 *
 *   1. build node items (one per Graph node + one output-row node per output)
 *      and edge items (one per signal input / output entry);
 *   2. classify DFF Q edges: a Q edge is *feedback* iff its consumer can reach
 *      the DFF through non-Q (combinational / D-input) edges; all other edges
 *      are forward;
 *   3. rank: longest path over forward edges only (input row = layer 0, output
 *      row = last layer). DFFs with a constant D and other source-like nodes
 *      are placed just above their shallowest consumer; long edges get dummy
 *      waypoints in every intermediate layer;
 *   4. order each layer with barycenter sweeps; DFFs that own feedback edges
 *      are pinned to the right end of their layer; input and output rows keep
 *      their requested order;
 *   5. assign x with an L2 isotonic regression (pool-adjacent-violators) over
 *      minimum-separation constraints, linking consecutive waypoints of every
 *      edge by their port anchor offsets;
 *   6. route horizontal runs inside the corridors between layers on separate
 *      slots (interval/graph colouring) so wires never overlap collinearly and
 *      vertical runs at a shared x never overlap either;
 *   7. route feedback Q edges through a per-source lane in the right outer
 *      channel: right of Q, up the lane, left in the corridor above the target,
 *      down into the target's top port (or the left D port of a DFF);
 *   8. emit junction dots (fan-out splits only), constant pins, bounds and the
 *      final page-shifted Layout.
 *
 * Everything is pure and deterministic: no randomness, no clocks, no Node
 * built-ins (runs in the browser). Coordinates are page pixels; nodes use
 * `x, y` = CENTER and `w, h` = full extents (this matches lib/render-tikz.mjs
 * and lib/render-svg.mjs). Ports and wire points are absolute page coordinates.
 *
 * Contract additions (beyond DESIGN.md §2.3; see the README of this module):
 *   - each node has `layer` (0-based);
 *   - `layers`: Array<{index, top, height, items: string[]}> (item ids: node
 *     ids, output node ids or dummy ids), in top-to-bottom order;
 *   - `dummies`: Array<{id, layer, x, y, wireId}> for debug / tests;
 *   - constants entries additionally carry `fontSize`, `labelKind`, `width`,
 *     `height`; `{x, y}` is the CENTER of the label box, `stub` ends at the
 *     target input port (arrowhead there);
 *   - output-row nodes have ids `__out_<k>`, dummy items `__d<wireIndex>_<layer>`.
 *
 * Node geometry (all widths/heights are integers; circles d = 54, blocks min
 * 96×50, composite blocks 70 high, DFF 100×68):
 *   - input / output / const-source: bare label box (`shape: 'none'`), output
 *     or input port on the bottom/top edge of the label;
 *   - mul/add: circle, top ports (2 inputs at cx±16.2, cy-21.6, on the circle;
 *     1 input at cx, cy-27) and a bottom output port at cx, cy+27;
 *   - block: inputs spread on the top edge, outputs spread on the bottom edge;
 *   - dff: D port on the left edge, Q port on the right edge, both at cy-10.
 */
import { controlLabelMarkup, measureLabel } from './text.mjs'

// ---------------------------------------------------------------------------
// Style profiles (v0.2)
// ---------------------------------------------------------------------------

/** DFF control geometry shared by both styles (px unless noted). */
const DFF_GEOMETRY = {
  baseWidth: 100,
  baseHeight: 68,
  extendedWidth: 112,
  extendedHeight: 88,
  basePortDy: -10,
  extendedPortDy: -24,
  clockYBaseFrac: 0.23,
  clockYExtFrac: 0.10,
  triangleHalfFrac: 0.10,
  triangleApexFrac: 0.11,
  clockXBaseFrac: 0.26,
  clockXExtFrac: 0.28,
  clockGap: 6,
  clockEdgePad: 8,
  pinLabelFrac: 0.14,
  widthYFrac: 0.12,
  slashOuter: 13,
  slashInner: 7,
  slashDy: 5,
  enYFrac: 0.34,
  enStub: 14,
  enNameX: 18,
  rstStub: 14,
  rstNameDrop: 20,
  rstTagFrac: 0.9,
}

const SHARED_GEOMETRY = {
  qJog: 12,
  approach: 12,
  // Extra gap-column step for the 2nd/3rd input port on the same left/right
  // side: topmost port enters at edge±12, next at edge±24, next at edge±36, so
  // two wires on one side never share a vertical run.
  sideApproachStep: 12,
  corridorPadTop: 22,
  corridorPadBottom: 26,
  slotPitch: 12,
  minCorridor: 48,
  pageMargin: 24,
  rstCorridorExtra: 16,
}

/**
 * Layout profile for the clean style: byte-for-byte the v0.1 behaviour.
 * `blockLineHeight` is shared with render-svg (line spacing inside blocks).
 */
const CLEAN_PROFILE = {
  name: 'clean',
  hand: false,
  measureFont: 'clean',
  fonts: { port: 22, block: 18, symbol: 20, const: 18 },
  dffFonts: { pin: 15, clock: 11.5, width: 10.5, tag: 10, name: 12 },
  circleDiameter: 54,
  blockMinWidth: 96,
  blockPadX: 18,
  blockLineHeight: 24,
  blockMinHeight: 50,
  blockCompositeHeight: 70,
  blockPortStep: 28,
  blockPortMargin: 32,
  sidePortStep: 24,
  sidePortMargin: 28,
  nodeGap: 46,
  dummyNodeGap: 22,
  dummyGap: 16,
  laneGap: 26,
  lanePitch: 14,
  constStubTop: 18,
  constStubLeft: 20,
  constLabelGap: 6,
  constTopRise: 16,
  ...SHARED_GEOMETRY,
  dff: DFF_GEOMETRY,
}

/**
 * Reference (hand-drawn) profile: Comic Neue Bold metrics via
 * `measureLabel(text, role, size, {font:'hand'})`, larger labels, a larger
 * circle, chunkier blocks and slightly wider gaps. The DFF box geometry is
 * shared with clean (base 100×68, extended 112×88); only its label fonts grow.
 */
const REFERENCE_PROFILE = {
  ...CLEAN_PROFILE,
  name: 'reference',
  hand: true,
  measureFont: 'hand',
  fonts: { port: 28, block: 26, symbol: 24, const: 20 },
  dffFonts: { pin: 16, clock: 12, width: 12, tag: 10.5, name: 13 },
  circleDiameter: 64,
  blockMinWidth: 120,
  blockPadX: 26,
  blockLineHeight: 34,
  blockMinHeight: 62,
  blockCompositeHeight: 92,
  blockPortStep: 34,
  blockPortMargin: 48,
  sidePortStep: 30,
  sidePortMargin: 36,
  nodeGap: 56,
  dummyNodeGap: 26,
  dummyGap: 18,
  laneGap: 30,
  lanePitch: 16,
  constStubTop: 20,
  constStubLeft: 22,
  constLabelGap: 7,
  constTopRise: 18,
}

/** The two layout style profiles (`graph.style` → `layout.style`). */
export const LAYOUT_STYLES = { clean: CLEAN_PROFILE, reference: REFERENCE_PROFILE }

/** Clean-style font sizes (px), kept for backwards compatibility. */
export const LAYOUT_FONTS = { ...CLEAN_PROFILE.fonts }

/** Clean-style geometry constants (px), kept for backwards compatibility. */
export const LAYOUT_GEOMETRY = {
  circleDiameter: CLEAN_PROFILE.circleDiameter,
  circlePortDx: 16.2,
  circlePortDy: 21.6,
  blockMinWidth: CLEAN_PROFILE.blockMinWidth,
  blockPadX: CLEAN_PROFILE.blockPadX,
  blockLineHeight: CLEAN_PROFILE.blockLineHeight,
  blockMinHeight: CLEAN_PROFILE.blockMinHeight,
  blockCompositeHeight: CLEAN_PROFILE.blockCompositeHeight,
  blockPortStep: CLEAN_PROFILE.blockPortStep,
  blockPortMargin: CLEAN_PROFILE.blockPortMargin,
  sidePortStep: CLEAN_PROFILE.sidePortStep,
  sidePortMargin: CLEAN_PROFILE.sidePortMargin,
  dffWidth: DFF_GEOMETRY.baseWidth,
  dffHeight: DFF_GEOMETRY.baseHeight,
  dffPortDy: DFF_GEOMETRY.basePortDy,
  dffExtendedWidth: DFF_GEOMETRY.extendedWidth,
  dffExtendedHeight: DFF_GEOMETRY.extendedHeight,
  dffExtendedPortDy: DFF_GEOMETRY.extendedPortDy,
  qJog: SHARED_GEOMETRY.qJog,
  approach: SHARED_GEOMETRY.approach,
  sideApproachStep: SHARED_GEOMETRY.sideApproachStep,
  nodeGap: CLEAN_PROFILE.nodeGap,
  dummyNodeGap: CLEAN_PROFILE.dummyNodeGap,
  dummyGap: CLEAN_PROFILE.dummyGap,
  laneGap: CLEAN_PROFILE.laneGap,
  lanePitch: CLEAN_PROFILE.lanePitch,
  corridorPadTop: SHARED_GEOMETRY.corridorPadTop,
  corridorPadBottom: SHARED_GEOMETRY.corridorPadBottom,
  slotPitch: SHARED_GEOMETRY.slotPitch,
  minCorridor: SHARED_GEOMETRY.minCorridor,
  pageMargin: SHARED_GEOMETRY.pageMargin,
  rstCorridorExtra: SHARED_GEOMETRY.rstCorridorExtra,
  constStubTop: CLEAN_PROFILE.constStubTop,
  constStubLeft: CLEAN_PROFILE.constStubLeft,
  constLabelGap: CLEAN_PROFILE.constLabelGap,
  constTopRise: CLEAN_PROFILE.constTopRise,
}

export { DFF_GEOMETRY }

const F = LAYOUT_FONTS
const G = LAYOUT_GEOMETRY
const ORDER_SWEEPS = 8
const X_ROUNDS = 12
const EPS = 0.01

/** Round to 2 decimals (and normalise -0). */
function r2(value) {
  const out = Math.round((Number.isFinite(value) ? value : 0) * 100) / 100
  return out === 0 ? 0 : out
}

/** Round to the 0.5 px grid. */
function r05(value) {
  const out = Math.round((Number.isFinite(value) ? value : 0) * 2) / 2
  return out === 0 ? 0 : out
}

/** Compare strings deterministically. */
function cmpStr(a, b) {
  return a < b ? -1 : a > b ? 1 : 0
}

/** measureLabel options for a style profile. */
function fontOptions(profile) {
  return profile.hand ? { font: 'hand' } : { font: 'clean' }
}

/** Measure a label and return a label box (w, h) in px. */
function labelBox(label, role, fontSize, extraW = 10, profile = CLEAN_PROFILE) {
  const measured = measureLabel(label, role, fontSize, fontOptions(profile))
  return {
    w: Math.max(20, Math.ceil(measured.width + extraW)),
    h: Math.max(20, Math.ceil(measured.height + 4)),
    measured,
  }
}

/**
 * Evenly spread offsets around the middle of a span.
 * @param {number} count - number of ports.
 * @param {number} span - block width (top/bottom ports) or height (side ports).
 * @param {number} step - maximum distance between adjacent ports.
 * @param {number} margin - space kept free at both ends of the span.
 */
function spreadOffsets(count, span, step, margin) {
  if (count <= 0) return []
  if (count === 1) return [0]
  const limit = Math.min(step, (span - margin) / (count - 1))
  const out = []
  for (let i = 0; i < count; i += 1) out.push(r2((i - (count - 1) / 2) * limit))
  return out
}

/**
 * Local input ports for a circle operator, honouring `inputSides`
 * (`'top'` default). All positions lie exactly on the circle:
 *   top:   k=1 → (0, −r); k=2 → (±0.6r, −0.8r)
 *   left:  k=1 → (−r, 0); k=2 → (−0.8r, ∓0.6r); k=3 → (−0.8r,∓0.6r) + (−r,0)
 *   right: mirror of left.
 * (add/mul have at most 2 inputs; the k>2 branches are defensive.)
 * @param {number} count
 * @param {(i:number) => 'top'|'left'|'right'} sideAt
 * @param {number} r - circle radius.
 */
function circleInputPorts(count, sideAt, r) {
  const ports = new Array(count)
  const groups = { top: [], left: [], right: [] }
  for (let i = 0; i < count; i += 1) groups[sideAt(i)].push(i)
  for (const side of ['top', 'left', 'right']) {
    const idxs = groups[side]
    if (idxs.length === 0) continue
    const pts = []
    if (side === 'top') {
      if (idxs.length === 1) pts.push({ dx: 0, dy: -r })
      else if (idxs.length === 2) pts.push({ dx: -0.6 * r, dy: -0.8 * r }, { dx: 0.6 * r, dy: -0.8 * r })
      else {
        for (let k = 0; k < idxs.length; k += 1) {
          const a = Math.PI * (0.85 - 0.7 * (k / (idxs.length - 1)))
          pts.push({ dx: r2(r * Math.cos(a)), dy: r2(-r * Math.sin(a)) })
        }
      }
    } else {
      const sign = side === 'left' ? -1 : 1
      if (idxs.length === 1) pts.push({ dx: sign * r, dy: 0 })
      else if (idxs.length === 2) pts.push({ dx: sign * 0.8 * r, dy: -0.6 * r }, { dx: sign * 0.8 * r, dy: 0.6 * r })
      else if (idxs.length === 3) {
        pts.push({ dx: sign * 0.8 * r, dy: -0.6 * r }, { dx: sign * r, dy: 0 }, { dx: sign * 0.8 * r, dy: 0.6 * r })
      } else {
        for (let k = 0; k < idxs.length; k += 1) {
          const dy = r2(-0.72 * r + (1.44 * r * k) / (idxs.length - 1))
          pts.push({ dx: r2(sign * Math.sqrt(Math.max(0, r * r - dy * dy))), dy })
        }
      }
    }
    idxs.forEach((inputIndex, j) => {
      ports[inputIndex] = { dx: r2(pts[j].dx), dy: r2(pts[j].dy), side }
    })
  }
  return ports
}

/**
 * Local input ports for a block, honouring `inputSides`: inputs on the top
 * edge spread horizontally, inputs on the left/right edge spread vertically.
 * @param {number} count
 * @param {(i:number) => 'top'|'left'|'right'} sideAt
 */
function blockInputPorts(count, sideAt, w, h, profile) {
  const ports = new Array(count)
  const groups = { top: [], left: [], right: [] }
  for (let i = 0; i < count; i += 1) groups[sideAt(i)].push(i)
  for (const side of ['top', 'left', 'right']) {
    const idxs = groups[side]
    if (idxs.length === 0) continue
    if (side === 'top') {
      const xs = spreadOffsets(idxs.length, w, profile.blockPortStep, profile.blockPortMargin)
      idxs.forEach((inputIndex, j) => {
        ports[inputIndex] = { dx: xs[j], dy: r2(-h / 2), side: 'top' }
      })
    } else {
      const ys = spreadOffsets(idxs.length, h, profile.sidePortStep, profile.sidePortMargin)
      idxs.forEach((inputIndex, j) => {
        ports[inputIndex] = { dx: r2(side === 'left' ? -w / 2 : w / 2), dy: ys[j], side }
      })
    }
  }
  return ports
}

/**
 * Rank of a left/right input port among its same-side peers, top to bottom
 * (0 = topmost → gap column 12 px outside the edge, 1 → 24 px, 2 → 36 px).
 * Staggering keeps the wires of several same-side ports on separate columns.
 */
function inSideRank(item, portIndex) {
  const port = item.inPortsLocal[portIndex]
  if (port === undefined || (port.side !== 'left' && port.side !== 'right')) return 0
  let rank = 0
  for (let i = 0; i < item.inPortsLocal.length; i += 1) {
    if (i === portIndex) continue
    const other = item.inPortsLocal[i]
    if (other === undefined || other.side !== port.side) continue
    if (other.dy < port.dy - 1e-9 || (Math.abs(other.dy - port.dy) <= 1e-9 && i < portIndex)) rank += 1
  }
  return rank
}

/**
 * Link anchor x offset for an input port: top ports use their port x; left/right
 * ports are approached through a gap column outside the box edge, staggered by
 * side rank. Kept in sync with normalWire/feedbackWire target anchors.
 */
function inApproachLocal(item, portIndex) {
  const port = item.inPortsLocal[portIndex]
  if (port === undefined) return 0
  if (port.side === 'left') {
    return -item.w / 2 - G.approach - inSideRank(item, portIndex) * G.sideApproachStep
  }
  if (port.side === 'right') {
    return item.w / 2 + G.approach + inSideRank(item, portIndex) * G.sideApproachStep
  }
  return port.dx
}

/** Clamp a DFF width option to an integer 1..256 (1 = no bus annotation). */
function dffWidthBits(node) {
  if (node === null || typeof node !== 'object') return 1
  if (!Number.isFinite(node.width)) return 1
  return Math.min(256, Math.max(1, Math.trunc(node.width)))
}

/** Normalised optional DFF control labels (en / rst); empty strings mean absent. */
function dffControlNames(node) {
  const en = typeof node?.en === 'string' && node.en !== '' ? node.en : null
  const rst = typeof node?.rst === 'string' && node.rst !== '' ? node.rst : null
  const clock = typeof node?.clock === 'string' && node.clock !== '' ? node.clock : 'clk'
  return { en, rst, clock, width: dffWidthBits(node) }
}

/** True when a DFF needs the enlarged symbol (any control pin, bus width or non-default clock). */
function dffIsExtended(clock, width, en, rst) {
  return en !== null || rst !== null || width > 1 || clock !== 'clk'
}

/**
 * Derived DFF symbol geometry shared by render-svg, render-tikz and the
 * fragment renderer so all three draw exactly the same symbol.
 *
 * Base DFF (no en/rst, width 1, clock 'clk'): 100×68, the v0.1 symbol.
 * Extended DFF (any en/rst, width > 1 or clock !== 'clk'): 112×88, with
 * D/Q ports at y−24, a `[W-1:0]` bus annotation, D/Q bus slashes, an optional
 * EN stub on the lower-left edge and an optional RST stub on the bottom edge.
 * The optional pins are symbol stubs only; no wires are routed to them.
 *
 * Every label object carries BOTH `centerY` (visual centre — use it for TikZ
 * `anchor=center` nodes) and `baselineY` (= centerY + 0.35*fontSize — use it as
 * the SVG `<text y>`), plus `anchor`. Coordinates are absolute page pixels.
 *
 * @param {object} node - layout DFF node (x,y centre; w,h; ports; clock; width;
 *   en?; rst?). Missing numeric fields fall back to the base geometry.
 * @param {{style?: 'clean'|'reference'}} [options] - pass the layout style
 *   explicitly (fallback: node.style, then 'clean').
 * @returns {object} geometry for the DFF symbol (see fields below).
 */
export function dffControlGeometry(node, options = {}) {
  const opts = options !== null && typeof options === 'object' ? options : {}
  const requested = opts.style === 'reference' || opts.style === 'clean'
    ? opts.style
    : (node !== null && typeof node === 'object' && node.style === 'reference' ? 'reference' : 'clean')
  const profile = LAYOUT_STYLES[requested] ?? LAYOUT_STYLES.clean
  const dg = profile.dff
  const x = Number.isFinite(node?.x) ? node.x : 0
  const y = Number.isFinite(node?.y) ? node.y : 0
  const w = Number.isFinite(node?.w) && node.w > 0 ? node.w : dg.baseWidth
  const h = Number.isFinite(node?.h) && node.h > 0 ? node.h : dg.baseHeight
  const left = x - w / 2
  const right = x + w / 2
  const top = y - h / 2
  const bottom = y + h / 2
  const { en, rst, clock, width: widthBits } = dffControlNames(node)
  const extended = dffIsExtended(clock, widthBits, en, rst)
  // Control names are identifiers, but display as whole-suffix subscripts for
  // names like i_clk / rst_n / clk_en (see text.mjs controlLabelMarkup).
  const clockText = controlLabelMarkup(clock)
  const enText = en === null ? null : controlLabelMarkup(en)
  const rstText = rst === null ? null : controlLabelMarkup(rst)
  const inputs = Array.isArray(node?.ports?.inputs) ? node.ports.inputs : []
  const outputs = Array.isArray(node?.ports?.outputs) ? node.ports.outputs : []
  const fallbackDy = extended ? dg.extendedPortDy : dg.basePortDy
  const portY = Number.isFinite(inputs[0]?.y) ? inputs[0].y : y + fallbackDy
  const qPortY = Number.isFinite(outputs[0]?.y) ? outputs[0].y : portY
  const dPort = { x: Number.isFinite(inputs[0]?.x) ? inputs[0].x : left, y: portY, side: 'left' }
  const qPort = { x: Number.isFinite(outputs[0]?.x) ? outputs[0].x : right, y: qPortY, side: 'right' }
  const f = profile.dffFonts
  const measure = (text, size) => measureLabel(text, 'text', size, fontOptions(profile)).width

  // Clock triangle + clock label (the label never collides with the triangle;
  // the box only grows for unusually long clock names).
  const clockY = extended ? y + h * dg.clockYExtFrac : y + h * dg.clockYBaseFrac
  const clockWidth = measure(clockText, f.clock)
  const clockX = extended
    ? left + Math.max(dg.clockXExtFrac * w, dg.triangleApexFrac * w + dg.clockGap + clockWidth / 2)
    : left + dg.clockXBaseFrac * w
  const triHalf = h * dg.triangleHalfFrac
  const triTop = { x: left, y: clockY - triHalf }
  const triApex = { x: left + w * dg.triangleApexFrac, y: clockY }
  const triBottom = { x: left, y: clockY + triHalf }

  // D / Q pin labels sit next to their ports (visual centre at the port y).
  const pinFs = f.pin
  const dLabel = {
    text: 'D', x: left + w * dg.pinLabelFrac, centerY: portY, baselineY: portY + 0.35 * pinFs,
    anchor: 'start', fontSize: pinFs,
  }
  const qLabel = {
    text: 'Q', x: right - w * dg.pinLabelFrac, centerY: qPortY, baselineY: qPortY + 0.35 * pinFs,
    anchor: 'end', fontSize: pinFs,
  }

  // Width annotation + bus slashes (width > 1 only).
  let widthLabel = null
  let busSlashes = []
  if (widthBits > 1) {
    const wf = f.width
    const wy = y - h * dg.widthYFrac
    widthLabel = {
      text: `[${widthBits - 1}:0]`, x, centerY: wy, baselineY: wy + 0.35 * wf, anchor: 'middle', fontSize: wf,
    }
    busSlashes = [
      { x1: left - dg.slashOuter, y1: portY + dg.slashDy, x2: left - dg.slashInner, y2: portY - dg.slashDy },
      { x1: right + dg.slashInner, y1: qPortY + dg.slashDy, x2: right + dg.slashOuter, y2: qPortY - dg.slashDy },
    ]
  }

  // EN: short stub on the left lower edge, tag inside, signal name outside.
  const yEn = y + h * dg.enYFrac
  let enCtl = null
  if (en !== null) {
    const nameW = measure(enText, f.name)
    enCtl = {
      stub: [{ x: left, y: yEn }, { x: left - dg.enStub, y: yEn }],
      tag: { text: 'EN', x: left + w * dg.pinLabelFrac, centerY: yEn, baselineY: yEn + 0.35 * f.tag, anchor: 'start', fontSize: f.tag },
      name: {
        text: enText, x: left - dg.enNameX, centerY: yEn, baselineY: yEn + 0.35 * f.name,
        anchor: 'end', fontSize: f.name, width: nameW,
      },
    }
  }

  // RST: short stub at the bottom centre (node centre x), tag inside, signal
  // name below it.
  let rstCtl = null
  if (rst !== null) {
    const rstX = x
    const tagCenter = bottom - dg.rstTagFrac * f.tag
    const nameCenter = bottom + dg.rstNameDrop
    const nameW = measure(rstText, f.name)
    rstCtl = {
      stub: [{ x: rstX, y: bottom }, { x: rstX, y: bottom + dg.rstStub }],
      tag: { text: 'RST', x: rstX, centerY: tagCenter, baselineY: tagCenter + 0.35 * f.tag, anchor: 'middle', fontSize: f.tag },
      name: {
        text: rstText, x: rstX, centerY: nameCenter, baselineY: nameCenter + 0.35 * f.name,
        anchor: 'middle', fontSize: f.name, width: nameW,
      },
    }
  }

  const fmt = value => {
    const v = Math.round(value * 100) / 100
    return Object.is(v, -0) ? '0' : String(v)
  }
  return {
    style: profile.name,
    extended,
    left, right, top, bottom,
    portY, qPortY,
    dPort, qPort,
    clockY,
    clock: { text: clockText, x: clockX, centerY: clockY, baselineY: clockY + 0.35 * f.clock, anchor: 'middle', fontSize: f.clock },
    triangle: {
      top: triTop,
      apex: triApex,
      bottom: triBottom,
      points: [triTop, triApex, triBottom],
      d: `M ${fmt(triTop.x)} ${fmt(triTop.y)} L ${fmt(triApex.x)} ${fmt(triApex.y)} L ${fmt(triBottom.x)} ${fmt(triBottom.y)} Z`,
    },
    dLabel,
    qLabel,
    widthLabel,
    busSlashes,
    en: enCtl,
    rst: rstCtl,
    fonts: { ...f },
  }
}

/** A tiny deterministic binary min-heap (used for corridor segment ordering). */
class MinHeap {
  constructor(compare) {
    this.compare = compare
    this.data = []
  }

  get size() {
    return this.data.length
  }

  push(value) {
    const data = this.data
    data.push(value)
    let i = data.length - 1
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (this.compare(data[i], data[parent]) >= 0) break
      const tmp = data[i]
      data[i] = data[parent]
      data[parent] = tmp
      i = parent
    }
  }

  pop() {
    const data = this.data
    if (data.length === 0) return undefined
    const top = data[0]
    const last = data.pop()
    if (data.length > 0) {
      data[0] = last
      let i = 0
      for (;;) {
        const left = i * 2 + 1
        const right = left + 1
        let smallest = i
        if (left < data.length && this.compare(data[left], data[smallest]) < 0) smallest = left
        if (right < data.length && this.compare(data[right], data[smallest]) < 0) smallest = right
        if (smallest === i) break
        const tmp = data[i]
        data[i] = data[smallest]
        data[smallest] = tmp
        i = smallest
      }
    }
    return top
  }
}

/**
 * Lay out one Graph. Pure and deterministic; never throws on a structurally
 * valid Graph, and degrades gracefully on odd input.
 * @param {object} graph - Graph from lower.mjs (DESIGN.md §2.2).
 * @returns {object} Layout (DESIGN.md §2.3 + documented additions).
 */
export function layoutGraph(graph) {
  const g = graph !== null && typeof graph === 'object' ? graph : {}
  const gNodes = Array.isArray(g.nodes) ? g.nodes : []
  const gInputs = Array.isArray(g.inputs) ? g.inputs : []
  const gOutputs = Array.isArray(g.outputs) ? g.outputs : []
  const title = typeof g.title === 'string' ? g.title : ''
  // v0.2 style profile: 'clean' (v0.1 metrics, default) or 'reference' (hand look).
  const styleName = g.style === 'reference' ? 'reference' : 'clean'
  const profile = LAYOUT_STYLES[styleName]

  // -------------------------------------------------------------------------
  // 1. Node items
  // -------------------------------------------------------------------------
  /** @type {Array<object>} graph node items, in graph node order */
  const graphItems = []
  const nodeByKey = new Map()
  const signalProducer = new Map() // signal -> { item, port }
  const inputEntryBySignal = new Map()
  gInputs.forEach((entry, idx) => {
    if (entry && typeof entry.signal === 'string') {
      inputEntryBySignal.set(entry.signal, { label: entry.label, name: entry.name, index: idx })
    }
  })

  const newItem = (fields) => ({
    key: fields.key,
    kind: fields.kind,
    isDummy: false,
    isOutput: false,
    layer: -1,
    w: fields.w,
    h: fields.h,
    label: fields.label,
    labelLines: fields.labelLines,
    labelKind: fields.labelKind,
    symbol: fields.symbol,
    blockStyle: fields.blockStyle,
    fontSize: fields.fontSize,
    shape: fields.shape,
    graph: fields.graph ?? null,
    inPortsLocal: [],
    outPortsLocal: [],
    // filled by layout stages
    order: 0,
    x: 0,
    y: 0,
    prevList: [],
    nextList: [],
    hasFeedback: false,
  })

  for (let ni = 0; ni < gNodes.length; ni += 1) {
    const gn = gNodes[ni]
    if (gn === null || typeof gn !== 'object') continue
    const key = typeof gn.id === 'string' && gn.id !== '' ? gn.id : `__n${ni}`
    if (nodeByKey.has(key)) continue
    const rawKind = typeof gn.kind === 'string' ? gn.kind : 'block'
    let kind = rawKind
    if (!['input', 'const', 'mul', 'add', 'block', 'dff'].includes(kind)) kind = 'block'
    let item
    if (kind === 'input') {
      const signal = Array.isArray(gn.outputs) ? gn.outputs[0] : undefined
      const entry = inputEntryBySignal.get(signal)
      const label = String(entry?.label ?? gn.label ?? entry?.name ?? key)
      const box = labelBox(label, 'math', profile.fonts.port, 10, profile)
      item = newItem({
        key, kind, w: box.w, h: box.h, label, labelLines: label.split('\n'),
        labelKind: 'math', shape: 'none', fontSize: profile.fonts.port, graph: gn,
      })
      item.signal = typeof signal === 'string' ? signal : null
    } else if (kind === 'const') {
      const label = String(gn.label ?? '')
      const box = labelBox(label, 'text', profile.fonts.const, 10, profile)
      item = newItem({
        key, kind, w: box.w, h: box.h, label, labelLines: label.split('\n'),
        labelKind: 'text', shape: 'none', fontSize: profile.fonts.const, graph: gn,
      })
    } else if (kind === 'mul' || kind === 'add') {
      const symbol = kind === 'mul' ? '×' : String(gn.symbol ?? '+')
      item = newItem({
        key, kind, w: profile.circleDiameter, h: profile.circleDiameter,
        symbol, shape: 'circle', fontSize: profile.fonts.symbol, graph: gn,
      })
    } else if (kind === 'block') {
      const sourceLines = Array.isArray(gn.labelLines) && gn.labelLines.length > 0
        ? gn.labelLines
        : [String(gn.label ?? 'block')]
      const lines = sourceLines.map(line => String(line))
      const composite = gn.blockStyle === 'composite' && lines.length >= 2
      let maxWidth = 0
      for (const line of lines) {
        maxWidth = Math.max(maxWidth, measureLabel(line, 'text', profile.fonts.block, fontOptions(profile)).width)
      }
      const w = Math.max(profile.blockMinWidth, Math.ceil(maxWidth + 2 * profile.blockPadX))
      const h = composite
        ? Math.max(profile.blockCompositeHeight, lines.length * profile.blockLineHeight + 22)
        : Math.max(profile.blockMinHeight, lines.length * profile.blockLineHeight + 18)
      item = newItem({
        key, kind, w, h, label: lines.join('\n'), labelLines: lines,
        labelKind: 'text', blockStyle: composite ? 'composite' : 'plain',
        shape: 'rect', fontSize: profile.fonts.block, graph: gn,
      })
    } else {
      // DFF: base 100×68 unless en/rst, width > 1 or a non-default clock label
      // (then 112×88; longer clock labels may grow the width a little).
      const { en, rst, clock, width: widthBits } = dffControlNames(gn)
      const extended = dffIsExtended(clock, widthBits, en, rst)
      const dg = profile.dff
      const h = extended ? dg.extendedHeight : dg.baseHeight
      let w = extended ? dg.extendedWidth : dg.baseWidth
      if (extended) {
        const clkW = measureLabel(controlLabelMarkup(clock), 'text', profile.dffFonts.clock, fontOptions(profile)).width
        for (let iter = 0; iter < 4; iter += 1) {
          const centerLocal = Math.max(dg.clockXExtFrac * w, dg.triangleApexFrac * w + dg.clockGap + clkW / 2)
          const need = Math.ceil(centerLocal + clkW / 2 + dg.clockEdgePad)
          if (need <= w) break
          w = need
        }
      }
      item = newItem({
        key, kind: 'dff', w, h,
        shape: 'rect', fontSize: profile.fonts.block, graph: gn,
      })
      item.en = en
      item.rst = rst
      item.clock = clock
      item.widthBits = widthBits
      item.dffExtended = extended
    }

    // Ports (local coordinates relative to the node centre).
    const nInputs = Array.isArray(gn.inputs) ? gn.inputs.length : 0
    const nOutputs = Array.isArray(gn.outputs) ? gn.outputs.length : 0
    const sideAt = i => {
      const raw = Array.isArray(gn.inputSides) ? gn.inputSides[i] : undefined
      return raw === 'left' || raw === 'right' ? raw : 'top'
    }
    if (kind === 'input' || kind === 'const') {
      item.outPortsLocal = [{ dx: 0, dy: item.h / 2, side: 'bottom' }]
    } else if (kind === 'mul' || kind === 'add') {
      item.inPortsLocal = circleInputPorts(nInputs, sideAt, item.w / 2)
      item.outPortsLocal = [{ dx: 0, dy: item.h / 2, side: 'bottom' }]
    } else if (kind === 'block') {
      item.inPortsLocal = blockInputPorts(nInputs, sideAt, item.w, item.h, profile)
      item.outPortsLocal = spreadOffsets(nOutputs, item.w, profile.blockPortStep, profile.blockPortMargin)
        .map(dx => ({ dx, dy: item.h / 2, side: 'bottom' }))
    } else {
      const portDy = item.dffExtended ? profile.dff.extendedPortDy : profile.dff.basePortDy
      item.inPortsLocal = [{ dx: -item.w / 2, dy: portDy, side: 'left' }]
      item.outPortsLocal = [{ dx: item.w / 2, dy: portDy, side: 'right' }]
    }

    graphItems.push(item)
    nodeByKey.set(key, item)
    if (Array.isArray(gn.outputs)) {
      gn.outputs.forEach((signal, portIndex) => {
        if (typeof signal === 'string' && !signalProducer.has(signal)) {
          signalProducer.set(signal, { item, port: portIndex })
        }
      })
    }
  }

  // Output-row items (one per Graph.outputs entry, in order).
  const outputItems = []
  gOutputs.forEach((entry, k) => {
    const label = String(entry?.label ?? entry?.name ?? '')
    const box = labelBox(label, 'text', profile.fonts.port, 12, profile)
    const item = newItem({
      key: `__out_${k}`, kind: 'output', w: box.w, h: box.h,
      label, labelLines: label.split('\n'), labelKind: 'text', shape: 'none',
      fontSize: profile.fonts.port,
    })
    item.isOutput = true
    item.signal = typeof entry?.signal === 'string' ? entry.signal : null
    item.inPortsLocal = [{ dx: 0, dy: -item.h / 2, side: 'top' }]
    item.outPortsLocal = []
    outputItems.push(item)
  })

  // Input-row order: Graph.inputs order first (synthetic placeholder only if a
  // malformed graph lists an input with no matching node), then any unlisted
  // input node in graph order.
  const inputItemsInOrder = []
  const listedInputKeys = new Set()
  gInputs.forEach((entry, idx) => {
    const signal = entry && typeof entry.signal === 'string' ? entry.signal : undefined
    const prod = signal === undefined ? undefined : signalProducer.get(signal)
    if (prod !== undefined && prod.item.kind === 'input' && !listedInputKeys.has(prod.item.key)) {
      inputItemsInOrder.push(prod.item)
      listedInputKeys.add(prod.item.key)
      return
    }
    const label = String(entry?.label ?? entry?.name ?? '')
    const box = labelBox(label, 'math', profile.fonts.port, 10, profile)
    const synthetic = newItem({
      key: `__in_${idx}`, kind: 'input', w: box.w, h: box.h, label,
      labelLines: label.split('\n'), labelKind: 'math', shape: 'none',
      fontSize: profile.fonts.port,
    })
    synthetic.signal = null
    synthetic.outPortsLocal = [{ dx: 0, dy: synthetic.h / 2, side: 'bottom' }]
    synthetic.isSynthetic = true
    inputItemsInOrder.push(synthetic)
    listedInputKeys.add(synthetic.key)
  })
  const unlistedInputItems = graphItems.filter(item => item.kind === 'input' && !listedInputKeys.has(item.key))
  const inputOrder = [...inputItemsInOrder, ...unlistedInputItems]

  // Every layout node item, in graph order then outputs.
  const allNodeItems = [...graphItems, ...outputItems]
  const graphInputItems = graphItems.filter(item => item.kind === 'input')
  const graphInputKeySet = new Set(graphInputItems.map(item => item.key))
  const otherGraphItems = graphItems.filter(item => !graphInputKeySet.has(item.key))

  // -------------------------------------------------------------------------
  // 2. Edges (signal wires) and constant pins
  // -------------------------------------------------------------------------
  const edges = []
  const constantsRaw = []
  for (const item of graphItems) {
    const gn = item.graph
    if (gn === null || !Array.isArray(gn.inputs)) continue
    for (let i = 0; i < gn.inputs.length; i += 1) {
      const ref = gn.inputs[i]
      const localPort = item.inPortsLocal[i]
      if (localPort === undefined) continue // more refs than ports (malformed graph)
      if (ref !== null && typeof ref === 'object' && typeof ref.signal === 'string') {
        const prod = signalProducer.get(ref.signal)
        if (prod !== undefined) {
          edges.push({
            index: edges.length, src: prod.item, srcPort: prod.port,
            dst: item, dstPort: i, signal: ref.signal, feedback: false,
            fromOutputRow: false,
          })
        } else {
          // Defensive: unresolved signal — draw it as a labelled pin.
          constantsRaw.push({ nodeId: item.key, port: i, side: localPort.side, text: ref.signal })
        }
      } else if (ref !== null && typeof ref === 'object' && ref.const !== undefined) {
        constantsRaw.push({ nodeId: item.key, port: i, side: localPort.side, text: String(ref.const) })
      }
    }
  }
  outputItems.forEach((item, k) => {
    const entry = gOutputs[k]
    const signal = entry && typeof entry.signal === 'string' ? entry.signal : undefined
    if (signal === undefined) return
    const prod = signalProducer.get(signal)
    if (prod === undefined) return
    edges.push({
      index: edges.length, src: prod.item, srcPort: prod.port,
      dst: item, dstPort: 0, signal, feedback: false, fromOutputRow: true,
    })
  })

  // -------------------------------------------------------------------------
  // 3. Feedback classification
  //    Start from the dependency graph WITHOUT any Q-output edge (edges whose
  //    source is a DFF); lower.mjs guarantees that graph is acyclic. Then walk
  //    the Q edges in deterministic edge order: a Q edge whose consumer can
  //    already reach the DFF through accepted edges would close a cycle, so it
  //    is routed as feedback; otherwise it is a forward edge and is added to
  //    the dependency graph.
  //
  //    For a single-DFF loop this is exactly "consumer reaches the DFF's D
  //    producer": e.g. y = x + a*y[n-1] routes Q -> mul in the outer channel.
  //    It also covers sequential loops that span several DFFs (y depends on
  //    z[n-1] and z depends on y[n-1]): the literal local rule would leave a
  //    cycle in the forward graph, while this greedy feedback-arc set keeps the
  //    forward graph acyclic and only the closing Q edge goes to the channel.
  // -------------------------------------------------------------------------
  const fwdAdj = new Map()
  for (const item of allNodeItems) fwdAdj.set(item.key, [])
  for (const e of edges) {
    if (e.src.kind !== 'dff') fwdAdj.get(e.src.key).push(e.dst)
  }
  const canReach = (from, to) => {
    if (from === to) return true
    const seen = new Set([from.key])
    const stack = [from]
    while (stack.length > 0) {
      const cur = stack.pop()
      for (const next of fwdAdj.get(cur.key) ?? []) {
        if (next === to) return true
        if (!seen.has(next.key)) {
          seen.add(next.key)
          stack.push(next)
        }
      }
    }
    return false
  }
  for (const e of edges) {
    if (e.src.kind !== 'dff') {
      e.feedback = false
      continue
    }
    if (canReach(e.dst, e.src)) {
      e.feedback = true
    } else {
      e.feedback = false
      fwdAdj.get(e.src.key).push(e.dst)
    }
  }

  // -------------------------------------------------------------------------
  // 4. Ranking (longest path over forward edges only)
  // -------------------------------------------------------------------------
  const forwarding = edges.filter(e => !e.feedback)

  const nonOutputItems = allNodeItems.filter(item => !item.isOutput)
  const hasFeedIn = new Set()
  for (const e of forwarding) hasFeedIn.add(e.dst.key)
  const isInput = item => item.kind === 'input'
  // First pass: edge targets may be a real node or an output-row node.
  // Anchor status depends only on incoming feed edges, so compute it up front.
  for (const item of nonOutputItems) {
    if (isInput(item)) item.layer = 0
    else if (hasFeedIn.has(item.key)) item.layer = 1 // real node base layer
    else item.layer = -1 // anchor (source-like): placed after consumers are ranked
  }
  const outFeed = new Map(nonOutputItems.map(item => [item.key, []]))
  const indeg = new Map(nonOutputItems.map(item => [item.key, 0]))
  for (const e of forwarding) {
    if (e.dst.isOutput) continue
    outFeed.get(e.src.key)?.push(e)
    indeg.set(e.dst.key, indeg.get(e.dst.key) + 1)
  }
  const rankQueue = []
  for (const item of nonOutputItems) if (indeg.get(item.key) === 0) rankQueue.push(item)
  // Deterministic order: graph items first (graph order), then anything else.
  let cursor = 0
  while (cursor < rankQueue.length) {
    const u = rankQueue[cursor]
    cursor += 1
    for (const e of outFeed.get(u.key) ?? []) {
      const v = e.dst
      if (u.layer >= 0 && v.layer < u.layer + 1) v.layer = u.layer + 1
      const next = indeg.get(v.key) - 1
      indeg.set(v.key, next)
      if (next === 0) rankQueue.push(v)
    }
  }
  // Defensive: a cyclic remainder (invalid graph) gets a bounded layer so the
  // layout still terminates; valid graphs never take this branch.
  for (const item of nonOutputItems) {
    if (!rankQueue.includes(item) && item.layer < 0) item.layer = 1
  }

  let maxReal = 0
  for (const item of nonOutputItems) {
    if (item.layer > maxReal) maxReal = item.layer
  }
  const outputLayer = outputItems.length > 0 ? maxReal + 1 : maxReal
  const numLayers = outputLayer + 1
  for (const item of outputItems) item.layer = outputLayer

  // Anchors: source-like nodes (const sources, zero-input blocks, DFFs fed only
  // by constant pins, nodes fed only by feedback Q edges) sit one layer above
  // their shallowest consumer.
  for (const item of nonOutputItems) {
    if (isInput(item) || hasFeedIn.has(item.key)) continue
    const consumers = outFeed.get(item.key) ?? []
    if (consumers.length === 0) {
      item.layer = 0
      continue
    }
    let minConsumer = Infinity
    for (const e of consumers) {
      const l = e.dst.isOutput ? outputLayer : e.dst.layer
      if (l < minConsumer) minConsumer = l
    }
    if (minConsumer === Infinity) minConsumer = 1
    item.layer = Math.max(0, Math.min(outputLayer - 1, minConsumer - 1))
  }

  // -------------------------------------------------------------------------
  // 5. Dummies, chains and layer membership
  // -------------------------------------------------------------------------
  const dummyItems = []
  for (const e of forwarding) {
    const ls = e.src.layer
    const lt = e.dst.layer
    if (!(lt > ls)) {
      // Defensive: a forward edge that does not descend is treated as feedback.
      e.feedback = true
      e.forcedFeedback = true
      e.chain = null
      continue
    }
    const chain = [e.src]
    for (let layer = ls + 1; layer < lt; layer += 1) {
      const dummy = {
        key: `__d${e.index}_${layer}`,
        kind: 'dummy',
        isDummy: true,
        isOutput: false,
        layer,
        w: 0,
        h: 0,
        wireIndex: e.index,
        order: 0,
        x: 0,
        y: 0,
        prevList: [],
        nextList: [],
        hasFeedback: false,
      }
      dummyItems.push(dummy)
      chain.push(dummy)
    }
    chain.push(e.dst)
    e.chain = chain
  }

  const layerItems = Array.from({ length: numLayers }, () => [])
  for (const item of nonOutputItems) {
    if (item.layer >= 0 && item.layer < numLayers) layerItems[item.layer].push(item)
  }
  for (const dummy of dummyItems) layerItems[dummy.layer].push(dummy)
  for (const item of outputItems) layerItems[outputLayer].push(item)

  // Layer 0: inputs (requested order) first, then source-like anchors.
  layerItems[0] = [
    ...inputOrder.filter(item => item.layer === 0),
    ...layerItems[0].filter(item => !inputOrder.includes(item)),
  ]
  // Last layer: the output row in requested order (no dummies live there).
  if (outputItems.length > 0) layerItems[outputLayer] = outputItems.slice()

  const allLayerItems = () => layerItems.flat()

  // -------------------------------------------------------------------------
  // 6. Layer ordering (barycenter sweeps)
  // -------------------------------------------------------------------------
  for (const item of allLayerItems()) {
    item.prevList = []
    item.nextList = []
  }
  for (const e of edges) {
    if (e.feedback || !Array.isArray(e.chain)) continue
    for (let k = 0; k < e.chain.length - 1; k += 1) {
      e.chain[k].nextList.push(e.chain[k + 1])
      e.chain[k + 1].prevList.push(e.chain[k])
    }
  }
  // DFFs owning a feedback Q edge are pinned last in their layer.
  for (const e of edges) {
    if (e.feedback && e.src.kind === 'dff') e.src.hasFeedback = true
  }
  const feedbackDFFs = new Set(allLayerItems().filter(item => item.kind === 'dff' && item.hasFeedback))

  const layerOfKey = new Map()
  for (const item of allLayerItems()) layerOfKey.set(item.key, item.layer)

  let positions = new Map()
  const refreshPositions = () => {
    positions = new Map()
    for (const list of layerItems) {
      list.forEach((item, idx) => {
        item.order = idx
        positions.set(item.key, idx)
      })
    }
  }
  refreshPositions()

  const sortLayer = (layer, direction) => {
    const list = layerItems[layer]
    if (list.length < 2) return false
    const keyed = list.map((item, idx) => {
      const neighbors = direction === 'down' ? item.prevList : item.nextList
      let sum = 0
      let count = 0
      for (const other of neighbors) {
        const p = positions.get(other.key)
        if (p !== undefined) {
          sum += p
          count += 1
        }
      }
      return { item, bary: count > 0 ? sum / count : idx, idx }
    })
    keyed.sort((a, b) => a.bary - b.bary || a.idx - b.idx || cmpStr(a.item.key, b.item.key))
    let sorted = keyed.map(entry => entry.item)
    if (feedbackDFFs.size > 0) {
      const pinned = sorted.filter(item => feedbackDFFs.has(item))
      if (pinned.length > 0) sorted = [...sorted.filter(item => !feedbackDFFs.has(item)), ...pinned]
    }
    let changed = false
    for (let i = 0; i < sorted.length; i += 1) {
      if (sorted[i] !== list[i]) {
        changed = true
        break
      }
    }
    if (changed) {
      layerItems[layer] = sorted
      list.forEach((item, idx) => positions.set(item.key, idx))
      sorted.forEach((item, idx) => {
        item.order = idx
        positions.set(item.key, idx)
      })
    }
    return changed
  }

  for (let iter = 0; iter < ORDER_SWEEPS; iter += 1) {
    let changed = false
    for (let layer = 1; layer < numLayers; layer += 1) {
      if (layer === outputLayer && outputItems.length > 0) continue
      if (sortLayer(layer, 'down')) changed = true
    }
    for (let layer = numLayers - 2; layer >= 1; layer -= 1) {
      if (sortLayer(layer, 'up')) changed = true
    }
    if (!changed) break
  }
  refreshPositions()

  // -------------------------------------------------------------------------
  // 7. x coordinates (link offsets + isotonic regression)
  // -------------------------------------------------------------------------
  const outAnchorLocal = (item, portIndex) => {
    const port = item.outPortsLocal[portIndex]
    if (port === undefined) return 0
    if (port.side === 'right') return item.w / 2 + G.qJog
    return port.dx
  }
  const inAnchorLocal = (item, portIndex) => inApproachLocal(item, portIndex)

  for (const item of allLayerItems()) {
    item.prevLinks = []
    item.nextLinks = []
  }
  for (const e of forwarding) {
    if (!Array.isArray(e.chain)) continue
    const chain = e.chain
    for (let k = 0; k < chain.length - 1; k += 1) {
      const u = chain[k]
      const v = chain[k + 1]
      const uOffset = k === 0 ? outAnchorLocal(u, e.srcPort) : 0
      const vOffset = k + 1 === chain.length - 1 ? inAnchorLocal(v, e.dstPort) : 0
      u.nextLinks.push({ other: v, myOffset: uOffset, otherOffset: vOffset })
      v.prevLinks.push({ other: u, myOffset: vOffset, otherOffset: uOffset })
    }
  }

  const gapBetween = (a, b) => {
    if (a.isDummy && b.isDummy) return profile.dummyGap
    if (a.isDummy || b.isDummy) return profile.dummyNodeGap
    return profile.nodeGap
  }

  // Initial packing per layer, centred on x = 0.
  for (const list of layerItems) {
    if (list.length === 0) continue
    let x = 0
    list[0].x = 0
    for (let i = 1; i < list.length; i += 1) {
      x += (list[i - 1].w + list[i].w) / 2 + gapBetween(list[i - 1], list[i])
      list[i].x = x
    }
    const left = list[0].x - list[0].w / 2
    const right = list[list.length - 1].x + list[list.length - 1].w / 2
    const shift = -(left + right) / 2
    for (const item of list) item.x += shift
  }

  const assignLayerX = (layer, desired) => {
    const list = layerItems[layer]
    const n = list.length
    if (n === 0) return
    // offsets: cumulative minimum separations
    const offsets = new Array(n).fill(0)
    for (let i = 1; i < n; i += 1) {
      offsets[i] = offsets[i - 1] + (list[i - 1].w + list[i].w) / 2 + gapBetween(list[i - 1], list[i])
    }
    // L2 isotonic regression on z_i = x_i - offset_i (non-decreasing) via PAVA
    const blocks = []
    for (let i = 0; i < n; i += 1) {
      const z = desired[i] - offsets[i]
      blocks.push({ sum: z, count: 1, mean: z, start: i, end: i })
      while (blocks.length >= 2) {
        const b = blocks[blocks.length - 1]
        const a = blocks[blocks.length - 2]
        if (a.mean <= b.mean + 1e-9) break
        blocks.pop()
        blocks.pop()
        const merged = {
          sum: a.sum + b.sum,
          count: a.count + b.count,
          mean: 0,
          start: a.start,
          end: b.end,
        }
        merged.mean = merged.sum / merged.count
        blocks.push(merged)
      }
    }
    for (const block of blocks) {
      for (let i = block.start; i <= block.end; i += 1) {
        list[i].x = block.mean + offsets[i]
      }
    }
  }

  // Pure alignment: each item targets the average position implied by its
  // links to the adjacent layer (no self weight), so chains of single-link
  // nodes and output labels line up with their ports exactly after rounding.
  const desiredFor = (item, direction) => {
    const links = direction === 'down' ? item.prevLinks : item.nextLinks
    if (links.length === 0) return item.x
    let sum = 0
    for (const link of links) {
      sum += link.other.x + link.otherOffset - link.myOffset
    }
    return sum / links.length
  }

  for (let round = 0; round < X_ROUNDS; round += 1) {
    let maxMove = 0
    // down: layers 1..last (skip layer 0, whose anchors/inputs anchor the top)
    for (let layer = 1; layer < numLayers; layer += 1) {
      const list = layerItems[layer]
      if (list.length === 0) continue
      const before = list.map(item => item.x)
      const desired = list.map(item => desiredFor(item, 'down'))
      assignLayerX(layer, desired)
      for (let i = 0; i < list.length; i += 1) maxMove = Math.max(maxMove, Math.abs(list[i].x - before[i]))
    }
    // up: layers last-1..0 (the output row keeps its order through PAVA)
    for (let layer = numLayers - 2; layer >= 0; layer -= 1) {
      const list = layerItems[layer]
      if (list.length === 0) continue
      const before = list.map(item => item.x)
      const desired = list.map(item => desiredFor(item, 'up'))
      assignLayerX(layer, desired)
      for (let i = 0; i < list.length; i += 1) maxMove = Math.max(maxMove, Math.abs(list[i].x - before[i]))
    }
    if (maxMove < 0.02) break
  }

  // Snap centres to the 0.5 px grid (ports stay on a clean grid too).
  for (const item of allLayerItems()) {
    item.x = r05(item.x)
  }

  // Straighten long edges: give every dummy waypoint of a chain one shared run
  // x whenever the neighbouring items of each layer leave room for it. The
  // result is at most one horizontal jog (in the first or last corridor of the
  // edge) instead of a staircase of tiny jogs. Feasibility uses the same
  // minimum separations as the coordinate assignment, so node clearance and
  // wire spacing are preserved.
  for (const e of forwarding) {
    if (!Array.isArray(e.chain) || e.chain.length <= 2) continue
    const dummies = e.chain.slice(1, -1)
    const srcAnchor = r2(e.src.x + outAnchorLocal(e.src, e.srcPort))
    const dstAnchor = r2(e.dst.x + inAnchorLocal(e.dst, e.dstPort))
    let lo = -Infinity
    let hi = Infinity
    for (const dummy of dummies) {
      const list = layerItems[dummy.layer]
      const idx = list.indexOf(dummy)
      const left = idx > 0 ? list[idx - 1] : null
      const right = idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null
      if (left !== null) lo = Math.max(lo, left.x + left.w / 2 + gapBetween(left, dummy))
      if (right !== null) hi = Math.min(hi, right.x - right.w / 2 - gapBetween(dummy, right))
    }
    if (lo <= hi + 1e-9) {
      let runX
      if (srcAnchor >= lo - 1e-9 && srcAnchor <= hi + 1e-9) runX = srcAnchor
      else if (dstAnchor >= lo - 1e-9 && dstAnchor <= hi + 1e-9) runX = dstAnchor
      else runX = Math.min(hi, Math.max(lo, (srcAnchor + dstAnchor) / 2))
      runX = r2(runX)
      for (const dummy of dummies) dummy.x = runX
    } else {
      // No single shared run fits in every layer: keep the PAVA positions and
      // only nudge waypoints that are already almost aligned.
      let prev = srcAnchor
      dummies.forEach((dummy, k) => {
        const next = k === dummies.length - 1 ? dstAnchor : r2(dummies[k + 1].x)
        if (Math.abs(dummy.x - prev) <= 0.75) dummy.x = prev
        else if (Math.abs(dummy.x - next) <= 0.75) dummy.x = next
        dummy.x = r2(dummy.x)
        prev = dummy.x
      })
    }
  }
  for (const dummy of dummyItems) dummy.x = r2(dummy.x)

  // Final anchors per forward edge: [source anchor, dummy x..., target anchor].
  for (const e of forwarding) {
    if (!Array.isArray(e.chain)) continue
    const anchors = [r2(e.src.x + outAnchorLocal(e.src, e.srcPort))]
    for (let k = 1; k < e.chain.length - 1; k += 1) anchors.push(r2(e.chain[k].x))
    anchors.push(r2(e.dst.x + inAnchorLocal(e.dst, e.dstPort)))
    e.anchors = anchors
    e.segs = new Array(anchors.length - 1).fill(null)
  }

  // -------------------------------------------------------------------------
  // 8. Feedback lanes in the right outer channel
  // -------------------------------------------------------------------------
  const nodeItems = allNodeItems
  let maxRight = -Infinity
  for (const item of nodeItems) maxRight = Math.max(maxRight, item.x + item.w / 2)
  for (const dummy of dummyItems) maxRight = Math.max(maxRight, dummy.x)
  if (!Number.isFinite(maxRight)) maxRight = 0
  const laneBase = r2(maxRight + profile.laneGap)

  const feedbackSources = []
  for (const item of nodeItems) {
    if (item.kind !== 'dff') continue
    const fb = edges.filter(e => e.feedback && e.src === item)
    if (fb.length > 0) feedbackSources.push({ item, edges: fb })
  }
  feedbackSources.sort((a, b) =>
    a.item.layer - b.item.layer || a.item.x - b.item.x || cmpStr(a.item.key, b.item.key))

  const fbInfo = new Map()
  feedbackSources.forEach((source, laneIndex) => {
    const item = source.item
    // Rightmost node in its layer? (Dummies do not block the exit: crossing a
    // dummy's vertical wire is a plain crossing.)
    let rightmost = true
    for (const other of layerItems[item.layer] ?? []) {
      if (other === item || other.isDummy) continue
      if (other.x + other.w / 2 > item.x + item.w / 2 + 1e-6) {
        rightmost = false
        break
      }
    }
    const qPortLocal = item.outPortsLocal[0]
    const info = {
      item,
      edges: source.edges,
      laneIndex,
      laneX: r2(laneBase + laneIndex * profile.lanePitch),
      rightmost,
      gapX: r2(item.x + item.w / 2 + G.qJog),
      qPortX: r2(item.x + (qPortLocal?.dx ?? item.w / 2)),
      qPortDy: qPortLocal?.dy ?? profile.dff.basePortDy,
    }
    fbInfo.set(item.key, info)
    for (const e of source.edges) {
      const dst = e.dst
      const targetPort = dst.inPortsLocal[e.dstPort] ?? { dx: 0, dy: 0, side: 'top' }
      // Side ports are entered through a gap column outside the edge, staggered
      // by side rank (left: edge − 12/24/36, right: edge + 12/24/36, top: port x).
      const rank = inSideRank(dst, e.dstPort)
      const approach = G.approach + rank * G.sideApproachStep
      const targetAnchor = targetPort.side === 'left'
        ? r2(dst.x - dst.w / 2 - approach)
        : targetPort.side === 'right'
          ? r2(dst.x + dst.w / 2 + approach)
          : r2(dst.x + targetPort.dx)
      e.fbInfo = info
      e.fbTargetAnchor = targetAnchor
      e.fbDstSide = targetPort.side
      e.fbEntryCorridor = dst.layer - 1
      e.fbExitCorridor = item.layer - 1
    }
  })

  // -------------------------------------------------------------------------
  // 9. Horizontal runs per corridor + slot assignment
  // -------------------------------------------------------------------------
  const corridorSegs = new Map()
  const addSeg = (corridor, seg) => {
    if (!corridorSegs.has(corridor)) corridorSegs.set(corridor, [])
    corridorSegs.get(corridor).push(seg)
    return seg
  }

  for (const e of forwarding) {
    if (!Array.isArray(e.anchors)) continue
    const ls = e.src.layer
    for (let k = 0; k < e.anchors.length - 1; k += 1) {
      const xa = e.anchors[k]
      const xb = e.anchors[k + 1]
      if (Math.abs(xa - xb) < 0.005) continue
      e.segs[k] = addSeg(ls + k, { kind: 'normal', corridor: ls + k, xa, xb, y: null, edge: e, k })
    }
  }
  for (const info of fbInfo.values()) {
    for (const e of info.edges) {
      if (!info.rightmost) {
        e.fbExitSeg = addSeg(e.fbExitCorridor, {
          kind: 'fbExit', corridor: e.fbExitCorridor, xa: info.laneX, xb: info.gapX, y: null, edge: e,
        })
      } else {
        e.fbExitSeg = null
      }
      e.fbEntrySeg = addSeg(e.fbEntryCorridor, {
        kind: 'fbEntry', corridor: e.fbEntryCorridor, xa: info.laneX, xb: e.fbTargetAnchor, y: null, edge: e,
      })
    }
  }

  /**
   * Do two horizontal runs conflict (i.e. must not share a slot)?
   * - positive x-overlap always conflicts;
   * - sharing an endpoint conflicts, except two branches leaving the same
   *   upper anchor (same output port or same feedback lane = same signal), which
   *   may split from one slot.
   */
  const segmentConflict = (a, b) => {
    const a0 = Math.min(a.xa, a.xb)
    const a1 = Math.max(a.xa, a.xb)
    const b0 = Math.min(b.xa, b.xb)
    const b1 = Math.max(b.xa, b.xb)
    const overlap = Math.min(a1, b1) - Math.max(a0, b0)
    if (overlap > EPS) return true
    if (overlap < -EPS) return false
    if (Math.abs(a.xa - b.xa) <= EPS) return false // same upper anchor → same signal
    return true
  }

  const assignCorridor = (corridor, segs) => {
    const n = segs.length
    if (n === 0) return { slotCount: 0, fallback: false }
    const keyOf = x => Math.round(x * 100)
    const upper = new Map()
    const lower = new Map()
    segs.forEach((seg, i) => {
      const ku = keyOf(seg.xa)
      const kl = keyOf(seg.xb)
      if (!upper.has(ku)) upper.set(ku, [])
      upper.get(ku).push(i)
      if (!lower.has(kl)) lower.set(kl, [])
      lower.get(kl).push(i)
    })
    const succ = Array.from({ length: n }, () => new Set())
    const preds = Array.from({ length: n }, () => new Set())
    for (const [key, uppers] of upper) {
      const lowers = lower.get(key)
      if (lowers === undefined) continue
      for (const u of uppers) {
        for (const l of lowers) {
          if (u !== l) {
            succ[u].add(l)
            preds[l].add(u)
          }
        }
      }
    }
    // Topological order (deterministic) for the "upper before lower" constraints.
    const indeg = preds.map(set => set.size)
    const minX = i => Math.min(segs[i].xa, segs[i].xb)
    const heap = new MinHeap((a, b) => minX(a) - minX(b) || segs[a].xa - segs[b].xa || a - b)
    for (let i = 0; i < n; i += 1) if (indeg[i] === 0) heap.push(i)
    const topo = []
    while (heap.size > 0) {
      const u = heap.pop()
      topo.push(u)
      for (const v of succ[u]) {
        indeg[v] -= 1
        if (indeg[v] === 0) heap.push(v)
      }
    }
    const acyclic = topo.length === n
    const slot = new Array(n).fill(0)
    const placed = []
    const pickSlot = (i, minSlot) => {
      let s = minSlot
      for (;;) {
        let bad = false
        for (const p of placed) {
          if (slot[p] === s && segmentConflict(segs[p], segs[i])) {
            bad = true
            break
          }
        }
        if (!bad) return s
        s += 1
      }
    }
    if (acyclic) {
      for (const i of topo) {
        let minSlot = 0
        for (const p of preds[i]) minSlot = Math.max(minSlot, slot[p] + 1)
        slot[i] = pickSlot(i, minSlot)
        placed.push(i)
      }
    } else {
      // A crossing "swap" between adjacent layers can make the upper/lower
      // constraints cyclic. Fall back to plain interval colouring; crossings
      // stay orthogonal, at the cost of a possible shared vertical column.
      const order = Array.from({ length: n }, (_, i) => i).sort((a, b) =>
        Math.min(segs[a].xa, segs[a].xb) - Math.min(segs[b].xa, segs[b].xb) ||
        Math.max(segs[a].xa, segs[a].xb) - Math.max(segs[b].xa, segs[b].xb) ||
        segs[a].xa - segs[b].xa || a - b)
      for (const i of order) {
        slot[i] = pickSlot(i, 0)
        placed.push(i)
      }
    }
    let slotCount = 0
    segs.forEach((seg, i) => {
      seg.slot = slot[i]
      if (slot[i] + 1 > slotCount) slotCount = slot[i] + 1
    })
    return { slotCount, fallback: !acyclic }
  }

  const corridorInfo = new Map()
  const corridorKeys = []
  for (let c = -1; c <= numLayers - 2; c += 1) corridorKeys.push(c)
  for (const c of corridorKeys) {
    const segs = corridorSegs.get(c) ?? []
    const result = assignCorridor(c, segs)
    corridorInfo.set(c, result)
  }

  // -------------------------------------------------------------------------
  // 10. y coordinates
  // -------------------------------------------------------------------------
  const bandH = new Array(numLayers).fill(0)
  for (let layer = 0; layer < numLayers; layer += 1) {
    for (const item of layerItems[layer]) {
      if (!item.isDummy && item.h > bandH[layer]) bandH[layer] = item.h
    }
  }
  // Layers with an RST DFF get +16 px top padding in the corridor below, so
  // horizontal wire runs clear the RST pin label (which hangs below the box).
  const layerHasRst = new Array(numLayers).fill(false)
  for (const item of allNodeItems) {
    if (item.kind === 'dff' && item.rst !== null && item.rst !== undefined && item.layer >= 0 && item.layer < numLayers) {
      layerHasRst[item.layer] = true
    }
  }
  const rstExtra = (c) => (c >= 0 && c < numLayers && layerHasRst[c] ? G.rstCorridorExtra : 0)
  const corridorH = (c) => {
    const result = corridorInfo.get(c)
    const count = result?.slotCount ?? 0
    const extra = rstExtra(c)
    if (count === 0) return c === -1 ? 0 : G.minCorridor + extra
    return G.corridorPadTop + extra + (count - 1) * G.slotPitch + G.corridorPadBottom
  }
  const bandTop = new Array(numLayers).fill(0)
  bandTop[0] = G.pageMargin + corridorH(-1)
  for (let layer = 0; layer < numLayers - 1; layer += 1) {
    bandTop[layer + 1] = bandTop[layer] + bandH[layer] + corridorH(layer)
  }
  const corridorTop = (c) => (c === -1 ? bandTop[0] - corridorH(-1) : bandTop[c] + bandH[c])

  for (let layer = 0; layer < numLayers; layer += 1) {
    const cy = r05(bandTop[layer] + bandH[layer] / 2)
    for (const item of layerItems[layer]) {
      item.y = cy
    }
  }
  for (const c of corridorKeys) {
    const segs = corridorSegs.get(c) ?? []
    for (const seg of segs) {
      seg.y = r2(corridorTop(c) + G.corridorPadTop + rstExtra(c) + seg.slot * G.slotPitch)
    }
  }

  // -------------------------------------------------------------------------
  // 11. Wire polylines
  // -------------------------------------------------------------------------
  const simplifyPoints = (points) => {
    // Drop duplicate consecutive points.
    const dedup = []
    for (const p of points) {
      const last = dedup[dedup.length - 1]
      if (last !== undefined && Math.abs(last.x - p.x) < 1e-6 && Math.abs(last.y - p.y) < 1e-6) continue
      dedup.push({ x: p.x, y: p.y })
    }
    // Drop collinear interior points.
    let out = dedup
    let changed = true
    while (changed && out.length > 2) {
      changed = false
      for (let i = 1; i < out.length - 1; i += 1) {
        const a = out[i - 1]
        const b = out[i]
        const c = out[i + 1]
        const sameX = Math.abs(a.x - b.x) < 1e-6 && Math.abs(b.x - c.x) < 1e-6
        const sameY = Math.abs(a.y - b.y) < 1e-6 && Math.abs(b.y - c.y) < 1e-6
        if (sameX || sameY) {
          out = [...out.slice(0, i), ...out.slice(i + 1)]
          changed = true
          break
        }
      }
    }
    return out.map(p => ({ x: r2(p.x), y: r2(p.y) }))
  }

  const wirePoints = new Map() // edge -> points (unshifted)
  const normalWire = (e) => {
    const src = e.src
    const dst = e.dst
    const ls = src.layer
    const lt = dst.layer
    const srcPort = src.outPortsLocal[e.srcPort] ?? { dx: 0, dy: 0, side: 'bottom' }
    const dstPort = dst.inPortsLocal[e.dstPort] ?? { dx: 0, dy: 0, side: 'top' }
    const sp = { x: r2(src.x + srcPort.dx), y: r2(src.y + srcPort.dy) }
    const tp = { x: r2(dst.x + dstPort.dx), y: r2(dst.y + dstPort.dy) }
    const pts = [{ x: sp.x, y: sp.y }]
    let curX = sp.x
    let curY = sp.y
    if (srcPort.side === 'right') {
      // Leave the right-side Q port, jog into the gap column, then descend.
      curX = e.anchors[0]
      pts.push({ x: curX, y: curY })
    }
    for (let k = 0; k < lt - ls; k += 1) {
      const seg = e.segs[k]
      if (seg === null || seg === undefined) continue
      pts.push({ x: curX, y: seg.y })
      pts.push({ x: e.anchors[k + 1], y: seg.y })
      curX = e.anchors[k + 1]
      curY = seg.y
    }
    if (dstPort.side !== 'top') {
      // Left/right side port: descend the gap column 12 px outside the edge,
      // then enter the port horizontally (rightwards for left ports, leftwards
      // for right ports).
      const approachX = e.anchors[e.anchors.length - 1]
      if (Math.abs(curX - approachX) > 1e-6) {
        pts.push({ x: approachX, y: curY })
        curX = approachX
      }
      pts.push({ x: approachX, y: tp.y })
      pts.push({ x: tp.x, y: tp.y })
    } else {
      if (Math.abs(curX - tp.x) > 1e-6) pts.push({ x: tp.x, y: curY })
      pts.push({ x: tp.x, y: tp.y })
    }
    return simplifyPoints(pts)
  }

  const feedbackWire = (e) => {
    const info = e.fbInfo
    const dst = e.dst
    const dstPort = dst.inPortsLocal[e.dstPort] ?? { dx: 0, dy: 0, side: 'top' }
    const sp = { x: info.qPortX, y: r2(info.item.y + info.qPortDy) }
    const tp = { x: r2(dst.x + dstPort.dx), y: r2(dst.y + dstPort.dy) }
    const approachX = e.fbTargetAnchor
    const entryY = e.fbEntrySeg.y
    const pts = [{ x: sp.x, y: sp.y }]
    if (info.rightmost) {
      pts.push({ x: info.laneX, y: sp.y })
    } else {
      pts.push({ x: info.gapX, y: sp.y })
      const exitY = e.fbExitSeg.y
      pts.push({ x: info.gapX, y: exitY })
      pts.push({ x: info.laneX, y: exitY })
    }
    pts.push({ x: info.laneX, y: entryY })
    pts.push({ x: approachX, y: entryY })
    pts.push({ x: approachX, y: tp.y })
    if (e.fbDstSide !== 'top') pts.push({ x: tp.x, y: tp.y })
    return simplifyPoints(pts)
  }

  for (const e of edges) {
    if (e.feedback) {
      if (e.fbInfo !== undefined) wirePoints.set(e, feedbackWire(e))
    } else if (Array.isArray(e.anchors)) {
      wirePoints.set(e, normalWire(e))
    }
  }

  // -------------------------------------------------------------------------
  // 12. Junction dots (fan-out splits only; never at a plain crossing)
  // -------------------------------------------------------------------------
  const dotMap = new Map()
  const addDot = (x, y) => {
    const px = r2(x)
    const py = r2(y)
    if (!Number.isFinite(px) || !Number.isFinite(py)) return
    dotMap.set(`${px},${py}`, { x: px, y: py })
  }

  // Group edges by source output port.
  const portGroups = new Map()
  for (const e of edges) {
    const key = `${e.src.key}#${e.srcPort}`
    if (!portGroups.has(key)) portGroups.set(key, { src: e.src, srcPort: e.srcPort, edges: [] })
    portGroups.get(key).edges.push(e)
  }

  const firstSegY = (e) => {
    if (!Array.isArray(e.segs)) return null
    for (const seg of e.segs) if (seg !== null && seg !== undefined) return seg.y
    return null
  }
  const addDepartureDots = (x, departures, hasStraight) => {
    if (departures.length === 0) return
    let maxY = -Infinity
    for (const dep of departures) maxY = Math.max(maxY, dep.y)
    const groups = new Map()
    for (const dep of departures) {
      const key = r2(dep.y)
      if (!groups.has(key)) groups.set(key, { y: r2(dep.y), count: 0 })
      groups.get(key).count += 1
    }
    for (const group of groups.values()) {
      const needDot = group.count >= 2 || hasStraight || group.y < maxY - 1e-6
      if (needDot) addDot(x, group.y)
    }
  }

  for (const group of portGroups.values()) {
    const { src, srcPort, edges: groupEdges } = group
    if (groupEdges.length <= 1) continue
    const port = src.outPortsLocal[srcPort] ?? { dx: 0, dy: 0, side: 'bottom' }
    if (port.side === 'bottom') {
      const trunkX = r2(src.x + port.dx)
      const departures = []
      let hasStraight = false
      for (const e of groupEdges) {
        const y = firstSegY(e)
        if (y === null || y === undefined) hasStraight = true
        else departures.push({ edge: e, y })
      }
      addDepartureDots(trunkX, departures, hasStraight)
    } else {
      // DFF Q port: forward branches descend at the gap column; feedback
      // branches continue right (then up their lane).
      const info = fbInfo.get(src.key)
      const gapX = info !== undefined ? info.gapX : r2(src.x + src.w / 2 + G.qJog)
      const qY = r2(src.y + port.dy)
      const forward = groupEdges.filter(e => !e.feedback)
      const feedback = groupEdges.filter(e => e.feedback)
      if (forward.length > 0 && feedback.length > 0) addDot(gapX, qY)
      if (forward.length > 0) {
        const departures = []
        let hasStraight = false
        for (const e of forward) {
          const y = firstSegY(e)
          if (y === null || y === undefined) hasStraight = true
          else departures.push({ edge: e, y })
        }
        addDepartureDots(gapX, departures, hasStraight)
      }
      if (feedback.length > 0) {
        const laneX = feedback[0].fbInfo?.laneX
        const entries = feedback.map(e => ({ edge: e, y: e.fbEntrySeg?.y })).filter(entry => entry.y !== undefined)
        let minY = Infinity
        for (const entry of entries) minY = Math.min(minY, entry.y)
        for (const entry of entries) {
          // The topmost departure ends the lane trunk (a plain corner).
          if (entry.y > minY + 1e-6) addDot(laneX, entry.y)
        }
      }
    }
  }

  const junctions = [...dotMap.values()].sort((a, b) => a.y - b.y || a.x - b.x)

  // -------------------------------------------------------------------------
  // 13. Constant pins (local constant operands: stub + label, no graph edge)
  // -------------------------------------------------------------------------
  const constants = []
  for (const raw of constantsRaw) {
    const target = nodeByKey.get(raw.nodeId)
    if (target === undefined) continue
    const portLocal = target.inPortsLocal[raw.port]
    if (portLocal === undefined) continue
    const px = target.x + portLocal.dx
    const py = target.y + portLocal.dy
    const measured = measureLabel(raw.text, 'text', profile.fonts.const, fontOptions(profile))
    const lw = measured.width
    const lh = measured.height
    const stubTop = profile.constStubTop
    const stubLeft = profile.constStubLeft
    const gap = profile.constLabelGap
    let stub
    let lx
    let ly
    if (portLocal.side === 'left') {
      // Side pins attach horizontally: stub points at the port, label beyond it.
      stub = [{ x: r2(px - stubLeft), y: r2(py) }, { x: r2(px), y: r2(py) }]
      lx = r2(px - stubLeft - gap - lw / 2)
      ly = r2(py)
    } else if (portLocal.side === 'right') {
      stub = [{ x: r2(px + stubLeft), y: r2(py) }, { x: r2(px), y: r2(py) }]
      lx = r2(px + stubLeft + gap + lw / 2)
      ly = r2(py)
    } else {
      stub = [{ x: r2(px), y: r2(py - stubTop) }, { x: r2(px), y: r2(py) }]
      // Label sits beside the stub: left of the port on the left half of the
      // node, right of it on the right half (so two pins never collide).
      if (portLocal.dx <= 0) lx = r2(px - gap - lw / 2)
      else lx = r2(px + gap + lw / 2)
      ly = r2(py - profile.constTopRise)
    }
    constants.push({
      nodeId: target.key, port: raw.port, side: portLocal.side, text: raw.text,
      x: lx, y: ly, stub, fontSize: profile.fonts.const, labelKind: 'text',
      width: r2(lw), height: r2(lh),
    })
  }

  // -------------------------------------------------------------------------
  // 14. Bounds, page shift and final objects
  // -------------------------------------------------------------------------
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  const grow = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  for (const item of nodeItems) {
    grow(item.x - item.w / 2, item.y - item.h / 2)
    grow(item.x + item.w / 2, item.y + item.h / 2)
    // DFF control decorations can stick out of the box: the EN pin's stub and
    // name on the left, the RST stub and name below, and the bus slashes.
    if (item.kind !== 'dff') continue
    const geom = dffControlGeometry({
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      clock: item.clock,
      width: item.widthBits,
      en: item.en,
      rst: item.rst,
      ports: {
        inputs: item.inPortsLocal.map(p => ({ x: item.x + p.dx, y: item.y + p.dy, side: p.side })),
        outputs: item.outPortsLocal.map(p => ({ x: item.x + p.dx, y: item.y + p.dy, side: p.side })),
      },
    }, { style: styleName })
    for (const slash of geom.busSlashes ?? []) {
      grow(slash.x1, slash.y1)
      grow(slash.x2, slash.y2)
    }
    if (geom.en !== null) {
      const { name } = geom.en
      for (const p of geom.en.stub) grow(p.x, p.y)
      grow(name.x - name.width - 2, name.centerY - name.fontSize * 0.8)
      grow(name.x + 2, name.centerY + name.fontSize * 0.8)
    }
    if (geom.rst !== null) {
      const { name } = geom.rst
      for (const p of geom.rst.stub) grow(p.x, p.y)
      grow(name.x - name.width / 2 - 2, name.centerY - name.fontSize * 0.8)
      grow(name.x + name.width / 2 + 2, name.centerY + name.fontSize * 0.8)
    }
  }
  for (const points of wirePoints.values()) {
    for (const p of points) grow(p.x, p.y)
  }
  for (const dot of junctions) grow(dot.x, dot.y)
  for (const pin of constants) {
    for (const p of pin.stub) grow(p.x, p.y)
    grow(pin.x - pin.width / 2, pin.y - pin.height / 2)
    grow(pin.x + pin.width / 2, pin.y + pin.height / 2)
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    minX = 0
    maxX = 0
    minY = 0
    maxY = 0
  }
  const offX = Math.ceil((G.pageMargin - minX) * 2) / 2
  const offY = Math.ceil((G.pageMargin - minY) * 2) / 2
  const width = Math.max(120, Math.ceil(maxX + offX + G.pageMargin))
  const height = Math.max(80, Math.ceil(maxY + offY + G.pageMargin))

  const shiftPoint = p => ({ x: r2(p.x + offX), y: r2(p.y + offY) })

  // Final node objects in a stable order: inputs (requested order), other graph
  // nodes (graph order), then the output row (requested order).
  const finalNodeItems = [...inputOrder, ...otherGraphItems, ...outputItems]
  const nodesOut = finalNodeItems.map(item => {
    const node = {
      id: item.key,
      kind: item.kind,
      x: r2(item.x + offX),
      y: r2(item.y + offY),
      w: item.w,
      h: item.h,
      shape: item.shape,
    }
    if (item.labelLines !== undefined) node.labelLines = item.labelLines.slice()
    if (item.label !== undefined) node.label = item.label
    if (item.labelKind !== undefined) node.labelKind = item.labelKind
    if (item.symbol !== undefined) node.symbol = item.symbol
    if (item.blockStyle !== undefined) node.blockStyle = item.blockStyle
    if (item.fontSize !== undefined) node.fontSize = item.fontSize
    if (item.kind === 'dff') {
      // v0.2 DFF controls: clock and width are always present; en/rst only when
      // configured. They are symbol labels/stubs — never graph inputs.
      node.clock = item.clock ?? 'clk'
      node.width = item.widthBits ?? 1
      if (item.en !== null && item.en !== undefined) node.en = item.en
      if (item.rst !== null && item.rst !== undefined) node.rst = item.rst
    }
    node.layer = item.layer
    node.ports = {
      inputs: item.inPortsLocal.map(p => ({
        x: r2(item.x + p.dx + offX), y: r2(item.y + p.dy + offY), side: p.side,
      })),
      outputs: item.outPortsLocal.map(p => ({
        x: r2(item.x + p.dx + offX), y: r2(item.y + p.dy + offY), side: p.side,
      })),
    }
    return node
  })

  const wiresOut = []
  for (const e of edges) {
    const points = wirePoints.get(e)
    if (points === undefined || points.length < 2) continue
    wiresOut.push({
      id: `w${e.index}`,
      points: points.map(shiftPoint),
      targetNode: e.dst.key,
      targetPort: e.dstPort,
      sourceNode: e.src.key,
      sourcePort: e.srcPort,
      arrow: true,
      feedback: e.feedback === true,
      signal: e.signal,
    })
  }

  const constantsOut = constants.map(pin => ({
    nodeId: pin.nodeId,
    port: pin.port,
    side: pin.side,
    text: pin.text,
    x: r2(pin.x + offX),
    y: r2(pin.y + offY),
    stub: pin.stub.map(shiftPoint),
    fontSize: pin.fontSize,
    labelKind: pin.labelKind,
    width: pin.width,
    height: pin.height,
  }))

  const junctionsOut = junctions.map(dot => ({ x: r2(dot.x + offX), y: r2(dot.y + offY) }))

  const layersOut = layerItems.map((list, layer) => ({
    index: layer,
    top: r2(bandTop[layer] + offY),
    height: bandH[layer],
    items: list.map(item => item.key),
  }))

  const dummiesOut = dummyItems
    .slice()
    .sort((a, b) => a.layer - b.layer || cmpStr(a.key, b.key))
    .map(dummy => ({
      id: dummy.key,
      layer: dummy.layer,
      x: r2(dummy.x + offX),
      y: r2(dummy.y + offY),
      wireId: `w${dummy.wireIndex}`,
    }))

  return {
    width,
    height,
    title,
    style: styleName,
    nodes: nodesOut,
    wires: wiresOut,
    junctions: junctionsOut,
    constants: constantsOut,
    layers: layersOut,
    dummies: dummiesOut,
  }
}

export default layoutGraph

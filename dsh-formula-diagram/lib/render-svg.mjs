/**
 * Formula Diagram — standalone SVG renderer (v0.2).
 *
 * Consumes a Layout from layout.mjs (DESIGN.md §2.3 + v0.2 additions) and
 * returns one self-contained `<svg>` string: white paper, near-black line-art,
 * no theme colours, no external fonts/scripts/links, no `<foreignObject>`, no
 * CSS variables. Every label, title and attribute is escaped with `escapeXml`;
 * user text can never break the document.
 *
 * Two style profiles (layout.style):
 *   clean (default, byte-identical to v0.1):
 *     white paper, ink #111111, 2.2 px strokes, 4 px rounded wire corners,
 *     rounded blocks (rx 9), open-V arrowheads 9.5/4.8, junction dots r 3.6,
 *     ×/+/− stroked circles, DFF with D/Q/clk + clock triangle; input labels in
 *     italic serif math, outputs/blocks/const pins in upright Open Sans.
 *   reference (hand-drawn look, graph @style reference):
 *     sharp corners (wire radius 0, block/DFF rx 0), 2.6 px strokes, larger
 *     arrowheads 12/6 and dots r 4.4; ALL node/wire labels use the embedded
 *     Comic Neue Bold hand face (FONT_HAND, weight 400, italic off) with
 *     HAND_FONT_CSS embedded once in a `<style>` element; the root carries
 *     data-style="reference". Page title/desc stay plain accessible metadata.
 *
 * DFF controls (both styles, geometry from layout.mjs `dffControlGeometry`):
 *   base DFF (no en/rst, width 1, clock 'clk'): v0.1 symbol; extended DFF:
 *   112×88 with `[W-1:0]` bus annotation, D/Q bus slashes, optional EN stub
 *   (left) and RST stub (bottom) with their signal names. The optional pins
 *   are symbol stubs only — no wires are routed to them.
 *
 * Layout fields used: width, height, title, style, nodes[], wires[],
 * junctions[], constants[]; node.ports, node.fontSize, node.labelKind,
 * node.clock/width/en/rst (DFF); constants[].fontSize/width/height.
 */
import {
  FONT_HAND,
  FONT_MATH,
  FONT_SANS,
  escapeXml,
  measureLabel,
  parseLabelMarkup,
  plainLabel,
} from './text.mjs'
import { HAND_FONT_CSS } from './hand-font.mjs'
import { dffControlGeometry } from './layout.mjs'

/** Ink colour. */
export const SVG_INK = '#111111'
/** Paper colour. */
export const SVG_PAPER = '#ffffff'
/** Clean-style stroke width (px). */
export const SVG_STROKE = 2.2
/** Clean-style corner radius for wire bends (px). */
export const SVG_WIRE_RADIUS = 4
/** Clean-style open-V arrowhead length and half width (px). */
export const SVG_ARROW_LENGTH = 9.5
export const SVG_ARROW_HALF = 4.8
/** Clean-style junction dot radius (px). */
export const SVG_DOT_RADIUS = 3.6

/**
 * Per-style drawing constants. `clean` reproduces v0.1 byte for byte;
 * `reference` is the hand-drawn reference look (matches render-tikz's
 * tikzStyle: stroke 1.6pt ≈ 2.6 px, arrow 12/6 px, dot 4.4 px, sharp corners).
 */
export const SVG_STYLES = {
  clean: {
    hand: false,
    stroke: 2.2,
    wireRadius: 4,
    constStubRadius: 3,
    blockRadius: 9,
    dffRadius: 9,
    arrowLength: 9.5,
    arrowHalf: 4.8,
    dotRadius: 3.6,
    blockLineHeight: 24,
    pinWeight: 700,
    clockWeight: 600,
    tagWeight: 700,
    nameWeight: 500,
    widthWeight: 600,
    blockWeight: 500,
    constWeight: 500,
  },
  reference: {
    hand: true,
    stroke: 2.6,
    wireRadius: 0,
    constStubRadius: 0,
    blockRadius: 0,
    dffRadius: 0,
    arrowLength: 12,
    arrowHalf: 6,
    dotRadius: 4.4,
    blockLineHeight: 34,
    pinWeight: 400,
    clockWeight: 400,
    tagWeight: 400,
    nameWeight: 400,
    widthWeight: 400,
    blockWeight: 400,
    constWeight: 400,
  },
}

const INK = SVG_INK
const PAPER = SVG_PAPER
const DEFAULT_LOOK = SVG_STYLES.clean

/** Compact deterministic number formatting. */
function n(value) {
  const num = Number.isFinite(value) ? Math.round(value * 100) / 100 : 0
  return Object.is(num, -0) ? '0' : String(num)
}

function fin(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback
}

/** measureLabel options for a look/style. */
function measureOptions(look) {
  return look.hand ? { font: 'hand' } : { font: 'clean' }
}

/**
 * Font attributes for a text role. In the reference/hand style every node and
 * wire label uses FONT_HAND with weight 400 and normal style (the embedded face
 * is already bold; math labels are not italic in the hand style).
 */
function fontAttrs(role, weight, look = DEFAULT_LOOK) {
  if (look.hand) {
    return `font-family="${escapeXml(FONT_HAND)}" font-weight="400" font-style="normal" fill="${INK}"`
  }
  const family = role === 'math' ? FONT_MATH : FONT_SANS
  return `font-family="${escapeXml(family)}" font-weight="${weight}" font-style="${role === 'math' ? 'italic' : 'normal'}" fill="${INK}"`
}

/**
 * Render one label line with `_`/`^` scripts as tspans.
 * @param {string} line - markup for one line.
 * @param {number} x - horizontal anchor.
 * @param {number} baseline - baseline y.
 * @param {number} fontSize
 * @param {'math'|'text'} role
 * @param {number} weight
 * @param {'start'|'middle'|'end'} [anchor]
 * @param {object} [look]
 */
function markupLine(line, x, baseline, fontSize, role, weight, anchor = 'middle', look = DEFAULT_LOOK) {
  const runs = parseLabelMarkup(line)
  if (runs.length === 0) return ''
  const scriptSize = Math.round(fontSize * 0.72 * 100) / 100
  const subShift = Math.round(fontSize * 0.26 * 100) / 100
  const supShift = Math.round(-fontSize * 0.38 * 100) / 100
  let offset = 0
  let spans = ''
  for (const run of runs) {
    if (run.text === '') continue
    let dy = 0
    let size = fontSize
    if (run.kind === 'base') {
      dy = -offset
      offset = 0
    } else {
      const target = run.kind === 'sub' ? subShift : supShift
      dy = target - offset
      offset = target
      size = scriptSize
    }
    spans += `<tspan dy="${n(dy)}" font-size="${n(size)}">${escapeXml(run.text)}</tspan>`
  }
  return `<text x="${n(x)}" y="${n(baseline)}" text-anchor="${anchor}" ${fontAttrs(role, weight, look)} font-size="${n(fontSize)}">${spans}</text>`
}

/** Render one plain (non-markup) label line. */
function plainLine(text, x, baseline, fontSize, weight, role = 'text', anchor = 'middle', look = DEFAULT_LOOK) {
  return `<text x="${n(x)}" y="${n(baseline)}" text-anchor="${anchor}" ${fontAttrs(role, weight, look)} font-size="${n(fontSize)}">${escapeXml(text)}</text>`
}

/**
 * Render a label that may contain markup. Lines without `_`/`^` are written as
 * a single plain text node (keeping v0.1 clean output byte-identical); lines
 * with scripts become tspan runs (same semantics as `\textsubscript` in TikZ).
 */
function plainOrMarkupLine(text, x, baseline, fontSize, role, weight, anchor = 'middle', look = DEFAULT_LOOK) {
  const raw = String(text ?? '')
  if (/[_^]/.test(raw)) return markupLine(raw, x, baseline, fontSize, role, weight, anchor, look)
  return plainLine(raw, x, baseline, fontSize, weight, role, anchor, look)
}

/**
 * Baseline y positions for a label box node (input / output / const source).
 * Mirrors layout.mjs's `labelBox` sizing (same text.mjs measurements/font).
 */
function labelBaselines(node, look = DEFAULT_LOOK) {
  const fs = Number.isFinite(node.fontSize) ? node.fontSize : 22
  const role = node.labelKind === 'text' ? 'text' : 'math'
  const label = String(node.label ?? '')
  const lines = Array.isArray(node.labelLines) && node.labelLines.length > 0
    ? node.labelLines
    : label.split('\n')
  const measured = measureLabel(label, role, fs, measureOptions(look))
  const lineHeight = fs * 1.28
  const top = fin(node.y) - measured.height / 2
  return {
    fs,
    role,
    lines,
    baselines: lines.map((_, i) => top + (i + 0.5) * lineHeight + 0.36 * fs),
  }
}

/** Rounded-corner path through an orthogonal polyline (radius 0 = sharp). */
export function roundedWirePath(points, radius = SVG_WIRE_RADIUS) {
  const pts = []
  for (const p of Array.isArray(points) ? points : []) {
    if (p === null || typeof p !== 'object') continue
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    const last = pts[pts.length - 1]
    if (last !== undefined && Math.abs(last.x - p.x) < 1e-6 && Math.abs(last.y - p.y) < 1e-6) continue
    pts.push({ x: p.x, y: p.y })
  }
  if (pts.length === 0) return ''
  if (pts.length === 1) return `M ${n(pts[0].x)} ${n(pts[0].y)}`
  if (!(radius > 0)) {
    // Sharp corners (reference style): straight line segments only.
    let d = `M ${n(pts[0].x)} ${n(pts[0].y)}`
    for (let i = 1; i < pts.length; i += 1) d += ` L ${n(pts[i].x)} ${n(pts[i].y)}`
    return d
  }
  let d = `M ${n(pts[0].x)} ${n(pts[0].y)}`
  let from = pts[0]
  for (let i = 1; i < pts.length - 1; i += 1) {
    const cur = pts[i]
    const next = pts[i + 1]
    const inDx = cur.x - from.x
    const inDy = cur.y - from.y
    const outDx = next.x - cur.x
    const outDy = next.y - cur.y
    // Collinear pass-through: no corner needed.
    if ((Math.abs(inDx) < 1e-6 && Math.abs(outDx) < 1e-6) || (Math.abs(inDy) < 1e-6 && Math.abs(outDy) < 1e-6)) continue
    const inLen = Math.hypot(inDx, inDy)
    const outLen = Math.hypot(outDx, outDy)
    if (inLen < 1e-6 || outLen < 1e-6) continue
    const r = Math.min(radius, inLen / 2, outLen / 2)
    const ex = cur.x - (inDx / inLen) * r
    const ey = cur.y - (inDy / inLen) * r
    const sx = cur.x + (outDx / outLen) * r
    const sy = cur.y + (outDy / outLen) * r
    d += ` L ${n(ex)} ${n(ey)} Q ${n(cur.x)} ${n(cur.y)} ${n(sx)} ${n(sy)}`
    from = { x: sx, y: sy }
  }
  const last = pts[pts.length - 1]
  d += ` L ${n(last.x)} ${n(last.y)}`
  return d
}

/** Open-V arrowhead at the last polyline point, pointing along the last segment. */
function arrowhead(points, look = DEFAULT_LOOK, { className = 'fd-arrowhead' } = {}) {
  const length = look.arrowLength
  const half = look.arrowHalf
  const pts = []
  for (const p of Array.isArray(points) ? points : []) {
    if (p === null || typeof p !== 'object') continue
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue
    const last = pts[pts.length - 1]
    if (last !== undefined && Math.abs(last.x - p.x) < 1e-6 && Math.abs(last.y - p.y) < 1e-6) continue
    pts.push({ x: p.x, y: p.y })
  }
  if (pts.length < 2) return ''
  const tip = pts[pts.length - 1]
  let prev = pts[0]
  for (let i = pts.length - 2; i >= 0; i -= 1) {
    if (Math.hypot(tip.x - pts[i].x, tip.y - pts[i].y) > 1e-6) {
      prev = pts[i]
      break
    }
  }
  const dx = tip.x - prev.x
  const dy = tip.y - prev.y
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return ''
  const ux = dx / len
  const uy = dy / len
  const bx = tip.x - ux * length
  const by = tip.y - uy * length
  const px = -uy
  const py = ux
  const ax = bx + px * half
  const ay = by + py * half
  const cx = bx - px * half
  const cy = by - py * half
  return `<path class="${className}" d="M ${n(ax)} ${n(ay)} L ${n(tip.x)} ${n(tip.y)} L ${n(cx)} ${n(cy)}" fill="none" stroke="${INK}" stroke-width="${n(look.stroke)}" stroke-linecap="round" stroke-linejoin="round"/>`
}

/** Bare label node: input, output or const source. */
function labelNode(node, look) {
  const { fs, role, lines, baselines } = labelBaselines(node, look)
  const aria = plainLabel(node.label ?? '')
  const weight = role === 'math' ? 400 : 500
  const x = fin(node.x)
  let inner = ''
  lines.forEach((line, i) => {
    inner += markupLine(line, x, baselines[i], fs, role, weight, 'middle', look)
  })
  const kindClass = node.kind === 'input'
    ? 'fd-input'
    : node.kind === 'output'
      ? 'fd-output'
      : 'fd-const-source'
  return `<g class="fd-node ${kindClass}" data-node-id="${escapeXml(node.id ?? '')}" role="img" aria-label="${escapeXml(aria)}">`
    + `<title>${escapeXml(aria)}</title>${inner}</g>`
}

/** Circle operator: ×, + or − drawn as strokes inside a white circle. */
function opNode(node, look) {
  const r = Math.min(fin(node.w, 54), fin(node.h, 54)) / 2
  const cx = fin(node.x)
  const cy = fin(node.y)
  const glyph = String(node.symbol ?? '')
  // Symbol half-extent: v0.1 clean uses 0.36*r (stroked, byte-identical to
  // v0.1); reference/hand uses a bolder 0.48*r half-extent so the × / + / −
  // reads as a hand-drawn cross inside the larger circle.
  const t = r * (look.hand ? 0.48 : 0.36)
  let strokes = ''
  let aria = 'operator'
  if (glyph === '×' || glyph === '*' || glyph === 'x') {
    aria = 'multiplier'
    strokes = `M ${n(cx - t)} ${n(cy - t)} L ${n(cx + t)} ${n(cy + t)} M ${n(cx - t)} ${n(cy + t)} L ${n(cx + t)} ${n(cy - t)}`
  } else if (glyph === '+' || glyph === '＋') {
    aria = 'adder'
    strokes = `M ${n(cx - t)} ${n(cy)} L ${n(cx + t)} ${n(cy)} M ${n(cx)} ${n(cy - t)} L ${n(cx)} ${n(cy + t)}`
  } else if (glyph === '−' || glyph === '-' || glyph === '–') {
    aria = 'subtractor'
    strokes = `M ${n(cx - t)} ${n(cy)} L ${n(cx + t)} ${n(cy)}`
  }
  const stroke = n(look.stroke)
  let inner = `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${PAPER}" stroke="${INK}" stroke-width="${stroke}"/>`
  if (strokes !== '') {
    inner += `<path class="fd-symbol" d="${strokes}" fill="none" stroke="${INK}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`
  } else if (glyph !== '') {
    inner += plainLine(glyph, cx, cy + 7, 22, 500, 'text', 'middle', look)
  }
  return `<g class="fd-node fd-op" data-node-id="${escapeXml(node.id ?? '')}" role="img" aria-label="${aria}">`
    + `<title>${escapeXml(glyph || aria)}</title>${inner}</g>`
}

/** Rounded (or sharp, in reference style) block: plain or composite. */
function blockNode(node, look) {
  const x = fin(node.x)
  const y = fin(node.y)
  const w = fin(node.w, 96)
  const h = fin(node.h, 50)
  const left = x - w / 2
  const top = y - h / 2
  const fs = Number.isFinite(node.fontSize) ? node.fontSize : 18
  const lines = Array.isArray(node.labelLines) && node.labelLines.length > 0
    ? node.labelLines.map(line => String(line))
    : [String(node.label ?? '')]
  const aria = lines.join(' ').replace(/\s+/g, ' ').trim()
  const composite = node.blockStyle === 'composite' && lines.length >= 2
  const stroke = n(look.stroke)
  const lineH = look.blockLineHeight
  let inner = `<rect x="${n(left)}" y="${n(top)}" width="${n(w)}" height="${n(h)}" rx="${n(look.blockRadius)}" ry="${n(look.blockRadius)}" fill="${PAPER}" stroke="${INK}" stroke-width="${stroke}"/>`
  if (composite) {
    // Divider at the centre; each label is centred in its half (y ± h/4).
    inner += `<path class="fd-divider" d="M ${n(left)} ${n(y)} L ${n(left + w)} ${n(y)}" fill="none" stroke="${INK}" stroke-width="${stroke}" stroke-linecap="round"/>`
    inner += plainLine(lines[0], x, y - h / 4 + fs * 0.35, fs, look.blockWeight, 'text', 'middle', look)
    const rest = lines.slice(1)
    rest.forEach((line, i) => {
      const cy = y + h / 4 + (i - (rest.length - 1) / 2) * lineH
      inner += plainLine(line, x, cy + fs * 0.35, fs, look.blockWeight, 'text', 'middle', look)
    })
  } else {
    lines.forEach((line, i) => {
      const cy = y + (i - (lines.length - 1) / 2) * lineH
      inner += plainLine(line, x, cy + fs * 0.35, fs, look.blockWeight, 'text', 'middle', look)
    })
  }
  return `<g class="fd-node fd-block" data-node-id="${escapeXml(node.id ?? '')}" role="img" aria-label="${escapeXml(aria)}">`
    + `<title>${escapeXml(aria)}</title>${inner}</g>`
}

/**
 * D flip-flop symbol. Geometry (box, D/Q ports, clock triangle, D/Q/clock
 * labels, `[W-1:0]`, bus slashes, EN/RST stubs and names) comes from
 * layout.mjs's dffControlGeometry so SVG, TikZ and fragments agree.
 */
function dffNode(node, look, styleName) {
  const geom = dffControlGeometry(node, { style: styleName })
  const stroke = n(look.stroke)
  const left = geom.left
  const top = geom.top
  const w = geom.right - geom.left
  const h = geom.bottom - geom.top
  let inner = `<rect x="${n(left)}" y="${n(top)}" width="${n(w)}" height="${n(h)}" rx="${n(look.dffRadius)}" ry="${n(look.dffRadius)}" fill="${PAPER}" stroke="${INK}" stroke-width="${stroke}"/>`
  // Edge-trigger triangle (open, base on the left edge, apex pointing inward).
  inner += `<path class="fd-clock" d="${geom.triangle.d}" fill="none" stroke="${INK}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`
  // D / Q pin labels, then the clock label.
  inner += plainOrMarkupLine(geom.dLabel.text, geom.dLabel.x, geom.dLabel.baselineY, geom.dLabel.fontSize, 'text', look.pinWeight, geom.dLabel.anchor, look)
  inner += plainOrMarkupLine(geom.qLabel.text, geom.qLabel.x, geom.qLabel.baselineY, geom.qLabel.fontSize, 'text', look.pinWeight, geom.qLabel.anchor, look)
  inner += plainOrMarkupLine(geom.clock.text, geom.clock.x, geom.clock.baselineY, geom.clock.fontSize, 'text', look.clockWeight, geom.clock.anchor, look)
  // Multibit annotation `[W-1:0]`.
  if (geom.widthLabel !== null) {
    inner += plainOrMarkupLine(geom.widthLabel.text, geom.widthLabel.x, geom.widthLabel.baselineY, geom.widthLabel.fontSize, 'text', look.widthWeight, geom.widthLabel.anchor, look)
  }
  // EN pin: short stub on the lower-left edge + internal tag + external name.
  if (geom.en !== null) {
    const [a, b] = geom.en.stub
    inner += `<path class="fd-en-stub" d="M ${n(a.x)} ${n(a.y)} L ${n(b.x)} ${n(b.y)}" fill="none" stroke="${INK}" stroke-width="${stroke}" stroke-linecap="round"/>`
    inner += plainOrMarkupLine(geom.en.tag.text, geom.en.tag.x, geom.en.tag.baselineY, geom.en.tag.fontSize, 'text', look.tagWeight, geom.en.tag.anchor, look)
    inner += plainOrMarkupLine(geom.en.name.text, geom.en.name.x, geom.en.name.baselineY, geom.en.name.fontSize, 'text', look.nameWeight, geom.en.name.anchor, look)
  }
  // RST pin: short stub at the bottom centre + internal tag + external name.
  if (geom.rst !== null) {
    const [a, b] = geom.rst.stub
    inner += `<path class="fd-rst-stub" d="M ${n(a.x)} ${n(a.y)} L ${n(b.x)} ${n(b.y)}" fill="none" stroke="${INK}" stroke-width="${stroke}" stroke-linecap="round"/>`
    inner += plainOrMarkupLine(geom.rst.tag.text, geom.rst.tag.x, geom.rst.tag.baselineY, geom.rst.tag.fontSize, 'text', look.tagWeight, geom.rst.tag.anchor, look)
    inner += plainOrMarkupLine(geom.rst.name.text, geom.rst.name.x, geom.rst.name.baselineY, geom.rst.name.fontSize, 'text', look.nameWeight, geom.rst.name.anchor, look)
  }
  return `<g class="fd-node fd-dff" data-node-id="${escapeXml(node.id ?? '')}" role="img" aria-label="D flip-flop">`
    + `<title>D flip-flop</title>${inner}</g>`
}

function renderNode(node, look, styleName) {
  if (node === null || typeof node !== 'object') return ''
  switch (node.kind) {
    case 'input':
    case 'output':
    case 'const':
      return labelNode(node, look)
    case 'mul':
    case 'add':
      return opNode(node, look)
    case 'dff':
      return dffNode(node, look, styleName)
    case 'block':
      return blockNode(node, look)
    default: {
      // Unknown node kind: neutral box so nothing disappears silently.
      const fallback = {
        ...node,
        kind: 'block',
        labelLines: Array.isArray(node.labelLines) && node.labelLines.length > 0
          ? node.labelLines
          : [String(node.label ?? '')],
      }
      return blockNode(fallback, look)
    }
  }
}

function wireSvg(wire, look) {
  if (wire === null || typeof wire !== 'object') return ''
  const points = Array.isArray(wire.points) ? wire.points : []
  if (points.length < 2) return ''
  const cls = wire.feedback === true ? 'fd-wire fd-wire--feedback' : 'fd-wire'
  const d = roundedWirePath(points, look.wireRadius)
  let inner = `<path class="fd-wire-line" d="${d}" fill="none" stroke="${INK}" stroke-width="${n(look.stroke)}" stroke-linecap="round" stroke-linejoin="round"/>`
  if (wire.arrow !== false) inner += arrowhead(points, look)
  const feedbackAttr = wire.feedback === true ? ' true' : ' false'
  return `<g class="${cls}" data-wire-id="${escapeXml(wire.id ?? '')}" data-feedback="${feedbackAttr.trim()}">${inner}</g>`
}

function constantSvg(pin, look) {
  if (pin === null || typeof pin !== 'object') return ''
  const fs = Number.isFinite(pin.fontSize) ? pin.fontSize : 18
  const text = String(pin.text ?? '')
  const stub = Array.isArray(pin.stub) ? pin.stub : []
  const stroke = n(look.stroke)
  let inner = ''
  if (stub.length >= 2) {
    inner += `<path class="fd-const-stub" d="${roundedWirePath(stub, look.constStubRadius)}" fill="none" stroke="${INK}" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round"/>`
    inner += arrowhead(stub, look)
  }
  const x = fin(pin.x)
  const y = fin(pin.y)
  inner += plainLine(text, x, y + fs * 0.35, fs, look.constWeight, 'text', 'middle', look)
  const aria = text
  return `<g class="fd-constant" data-node-id="${escapeXml(pin.nodeId ?? '')}" data-port="${n(pin.port)}" role="img" aria-label="${escapeXml(aria)}">`
    + `<title>${escapeXml(aria)}</title>${inner}</g>`
}

function describeDiagram(nodes) {
  const inputLabels = nodes.filter(node => node.kind === 'input').map(node => plainLabel(node.label ?? '')).filter(Boolean)
  const outputLabels = nodes.filter(node => node.kind === 'output').map(node => plainLabel(node.label ?? '')).filter(Boolean)
  const bits = []
  if (inputLabels.length > 0) bits.push(`inputs ${inputLabels.join(', ')}`)
  if (outputLabels.length > 0) bits.push(`outputs ${outputLabels.join(', ')}`)
  return bits.length > 0 ? `Signal-flow block diagram: ${bits.join('; ')}.` : 'Signal-flow block diagram.'
}

/**
 * Render a Layout as a standalone SVG document.
 * @param {object} layout - Layout from layoutGraph (DESIGN.md §2.3 + v0.2).
 * @returns {string} standalone `<svg ...>...</svg>` text.
 */
export function renderSvg(layout) {
  const L = layout !== null && typeof layout === 'object' ? layout : {}
  const styleName = L.style === 'reference' ? 'reference' : 'clean'
  const look = SVG_STYLES[styleName]
  const nodes = (Array.isArray(L.nodes) ? L.nodes : []).filter(node => node !== null && typeof node === 'object')
  const wires = (Array.isArray(L.wires) ? L.wires : []).filter(wire => wire !== null && typeof wire === 'object')
  const junctions = (Array.isArray(L.junctions) ? L.junctions : []).filter(dot =>
    dot !== null && typeof dot === 'object' && Number.isFinite(dot.x) && Number.isFinite(dot.y))
  const constants = (Array.isArray(L.constants) ? L.constants : []).filter(pin => pin !== null && typeof pin === 'object')
  const width = Math.max(1, Math.ceil(Number.isFinite(L.width) ? L.width : 120))
  const height = Math.max(1, Math.ceil(Number.isFinite(L.height) ? L.height : 80))
  const rawTitle = typeof L.title === 'string' ? L.title.trim() : ''
  const title = rawTitle !== '' ? rawTitle : 'Formula diagram'
  const styleAttr = look.hand ? ' data-style="reference"' : ''

  const out = []
  out.push('<?xml version="1.0" encoding="UTF-8"?>')
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(title)}"${styleAttr}>`)
  out.push(`<title>${escapeXml(title)}</title>`)
  out.push(`<desc>${escapeXml(describeDiagram(nodes))}</desc>`)
  // The hand face is embedded once, only for the reference style (clean output
  // carries no <style> element at all so v0.1 SVGs stay byte-identical).
  if (look.hand) out.push(`<style>${HAND_FONT_CSS}</style>`)
  out.push(`<rect class="fd-paper" x="0" y="0" width="${width}" height="${height}" fill="${PAPER}"/>`)

  out.push('<g class="fd-nodes">')
  for (const node of nodes) {
    const rendered = renderNode(node, look, styleName)
    if (rendered !== '') out.push(rendered)
  }
  out.push('</g>')

  out.push('<g class="fd-wires">')
  for (const wire of wires) out.push(wireSvg(wire, look))
  out.push('</g>')

  out.push('<g class="fd-junctions">')
  for (const dot of junctions) {
    out.push(`<circle class="fd-junction" cx="${n(dot.x)}" cy="${n(dot.y)}" r="${n(look.dotRadius)}" fill="${INK}"/>`)
  }
  out.push('</g>')

  // Bus slashes sit on top of the D/Q wires of multibit DFFs.
  const busSlashes = []
  for (const node of nodes) {
    if (node.kind !== 'dff') continue
    const geom = dffControlGeometry(node, { style: styleName })
    for (const slash of geom.busSlashes) busSlashes.push(slash)
  }
  if (busSlashes.length > 0) {
    out.push('<g class="fd-bus-slashes">')
    for (const slash of busSlashes) {
      out.push(`<path class="fd-bus-slash" d="M ${n(slash.x1)} ${n(slash.y1)} L ${n(slash.x2)} ${n(slash.y2)}" fill="none" stroke="${INK}" stroke-width="${n(look.stroke)}" stroke-linecap="round"/>`)
    }
    out.push('</g>')
  }

  out.push('<g class="fd-constants">')
  for (const pin of constants) {
    const rendered = constantSvg(pin, look)
    if (rendered !== '') out.push(rendered)
  }
  out.push('</g>')

  out.push('</svg>')
  return out.join('\n') + '\n'
}

export default renderSvg

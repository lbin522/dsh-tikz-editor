/**
 * Formula Diagram — self-contained TikZ fragment for insertion into an
 * existing figure (TikZ editor "Insert into current figure").
 *
 * The fragment is a sequence of plain TikZ statements only: no preamble, no
 * `\usetikzlibrary`, no custom styles, no `\begin{tikzpicture}`. That lets the
 * TikZ editor insert it at the view centre and keep it editable. Coordinates
 * are millimetres, centred on (0, 0), y-up; the target figure is expected to
 * use the project convention `[x=1mm, y=1mm]`. Arrowheads are drawn as open
 * V strokes so the fragment does not need the arrows.meta library.
 *
 * Reference style (Comic Neue Bold) labels are emitted as glyph fill paths
 * (lib/hand-paths.mjs), so the inserted diagram keeps the hand face without
 * changing the target document's preamble. Characters outside the bundled
 * Latin face fall back to a bold sans text node.
 */
import { latexLabel, MM_PER_PX, PT_PER_PX } from './render-tikz.mjs'
import { dffControlGeometry } from './layout.mjs'
import { handTextToTikzPaths, handMarkupWidth } from './hand-paths.mjs'

function n(value) {
  const rounded = Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

function lim(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback
}

/** Inline font selection (no custom style names). */
function font(sizePx, { hand = false, sans = true, leading = undefined } = {}) {
  const pt = Math.max(4, (Number.isFinite(sizePx) ? sizePx : 18) * PT_PER_PX)
  const lead = pt * (leading ?? (hand ? 1.28 : 1.22))
  const family = hand ? '\\sffamily\\bfseries' : sans ? '\\sffamily' : ''
  return `${family}\\fontsize{${n(pt)}}{${n(lead)}}\\selectfont`
}

const NODE_OPTS = 'anchor=center, inner sep=0pt, outer sep=0pt, align=center, text=black'

export function renderTikzFragment(layout, options = {}) {
  const nodes = Array.isArray(layout?.nodes) ? layout.nodes : []
  const wires = Array.isArray(layout?.wires) ? layout.wires : []
  const junctions = Array.isArray(layout?.junctions) ? layout.junctions : []
  const constants = Array.isArray(layout?.constants) ? layout.constants : []
  const width = lim(layout?.width)
  const height = lim(layout?.height)
  const hand = layout?.style === 'reference'
  const S = MM_PER_PX
  const X = x => (lim(x) - width / 2) * S
  const Y = y => (height / 2 - lim(y)) * S
  const P = (x, y) => `(${n(X(x))}, ${n(Y(y))})`
  const lineW = hand ? '1.6pt' : '1.3pt'
  const wireRadius = hand ? '0mm' : '0.8mm'
  const blockRadius = hand ? '0mm' : '1.7mm'
  const dffRadius = hand ? '0mm' : '1.2mm'
  const arrowLen = hand ? 12 : 9.5
  const arrowHalf = hand ? 6 : 4.8
  const dotR = hand ? 4.4 : 3.6
  const parts = []
  const handOrigin = { x: width / 2, y: height / 2 }

  const lineOpts = (extra = '') => `line width=${lineW}, draw=black, line cap=round, line join=${hand ? 'miter' : 'round'}${extra}`
  const wireDraw = (pts, extra = '') => {
    if (pts.length < 2) return
    parts.push(`\\draw[${lineOpts(` , rounded corners=${wireRadius}${extra}`)}] ${pts.map(p => P(p.x, p.y)).join(' -- ')};`)
  }
  const arrowHead = (pts) => {
    if (pts.length < 2) return
    const tip = pts[pts.length - 1]
    let prev = pts[0]
    for (let i = pts.length - 2; i >= 0; i -= 1) {
      if (Math.hypot(tip.x - pts[i].x, tip.y - pts[i].y) > 1e-6) { prev = pts[i]; break }
    }
    const dx = tip.x - prev.x
    const dy = tip.y - prev.y
    const len = Math.hypot(dx, dy)
    if (len < 1e-6) return
    const ux = dx / len
    const uy = dy / len
    const bx = tip.x - ux * arrowLen
    const by = tip.y - uy * arrowLen
    const px = -uy
    const py = ux
    const a = { x: bx + px * arrowHalf, y: by + py * arrowHalf }
    const c = { x: bx - px * arrowHalf, y: by - py * arrowHalf }
    parts.push(`\\draw[${lineOpts()}] ${P(a.x, a.y)} -- ${P(tip.x, tip.y)} -- ${P(c.x, c.y)};`)
  }
  const cleanPoints = (input) => {
    const out = []
    for (const point of Array.isArray(input) ? input : []) {
      if (point === null || typeof point !== 'object' || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
      const last = out[out.length - 1]
      if (last !== undefined && Math.abs(last.x - point.x) < 1e-6 && Math.abs(last.y - point.y) < 1e-6) continue
      out.push({ x: point.x, y: point.y })
    }
    return out
  }

  // ---- wires and arrowheads ------------------------------------------------
  for (const wire of wires) {
    const pts = cleanPoints(wire?.points)
    if (pts.length < 2) continue
    wireDraw(pts)
    if (wire.arrow !== false) arrowHead(pts)
  }
  for (const junction of junctions) {
    if (!Number.isFinite(junction?.x) || !Number.isFinite(junction?.y)) continue
    parts.push(`\\fill[black] ${P(junction.x, junction.y)} circle [radius=${n(dotR * S)}mm];`)
  }

  // ---- node labels ---------------------------------------------------------
  const ANCHOR = { middle: 'center', start: 'west', end: 'east' }
  /**
   * Place one label. In the reference style the bundled hand face is emitted as
   * TikZ glyph paths (font-independent, so the fragment needs no font package);
   * clean labels stay text nodes. `boxCenter` uses the label-box vertical centre
   * convention of input/output labels; otherwise centerY is the visual centre
   * of a single line (baseline = centerY + 0.35*fs), matching render-svg.
   */
  const labelAt = (text, x, centerY, size, {
    role = 'text', hand: needHand = hand, anchor = 'middle', boxCenter = false,
  } = {}) => {
    const anchorOpt = anchor === 'middle' ? 'anchor=center' : `anchor=${ANCHOR[anchor] ?? 'center'}`
    if (needHand) {
      let centerX = x
      if (anchor !== 'middle') {
        const w = handMarkupWidth(text, role, size).width
        centerX = anchor === 'start' ? x + w / 2 : x - w / 2
      }
      const opts = { unit: 'mm', yUp: true, origin: handOrigin }
      let result
      if (boxCenter) {
        result = handTextToTikzPaths(text, role, size, centerX, centerY, { ...opts, center: true })
      } else {
        result = handTextToTikzPaths(text, role, size, centerX, centerY + 0.35 * size, opts)
      }
      if (result.fallback !== true && result.tikz.trim() !== '') {
        parts.push(result.tikz.trim())
        return
      }
      // Unsupported characters (e.g. Greek outside Latin-1): fall back to a
      // text node in the bold sans face.
    }
    const label = latexLabel(text, role, needHand)
    const sans = role !== 'math'
    const opts = NODE_OPTS.replace('anchor=center', anchorOpt)
    parts.push(`\\node[${opts}, font=${font(size, { hand: needHand, sans })}] at ${P(x, centerY)} {${label}};`)
  }

  // ---- constant pins -------------------------------------------------------
  for (const pin of constants) {
    const stub = cleanPoints(pin?.stub)
    if (stub.length >= 2) {
      wireDraw(stub)
      arrowHead(stub)
    }
    if (Number.isFinite(pin?.x) && Number.isFinite(pin?.y)) {
      const fs = Number.isFinite(pin.fontSize) ? pin.fontSize : 16
      labelAt(pin.text ?? '', pin.x, pin.y, fs, { role: 'text' })
    }
  }

  for (const node of nodes) {
    if (node === null || typeof node !== 'object') continue
    const x = Number(node.x)
    const y = Number(node.y)
    const w = Number(node.w)
    const h = Number(node.h)
    if (![x, y, w, h].every(Number.isFinite)) continue
    const left = x - w / 2
    const right = x + w / 2
    const top = y - h / 2
    const bottom = y + h / 2

    if (node.kind === 'input' || node.kind === 'output' || node.kind === 'const') {
      const role = node.kind === 'input' ? 'math' : node.labelKind === 'math' ? 'math' : 'text'
      const size = Number.isFinite(node.fontSize) ? node.fontSize : node.kind === 'input' ? 22 : 18
      labelAt(node.label ?? '', x, y, size, { role, boxCenter: true })
      continue
    }
    if (node.kind === 'mul' || node.kind === 'add') {
      const r = Math.min(w, h) / 2
      parts.push(`\\draw[${lineOpts()} , fill=white] ${P(x, y)} circle [radius=${n(r * S)}mm];`)
      const symbol = String(node.symbol ?? '')
      const half = r * (hand ? 0.48 : 0.36)
      let strokes = null
      if (symbol === '×' || symbol === '*' || symbol === 'x') {
        strokes = [
          [{ x: x - half, y: y - half }, { x: x + half, y: y + half }],
          [{ x: x - half, y: y + half }, { x: x + half, y: y - half }],
        ]
      } else if (symbol === '+' || symbol === '＋') {
        strokes = [
          [{ x: x - half, y }, { x: x + half, y }],
          [{ x, y: y - half }, { x, y: y + half }],
        ]
      } else if (symbol === '−' || symbol === '-' || symbol === '–') {
        strokes = [[{ x: x - half, y }, { x: x + half, y }]]
      }
      if (strokes !== null) {
        for (const [a, b] of strokes) parts.push(`\\draw[${lineOpts()}] ${P(a.x, a.y)} -- ${P(b.x, b.y)};`)
      } else if (symbol !== '') {
        const size = Number.isFinite(node.fontSize) ? node.fontSize : Math.max(20, r * 0.95)
        labelAt(symbol, x, y, size, { hand: false })
      }
      continue
    }
    if (node.kind === 'dff') {
      const geo = dffControlGeometry(node, { style: hand ? 'reference' : 'clean' })
      parts.push(`\\draw[${lineOpts(` , fill=white, rounded corners=${dffRadius}`)}] ${P(geo.left, geo.top)} rectangle ${P(geo.right, geo.bottom)};`)
      const tri = geo.triangle.points
      parts.push(`\\draw[${lineOpts()}] ${P(tri[0].x, tri[0].y)} -- ${P(tri[1].x, tri[1].y)} -- ${P(tri[2].x, tri[2].y)} -- cycle;`)
      labelAt('D', geo.dLabel.x, geo.dLabel.centerY, geo.dLabel.fontSize, { anchor: geo.dLabel.anchor })
      labelAt('Q', geo.qLabel.x, geo.qLabel.centerY, geo.qLabel.fontSize, { anchor: geo.qLabel.anchor })
      labelAt(geo.clock.text, geo.clock.x, geo.clock.centerY, geo.clock.fontSize)
      if (geo.widthLabel !== null) {
        labelAt(geo.widthLabel.text, geo.widthLabel.x, geo.widthLabel.centerY, geo.widthLabel.fontSize)
      }
      for (const slash of geo.busSlashes) {
        parts.push(`\\draw[${lineOpts()}] ${P(slash.x1, slash.y1)} -- ${P(slash.x2, slash.y2)};`)
      }
      if (geo.en !== null) {
        const en = geo.en
        parts.push(`\\draw[${lineOpts()}] ${P(en.stub[0].x, en.stub[0].y)} -- ${P(en.stub[1].x, en.stub[1].y)};`)
        labelAt('EN', en.tag.x, en.tag.centerY, en.tag.fontSize, { anchor: en.tag.anchor })
        labelAt(en.name.text, en.name.x, en.name.centerY, en.name.fontSize, { anchor: en.name.anchor })
      }
      if (geo.rst !== null) {
        const rst = geo.rst
        parts.push(`\\draw[${lineOpts()}] ${P(rst.stub[0].x, rst.stub[0].y)} -- ${P(rst.stub[1].x, rst.stub[1].y)};`)
        labelAt('RST', rst.tag.x, rst.tag.centerY, rst.tag.fontSize, { anchor: rst.tag.anchor })
        labelAt(rst.name.text, rst.name.x, rst.name.centerY, rst.name.fontSize, { anchor: rst.name.anchor })
      }
      continue
    }
    if (node.kind === 'block') {
      const size = Number.isFinite(node.fontSize) ? node.fontSize : 18
      const lines = Array.isArray(node.labelLines) && node.labelLines.length > 0
        ? node.labelLines.map(line => String(line))
        : [String(node.label ?? '')]
      parts.push(`\\draw[${lineOpts(` , fill=white, rounded corners=${blockRadius}`)}] ${P(left, top)} rectangle ${P(right, bottom)};`)
      if (node.blockStyle === 'composite' && lines.length >= 2) {
        parts.push(`\\draw[${lineOpts()}] ${P(left, y)} -- ${P(right, y)};`)
        labelAt(lines[0], x, y - h * 0.25, size)
        const rest = lines.slice(1)
        rest.forEach((line, i) => {
          const cy = y + h * 0.25 + (i - (rest.length - 1) / 2) * (hand ? 34 : 24)
          labelAt(line, x, cy, size)
        })
      } else {
        const lineSpacing = hand ? 34 : 24
        lines.forEach((line, i) => {
          const cy = y + (i - (lines.length - 1) / 2) * lineSpacing
          labelAt(line, x, cy, size)
        })
      }
      continue
    }
    // Unknown node kind: neutral box, never silently disappear.
    parts.push(`\\draw[${lineOpts(` , fill=white, rounded corners=${blockRadius}`)}] ${P(left, top)} rectangle ${P(right, bottom)};`)
    const size = Number.isFinite(node.fontSize) ? node.fontSize : 18
    const label = Array.isArray(node.labelLines) && node.labelLines.length > 0
      ? node.labelLines.join('\\n')
      : String(node.label ?? '')
    labelAt(label, x, y, size)
  }

  return `${parts.join('\n')}\n`
}

export default renderTikzFragment

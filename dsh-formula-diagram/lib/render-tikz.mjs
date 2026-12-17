/**
 * Formula Diagram — standalone TikZ export.
 *
 * The renderer consumes the same Layout as the SVG renderer, so the exported
 * figure has the same nodes, wires, labels and DFF symbols. Coordinates are
 * millimetres (MM_PER_PX per layout pixel, y-down via TikZ's y=-1mm), and the
 * document is self-contained: no project .sty files are required.
 *
 * Text labels come from lib/text.mjs markup: math-role labels become math mode
 * (`$f_{0}$`), text-role labels stay upright and use \textsubscript /
 * \textsuperscript. All user text is LaTeX-escaped.
 */
import { parseLabelMarkup } from './text.mjs'
import { dffControlGeometry } from './layout.mjs'

/** Millimetres per layout pixel. */
export const MM_PER_PX = 0.24
/** LaTeX points per layout pixel (for font sizes). */
export const PT_PER_PX = MM_PER_PX * 72.27 / 25.4
/** A paper colour, matched with the SVG renderer. */
export const INK = 'black'

const TEXT_ESCAPES = {
  '\\': '\\textbackslash{}',
  '{': '\\{',
  '}': '\\}',
  '$': '\\$',
  '&': '\\&',
  '#': '\\#',
  '%': '\\%',
  '_': '\\_',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
  '<': '\\textless{}',
  '>': '\\textgreater{}',
  '|': '\\textbar{}',
}

const MATH_ESCAPES = {
  '\\': '\\backslash{}',
  '{': '\\{',
  '}': '\\}',
  '$': '\\$',
  '&': '\\&',
  '#': '\\#',
  '%': '\\%',
  '_': '\\_',
  '~': '\\sim{}',
  '^': '\\hat{}',
  '|': '\\vert{}',
}

function escapeText(text) {
  let out = ''
  for (const ch of Array.from(String(text ?? ''))) out += TEXT_ESCAPES[ch] ?? ch
  return out
}

function escapeMath(text) {
  let out = ''
  for (const ch of Array.from(String(text ?? ''))) out += MATH_ESCAPES[ch] ?? ch
  return out
}

/**
 * Convert label markup to LaTeX text for a node with `align=center`.
 * Lines are separated by `\\`; math-role lines are individually wrapped.
 * In the hand/reference style labels are set in the Comic Neue text face
 * (upright, bold) regardless of role, so input labels become `\textsubscript`
 * runs instead of math italic.
 * @param {string} text
 * @param {'math'|'text'} role
 * @param {boolean} [hand]
 * @returns {string}
 */
export function latexLabel(text, role, hand = false) {
  const lines = String(text ?? '').split('\n')
  if (hand) {
    return lines.map(line => {
      let out = ''
      for (const run of parseLabelMarkup(line)) {
        if (run.kind === 'base') out += escapeText(run.text)
        else if (run.kind === 'sub') out += `\\textsubscript{${escapeText(run.text)}}`
        else out += `\\textsuperscript{${escapeText(run.text)}}`
      }
      return out === '' ? '\\mbox{}' : out
    }).join(' \\\\ ')
  }
  const rendered = lines.map(line => {
    const runs = parseLabelMarkup(line)
    if (role === 'math') {
      let out = ''
      for (const run of runs) {
        if (run.kind === 'base') out += escapeMath(run.text)
        else if (run.kind === 'sub') out += `_{${escapeMath(run.text)}}`
        else out += `^{${escapeMath(run.text)}}`
      }
      return out === '' ? '$\\,$' : `$${out}$`
    }
    let out = ''
    for (const run of runs) {
      if (run.kind === 'base') out += escapeText(run.text)
      else if (run.kind === 'sub') out += `\\textsubscript{${escapeText(run.text)}}`
      else out += `\\textsuperscript{${escapeText(run.text)}}`
    }
    return out === '' ? '\\mbox{}' : out
  })
  return rendered.join(' \\\\ ')
}

/** Plain block label lines (already humanised) to LaTeX. */
function latexLines(lines) {
  return lines.map(line => escapeText(line)).join(' \\\\ ')
}

/** Hand-style plain label line (text face; sub/sup markup is preserved). */
function handText(text) {
  let out = ''
  for (const run of parseLabelMarkup(text)) {
    if (run.kind === 'base') out += escapeText(run.text)
    else if (run.kind === 'sub') out += `\\textsubscript{${escapeText(run.text)}}`
    else out += `\\textsuperscript{${escapeText(run.text)}}`
  }
  return out === '' ? '\\mbox{}' : out
}

/** Hand-style block lines joined with LaTeX line breaks. */
function handLines(lines) {
  return lines.map(line => handText(line)).join(' \\\\ ')
}

/** Format a coordinate number compactly. */
function n(value) {
  const rounded = Math.round(value * 1000) / 1000
  return Object.is(rounded, -0) ? '0' : String(rounded)
}

/** Page-pixel point to TikZ coordinate (mm, y already inverted by the axis). */
function P(x, y) {
  return `(${n(x * MM_PER_PX)}, ${n(y * MM_PER_PX)})`
}

/** Font selection string for a layout font size in px. */
function font(sizePx, opts = {}) {
  const pt = Math.max(4, (Number.isFinite(sizePx) ? sizePx : 18) * PT_PER_PX)
  const leading = pt * (opts.leading ?? (opts.hand === true ? 1.28 : 1.22))
  const family = opts.hand === true ? '\\sffamily\\bfseries' : opts.sans === false ? '' : '\\sffamily'
  return `${family}\\fontsize{${n(pt)}}{${n(leading)}}\\selectfont`
}

/** Per-style drawing constants for the TikZ export (SVG mirrors these). */
function tikzStyle(layout) {
  const hand = layout?.style === 'reference'
  return {
    hand,
    stroke: hand ? '1.6pt' : '1.3pt',
    wireRadius: hand ? '0mm' : '0.8mm',
    blockRadius: hand ? '0mm' : '1.7mm',
    dffRadius: hand ? '0mm' : '1.2mm',
    arrowLength: hand ? '2.4mm' : '1.9mm',
    arrowWidth: hand ? '2.2mm' : '1.7mm',
    dotRadius: hand ? '1.06mm' : '0.75mm',
  }
}

function cleanComment(text, max = 260) {
  const one = String(text ?? '').replace(/\r/g, '').split('\n')[0]
  return one.length > max ? `${one.slice(0, max)}…` : one
}

function sourceComment(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n')
  const shown = []
  for (const line of lines.slice(0, 400)) shown.push(`% ${line.replace(/\r/g, '')}`)
  if (lines.length > 400) shown.push(`% … (${lines.length - 400} more source lines)`)
  return shown.join('\n')
}

/**
 * Render a Layout to a complete, compilable LaTeX document.
 * @param {object} layout - Layout from layoutGraph (see DESIGN.md §2.3).
 * @param {{source?: string}} [options]
 * @returns {string}
 */
export function renderTikz(layout, options = {}) {
  const nodes = Array.isArray(layout.nodes) ? layout.nodes : []
  const wires = Array.isArray(layout.wires) ? layout.wires : []
  const junctions = Array.isArray(layout.junctions) ? layout.junctions : []
  const constants = Array.isArray(layout.constants) ? layout.constants : []
  const title = cleanComment(layout.title || 'Formula diagram')
  const style = tikzStyle(layout)
  const hand = style.hand
  const parts = []

  parts.push(
    '% Formula Diagram v0.2.0 — generated TikZ',
    `% Title: ${title}`,
    '% This file is self-contained; edit freely or regenerate from the source below.',
    '%',
    '% ---- source ----------------------------------------------------------',
    sourceComment(options.source ?? ''),
    '% ----------------------------------------------------------------------',
    '\\documentclass[border=6mm]{standalone}',
    '\\usepackage{tikz}',
    '\\usepackage{amsmath}',
    ...hand ? ['\\usepackage[sfdefault]{comicneue}'] : [],
    '\\usetikzlibrary{arrows.meta}',
    '\\begin{document}',
    '\\begin{tikzpicture}[x=1mm,y=-1mm,',
    '  every node/.style={inner sep=0pt, outer sep=0pt},',
    `  line/.style={line width=${style.stroke}, draw=black, line cap=round, line join=round},`,
    `  wire/.style={line, rounded corners=${style.wireRadius}, -{Straight Barb[length=${style.arrowLength},width=${style.arrowWidth}]}},`,
    `  wireplain/.style={line, rounded corners=${style.wireRadius}},`,
    `  block/.style={line, fill=white, rounded corners=${style.blockRadius}},`,
    '  op/.style={line, fill=white},',
    `  dff/.style={line, fill=white, rounded corners=${style.dffRadius}},`,
    '  lbl/.style={anchor=center, align=center, text=black},',
    '  pinlbl/.style={anchor=center, align=center, text=black},',
    ']',
  )

  // ---- wires first, so nodes sit above wire ends --------------------------
  for (const wire of wires) {
    let pts = (Array.isArray(wire.points) ? wire.points : []).filter(point =>
      point !== null && typeof point === 'object' && Number.isFinite(point.x) && Number.isFinite(point.y))
    if (pts.length < 2) continue
    const compact = []
    for (const point of pts) {
      const last = compact[compact.length - 1]
      if (last === undefined || Math.abs(last.x - point.x) > 1e-6 || Math.abs(last.y - point.y) > 1e-6) compact.push(point)
    }
    if (compact.length < 2) continue
    const style = wire.arrow === false ? 'wireplain' : 'wire'
    parts.push(`\\draw[${style}] ${compact.map(point => P(point.x, point.y)).join(' -- ')};`)
  }

  for (const junction of junctions) {
    if (!Number.isFinite(junction.x) || !Number.isFinite(junction.y)) continue
    parts.push(`\\fill[black] ${P(junction.x, junction.y)} circle [radius=${style.dotRadius}];`)
  }

  // ---- constant pins ------------------------------------------------------
  for (const pin of constants) {
    const stub = (Array.isArray(pin.stub) ? pin.stub : []).filter(point =>
      point !== null && typeof point === 'object' && Number.isFinite(point.x) && Number.isFinite(point.y))
    if (stub.length >= 2) {
      parts.push(`\\draw[wire] ${stub.map(point => P(point.x, point.y)).join(' -- ')};`)
    }
    if (Number.isFinite(pin.x) && Number.isFinite(pin.y)) {
      const pinSize = Number.isFinite(pin.fontSize) ? pin.fontSize : 16
      parts.push(`\\node[lbl, font=${font(pinSize, { hand })}] at ${P(pin.x, pin.y)} {${hand ? handText(pin.text ?? '') : escapeText(pin.text ?? '')}};`)
    }
  }

  // ---- nodes --------------------------------------------------------------
  for (const node of nodes) {
    if (node === null || typeof node !== 'object') continue
    const x = Number(node.x)
    const y = Number(node.y)
    const w = Number(node.w)
    const h = Number(node.h)
    if (![x, y, w, h].every(Number.isFinite)) continue
    if (node.kind === 'input' || node.kind === 'output') {
      const role = node.labelKind === 'text' ? 'text' : node.role === 'output' ? 'text' : 'math'
      const size = Number.isFinite(node.fontSize) ? node.fontSize : 21
      const label = latexLabel(node.label ?? '', role, hand)
      parts.push(`\\node[lbl, font=${font(size, { sans: role !== 'math', hand })}] at ${P(x, y)} {${label}};`)
      continue
    }
    if (node.kind === 'const') {
      const size = Number.isFinite(node.fontSize) ? node.fontSize : 17
      parts.push(`\\node[lbl, font=${font(size, { hand })}] at ${P(x, y)} {${hand ? handText(node.label ?? '') : escapeText(node.label ?? '')}};`)
      continue
    }
    if (node.kind === 'mul' || node.kind === 'add') {
      const r = Math.min(w, h) / 2
      parts.push(`\\draw[op] ${P(x, y)} circle [radius=${n(r * MM_PER_PX)}mm];`)
      const symbol = String(node.symbol ?? '')
      // The SVG renderer draws × / + / − as strokes; mirror it (clean half
      // 0.36r, reference bolder 0.48r).
      const half = r * (hand ? 0.48 : 0.36)
      let drawn = true
      let strokes = []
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
      } else {
        drawn = false
      }
      if (drawn) {
        for (const [a, b] of strokes) parts.push(`\\draw[line] ${P(a.x, a.y)} -- ${P(b.x, b.y)};`)
      } else {
        let glyph = symbol
        if (glyph !== '') glyph = `$${escapeMath(glyph)}$`
        const size = Number.isFinite(node.fontSize) ? node.fontSize : Math.max(20, r * 0.95)
        if (glyph !== '') parts.push(`\\node[lbl, font=${font(size)}] at ${P(x, y)} {${glyph}};`)
      }
      continue
    }
    if (node.kind === 'dff') {
      const geo = dffControlGeometry(node, { style: hand ? 'reference' : 'clean' })
      const left = geo.left
      const right = geo.right
      const top = geo.top
      const bottom = geo.bottom
      parts.push(`\\draw[dff] ${P(left, top)} rectangle ${P(right, bottom)};`)
      const tri = geo.triangle.points
      parts.push(`\\draw[line] ${P(tri[0].x, tri[0].y)} -- ${P(tri[1].x, tri[1].y)} -- ${P(tri[2].x, tri[2].y)} -- cycle;`)
      const dLabel = geo.dLabel
      const qLabel = geo.qLabel
      parts.push(`\\node[lbl, anchor=west, font=${font(dLabel.fontSize, { hand })}] at ${P(dLabel.x, dLabel.centerY)} {D};`)
      parts.push(`\\node[lbl, anchor=east, font=${font(qLabel.fontSize, { hand })}] at ${P(qLabel.x, qLabel.centerY)} {Q};`)
      const clk = geo.clock
      parts.push(`\\node[lbl, font=${font(clk.fontSize, { hand })}] at ${P(clk.x, clk.centerY)} {${latexLabel(clk.text, 'text', hand)}};`)
      if (geo.widthLabel !== null) {
        const wl = geo.widthLabel
        parts.push(`\\node[lbl, font=${font(wl.fontSize, { hand })}] at ${P(wl.x, wl.centerY)} {${latexLabel(wl.text, 'text', hand)}};`)
      }
      for (const slash of geo.busSlashes) {
        parts.push(`\\draw[line] ${P(slash.x1, slash.y1)} -- ${P(slash.x2, slash.y2)};`)
      }
      if (geo.en !== null) {
        const en = geo.en
        parts.push(`\\draw[line] ${P(en.stub[0].x, en.stub[0].y)} -- ${P(en.stub[1].x, en.stub[1].y)};`)
        parts.push(`\\node[lbl, anchor=west, font=${font(en.tag.fontSize, { hand })}] at ${P(en.tag.x, en.tag.centerY)} {EN};`)
        parts.push(`\\node[lbl, anchor=east, font=${font(en.name.fontSize, { hand })}] at ${P(en.name.x, en.name.centerY)} {${latexLabel(en.name.text, 'text', hand)}};`)
      }
      if (geo.rst !== null) {
        const rst = geo.rst
        parts.push(`\\draw[line] ${P(rst.stub[0].x, rst.stub[0].y)} -- ${P(rst.stub[1].x, rst.stub[1].y)};`)
        parts.push(`\\node[lbl, font=${font(rst.tag.fontSize, { hand })}] at ${P(rst.tag.x, rst.tag.centerY)} {RST};`)
        parts.push(`\\node[lbl, font=${font(rst.name.fontSize, { hand })}] at ${P(rst.name.x, rst.name.centerY)} {${latexLabel(rst.name.text, 'text', hand)}};`)
      }
      continue
    }
    if (node.kind === 'block') {
      const left = x - w / 2
      const right = x + w / 2
      const top = y - h / 2
      const bottom = y + h / 2
      const size = Number.isFinite(node.fontSize) ? node.fontSize : 18
      const lines = Array.isArray(node.labelLines) && node.labelLines.length > 0
        ? node.labelLines
        : [String(node.label ?? '')]
      parts.push(`\\draw[block] ${P(left, top)} rectangle ${P(right, bottom)};`)
      const label = hand ? handLines(lines) : latexLines(lines)
      if (node.blockStyle === 'composite' && lines.length >= 2) {
        parts.push(`\\draw[line] ${P(left, y)} -- ${P(right, y)};`)
        const topLine = lines[0]
        const bottomLines = lines.slice(1)
        parts.push(`\\node[lbl, font=${font(size, { hand })}] at ${P(x, y - h * 0.25)} {${hand ? handText(topLine) : escapeText(topLine)}};`)
        parts.push(`\\node[lbl, font=${font(size, { hand })}] at ${P(x, y + h * 0.25)} {${hand ? handLines(bottomLines) : latexLines(bottomLines)}};`)
      } else {
        parts.push(`\\node[lbl, font=${font(size, { hand })}] at ${P(x, y)} {${label}};`)
      }
      continue
    }
    // Unknown node kind: draw a neutral rounded box with its label, so a
    // future layout addition never disappears silently.
    const left = x - w / 2
    const right = x + w / 2
    const top = y - h / 2
    const bottom = y + h / 2
    const size = Number.isFinite(node.fontSize) ? node.fontSize : 18
    parts.push(`\\draw[block] ${P(left, top)} rectangle ${P(right, bottom)};`)
    const label = Array.isArray(node.labelLines) && node.labelLines.length > 0
      ? (hand ? handLines(node.labelLines) : latexLines(node.labelLines))
      : (hand ? handText(node.label ?? '') : escapeText(node.label ?? ''))
    parts.push(`\\node[lbl, font=${font(size, { hand })}] at ${P(x, y)} {${label}};`)
  }

  parts.push('\\end{tikzpicture}', '\\end{document}', '')
  return parts.join('\n')
}

export default renderTikz

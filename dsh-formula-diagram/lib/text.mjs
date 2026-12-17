/**
 * Formula Diagram — label markup, measurement, escaping and naming helpers.
 *
 * Shared by lowering, layout and both renderers. No dependencies, so it runs in
 * the browser and in Node. "Label markup" is intentionally tiny: `_` / `^`
 * followed by `{...}` or one character make a subscript / superscript; a
 * literal `\n` in a label (decoded from a directive string) is a line break.
 */
import { handAdvanceEm } from './hand-font.mjs'

/** CSS font stack for labels and node text (SVG font-family attribute value). */
export const FONT_SANS = "'Open Sans', 'Noto Sans', 'Segoe UI', 'DejaVu Sans', sans-serif"
/** CSS font stack for math-role labels. */
export const FONT_MATH = "'STIX Two Math', 'STIXGeneral', 'Liberation Serif', 'Times New Roman', serif"
/** CSS font stack for the optional hand-drawn reference style (Comic Neue embedded in the SVG). */
export const FONT_HAND = "'Formula Diagram Hand', 'Comic Neue', 'Comic Sans MS', 'Chalkboard SE', cursive, sans-serif"

const WIDE_CLASS = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/
const NARROW_CLASS = /[ilI1.,:;'|!]/
const PUNCT_CLASS = /[()[\]{}<>/\\+\-−×÷=]/

/**
 * Split a single label line into base/sub/superscript runs.
 * Unmatched markers are literal text (labels are never allowed to break the
 * figure because of a stray underscore).
 * @param {string} text - label markup for one line.
 * @returns {Array<{kind:'base'|'sub'|'sup', text:string}>}
 */
export function parseLabelMarkup(text) {
  const chars = Array.from(String(text ?? ''))
  const runs = []
  let base = ''
  const flush = () => {
    if (base !== '') {
      const last = runs[runs.length - 1]
      if (last !== undefined && last.kind === 'base') last.text += base
      else runs.push({ kind: 'base', text: base })
      base = ''
    }
  }
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]
    if (ch === '_' || ch === '^') {
      const kind = ch === '_' ? 'sub' : 'sup'
      let content = null
      let next = i + 1
      if (chars[next] === '{') {
        let depth = 1
        let j = next + 1
        while (j < chars.length && depth > 0) {
          if (chars[j] === '{') depth += 1
          else if (chars[j] === '}') depth -= 1
          j += 1
        }
        if (depth === 0) {
          content = chars.slice(next + 1, j - 1).join('')
          next = j
        }
      } else if (next < chars.length && !/\s/.test(chars[next])) {
        content = chars[next]
        next += 1
      }
      if (content !== null) {
        flush()
        if (content !== '') {
          const last = runs[runs.length - 1]
          if (last !== undefined && last.kind === kind) last.text += content
          else runs.push({ kind, text: content })
        }
        i = next - 1
        continue
      }
    }
    base += ch
  }
  flush()
  return runs
}

/**
 * Label markup with all script markers removed. Used for accessible titles,
 * file/download names and SVG <title>/<desc>.
 * @param {string} text
 * @returns {string}
 */
export function plainLabel(text) {
  return String(text ?? '')
    .split('\n')
    .map(line => parseLabelMarkup(line).map(run => run.text).join(''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Approximate width of one character at `size` px. */
function charWidth(ch, role, size) {
  if (!ch) return 0
  if (/\s/.test(ch)) return size * 0.32
  if (WIDE_CLASS.test(ch)) return size * 0.97
  if (NARROW_CLASS.test(ch)) return size * 0.29
  if (PUNCT_CLASS.test(ch)) return size * 0.42
  if (/[A-Z]/.test(ch)) return size * (role === 'math' ? 0.68 : 0.68)
  if (/[0-9]/.test(ch)) return size * 0.58
  if (/[a-z]/.test(ch)) return size * (role === 'math' ? 0.52 : 0.56)
  if (/[\u0370-\u03ff]/.test(ch)) return size * (role === 'math' ? 0.55 : 0.6)
  return size * 0.56
}

/**
 * Estimate rendered label size. This is only used for node sizing and layout;
 * renderers use real fonts. `\n` splits lines (and height grows accordingly).
 * `options.font === 'hand'` uses the bundled Comic Neue Bold advance widths so
 * the reference/hand style lays out with the same face the SVG/TikZ renderers
 * use. Unsupported characters fall back to an approximate em width (the SVG
 * falls back to the system sans stack for them).
 * @param {string} text - label markup, may contain newlines.
 * @param {'math'|'text'} role
 * @param {number} fontSize - px.
 * @param {{font?: 'clean'|'hand'}} [options]
 * @returns {{width:number, height:number, lineWidths:number[]}}
 */
export function measureLabel(text, role, fontSize, options = {}) {
  const size = typeof fontSize === 'number' && Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 18
  const hand = options?.font === 'hand'
  const lines = String(text ?? '').split('\n')
  const lineWidths = []
  let maxWidth = 0
  let hasScript = false
  for (const line of lines) {
    let width = 0
    for (const run of parseLabelMarkup(line)) {
      if (run.kind !== 'base') hasScript = true
      const runSize = run.kind === 'base' ? size : size * 0.72
      for (const ch of Array.from(run.text)) {
        width += hand ? handAdvanceEm(ch) * runSize : charWidth(ch, role, runSize)
      }
    }
    lineWidths.push(width)
    if (width > maxWidth) maxWidth = width
  }
  const lineHeight = size * 1.28
  const height = lines.length * lineHeight + (hasScript ? size * 0.14 : 0)
  return { width: maxWidth, height, lineWidths }
}

/**
 * Default display markup for an input variable (math role).
 * `f0` → `f_{0}`, `x_in` → `x_{in}`, `alpha` stays.
 * @param {string} name
 * @returns {string}
 */
export function autoInputLabel(name) {
  const text = String(name ?? '')
  // Identifiers are plain names, not label markup: turn the first `_suffix`
  // into a braced subscript (`x_in` → `x_{in}`, `x_12` → `x_{12}`).
  const underscore = text.indexOf('_')
  if (underscore > 0 && underscore < text.length - 1) {
    return `${text.slice(0, underscore)}_{${text.slice(underscore + 1)}}`
  }
  const match = /^([\p{L}][\p{L}\p{N}]*?)(\d+)$/u.exec(text)
  if (match !== null) return `${match[1]}_{${match[2]}}`
  return text
}

/**
 * Display markup for a DFF control-pin name (`en`, `rst`, `clk`). Control names
 * are identifiers, but users write names such as `i_clk`, `rst_n`, `clk_en`.
 * The whole suffix after the first underscore becomes one subscript
 * (`i_clk` → `i_{clk}`, `rst_n` → `rst_{n}`, `clk_en` → `clk_{en}`); names without
 * underscores are unchanged. This avoids the one-character-subscript markup
 * (`i_clk` → i + subscript c + lk) while keeping pin labels compact. A leading
 * underscore becomes an empty-base subscript; a trailing underscore is kept.
 * @param {string} name
 * @returns {string}
 */
export function controlLabelMarkup(name) {
  const text = String(name ?? '')
  const underscore = text.indexOf('_')
  if (underscore < 0 || underscore === text.length - 1) return text
  if (underscore === 0) return `_{${text.slice(1)}}`
  return `${text.slice(0, underscore)}_{${text.slice(underscore + 1)}}`
}

/**
 * Default display markup for an output variable (text role).
 * Underscores become spaces and a letter/digit boundary gets a space:
 * `root1` → `root 1`, `root_2` → `root 2`, `Tr` → `Tr`.
 * @param {string} name
 * @returns {string}
 */
export function autoOutputLabel(name) {
  return String(name ?? '')
    .replace(/_/g, ' ')
    .replace(/([\p{L}])(\d+)/gu, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
}

const KNOWN_BLOCKS = new Map([
  ['matrixmult', { lines: ['matrix mult'], blockStyle: 'plain' }],
  ['matmul', { lines: ['matrix mult'], blockStyle: 'plain' }],
  ['invsquare', { lines: ['inv', 'square'], blockStyle: 'composite' }],
  ['invsq', { lines: ['inv', 'square'], blockStyle: 'composite' }],
  ['inv2', { lines: ['inv', 'square'], blockStyle: 'composite' }],
  ['squareroot', { lines: ['square', 'root'], blockStyle: 'plain' }],
  ['sqrt', { lines: ['square', 'root'], blockStyle: 'plain' }],
  ['square', { lines: ['square'], blockStyle: 'plain' }],
  ['cube', { lines: ['cube'], blockStyle: 'plain' }],
  ['inv', { lines: ['inv'], blockStyle: 'plain' }],
  ['recip', { lines: ['inv'], blockStyle: 'plain' }],
  ['inverse', { lines: ['inv'], blockStyle: 'plain' }],
  ['trace', { lines: ['trace'], blockStyle: 'plain' }],
  ['pow', { lines: ['pow'], blockStyle: 'plain' }],
])

/**
 * Turn a function name into block label lines and a block style.
 * Known aliases cover the reference's operations (`matrix_mult`, `inv_square`,
 * `square_root`, ...); arbitrary names are humanised (`my_block` → `my block`).
 * @param {string} name
 * @returns {{lines:string[], blockStyle:'plain'|'composite'}}
 */
export function humanizeFunction(name) {
  const raw = String(name ?? '').trim()
  const compact = raw.toLowerCase().replace(/[\s_-]+/g, '')
  const known = KNOWN_BLOCKS.get(compact)
  if (known !== undefined) return { lines: [...known.lines], blockStyle: known.blockStyle }
  const spaced = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const fallback = spaced === '' ? 'block' : raw.replace(/_/g, ' ').trim()
  return { lines: [fallback], blockStyle: 'plain' }
}

/**
 * Escape text for XML/SVG text nodes and attribute values.
 * @param {unknown} text
 * @returns {string}
 */
export function escapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Convert a label into a safe single-line ASCII-ish token for file names.
 * Non-ASCII letters are kept; markup markers, whitespace and punctuation are
 * collapsed to hyphens.
 * @param {string} text
 * @returns {string}
 */
export function slugify(text) {
  const plain = plainLabel(text)
  const slug = plain
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return slug === '' ? 'formula-diagram' : slug
}

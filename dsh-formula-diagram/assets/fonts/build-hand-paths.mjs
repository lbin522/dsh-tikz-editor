#!/usr/bin/env node
/**
 * Build-time generator for lib/hand-paths.mjs (Comic Neue Bold outlines).
 *
 * Reads the bundled TTF with opentype.js, extracts the outlines of exactly the
 * characters listed in lib/hand-font.mjs HAND_ADVANCE (ASCII printable +
 * Latin-1), and rewrites the `@generated hand-glyph-data` block of
 * lib/hand-paths.mjs. Nothing here ships or runs at runtime.
 *
 * Usage (from the plugin root):
 *   node assets/fonts/build-hand-paths.mjs /tmp/node_modules/opentype.js/dist/opentype.mjs
 *   node assets/fonts/build-hand-paths.mjs            # tries `opentype.js`, then the /tmp copy
 *   node assets/fonts/build-hand-paths.mjs --check    # verify the generated block is current
 *
 * Encoding (decoded by lib/hand-paths.mjs):
 *   - coordinates are integer 1/1000 em, y-down (opentype.js getPath's own axis;
 *     layout y-down is baseline + y);
 *   - each contour is `M` (absolute start) followed by `L`/`Q`/`C` commands whose
 *     points are deltas chained from the previous point, then `Z`;
 *   - data strings use a 92-symbol printable ASCII alphabet (33..126 without
 *     `"` and `\`): symbols 0..66 are deltas -33..33 (one char), symbols
 *     67..89 are prefixes of two-char codes for deltas -1024..1023
 *     (code = delta + 1024 = prefix*92 + suffix), symbol 90 escapes a two-char
 *     value in [-4096, 4095] (code = value + 4096). Symbol 91 is unused.
 * The duplicate closing line of each TrueType contour is folded into `Z`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../..')
const ALPHABET = (() => {
  let out = ''
  for (let code = 33; code <= 126; code += 1) {
    if (code === 34 || code === 92) continue // " and \ stay out of JSON literals
    out += String.fromCharCode(code)
  }
  return out
})()
const RADIX = ALPHABET.length // 92
const COMMON = 33 // one-char deltas: -COMMON..COMMON (67 symbols)
const PREFIX_START = 2 * COMMON + 1 // 67: 23 two-char prefixes -> deltas -1024..1023
const PREFIX_COUNT = 23
const ESCAPE = PREFIX_START + PREFIX_COUNT // 90: three-char fallback, [-4096, 4095]
const BEGIN = '// @generated hand-glyph-data begin'
const END = '// @generated hand-glyph-data end'

const argv = process.argv.slice(2)
const checkOnly = argv.includes('--check')
const positional = argv.filter(arg => !arg.startsWith('--'))
const fontPath = path.join(HERE, 'ComicNeue-Bold.ttf')
const outPath = path.join(ROOT, 'lib/hand-paths.mjs')

async function loadOpentype() {
  const candidates = [
    positional[0],
    process.env.OPENTYPE_PATH,
    'opentype.js',
    '/tmp/node_modules/opentype.js/dist/opentype.mjs',
  ].filter(Boolean)
  for (const candidate of candidates) {
    try {
      const mod = /^[./]|^\//.test(candidate) || candidate.startsWith('file:')
        ? await import(candidate.startsWith('file:') ? candidate : pathToFileURL(path.resolve(candidate)).href)
        : await import(candidate)
      const api = mod.default ?? mod
      if (api !== null && typeof api === 'object' && typeof api.parse === 'function') return api
    } catch {
      // try the next candidate
    }
  }
  throw new Error(
    'opentype.js not found. Pass the module path, e.g.\n'
    + '  node assets/fonts/build-hand-paths.mjs /tmp/node_modules/opentype.js/dist/opentype.mjs',
  )
}

function encodeDelta(delta) {
  if (delta >= -COMMON && delta <= COMMON) return ALPHABET[delta + COMMON]
  if (delta >= -1024 && delta <= 1023) {
    const code = delta + 1024
    return ALPHABET[PREFIX_START + Math.floor(code / RADIX)] + ALPHABET[code % RADIX]
  }
  const u = delta + 4096
  if (u < 0 || u >= RADIX * RADIX) throw new Error(`delta out of range: ${delta}`)
  return ALPHABET[ESCAPE] + ALPHABET[Math.floor(u / RADIX)] + ALPHABET[u % RADIX]
}

function encodeContours(contours) {
  let out = ''
  for (const contour of contours) {
    let px = 0
    let py = 0
    out += 'M' + encodeDelta(contour.start.x - px) + encodeDelta(contour.start.y - py)
    px = contour.start.x
    py = contour.start.y
    for (const seg of contour.segs) {
      out += seg.t
      for (const pt of seg.pts) {
        out += encodeDelta(pt.x - px) + encodeDelta(pt.y - py)
        px = pt.x
        py = pt.y
      }
    }
    out += 'Z'
  }
  return out
}

/** Independent decoder used only to self-check the encoded strings. */
function decodeContours(raw) {
  const values = new Map(Array.from(ALPHABET, (ch, i) => [ch, i]))
  const contours = []
  let i = 0
  let x = 0
  let y = 0
  let cur = null
  const read = () => {
    const v = values.get(raw[i])
    i += 1
    if (v === undefined) throw new Error('bad glyph data')
    if (v < PREFIX_START) return v - COMMON
    if (v < ESCAPE) {
      const suffix = values.get(raw[i])
      i += 1
      return (v - PREFIX_START) * RADIX + suffix - 1024
    }
    if (v === ESCAPE) {
      const hi = values.get(raw[i])
      const lo = values.get(raw[i + 1])
      i += 2
      return hi * RADIX + lo - 4096
    }
    throw new Error('bad glyph data symbol')
  }
  while (i < raw.length) {
    const t = raw[i]
    i += 1
    if (t === 'Z') {
      cur = null
    } else if (t === 'M') {
      x = read()
      y = read()
      cur = { start: { x, y }, segs: [], x, y }
      contours.push(cur)
    } else if (t === 'L' || t === 'Q' || t === 'C') {
      const pts = []
      const count = t === 'L' ? 1 : t === 'Q' ? 2 : 3
      for (let k = 0; k < count; k += 1) {
        x += read()
        y += read()
        pts.push({ x, y })
      }
      cur.segs.push({ t, pts })
      cur.x = x
      cur.y = y
    } else {
      throw new Error(`bad command ${JSON.stringify(t)}`)
    }
  }
  return contours
}

function sameContours(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].start.x !== b[i].start.x || a[i].start.y !== b[i].start.y) return false
    if (a[i].segs.length !== b[i].segs.length) return false
    for (let j = 0; j < a[i].segs.length; j += 1) {
      const sa = a[i].segs[j]
      const sb = b[i].segs[j]
      if (sa.t !== sb.t || sa.pts.length !== sb.pts.length) return false
      for (let k = 0; k < sa.pts.length; k += 1) {
        if (sa.pts[k].x !== sb.pts[k].x || sa.pts[k].y !== sb.pts[k].y) return false
      }
    }
  }
  return true
}

function contoursOf(glyph) {
  // getPath(0, 0, 1) yields em units, y-down (SVG axis): layout y = baseline + y.
  const commands = glyph.getPath(0, 0, 1).commands
  const unit = value => Math.round(value * 1000)
  const contours = []
  let cur = null
  for (const cmd of commands) {
    if (cmd.type === 'M') {
      cur = { start: { x: unit(cmd.x), y: unit(cmd.y) }, segs: [] }
      contours.push(cur)
    } else if (cmd.type === 'L') {
      if (cur === null) throw new Error('path starts without a move')
      cur.segs.push({ t: 'L', pts: [{ x: unit(cmd.x), y: unit(cmd.y) }] })
    } else if (cmd.type === 'Q') {
      if (cur === null) throw new Error('path starts without a move')
      cur.segs.push({ t: 'Q', pts: [{ x: unit(cmd.x1), y: unit(cmd.y1) }, { x: unit(cmd.x), y: unit(cmd.y) }] })
    } else if (cmd.type === 'C') {
      if (cur === null) throw new Error('path starts without a move')
      cur.segs.push({
        t: 'C',
        pts: [
          { x: unit(cmd.x1), y: unit(cmd.y1) },
          { x: unit(cmd.x2), y: unit(cmd.y2) },
          { x: unit(cmd.x), y: unit(cmd.y) },
        ],
      })
    }
  }
  const out = []
  for (const contour of contours) {
    let prev = contour.start
    const segs = []
    for (const seg of contour.segs) {
      const end = seg.pts[seg.pts.length - 1]
      // Drop zero-length line segments (opentype.js emits a few).
      if (seg.t === 'L' && end.x === prev.x && end.y === prev.y) continue
      segs.push(seg)
      prev = end
    }
    // TrueType contours end with a line back to the start; `Z` closes them.
    const last = segs[segs.length - 1]
    if (last !== undefined && last.t === 'L') {
      const end = last.pts[0]
      if (end.x === contour.start.x && end.y === contour.start.y) segs.pop()
    }
    if (segs.length > 0) out.push({ start: contour.start, segs })
  }
  return out
}

const opentype = await loadOpentype()
const { HAND_ADVANCE } = await import(pathToFileURL(path.join(ROOT, 'lib/hand-font.mjs')).href)
const fontBuffer = fs.readFileSync(fontPath)
const font = opentype.parse(
  fontBuffer.buffer.slice(fontBuffer.byteOffset, fontBuffer.byteOffset + fontBuffer.byteLength),
)

const chars = Object.keys(HAND_ADVANCE).sort((a, b) => a.codePointAt(0) - b.codePointAt(0))
const rows = []
const stats = { chars: chars.length, contours: 0, segs: 0, points: 0, bytes: 0, maxDelta: 0 }
for (const ch of chars) {
  const glyph = font.charToGlyph(ch)
  if (glyph === undefined || glyph.index === 0) throw new Error(`no glyph for ${JSON.stringify(ch)}`)
  const advance = glyph.advanceWidth / font.unitsPerEm
  if (Math.abs(advance - HAND_ADVANCE[ch]) > 0.0006) {
    throw new Error(`advance mismatch for ${JSON.stringify(ch)}: font ${advance}, HAND_ADVANCE ${HAND_ADVANCE[ch]}`)
  }
  const contours = contoursOf(glyph)
  const raw = encodeContours(contours)
  if (!sameContours(contours, decodeContours(raw))) throw new Error(`round-trip failed for ${JSON.stringify(ch)}`)
  for (const contour of contours) {
    stats.contours += 1
    stats.segs += contour.segs.length
    for (const seg of contour.segs) stats.points += seg.pts.length
  }
  stats.bytes += raw.length
  rows.push([ch, raw])
}

const literal = [
  BEGIN,
  '/** Glyph outlines (Comic Neue Bold), one compact string per character. */',
  'const HAND_GLYPHS = {',
  ...rows.map(([ch, raw]) => `  ${JSON.stringify(ch)}: ${JSON.stringify(raw)},`),
  '}',
  END,
].join('\n')

const source = fs.readFileSync(outPath, 'utf8')
const start = source.indexOf(BEGIN)
const end = source.indexOf(END)
if (start < 0 || end < 0 || end < start) throw new Error(`markers not found in ${outPath}`)
const next = source.slice(0, start) + literal + source.slice(end + END.length)

if (checkOnly) {
  if (next !== source) {
    console.error('hand-glyph-data block is stale; re-run assets/fonts/build-hand-paths.mjs')
    process.exit(1)
  }
  console.log(`hand-glyph-data is current: ${stats.chars} glyphs, ${stats.bytes} data chars, ${stats.contours} contours, ${stats.segs} segments`)
} else {
  fs.writeFileSync(outPath, next)
  console.log(`wrote ${path.relative(ROOT, outPath)}: ${stats.chars} glyphs, ${stats.bytes} data chars, ${stats.contours} contours, ${stats.segs} segments, ${stats.points} points`)
}

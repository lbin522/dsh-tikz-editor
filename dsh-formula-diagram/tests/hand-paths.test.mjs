// Hand glyph paths: embedded Comic Neue Bold outlines → TikZ `\fill` paths.
//
// Pure unit tests (coverage, TTF geometry, widths, centring, scripts, fallback,
// unit/y-up transform, robustness) plus Tectonic compile regressions that also
// rasterise with pdftoppm to prove counters (a/e/o/q/p) stay white and the
// rendered ink box matches the layout metrics. Run:
//   node --test tests/hand-paths.test.mjs
// Tectonic is skipped (not failed) when the binary/cache is unavailable.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import {
  HAND_LINE_HEIGHT,
  HAND_MM_PER_PX,
  handLabelBaselines,
  handMarkupWidth,
  handPathSupportsText,
  handTextToTikzPaths,
} from '../lib/hand-paths.mjs'
import { HAND_ADVANCE, handSupportsText } from '../lib/hand-font.mjs'
import { MM_PER_PX } from '../lib/render-tikz.mjs'
import { measureLabel } from '../lib/text.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(HERE, '..')
const COVERED = Object.keys(HAND_ADVANCE)
const ASCII_PRINTABLE = Array.from({ length: 95 }, (_, i) => String.fromCharCode(0x20 + i))
const LATIN1 = Array.from({ length: 96 }, (_, i) => String.fromCharCode(0xa0 + i))

// Comic Neue Bold point extents in 1/1000 em, y-down (top is negative), rounded
// exactly like assets/fonts/build-hand-paths.mjs. Advance comes from
// HAND_ADVANCE. These pin the outlines to the bundled TTF and catch a stale or
// corrupt glyph table; `contours` is the TrueType contour count (one fill).
const TTF = {
  a: { x1: 38, x2: 438, top: -493, bottom: 16, contours: 2 },
  e: { x1: 38, x2: 465, top: -493, bottom: 6, contours: 2 },
  o: { x1: 38, x2: 479, top: -493, bottom: 6, contours: 2 },
  q: { x1: 38, x2: 447, top: -515, bottom: 173, contours: 2 },
  p: { x1: 70, x2: 483, top: -494, bottom: 183, contours: 2 },
  i: { x1: 70, x2: 174, top: -668, bottom: 6, contours: 2 },
  g: { x1: 46, x2: 461, top: -504, bottom: 174, contours: 2 },
  A: { x1: 10, x2: 544, top: -682, bottom: 7, contours: 2 },
  B: { x1: 75, x2: 576, top: -670, bottom: 8, contours: 3 },
  8: { x1: 43, x2: 462, top: -660, bottom: 6, contours: 3 },
  '%': { x1: 46, x2: 635, top: -670, bottom: 13, contours: 5 },
  '@': { x1: 75, x2: 766, top: -611, bottom: 101, contours: 2 },
  '#': { x1: 50, x2: 661, top: -665, bottom: 6, contours: 2 },
  'é': { x1: 38, x2: 465, top: -746, bottom: 6, contours: 3 },
  'É': { x1: 75, x2: 573, top: -902, bottom: 0, contours: 2 },
  0: { x1: 47, x2: 525, top: -660, bottom: 6, contours: 2 },
}

function approx(actual, expected, eps = 0.011, label = '') {
  assert.ok(Number.isFinite(actual), `${label}: expected a finite number, got ${actual}`)
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `${label}: expected ${expected} ± ${eps}, got ${actual} (diff ${actual - expected})`,
  )
}

function coordsOf(text) {
  const out = []
  for (const match of String(text).matchAll(/\((-?\d+(?:\.\d+)?), (-?\d+(?:\.\d+)?)\)/g)) {
    out.push([Number(match[1]), Number(match[2])])
  }
  return out
}

function bboxOf(fills) {
  const list = Array.isArray(fills) ? fills : [fills]
  let minX = Infinity
  let maxX = -Infinity
  let minY = Infinity
  let maxY = -Infinity
  let count = 0
  for (const fill of list) {
    for (const [x, y] of coordsOf(fill)) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
      count += 1
    }
  }
  return count === 0 ? null : { minX, maxX, minY, maxY, count }
}

function cyclesOf(fill) {
  return (String(fill).match(/-- cycle/g) ?? []).length
}

function fillSkeleton(text) {
  return String(text).replace(/\(-?\d+(?:\.\d+)?, -?\d+(?:\.\d+)?\)/g, '()')
}

// ---------------------------------------------------------------------------
// Module shape / coverage / outlines
// ---------------------------------------------------------------------------

test('module is self-contained: no runtime font/opentype dependency, lean data block', () => {
  const source = fs.readFileSync(path.join(PLUGIN_ROOT, 'lib/hand-paths.mjs'), 'utf8')
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  const imports = [...code.matchAll(/from '([^']+)'/g)].map(match => match[1])
  assert.deepEqual([...new Set(imports)].sort(), ['./hand-font.mjs', './text.mjs'])
  assert.ok(!/opentype|require\(/i.test(code), 'hand-paths.mjs must not load or mention opentype in code')
  assert.ok(!/fetch\(|XMLHttpRequest|readFileSync|node:fs/.test(code), 'must stay pure/browser-safe')
  assert.ok(source.length < 70 * 1024, `hand-paths.mjs is ${source.length} bytes; keep it lean`)
  const begin = source.indexOf('// @generated hand-glyph-data begin')
  const end = source.indexOf('// @generated hand-glyph-data end')
  assert.ok(begin > 0 && end > begin)
  const block = source.slice(begin, end)
  assert.equal((block.match(/^  "/gm) ?? []).length, COVERED.length, 'one glyph data row per covered char')
  assert.ok(block.length < 40 * 1024, `glyph data block is ${block.length} bytes`)
  assert.equal(HAND_MM_PER_PX, MM_PER_PX, '0.24 mm per layout px must match render-tikz')
  assert.equal(HAND_LINE_HEIGHT, 1.28)
})

test('glyph data covers exactly HAND_ADVANCE: 95 ASCII printable + 96 Latin-1', () => {
  assert.equal(COVERED.length, 191)
  assert.equal(ASCII_PRINTABLE.length, 95)
  assert.equal(LATIN1.length, 96)
  for (const ch of [...ASCII_PRINTABLE, ...LATIN1]) {
    assert.notEqual(HAND_ADVANCE[ch], undefined, `HAND_ADVANCE missing U+${ch.codePointAt(0).toString(16)}`)
    assert.equal(handPathSupportsText(ch), true, `handPathSupportsText(${JSON.stringify(ch)})`)
    assert.equal(handSupportsText(ch), true)
  }
  assert.deepEqual(COVERED.slice().sort(), [...ASCII_PRINTABLE, ...LATIN1].sort(), 'coverage matches HAND_ADVANCE keys')
  for (const ch of ['α', 'β', '€', '中', '🙂', '\t', '\u0100', '\u0301', '\u2014']) {
    assert.equal(handPathSupportsText(ch), false, `should not support ${JSON.stringify(ch)}`)
    assert.equal(handSupportsText(ch), false, `handSupportsText should not support ${JSON.stringify(ch)}`)
  }
})

test('handPathSupportsText mirrors handSupportsText (newlines/CR ignored)', () => {
  const cases = [
    '', 'abc', 'Café résumé', 'ÀÉÎÕÜ', 'x_{in}^2', 'a\nb', 'a\r\nb', 'a\tb',
    'α', 'aα', '日', '🙂', '€', 'a\u00a0b', 'x_α', 'inv square root 1',
  ]
  for (const text of cases) {
    assert.equal(handPathSupportsText(text), handSupportsText(text), JSON.stringify(text))
  }
  assert.equal(handPathSupportsText('a\rb'), true)
  assert.equal(handPathSupportsText('a\tb'), false)
})

test('every covered character renders: one fill per non-space glyph, no fallback, exact advances', () => {
  for (const ch of COVERED) {
    const r = handTextToTikzPaths(ch, 'text', 1000, 0, 0)
    assert.equal(r.fallback, false, `fallback for ${JSON.stringify(ch)}`)
    assert.deepEqual(r.unsupported, [])
    assert.equal(r.tikz, r.paths.join('\n'))
    const space = ch === ' ' || ch === '\u00a0'
    assert.equal(r.glyphs, space ? 0 : 1, `glyphs for ${JSON.stringify(ch)}`)
    assert.equal(r.paths.length, r.glyphs)
    approx(handMarkupWidth(ch, 'text', 1000).width, HAND_ADVANCE[ch] * 1000, 1e-9, `advance of ${JSON.stringify(ch)}`)
    if (space) {
      assert.equal(r.tikz, '')
      assert.equal(r.paths.length, 0)
    } else {
      assert.ok(r.paths[0].startsWith('\\fill[black, even odd rule] ('), `fill head for ${JSON.stringify(ch)}`)
      assert.ok(r.paths[0].endsWith(' -- cycle;'), `fill tail for ${JSON.stringify(ch)}`)
      const b = bboxOf(r.paths)
      assert.ok(b !== null && b.count >= 4, `outline points for ${JSON.stringify(ch)}`)
    }
  }
})

test('outlines are Comic Neue Bold: bbox, advance and contour counts (one even-odd fill per glyph)', () => {
  for (const [ch, spec] of Object.entries(TTF)) {
    const r = handTextToTikzPaths(ch, 'text', 1000, 0, 0)
    assert.equal(r.paths.length, 1, `${ch}: one fill per glyph`)
    assert.equal(cyclesOf(r.paths[0]), spec.contours, `${ch}: contour count in one fill`)
    const b = bboxOf(r.paths)
    const pen = -HAND_ADVANCE[ch] * 500 // width = advance*1000, centred on x=0
    // fs = 1000, so 1 unit = 1 px. Cubic controls derived from integer units can
    // sit fractionally outside the rounded TTF point extents: allow < 1 unit.
    approx(b.minX, pen + spec.x1, 0.75, `${ch}.minX`)
    approx(b.maxX, pen + spec.x2, 0.75, `${ch}.maxX`)
    approx(b.minY, spec.top, 0.75, `${ch}.top`)
    approx(b.maxY, spec.bottom, 0.75, `${ch}.bottom`)
  }
})

// ---------------------------------------------------------------------------
// Widths, centring, line layout, scripts
// ---------------------------------------------------------------------------

test('widths match measureLabel(..., {font:"hand"}) for plain, scripted, multi-line and fallback labels', () => {
  const samples = [
    ['f_{0}', 'math', 22],
    ['x_{in}^2', 'math', 26],
    ['a_{b}^{c} + d', 'math', 20],
    ['matrix mult', 'text', 18],
    ['inv\nsquare', 'text', 26],
    ['Tr', 'text', 28],
    ['Café résumé', 'text', 22],
    ['aαb', 'math', 18],
    ['a\tb', 'text', 16],
    ['  spaced  ', 'text', 20],
    ['x_{10}', 'math', 21],
    ['inv square root 1', 'text', 40],
    ['a\rb', 'text', 20],
    ['x_0^2', 'math', 20],
    ['', 'text', 18],
    ['\n', 'text', 18],
  ]
  for (const [text, role, size] of samples) {
    const measured = measureLabel(text, role, size, { font: 'hand' })
    const width = handMarkupWidth(text, role, size)
    const r = handTextToTikzPaths(text, role, size, 0, 0)
    approx(width.width, measured.width, 1e-9, `handMarkupWidth(${JSON.stringify(text)})`)
    assert.equal(width.lineWidths.length, measured.lineWidths.length, JSON.stringify(text))
    for (let i = 0; i < measured.lineWidths.length; i += 1) {
      approx(width.lineWidths[i], measured.lineWidths[i], 1e-9, `line ${i} of ${JSON.stringify(text)}`)
    }
    approx(r.width, measured.width, 1e-9, `result.width(${JSON.stringify(text)})`)
    approx(r.height, measured.height, 1e-9, `result.height(${JSON.stringify(text)})`)
    assert.equal(r.lines, text.split('\n').length)
  }
  for (const ch of COVERED) {
    approx(handMarkupWidth(ch, 'text', 1000).width, HAND_ADVANCE[ch] * 1000, 1e-9, `char ${JSON.stringify(ch)}`)
  }
})

test('single-line labels are centred on x in layout px with y-down baselines', () => {
  const r = handTextToTikzPaths('o', 'math', 40, 100, 0)
  assert.equal(r.paths.length, 1)
  const b = bboxOf(r.paths)
  // width = 0.517*40 = 20.68, pen = 89.66; o bbox x 38..479, y-down top -493, bottom 6
  approx(b.minX, 91.18, 0.011, 'o.minX')
  approx(b.maxX, 108.82, 0.011, 'o.maxX')
  approx(b.minY, -19.72, 0.011, 'o.top')
  approx(b.maxY, 0.24, 0.011, 'o.bottom')
  approx((b.minX + b.maxX) / 2, 100, 0.011, 'o centre')
  // moving the anchor translates the outline exactly
  const r2 = handTextToTikzPaths('o', 'math', 40, 123.45, 67.89)
  const b2 = bboxOf(r2.paths)
  approx(b2.minX, 91.18 + 23.45, 0.012, 'o moved minX')
  approx(b2.maxX, 108.82 + 23.45, 0.012, 'o moved maxX')
  approx(b2.minY, -19.72 + 67.89, 0.011, 'o moved top')
  approx(b2.maxY, 0.24 + 67.89, 0.011, 'o moved bottom')
  // "aeoqp": side bearings mirror, so the ink box is symmetric around x=0
  const r3 = handTextToTikzPaths('aeoqp', 'math', 40, 0, 0)
  assert.equal(r3.paths.length, 5)
  const b3 = bboxOf(r3.paths)
  approx(b3.minX, -49.44, 0.011, 'aeoqp.minX')
  approx(b3.maxX, 49.44, 0.011, 'aeoqp.maxX')
  approx(b3.minY, -20.6, 0.011, 'aeoqp.top')
  approx(b3.maxY, 7.32, 0.011, 'aeoqp.bottom')
  approx(r3.width, 101.92, 1e-9, 'aeoqp.width')
})

test('multi-line labels: each line centred on x, baselines 1.28em apart', () => {
  const r = handTextToTikzPaths('o\no', 'text', 40, 100, 50)
  assert.equal(r.paths.length, 2)
  assert.deepEqual(r.baselines, [50, 50 + 51.2])
  assert.equal(r.lineHeight, 51.2)
  const l1 = bboxOf(r.paths[0])
  const l2 = bboxOf(r.paths[1])
  approx(l1.minX, 91.18, 0.011, 'line1.minX')
  approx(l1.maxX, 108.82, 0.011, 'line1.maxX')
  approx(l1.minY, 30.28, 0.011, 'line1.top')
  approx(l1.maxY, 50.24, 0.011, 'line1.bottom')
  approx(l2.minX, 91.18, 0.011, 'line2.minX')
  approx(l2.maxX, 108.82, 0.011, 'line2.maxX')
  approx(l2.minY, 30.28 + 51.2, 0.011, 'line2.top')
  approx(l2.maxY, 50.24 + 51.2, 0.011, 'line2.bottom')

  // "inv\nsquare" at fs 26, x=100, y=50: the shorter first line stays centred.
  const r2 = handTextToTikzPaths('inv\nsquare', 'text', 26, 100, 50)
  assert.equal(r2.paths.length, 9)
  const b1 = bboxOf(r2.paths.slice(0, 3))
  const b2 = bboxOf(r2.paths.slice(3))
  // line 1: width 1.211*26 = 31.486 -> start 84.257; i.x1=70 -> 86.077; v.x2=420 -> 115.613
  approx(b1.minX, 86.077, 0.012, 'inv.minX')
  approx(b1.maxX, 115.613, 0.012, 'inv.maxX')
  approx(b1.minY, 50 - 668 * 0.026, 0.012, 'inv.top')
  approx(b1.maxY, 50 + 7 * 0.026, 0.012, 'inv.bottom')
  // line 2: width 2.856*26 = 74.256 -> start 62.872; s.x1=26 -> 63.548; e.x2=465 -> 136.452
  approx(b2.minX, 63.548, 0.012, 'square.minX')
  approx(b2.maxX, 136.452, 0.012, 'square.maxX')
  approx(b2.minY, 50 + 33.28 - 515 * 0.026, 0.012, 'square.top (q ascender 515)')
  approx(b2.maxY, 50 + 33.28 + 173 * 0.026, 0.012, 'square.bottom')
})

test('sub/sup runs follow render-svg: script size 0.72, sub +0.26em, sup -0.38em', () => {
  // x_0 at fs 20, x=100, y=50: base x 20px; '0' 14.4px at baseline 55.2.
  const sub = handTextToTikzPaths('x_0', 'math', 20, 100, 50)
  assert.equal(sub.paths.length, 2)
  const width = 0.49 * 20 + 0.572 * 14.4
  approx(sub.width, width, 1e-9, 'x_0 width')
  const penX = 100 - width / 2
  const base = bboxOf(sub.paths[0])
  approx(base.minX, penX - 4 * 0.02, 0.011, 'x.minX')
  approx(base.maxX, penX + 485 * 0.02, 0.011, 'x.maxX')
  approx(base.minY, 50 - 494 * 0.02, 0.011, 'x.top')
  approx(base.maxY, 50 + 6 * 0.02, 0.011, 'x.bottom')
  const scrPen = penX + 0.49 * 20
  const script = bboxOf(sub.paths[1])
  approx(script.minX, scrPen + 47 * 0.0144, 0.011, 'sub0.minX')
  approx(script.maxX, scrPen + 525 * 0.0144, 0.011, 'sub0.maxX')
  approx(script.minY, 55.2 - 660 * 0.0144, 0.011, 'sub0.top (baseline +0.26em)')
  approx(script.maxY, 55.2 + 6 * 0.0144, 0.011, 'sub0.bottom')

  // x^0: same script size, baseline 50 - 7.6 = 42.4.
  const sup = handTextToTikzPaths('x^0', 'math', 20, 100, 50)
  assert.equal(sup.paths.length, 2)
  approx(sup.width, width, 1e-9, 'x^0 width')
  const supScr = bboxOf(sup.paths[1])
  approx(supScr.minX, scrPen + 47 * 0.0144, 0.011, 'sup0.minX')
  approx(supScr.minY, 42.4 - 660 * 0.0144, 0.011, 'sup0.top (baseline -0.38em)')
  approx(supScr.maxY, 42.4 + 6 * 0.0144, 0.011, 'sup0.bottom')

  // Mixing runs: base carries on at the original baseline and size.
  const mixed = handTextToTikzPaths('x_0^2', 'math', 20, 100, 50)
  assert.equal(mixed.paths.length, 3)
  approx(mixed.width, 0.49 * 20 + (0.572 + 0.498) * 14.4, 1e-9, 'x_0^2 width')

  // Widths with scripts match measureLabel for a range of sizes.
  for (const label of ['x_0', 'x^0', 'x_0^2', 'f_{0}', 'x_{in}^2']) {
    for (const size of [20, 21, 22, 26, 28]) {
      approx(
        handMarkupWidth(label, 'math', size).width,
        measureLabel(label, 'math', size, { font: 'hand' }).width,
        1e-9,
        `${label} @${size}`,
      )
    }
  }
})

test('handLabelBaselines mirrors render-svg labelBaselines', () => {
  // 2 lines at fs 26, centre 200: height 66.56, top 166.72 -> 192.72, 226.0
  const two = handLabelBaselines('inv\nsquare', 'text', 26, 200)
  assert.equal(two.length, 2)
  approx(two[0], 192.72, 1e-9, 'two[0]')
  approx(two[1], 226, 1e-9, 'two[1]')
  // Scripts add 0.14em to the measured height: fs 22 -> height 31.24, top 84.38, baseline 106.38.
  const scripted = handLabelBaselines('x_{in}', 'math', 22, 100)
  assert.equal(scripted.length, 1)
  approx(scripted[0], 106.38, 1e-9, 'scripted baseline')
  // Plain single line at fs 18, centre 50 -> 56.48.
  approx(handLabelBaselines('matrix mult', 'text', 18, 50)[0], 56.48, 1e-9, 'matrix mult baseline')
  // Three lines at fs 18, centre 100.
  assert.deepEqual(
    handLabelBaselines('a\nb\nc', 'text', 18, 100).map(value => Math.round(value * 100) / 100),
    [83.44, 106.48, 129.52],
  )
  // Invalid sizes/centres fall back like measureLabel (18px, centre 0).
  approx(handLabelBaselines('a', 'text', 0, undefined)[0], 0.36 * 18, 1e-9, 'default baseline')
})

test('options: center, baselines, lineHeight', () => {
  const text = 'inv\nsquare'
  const baselines = handLabelBaselines(text, 'text', 26, 200)
  const a = handTextToTikzPaths(text, 'text', 26, 100, 200, { center: true })
  const b = handTextToTikzPaths(text, 'text', 26, 100, 0, { baselines })
  const c = handTextToTikzPaths(text, 'text', 26, 100, baselines[0], { lineHeight: 26 * 1.28 })
  assert.equal(a.baselines.length, 2)
  approx(a.baselines[0], baselines[0], 1e-9, 'centre baseline 0')
  approx(a.baselines[1], baselines[1], 1e-9, 'centre baseline 1')
  approx(a.lineHeight, 26 * 1.28, 1e-9, 'centre lineHeight')
  approx(c.baselines[0], baselines[0], 1e-9, 'explicit baseline 0')
  approx(c.baselines[1], baselines[1], 1e-9, 'explicit baseline 1')
  assert.equal(a.tikz, b.tikz, 'center:true equals explicit baselines')
  assert.equal(a.tikz, c.tikz, 'baselines[0] + lineHeight equals explicit baselines')

  // Partial explicit baselines fall back to y + i*lineHeight; lineHeight override is used/returned.
  const d = handTextToTikzPaths(text, 'text', 20, 0, 0, { baselines: [10], lineHeight: 30 })
  assert.deepEqual(d.baselines, [10, 30])
  assert.equal(d.lineHeight, 30)

  // Default: y is the first baseline; lineHeight = fs*1.28.
  const e = handTextToTikzPaths(text, 'text', 20, 0, 10)
  assert.deepEqual(e.baselines, [10, 10 + 25.6])
  assert.equal(e.lineHeight, 25.6)
})

// ---------------------------------------------------------------------------
// Unsupported characters and robustness
// ---------------------------------------------------------------------------

test('unsupported characters: fallback flag, distinct list, best-effort fills and advances', () => {
  // aαb at fs 20: two fills (a, b); α advances 0.56em like measureLabel but draws nothing.
  const r = handTextToTikzPaths('aαb', 'math', 20, 0, 0)
  assert.equal(r.fallback, true)
  assert.deepEqual(r.unsupported, ['α'])
  assert.equal(r.paths.length, 2)
  assert.equal(r.glyphs, 2)
  const total = (0.508 + 0.56 + 0.525) * 20
  approx(r.width, total, 1e-9, 'aαb width')
  const penB = -total / 2 + (0.508 + 0.56) * 20
  approx(bboxOf(r.paths[1]).minX, penB + 70 * 0.02, 0.011, 'b starts after α advance')
  approx(bboxOf(r.paths[1]).minY, -666 * 0.02, 0.011, 'b top')

  // Only unsupported characters: no fills, no throw, width still measured.
  const only = handTextToTikzPaths('αβ', 'text', 20, 0, 0)
  assert.equal(only.fallback, true)
  assert.deepEqual(only.unsupported, ['α', 'β'])
  assert.equal(only.paths.length, 0)
  assert.equal(only.tikz, '')
  assert.equal(only.glyphs, 0)
  approx(only.width, 2 * 0.56 * 20, 1e-9, 'αβ width')

  // Distinct in first-seen order.
  assert.deepEqual(handTextToTikzPaths('α a β α', 'text', 16).unsupported, ['α', 'β'])

  // Unsupported in a script still draws the base run.
  const scripted = handTextToTikzPaths('x_{α}', 'math', 20, 0, 0)
  assert.equal(scripted.fallback, true)
  assert.deepEqual(scripted.unsupported, ['α'])
  assert.equal(scripted.paths.length, 1)
  assert.equal(scripted.glyphs, 1)

  // Tab is unsupported; CR is silently ignored (like handSupportsText) but still advances.
  assert.deepEqual(handTextToTikzPaths('a\tb', 'text', 20).unsupported, ['\t'])
  const cr = handTextToTikzPaths('a\rb', 'text', 20)
  assert.equal(cr.fallback, false)
  assert.equal(cr.paths.length, 2)
  approx(cr.width, (0.508 + 0.32 + 0.525) * 20, 1e-9, 'a\\rb width')
  approx(cr.width, measureLabel('a\rb', 'text', 20, { font: 'hand' }).width, 1e-9, 'a\\rb matches measureLabel')

  // CJK and emoji are unsupported (astral code point counted once).
  const cjk = handTextToTikzPaths('a日b', 'text', 20)
  assert.equal(cjk.fallback, true)
  assert.deepEqual(cjk.unsupported, ['日'])
  assert.equal(cjk.paths.length, 2)
  const emoji = handTextToTikzPaths('🙂', 'text', 20)
  assert.equal(emoji.fallback, true)
  assert.deepEqual(emoji.unsupported, ['🙂'])
  assert.equal(emoji.paths.length, 0)
})

test('never throws on odd input: empty/malformed markup, non-strings, invalid numbers/options', () => {
  const weird = [
    '', '\n', '\n\n', ' ', '_', '^', 'a_', 'a^', 'a^{', 'a_{}', 'a__b', '{', '}', '\\',
    'a\n\nb', 'x_0^', '^^', '__', 'α_', 'a_{b', 'a^b^c', 'x_{y_{z}}',
  ]
  for (const text of weird) {
    let r
    assert.doesNotThrow(() => { r = handTextToTikzPaths(text, 'math', 20, 10, 20) }, JSON.stringify(text))
    assert.equal(typeof r.tikz, 'string')
    assert.equal(r.tikz, r.paths.join('\n'))
    assert.equal(r.fallback, !handPathSupportsText(text), `fallback ${JSON.stringify(text)}`)
    approx(r.width, measureLabel(text, 'math', 20, { font: 'hand' }).width, 1e-9, `width ${JSON.stringify(text)}`)
    for (const fill of r.paths) {
      assert.match(fill, /^\\fill\[black, even odd rule\] \(/)
      assert.ok(fill.endsWith(' -- cycle;'))
      assert.equal((fill.match(/\(/g) ?? []).length, (fill.match(/\)/g) ?? []).length, 'balanced coordinates')
    }
  }
  for (const value of [null, undefined, 0, 42, true, {}, []]) {
    assert.doesNotThrow(() => handTextToTikzPaths(value))
    assert.doesNotThrow(() => handPathSupportsText(value))
    assert.doesNotThrow(() => handMarkupWidth(value))
  }
  const nul = handTextToTikzPaths(null)
  assert.equal(nul.lines, 1)
  assert.equal(nul.width, 0)
  assert.equal(nul.paths.length, 0)
  assert.equal(nul.fallback, false)
  const num = handTextToTikzPaths(42, 'text', 20)
  assert.equal(num.fallback, false)
  assert.equal(num.paths.length, 2)
  approx(num.width, (0.469 + 0.498) * 20, 1e-9, '42 width')

  // Invalid numeric/option values fall back safely (18px, x=0, y=0, px y-down).
  const bad = handTextToTikzPaths('a', 'text', 0, NaN, Infinity, null)
  assert.equal(bad.paths.length, 1)
  approx(bad.width, 0.508 * 18, 1e-9, 'bad font size defaults to 18')
  approx(bboxOf(bad.paths).minX, -0.508 * 9 + 38 * 0.018, 0.011, 'bad anchor defaults to 0')
  const badOpts = handTextToTikzPaths('a', 'text', 20, 0, 0, {
    unit: 'furlong', yUp: 'yes', origin: { x: 'a', y: null }, baselines: ['x'], lineHeight: -5,
  })
  assert.equal(badOpts.paths.length, 1)
  assert.equal(badOpts.lineHeight, 20 * 1.28)

  // Single hand face: role does not change the outline or layout.
  const base = handTextToTikzPaths('a', 'text', 20, 10, 20)
  assert.equal(handTextToTikzPaths('a', 'math', 20, 10, 20).tikz, base.tikz)
  assert.equal(handTextToTikzPaths('a', 'unknown', 20, 10, 20).tikz, base.tikz)
})

// ---------------------------------------------------------------------------
// Unit / y-up transform for the inserted fragment
// ---------------------------------------------------------------------------

test('unit/yUp/origin: mm output in the fragment frame (y-up, origin at layout centre)', () => {
  const W = 800
  const H = 400
  const label = 'inv square root 1'
  const px = handTextToTikzPaths(label, 'text', 40, W / 2, H / 2)
  const mm = handTextToTikzPaths(label, 'text', 40, W / 2, H / 2, {
    unit: 'mm', yUp: true, origin: { x: W / 2, y: H / 2 },
  })
  assert.equal(mm.paths.length, px.paths.length)
  assert.equal(mm.fallback, false)
  assert.equal(fillSkeleton(mm.tikz), fillSkeleton(px.tikz), 'same commands, transformed coordinates')
  const pxCoords = coordsOf(px.tikz)
  const mmCoords = coordsOf(mm.tikz)
  assert.equal(pxCoords.length, mmCoords.length)
  for (let i = 0; i < pxCoords.length; i += 1) {
    const [ax, ay] = pxCoords[i]
    const [bx, by] = mmCoords[i]
    approx(bx, (ax - W / 2) * 0.24, 0.011, `mm x[${i}]`)
    approx(by, (H / 2 - ay) * 0.24, 0.011, `mm y[${i}]`)
  }
  // Numeric only: no "mm" suffix, no "-0", at most two decimals.
  assert.ok(!/mm/.test(mm.tikz))
  assert.ok(!/\(-0,|, -0\)/.test(mm.tikz), 'no negative zero coordinates')
  for (const match of mm.tikz.matchAll(/\(([^,]+), ([^)]+)\)/g)) {
    assert.match(match[1], /^-?\d+(?:\.\d{1,2})?$/)
    assert.match(match[2], /^-?\d+(?:\.\d{1,2})?$/)
  }
  // Ink box as mm, y-up: i.x1=70 -> -143.06 px, 1.x2=353 at pen 276.0 -> +144.26 px;
  // top i -26.72 px, bottom q +6.92 px.
  const b = bboxOf(mm.paths)
  approx(b.minX, -143.06 * 0.24, 0.011, 'mm minX')
  approx(b.maxX, 144.26 * 0.24, 0.011, 'mm maxX')
  approx(b.minY, -6.92 * 0.24, 0.011, 'mm minY (descender below the centre)')
  approx(b.maxY, 26.72 * 0.24, 0.011, 'mm maxY (glyph tops above the centre)')

  // y-up alone around the origin: above-baseline glyph pixels become positive y.
  const up = handTextToTikzPaths('o', 'math', 40, 0, 0, { unit: 'mm', yUp: true, origin: { x: 0, y: 0 } })
  const ub = bboxOf(up.paths)
  approx(ub.minY, -0.24 * 0.24, 0.011, 'y-up o bottom')
  approx(ub.maxY, 19.72 * 0.24, 0.011, 'y-up o top')

  // mm without yUp: origin translates both axes, no flip.
  const plain = handTextToTikzPaths('o', 'math', 40, 100, 200, { unit: 'mm', origin: { x: 100, y: 200 } })
  const pb = bboxOf(plain.paths)
  approx(pb.minX, (91.18 - 100) * 0.24, 0.011, 'mm-noflip minX')
  approx(pb.minY, -19.72 * 0.24, 0.011, 'mm-noflip minY')
  approx(pb.maxY, 0.24 * 0.24, 0.011, 'mm-noflip maxY')

  // px y-up flips around origin.y.
  const flip = handTextToTikzPaths('o', 'math', 40, 100, 200, { yUp: true, origin: { x: 100, y: 200 } })
  const fb = bboxOf(flip.paths)
  approx(fb.minY, (200 - 200.24) * 1, 0.011, 'px y-up bottom')
  approx(fb.maxY, 200 - 180.28, 0.011, 'px y-up top')
})

// ---------------------------------------------------------------------------
// Tectonic compile regression (skipped when Tectonic/pdftoppm are unavailable)
// ---------------------------------------------------------------------------

const TECTONIC_BIN = process.env.TECTONIC_BIN || '/opt/eda/envs/textools/bin/tectonic'
const TECTONIC_CACHE = process.env.TECTONIC_CACHE_DIR || '/opt/eda/texlive-cache/tectonic'
const skipTectonic = fs.existsSync(TECTONIC_BIN) && fs.existsSync(TECTONIC_CACHE)
  ? false
  : `tectonic/cache not available (${TECTONIC_BIN}, ${TECTONIC_CACHE})`
const pdftoppmReady = spawnSync('pdftoppm', ['-v'], { stdio: 'ignore' }).error === undefined

function compileTikz(dir, name, bodyLines, { scope = true, picture = '' } = {}) {
  const lines = [
    '\\documentclass[border=2mm]{standalone}',
    '\\usepackage{tikz}',
    '\\begin{document}',
    `\\begin{tikzpicture}${picture}`,
  ]
  if (scope) lines.push('\\begin{scope}[x=0.24mm, y=-0.24mm]', ...bodyLines, '\\end{scope}')
  else lines.push(...bodyLines)
  lines.push('\\end{tikzpicture}', '\\end{document}', '')
  const texPath = path.join(dir, `${name}.tex`)
  fs.writeFileSync(texPath, lines.join('\n'))
  const env = { ...process.env, TECTONIC_CACHE_DIR: TECTONIC_CACHE }
  const config = path.join(TECTONIC_CACHE, 'config')
  const xdg = path.join(TECTONIC_CACHE, 'xdg')
  if (fs.existsSync(config)) env.XDG_CONFIG_HOME = config
  if (fs.existsSync(xdg)) env.XDG_CACHE_HOME = xdg
  const res = spawnSync(TECTONIC_BIN, [texPath], { cwd: dir, env, encoding: 'utf8', timeout: 180000 })
  return {
    error: res.error,
    status: res.status,
    stdout: res.stdout ?? '',
    stderr: res.stderr ?? '',
    texPath,
    pdfPath: path.join(dir, `${name}.pdf`),
  }
}

function readPgm(file) {
  const buf = fs.readFileSync(file)
  let i = 0
  const token = () => {
    while (i < buf.length) {
      const c = buf[i]
      if (c === 35) { while (i < buf.length && buf[i] !== 10) i += 1; continue }
      if (c === 32 || c === 9 || c === 10 || c === 13) { i += 1; continue }
      break
    }
    let out = ''
    while (i < buf.length) {
      const c = buf[i]
      if (c === 32 || c === 9 || c === 10 || c === 13) break
      out += String.fromCharCode(c)
      i += 1
    }
    return out
  }
  const magic = token()
  assert.equal(magic, 'P5', 'pdftoppm -gray must produce a binary PGM')
  const w = Number(token())
  const h = Number(token())
  const max = Number(token())
  assert.ok(max === 255 && w > 0 && h > 0)
  i += 1 // single whitespace byte after maxval
  const data = buf.subarray(i, i + w * h)
  assert.equal(data.length, w * h, 'PGM payload size')
  return { w, h, data }
}

function rasterize(pdfPath, base, dpi = 300) {
  const out = path.join(path.dirname(pdfPath), base)
  const res = spawnSync('pdftoppm', ['-gray', '-r', String(dpi), '-singlefile', pdfPath, out], {
    encoding: 'utf8', timeout: 60000,
  })
  assert.equal(res.status, 0, `pdftoppm failed: ${res.stderr}`)
  return readPgm(`${out}.pgm`)
}

function inkBox(img) {
  let ix0 = img.w
  let ix1 = -1
  let iy0 = img.h
  let iy1 = -1
  for (let y = 0; y < img.h; y += 1) {
    for (let x = 0; x < img.w; x += 1) {
      if (img.data[y * img.w + x] < 128) {
        if (x < ix0) ix0 = x
        if (x > ix1) ix1 = x
        if (y < iy0) iy0 = y
        if (y > iy1) iy1 = y
      }
    }
  }
  return { ix0, ix1, iy0, iy1 }
}

function patchStats(img, cx, cy, radius = 1) {
  let min = 255
  let max = 0
  const x0 = Math.round(cx)
  const y0 = Math.round(cy)
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const v = img.data[(y0 + dy) * img.w + (x0 + dx)]
      if (v < min) min = v
      if (v > max) max = v
    }
  }
  return { min, max }
}

test('Tectonic: a/e/o/q/p compile; counters stay white (even-odd); page and ink size match layout', { skip: skipTectonic }, t => {
  const label = 'aeoqp'
  const size = 40
  const r = handTextToTikzPaths(label, 'math', size, 0, 0)
  assert.equal(r.fallback, false)
  assert.equal(r.paths.length, 5)
  // Each glyph has both its outer contour and its counter in ONE fill, so the
  // even-odd rule (not a per-contour fill) must be doing the work.
  ;[...label].forEach((ch, i) => assert.equal(cyclesOf(r.paths[i]), 2, `${ch}: 2 contours in 1 fill`))
  const bbox = bboxOf(r.paths)
  approx(bbox.minX, -49.44, 0.011)
  approx(bbox.maxX, 49.44, 0.011)
  approx(bbox.minY, -20.6, 0.011)
  approx(bbox.maxY, 7.32, 0.011)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hand-paths-'))
  try {
    const compiled = compileTikz(dir, 'aeoqp', r.paths)
    assert.equal(compiled.error, undefined, `tectonic spawn failed: ${compiled.error}`)
    assert.equal(compiled.status, 0, `tectonic failed (${compiled.status}):\n${compiled.stdout}\n${compiled.stderr}`)
    assert.ok(fs.existsSync(compiled.pdfPath), 'PDF was written')
    assert.ok(fs.statSync(compiled.pdfPath).size > 1000, 'PDF is non-trivial')
    if (!pdftoppmReady) {
      t.diagnostic('pdftoppm not available; skipped raster hole/size assertions')
      return
    }
    const DPI = 300
    const MM = 25.4
    const img = rasterize(compiled.pdfPath, 'aeoqp', DPI)
    // Standalone border is 2mm on each side; content box is the ink bbox at 0.24mm/px.
    const pageW = (bbox.maxX - bbox.minX) * HAND_MM_PER_PX + 4
    const pageH = (bbox.maxY - bbox.minY) * HAND_MM_PER_PX + 4
    approx(img.w * MM / DPI, pageW, 0.25, 'raster page width (mm)')
    approx(img.h * MM / DPI, pageH, 0.25, 'raster page height (mm)')

    const px = lx => ((lx - bbox.minX) * HAND_MM_PER_PX + 2) * DPI / MM
    const py = ly => ((ly - bbox.minY) * HAND_MM_PER_PX + 2) * DPI / MM
    // Sample points in glyph font units (y-down): counter centres from the inner
    // contour boxes, and a point in the middle of the left stroke.
    const SAMPLES = {
      a: { counter: [239, -244], ink: [86.5, -244] },
      e: { counter: [180, -340], ink: [83, -317] },
      o: { counter: [258.5, -243.5], ink: [87, -243.5] },
      q: { counter: [239.5, -241], ink: [83, -241] },
      p: { counter: [279, -248.5], ink: [118, -248.5] },
    }
    let pen = -r.width / 2
    for (const ch of label) {
      const s = SAMPLES[ch]
      const counter = patchStats(img, px(pen + s.counter[0] * size / 1000), py(s.counter[1] * size / 1000))
      assert.ok(counter.min >= 240, `${ch}: counter must be paper-white (even-odd hole), got ${counter.min}`)
      const ink = patchStats(img, px(pen + s.ink[0] * size / 1000), py(s.ink[1] * size / 1000))
      assert.ok(ink.max <= 20, `${ch}: stem sample must be ink-black, got ${ink.max}`)
      assert.ok(ink.min <= 20, `${ch}: stem sample must be ink-black, got ${ink.min}`)
      pen += HAND_ADVANCE[ch] * size
    }
    // Raster ink bbox vs the layout bbox (position + size of the rendered glyphs).
    const box = inkBox(img)
    approx(box.ix0, px(bbox.minX), 2, 'ink left (px)')
    approx(box.ix1 + 1, px(bbox.maxX), 2, 'ink right (px)')
    approx(box.iy0, py(bbox.minY), 2, 'ink top (px)')
    approx(box.iy1 + 1, py(bbox.maxY), 2, 'ink bottom (px)')
    let dark = 0
    for (let i = 0; i < img.data.length; i += 1) if (img.data[i] < 128) dark += 1
    const fraction = dark / (img.w * img.h)
    assert.ok(fraction > 0.05 && fraction < 0.4, `ink fraction ${fraction} looks wrong`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Tectonic: mm/y-up fragment snippet compiles; size matches advance metrics', { skip: skipTectonic }, t => {
  const W = 800
  const H = 400
  const size = 40
  const label = 'inv square root 1'
  // Exactly how the fragment renderer calls it: layout px anchor, origin at the
  // layout centre, output mm y-up; the target figure is [x=1mm,y=1mm].
  const r = handTextToTikzPaths(label, 'text', size, W / 2, H / 2, {
    unit: 'mm', yUp: true, origin: { x: W / 2, y: H / 2 },
  })
  assert.equal(r.fallback, false)
  assert.equal(r.paths.length, [...label].filter(ch => ch !== ' ').length)
  approx(r.width, 291.72, 1e-9, 'advance width')
  const bbox = bboxOf(r.paths)
  // Relative to the anchor: i.x1=70 -> -143.06px; '1' pen 276.0, x2=353 -> +144.26px;
  // top i -26.72px; descender q +6.92px. Scaled by 0.24mm/px and y-flipped.
  approx(bbox.minX, -143.06 * 0.24, 0.011, 'fragment minX (mm)')
  approx(bbox.maxX, 144.26 * 0.24, 0.011, 'fragment maxX (mm)')
  approx(bbox.minY, -6.92 * 0.24, 0.011, 'fragment minY (mm)')
  approx(bbox.maxY, 26.72 * 0.24, 0.011, 'fragment maxY (mm)')
  approx(bbox.maxX - bbox.minX, 287.32 * 0.24, 0.011, 'ink width (mm)')
  assert.ok(bbox.maxX - bbox.minX < r.width * 0.24, 'side bearings make ink narrower than advances')

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hand-paths-'))
  try {
    const compiled = compileTikz(dir, 'inv-fragment', r.paths, { scope: false, picture: '[x=1mm,y=1mm]' })
    assert.equal(compiled.error, undefined, `tectonic spawn failed: ${compiled.error}`)
    assert.equal(compiled.status, 0, `tectonic failed (${compiled.status}):\n${compiled.stdout}\n${compiled.stderr}`)
    assert.ok(fs.existsSync(compiled.pdfPath), 'PDF was written')
    if (!pdftoppmReady) {
      t.diagnostic('pdftoppm not available; skipped raster size assertions')
      return
    }
    const DPI = 300
    const MM = 25.4
    const img = rasterize(compiled.pdfPath, 'inv-fragment', DPI)
    const contentW = bbox.maxX - bbox.minX // already mm
    const contentH = bbox.maxY - bbox.minY
    approx(img.w * MM / DPI, contentW + 4, 0.25, 'raster page width (mm)')
    approx(img.h * MM / DPI, contentH + 4, 0.25, 'raster page height (mm)')
    const box = inkBox(img)
    const inkW = (box.ix1 + 1 - box.ix0) * MM / DPI
    const inkH = (box.iy1 + 1 - box.iy0) * MM / DPI
    approx(inkW, contentW, 0.25, 'rendered ink width (mm)')
    approx(inkH, contentH, 0.25, 'rendered ink height (mm)')
    // Ink width compared with the advance-box width: text is slightly narrower,
    // and it is the same size as the layout's hand measurement predicts.
    const advanceW = r.width * HAND_MM_PER_PX
    assert.ok(inkW < advanceW && inkW > advanceW * 0.95, `ink ${inkW} vs advances ${advanceW}`)
    // 2mm standalone border on every side.
    const borderPx = 2 * DPI / MM
    approx(box.ix0, borderPx, 2.5, 'left border')
    approx(box.iy0, borderPx, 2.5, 'top border')
    approx(img.w - 1 - box.ix1, borderPx, 2.5, 'right border')
    approx(img.h - 1 - box.iy1, borderPx, 2.5, 'bottom border')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Tectonic: script, multi-line and Latin-1 labels compile', { skip: skipTectonic }, () => {
  const lines = [
    ...handTextToTikzPaths('x_{in}^2 + f_{0}', 'math', 40, 0, 0).paths,
    ...handTextToTikzPaths('inv\nsquare', 'text', 40, 0, 60).paths,
    ...handTextToTikzPaths('Café résumé', 'text', 40, 0, 180).paths,
  ]
  assert.ok(lines.length > 20)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fd-hand-paths-'))
  try {
    const compiled = compileTikz(dir, 'markup', lines)
    assert.equal(compiled.error, undefined, `tectonic spawn failed: ${compiled.error}`)
    assert.equal(compiled.status, 0, `tectonic failed (${compiled.status}):\n${compiled.stdout}\n${compiled.stderr}`)
    assert.ok(fs.existsSync(compiled.pdfPath), 'PDF was written')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// Engine end-to-end tests: every built-in example renders, the reference
// example has the expected structure, DFF examples really contain DFFs, and
// labels cannot inject markup into SVG or TikZ.
import test from 'node:test'
import assert from 'node:assert/strict'
import { renderSource } from '../lib/core.mjs'
import { EXAMPLES, exampleById } from '../lib/examples.mjs'
import { plainLabel } from '../lib/text.mjs'

function textContent(svg) {
  return svg
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

function nodesOf(result) {
  return result.graph?.nodes ?? []
}

const expected = {
  'root-solver': { inputs: ['f1', 'f0', 'f2'], outputs: ['root1', 'root2', 'Tr', 'root2nd'], dffs: 0, nodes: 13 },
  'iir-feedback': { inputs: ['x', 'a'], outputs: ['y'], dffs: 1, nodes: 5 },
  'fir-delay': { inputs: ['h0', 'x', 'h1', 'h2'], outputs: ['y'], dffs: 2, nodes: 11 },
  'pipeline-register': { inputs: ['x1', 'h1', 'x2', 'h2'], outputs: ['y'], dffs: 1, nodes: 8 },
  'simple-expression': { inputs: ['a', 'b', 'c', 'd'], outputs: ['y'], dffs: 0, nodes: 9 },
  'explicit-dff': { inputs: ['x', 'a'], outputs: ['y'], dffs: 2, nodes: 5 },
  'dff-controls': { inputs: ['x', 'a', 'b'], outputs: ['y'], dffs: 1, nodes: 7 },
}

test('built-in catalog is complete and ids are unique', () => {
  assert.equal(EXAMPLES.length >= 6, true)
  assert.equal(new Set(EXAMPLES.map(example => example.id)).size, EXAMPLES.length)
  for (const example of EXAMPLES) {
    assert.match(example.id, /^[a-z0-9-]+$/)
    assert.equal(typeof example.name, 'string')
    assert.equal(typeof example.nameEn, 'string')
    assert.equal(typeof example.source, 'string')
    assert.equal(exampleById(example.id).id, example.id)
  }
  assert.equal(exampleById('does-not-exist').id, EXAMPLES[0].id)
})

for (const example of EXAMPLES) {
  test(`example ${example.id}: SVG + TikZ + metadata`, () => {
    const result = renderSource(example.source, { debug: true })
    assert.equal(result.ok, true, `${example.id}: ${JSON.stringify(result.diagnostics)}`)
    assert.equal(Array.isArray(result.diagnostics), true)
    assert.equal(result.diagnostics.filter(item => item.severity === 'error').length, 0)
    assert.match(result.svg, /^<\?xml|^<svg\b/)
    assert.match(result.svg, /<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)
    assert.match(result.svg, /<title>/)
    assert.match(result.svg, /role="img"/)
    assert.match(result.tikz, /\\documentclass\[border=6mm\]\{standalone\}/)
    assert.match(result.tikz, /\\begin\{tikzpicture\}/)
    assert.match(result.tikz, /\\end\{document\}/)
    assert.equal(result.meta.title, result.graph.title)
    const exp = expected[example.id]
    assert.deepEqual(result.meta.inputs.map(item => item.name), exp.inputs)
    assert.deepEqual(result.meta.outputs.map(item => item.name), exp.outputs)
    assert.equal(result.meta.dffCount, exp.dffs, 'DFF count')
    assert.equal(result.meta.nodeCount, exp.nodes, 'node count')
    assert.equal(nodesOf(result).length, exp.nodes)

    // Every output label is visible in the SVG text stream (spaces collapsed).
    const svgText = textContent(result.svg)
    for (const output of result.meta.outputs) {
      assert.equal(svgText.includes(output.label), true, `SVG output label "${output.label}" for ${example.id}`)
    }
    // Layout exposes one output node per output, in order.
    const outputNodes = result.layout.nodes.filter(node => node.kind === 'output')
    assert.deepEqual(outputNodes.map(node => plainLabel(node.label)), result.meta.outputs.map(item => item.label))
    assert.equal(result.program.statements.length > 0, true)
  })
}

test('reference example has the reference topology', () => {
  const result = renderSource(exampleById('root-solver').source, { debug: true })
  assert.equal(result.ok, true)
  const nodes = result.graph.nodes
  const blocks = nodes.filter(node => node.kind === 'block')
  const invSquare = blocks.filter(node => node.labelLines?.join(' ') === 'inv square')
  const squareRoot = blocks.filter(node => node.labelLines?.join(' ') === 'square root')
  const matrix = blocks.filter(node => node.labelLines?.join(' ') === 'matrix mult')
  assert.equal(invSquare.length, 1)
  assert.equal(invSquare[0].blockStyle, 'composite')
  assert.equal(squareRoot.length, 1)
  assert.equal(matrix.length, 1)
  assert.equal(matrix[0].outputs.length, 3)
  assert.equal(matrix[0].inputs.length, 1)
  // inv(f2) is shared by two multipliers, so there is exactly one inv block.
  const invs = blocks.filter(node => node.labelLines?.join(' ') === 'inv')
  assert.equal(invs.length, 1)
  const muls = nodes.filter(node => node.kind === 'mul')
  assert.equal(muls.length, 6) // f0*f2, inv_sq*p, f1*i2, f0*i2, s*r1b, root1*r2b
  const adds = nodes.filter(node => node.kind === 'add')
  assert.equal(adds.length, 0)
  const inputs = nodes.filter(node => node.kind === 'input')
  assert.deepEqual(inputs.map(node => plainLabel(node.label)), ['f1', 'f0', 'f2'])
  // Output labels/order and input labels are as requested.
  assert.deepEqual(result.graph.inputs.map(item => plainLabel(item.label)), ['f1', 'f0', 'f2'])
  assert.deepEqual(result.graph.outputs.map(item => plainLabel(item.label)), ['root 1', 'root 2', 'Tr', '2nd order root'])
  assert.equal(result.graph.outputs[3].label.includes('\n'), true)
})

test('DELAY: y = x + a*y[n-1] unfolds to a real feedback DFF', () => {
  const result = renderSource(exampleById('iir-feedback').source, { debug: true })
  assert.equal(result.ok, true)
  const dffs = result.graph.nodes.filter(node => node.kind === 'dff')
  assert.equal(dffs.length, 1)
  const dff = dffs[0]
  // D is the adder output; Q feeds the multiplier. The output y is the adder.
  const adder = result.graph.nodes.find(node => node.kind === 'add')
  const mul = result.graph.nodes.find(node => node.kind === 'mul')
  assert.equal(dff.inputs[0].signal, adder.outputs[0])
  assert.equal(mul.inputs.some(input => input.signal === dff.outputs[0]), true)
  assert.equal(adder.inputs.some(input => input.signal === mul.outputs[0]), true)
  assert.equal(result.graph.outputs[0].signal, adder.outputs[0])
  assert.equal(result.meta.dffCount, 1)
  assert.match(result.svg, /aria-label="D flip-flop"|D flip-flop|>DFF</)
})

test('register <= : Q is the current q, RHS drives D; y is Q for a pipeline', () => {
  const source = `s = x1 * h1\nq <= s\n@inputs x1, h1\n@outputs q\n`
  const result = renderSource(source, { debug: true })
  assert.equal(result.ok, true)
  const dff = result.graph.nodes.find(node => node.kind === 'dff')
  const mul = result.graph.nodes.find(node => node.kind === 'mul')
  assert.equal(dff.inputs[0].signal, mul.outputs[0])
  assert.equal(result.graph.outputs[0].signal, dff.outputs[0])
  assert.equal(result.graph.inputs.every(input => input.label !== ''), true)
})

test('explicit D() chain creates two DFFs in series', () => {
  const result = renderSource(exampleById('explicit-dff').source, { debug: true })
  assert.equal(result.ok, true)
  const dffs = result.graph.nodes.filter(node => node.kind === 'dff')
  assert.equal(dffs.length, 2)
  // One DFF's D input is an input signal, the other's is the first Q.
  const input = result.graph.nodes.find(node => node.kind === 'input' && node.label === 'x')
  const first = dffs.find(node => node.inputs[0].signal === input.outputs[0])
  assert.ok(first)
  const second = dffs.find(node => node !== first && node.inputs[0].signal === first.outputs[0])
  assert.ok(second)
})

test('division lowers to one shared inv block plus multipliers', () => {
  const source = `p = a / c\nq = b / c\ny = p + q\n@inputs a, b, c\n@outputs y\n`
  const result = renderSource(source, { debug: true })
  assert.equal(result.ok, true)
  const invs = result.graph.nodes.filter(node => node.kind === 'block' && node.labelLines?.join(' ') === 'inv')
  assert.equal(invs.length, 1)
  assert.equal(result.graph.nodes.filter(node => node.kind === 'mul').length, 2)
})

test('local constants are pins, not top-level inputs', () => {
  const result = renderSource(`y = 2 * a + 1\n@inputs a\n@outputs y\n`, { debug: true })
  assert.equal(result.ok, true)
  const inputs = result.graph.nodes.filter(node => node.kind === 'input')
  assert.equal(inputs.length, 1)
  assert.equal(result.graph.inputs.length, 1)
  const constPins = result.layout.constants
  assert.equal(constPins.length, 2)
  assert.deepEqual(constPins.map(pin => pin.text).sort(), ['1', '2'])
})

test('invalid sources return diagnostics rather than throwing', () => {
  let result = renderSource('')
  assert.equal(result.ok, false)
  assert.equal(result.diagnostics[0].code, 'lower/empty')
  result = renderSource('y = a +')
  assert.equal(result.ok, false)
  assert.equal(result.diagnostics[0].code.startsWith('parse/'), true)
  result = renderSource('y = y + a\n@outputs y\n')
  assert.equal(result.ok, false)
  assert.equal(result.diagnostics[0].code, 'lower/combinational-loop')
  result = renderSource('y = a\n@outputs nope\n')
  assert.equal(result.ok, false)
  assert.equal(result.diagnostics[0].code, 'lower/unknown-output')
})

test('format option omits the unrequested output', () => {
  const source = 'y = a * b\n@inputs a, b\n@outputs y\n'
  const svgOnly = renderSource(source, { format: 'svg' })
  assert.equal(svgOnly.ok, true)
  assert.equal(typeof svgOnly.svg, 'string')
  assert.equal(svgOnly.tikz, undefined)
  const tikzOnly = renderSource(source, { format: 'tikz' })
  assert.equal(tikzOnly.ok, true)
  assert.equal(typeof tikzOnly.tikz, 'string')
  assert.equal(tikzOnly.svg, undefined)
})

test('labels are escaped in SVG and TikZ (no markup injection)', () => {
  const source = [
    'y = a * b',
    '@inputs a, b',
    '@outputs y',
    '@label a = "in<&>\\"x"',
    '@label y = "out%_1 & <b> $x$ # {z} \\\\end{document}"',
    '',
  ].join('\n')
  const result = renderSource(source)
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics))
  // Raw dangerous markup must not appear in the SVG as markup or unescaped text.
  assert.equal(result.svg.includes('<b>'), false)
  assert.equal(result.svg.includes('<script'), false)
  assert.equal(result.svg.includes('&lt;b&gt;'), true)
  assert.equal(result.svg.includes('in&lt;&amp;&gt;'), true)
  // TikZ escapes LaTeX specials; an injected \end{document} becomes escaped text.
  assert.equal(result.tikz.includes('\\textless{}b\\textgreater{}'), true)
  assert.equal(result.tikz.includes('\\%'), true)
  assert.equal(result.tikz.includes('\\textbackslash{}end\\{document\\}'), true)
  // Exactly one \end{document} outside comments, the document's own.
  const tikzBody = result.tikz.split('\n').filter(line => !line.trimStart().startsWith('%')).join('\n')
  assert.equal((tikzBody.match(/\\end\{document\}/g) ?? []).length, 1)
  assert.equal(result.tikz.includes('% ' + 'out%'), false)
})

test('label markup produces sub/superscripts and line breaks', () => {
  const source = `y = a + b\n@inputs a, b\n@outputs y\n@label y = "r_1 + s^{2}\\nline 2"\n`
  const result = renderSource(source)
  assert.equal(result.ok, true)
  assert.equal(result.svg.includes('baseline-shift') || result.svg.includes('dy='), true)
  // SVG label is split into separate tspans/line tspans; plain text exists.
  const text = textContent(result.svg)
  assert.equal(text.includes('line 2'), true)
  assert.equal(text.includes('r1 + s2'), true)
})

test('reference SVG exposes a DFF-free figure and ordinary geometry', () => {
  const result = renderSource(exampleById('root-solver').source)
  assert.equal(result.ok, true)
  assert.equal(result.svg.includes('D flip-flop'), false)
  assert.equal(result.meta.dffCount, 0)
  // Every wire is orthogonal: no diagonal segment in the layout.
  const debug = renderSource(exampleById('root-solver').source, { debug: true })
  for (const wire of debug.layout.wires) {
    for (let i = 1; i < wire.points.length; i += 1) {
      const a = wire.points[i - 1]
      const b = wire.points[i]
      assert.equal(Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6, true, `diagonal wire ${wire.id}`)
    }
  }
})

test('layout size guard rejects pathological wide/tall diagrams', () => {
  // 24 independent adders: width > MAX_LAYOUT_WIDTH (3600), height is fine.
  const count = 24
  const lines = []
  for (let i = 0; i < count; i += 1) lines.push(`y${i} = a${i} + b${i}`)
  lines.push(`@inputs ${Array.from({ length: count }, (_, i) => `a${i}, b${i}`).join(', ')}`)
  lines.push(`@outputs ${Array.from({ length: count }, (_, i) => `y${i}`).join(', ')}`)
  const result = renderSource(lines.join('\n'))
  assert.equal(result.ok, false)
  assert.equal(result.diagnostics[0].code, 'layout/too-large')
  assert.equal('svg' in result, false)
})

test('delay limit 16 is renderable; 17 is rejected before layout', () => {
  const sixteen = renderSource('y = x[n-16]\n@inputs x\n@outputs y\n', { debug: true })
  assert.equal(sixteen.ok, true, JSON.stringify(sixteen.diagnostics))
  assert.equal(sixteen.meta.dffCount, 16)
  assert.equal(sixteen.layout.width <= 3600 && sixteen.layout.height <= 5000, true)
  const seventeen = renderSource('y = x[n-17]\n@inputs x\n@outputs y\n')
  assert.equal(seventeen.ok, false)
  assert.equal(seventeen.diagnostics[0].code, 'lower/too-large')
})

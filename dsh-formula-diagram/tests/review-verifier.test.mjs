/**
 * Independent adversarial review checks (verifier, task-6).
 *
 * These tests are written from the user's requirements and the documented
 * contract, not from the implementation. They add coverage for:
 *   - reference-example topology and labels vs. the user's reference figure;
 *   - all three DFF spellings and multi-DFF feedback classification;
 *   - CSE, multi-output order, delay cap and layout-size guards;
 *   - prototype-polluting variable/label names;
 *   - label/title/source-comment SVG + TikZ injection;
 *   - Host route auth, name/root confinement and request limits.
 *
 * The three `todo` tests record real defects found during review and are
 * expected to fail until the lead fixes them (see docs/review-verifier.md):
 *   1. a math-role label with `~` before a letter emits `\simX` in TikZ;
 *   2. raw C0 control characters in labels/titles reach the SVG/TikZ verbatim;
 *   3. a pre-existing symlinked output directory lets a save escape the root.
 *
 * They are marked `todo` so the suite stays green while the defects are open.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, symlink, rm, realpath, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderSource } from '../lib/core.mjs'
import { createFormulaDiagramHandler, safeName } from '../lib/server.mjs'
import { EXAMPLES } from '../lib/examples.mjs'

const REFERENCE_SOURCE = EXAMPLES.find(example => example.id === 'root-solver').source
const compile = (source, debug = true) => renderSource(source, { format: 'both', debug })

function graphOf(result) {
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics))
  return result.graph
}

// ---------------------------------------------------------------------------
// 1. Reference example vs. the user's reference topology
// ---------------------------------------------------------------------------
test('review: root-solver example is topologically isomorphic to the reference figure', () => {
  const result = compile(REFERENCE_SOURCE)
  const graph = graphOf(result)
  const byLabel = label => graph.nodes.filter(node => {
    const text = Array.isArray(node.labelLines) ? node.labelLines.join(' ') : node.label ?? ''
    return text === label
  })
  // Inputs f1, f0, f2 with math subscripts, in the reference order.
  assert.deepEqual(graph.inputs.map(input => input.name), ['f1', 'f0', 'f2'])
  assert.deepEqual(graph.inputs.map(input => input.label), ['f_1', 'f_0', 'f_2'])
  // Outputs in the reference order and labels.
  assert.deepEqual(graph.outputs.map(output => output.name), ['root1', 'root2', 'Tr', 'root2nd'])
  assert.deepEqual(graph.outputs.map(output => output.label), ['root 1', 'root 2', 'Tr', '2^{nd} order\nroot'])
  // The blocks: inv square, shared inv(f2), matrix mult (3 outputs), square root.
  assert.equal(byLabel('inv square').length, 1)
  const matrix = byLabel('matrix mult')[0]
  assert.ok(matrix !== undefined && matrix.outputs.length === 3)
  assert.equal(byLabel('square root').length, 1)
  assert.equal(byLabel('inv').length, 1, 'exactly one inv block shared by s and u')
  // Shared inv(f2): its output signal feeds two multipliers (s = f1*i2, u = f0*i2).
  const inv = byLabel('inv')[0]
  const invOut = inv.outputs[0]
  const consumers = graph.nodes.filter(node => node.inputs.some(ref => ref.signal === invOut))
  assert.equal(consumers.length, 2)
  assert.deepEqual(consumers.map(node => node.symbol).sort(), ['×', '×'])
  // inv_square(f1) AND s = f1*inv(f2): f1 has two consumers.
  const f1 = graph.inputs[0]
  const f1Consumers = graph.nodes.filter(node => node.inputs.some(ref => ref.signal === f1.signal))
  assert.equal(f1Consumers.length, 2)
  // f2 feeds p = f0*f2 and inv(f2).
  const f2 = graph.inputs[2]
  assert.equal(graph.nodes.filter(node => node.inputs.some(ref => ref.signal === f2.signal)).length, 2)
  // f0 feeds p = f0*f2 and u = f0*inv(f2).
  const f0 = graph.inputs[1]
  assert.equal(graph.nodes.filter(node => node.inputs.some(ref => ref.signal === f0.signal)).length, 2)
  // The rendered SVG carries the exact visual labels. root-solver is the
  // reference-style example (hand face), so match the markup without pinning
  // the clean-style font sizes/dy values.
  assert.match(result.svg, />f<\/tspan><tspan[^>]*>1<\/tspan>/)
  assert.ok(result.svg.includes('>root 1</tspan>') && result.svg.includes('>root 2</tspan>') && result.svg.includes('>Tr</tspan>'))
  assert.match(result.svg, />2<\/tspan><tspan[^>]*>nd<\/tspan>/)
  assert.ok(result.svg.includes('aria-label="matrix mult"'))
  // The matrix block's three outputs are wired to root1, root2 and Tr.
  assert.equal(result.meta.nodeCount, 13)
  assert.equal(result.meta.dffCount, 0)
})

// ---------------------------------------------------------------------------
// 2. DFF spellings + feedback flags
// ---------------------------------------------------------------------------
test('review: [n-k], <= and D() each draw one DFF; feedback is classified correctly', () => {
  const delay = compile('y = x + a * y[n-1]\n@inputs x, a\n@outputs y')
  const register = compile('q <= x + a * q\n@inputs x, a\n@outputs q')
  const explicit = compile('y = x + a * D(y)\n@inputs x, a\n@outputs y')
  for (const [name, result] of [['delay', delay], ['register', register], ['explicit', explicit]]) {
    const graph = graphOf(result)
    assert.equal(result.meta.dffCount, 1, `${name}: one DFF`)
    assert.equal(graph.nodes.filter(node => node.kind === 'dff').length, 1, `${name}: DFF node`)
    assert.equal(result.layout.wires.filter(wire => wire.feedback).length, 1, `${name}: one feedback wire`)
    const qWires = result.layout.wires.filter(wire => wire.sourceNode === graph.nodes.find(node => node.kind === 'dff').id)
    assert.ok(qWires.length >= 1, `${name}: Q edge exists`)
    assert.equal(qWires.filter(wire => wire.feedback).length, 1, `${name}: the Q loop edge is feedback`)
    // Q is the right port, D the left port.
    const dff = result.layout.nodes.find(node => node.kind === 'dff')
    assert.equal(dff.ports.outputs[0].side, 'right')
    assert.equal(dff.ports.inputs[0].side, 'left')
    assert.ok(result.svg.includes('aria-label="D flip-flop"') && result.svg.includes('>clk</text>'))
  }
  // Forward register (no loop): Q wire is NOT feedback.
  const pipeline = compile('s = x1 * h1 + x2 * h2\ny <= s\n@inputs x1, h1, x2, h2\n@outputs y')
  const pGraph = graphOf(pipeline)
  assert.equal(pipeline.meta.dffCount, 1)
  assert.equal(pipeline.layout.wires.filter(wire => wire.feedback).length, 0)
  const pDff = pGraph.nodes.find(node => node.kind === 'dff')
  const qWire = pipeline.layout.wires.find(wire => wire.sourceNode === pDff.id)
  assert.equal(qWire.feedback, false)
  assert.ok(qWire.targetNode.startsWith('__out_'), 'forward Q drives the output row')
  // Explicit D(x); D(q) chain: two DFFs, forward.
  const chain = compile('q = D(x)\nr = D(q)\ny = r * a\n@inputs x, a\n@outputs y')
  assert.equal(chain.meta.dffCount, 2)
  assert.equal(chain.layout.wires.filter(wire => wire.feedback).length, 0)
})

test('review: multi-DFF loops keep the forward graph acyclic and route every Q edge as feedback', () => {
  // y[n] = x + a*y[n-1] + b*z[n-1]; z[n] = y + c*z[n-1]
  const result = compile('y = x + a * y[n-1] + b * z[n-1]\nz = y + c * z[n-1]\n@outputs y, z')
  const graph = graphOf(result)
  const layout = result.layout
  assert.equal(result.meta.dffCount, 2)
  const dffIds = new Set(graph.nodes.filter(node => node.kind === 'dff').map(node => node.id))
  const feedback = layout.wires.filter(wire => wire.feedback)
  assert.equal(feedback.length, 3, 'y-Q has one loop edge; z-Q fans out to two loop edges')
  for (const wire of feedback) {
    assert.ok(dffIds.has(wire.sourceNode), 'feedback leaves a DFF')
    const src = layout.nodes.find(node => node.id === wire.sourceNode)
    const tgt = layout.nodes.find(node => node.id === wire.targetNode)
    assert.ok(tgt.layer <= src.layer, 'loop target is at or above the DFF')
    assert.equal(src.ports.outputs[wire.sourcePort].side, 'right')
  }
  // Every non-feedback wire descends, and forward Q edges never close a no-Q cycle.
  for (const wire of layout.wires.filter(item => !item.feedback)) {
    const src = layout.nodes.find(node => node.id === wire.sourceNode)
    const tgt = layout.nodes.find(node => node.id === wire.targetNode)
    assert.ok(src.layer < tgt.layer)
  }
  // All graph edges are present (nothing dropped by the feedback selection).
  const nodeById = new Map(graph.nodes.map(node => [node.id, node]))
  const expected = graph.nodes.reduce((sum, node) => sum + node.inputs.filter(ref => ref.signal !== undefined).length, 0) + graph.outputs.length
  assert.equal(layout.wires.length, expected)
  for (const node of graph.nodes) {
    for (const ref of node.inputs) if (ref.signal !== undefined) assert.equal(nodeById.has(node.id), true)
  }
  // The previously fragile case: a Q fan-out sharing a trunk in the outer channel
  // gets a junction dot where it splits, and no dot joins different signals.
  for (const dot of layout.junctions) {
    const touching = layout.wires.filter(wire => {
      for (let i = 1; i < wire.points.length; i += 1) {
        const a = wire.points[i - 1]
        const b = wire.points[i]
        if (Math.abs(a.x - b.x) <= 0.011 && Math.abs(dot.x - a.x) <= 0.06 && dot.y >= Math.min(a.y, b.y) - 0.06 && dot.y <= Math.max(a.y, b.y) + 0.06) return true
        if (Math.abs(a.y - b.y) <= 0.011 && Math.abs(dot.y - a.y) <= 0.06 && dot.x >= Math.min(a.x, b.x) - 0.06 && dot.x <= Math.max(a.x, b.x) + 0.06) return true
      }
      return false
    })
    assert.ok(touching.length >= 2, `dot (${dot.x},${dot.y}) touches >= 2 wires`)
    assert.equal(new Set(touching.map(wire => wire.signal)).size, 1, `dot (${dot.x},${dot.y}) only joins one signal`)
  }
})

// ---------------------------------------------------------------------------
// 3. CSE, multi-output order, limits
// ---------------------------------------------------------------------------
test('review: CSE, tuple output order and delay/layout guards', () => {
  // a/b and c/b share one inv; 1/b reuses it too.
  const cse = compile('a = x / b\nc = z / b\nd = 1 / b\n@inputs x, z, b\n@outputs a, c, d')
  assert.equal(textLabels(cse.graph, 'inv').length, 1)
  // Explicit DFFs and arbitrary functions are never CSE'd; x^2 vs x*x differ.
  assert.equal(compile('a = foo(x)\nb = foo(x)\n@outputs a, b').meta.nodeCount, 3)
  assert.equal(compile('a = x^2\nb = x * x\n@outputs a, b').graph.nodes.filter(node => node.kind === 'block').length, 1)
  // Tuple order and mapping: (u, v, w) = foo(x), outputs w, u, v.
  const tuple = compile('(u, v, w) = foo(x)\n@outputs w, u, v')
  assert.deepEqual(tuple.graph.outputs.map(output => output.name), ['w', 'u', 'v'])
  assert.deepEqual(tuple.graph.outputs.map(output => output.signal), ['s2_2', 's2_0', 's2_1'])
  // Delay cap 16 and the 3600x5000 layout guard.
  const d16 = compile('y = x[n-16]\n@outputs y')
  assert.equal(d16.ok, true)
  assert.equal(d16.meta.dffCount, 16)
  assert.deepEqual([d16.meta.width, d16.meta.height], [2056, 2018])
  assert.equal(compile('y = x[n-17]\n@outputs y').diagnostics[0].code, 'lower/too-large')
  assert.equal(compile('y = x[n-1000000000]\n@outputs y').diagnostics[0].code, 'lower/too-large')
  const wide = 'y = ' + Array.from({ length: 60 }, (_, i) => `a${i}`).join(' + ') + '\n@inputs ' + Array.from({ length: 60 }, (_, i) => `a${i}`).join(', ') + '\n@outputs y'
  assert.equal(compile(wide, false).diagnostics[0].code, 'layout/too-large')
  assert.equal(compile(Array.from({ length: 3001 }, (_, i) => `a${i} = x${i}`).join('\n') + '\n@outputs a0').diagnostics[0].code, 'lower/too-large')
  // Valid source that would exceed 3600x5000 is rejected, not rendered.
  assert.equal(compile('a = x[n-16]\nb = a[n-16]\nc = b[n-16]\ny = c + x\n@outputs y').diagnostics[0].code, 'layout/too-large')
  // Deep nesting is a clean parse error, not a stack overflow.
  assert.equal(compile('y = ' + '('.repeat(600) + 'x' + ')'.repeat(600), false).diagnostics[0].code, 'parse/too-deep')
  assert.equal(compile('y = ' + '('.repeat(600) + 'x' + ')'.repeat(600), false).diagnostics[0].severity, 'error')
})

test('review: prototype-polluting names and labels are handled as plain names', () => {
  const before = Object.prototype.polluted
  const source = [
    '__proto__ = x + 1',
    'constructor = __proto__ * 2',
    'toString = constructor + 1',
    'hasOwnProperty = toString * 2',
    'y = hasOwnProperty + 3',
    '@inputs x',
    '@outputs y, __proto__, constructor',
    '@label __proto__ = "P"',
    '@label constructor = "C"',
  ].join('\n')
  const result = compile(source)
  const graph = graphOf(result)
  assert.deepEqual(graph.outputs.map(output => output.label), ['y', 'P', 'C'])
  assert.equal(Object.prototype.polluted, before)
  // Input and tuple target names named after Object.prototype members work too.
  const input = compile('y = __proto__ + constructor\n@inputs __proto__, constructor\n@outputs y\n@label __proto__ = "p"')
  assert.equal(input.ok, true)
  assert.deepEqual(input.graph.inputs.map(entry => entry.label), ['p', 'constructor'])
  const tuple = compile('(__proto__, toString) = matrix_mult(x)\n@inputs x\n@outputs __proto__, toString')
  assert.equal(tuple.ok, true)
  assert.deepEqual(tuple.graph.outputs.map(output => output.name), ['__proto__', 'toString'])
  // JSON-serialisable debug output.
  assert.doesNotThrow(() => JSON.stringify(result))
})

// ---------------------------------------------------------------------------
// 4. Injection / escaping
// ---------------------------------------------------------------------------
test('review: label, title and source-comment injection stays escaped in SVG and TikZ', () => {
  const source = [
    'y = x + 1',
    '@inputs x',
    '@outputs y',
    '@label y = "A & B < C > D % E # F _ G ^ H { I } $ ~ | \\\\end{tikzpicture} \\\\end{document}"',
    '@title "T & < > % # { } $ \\\\end{tikzpicture} | ~ ^ _"',
    '# \\\\end{tikzpicture} % comment',
  ].join('\n') + '\n'
  const result = compile(source)
  const graph = graphOf(result)
  const svg = result.svg
  const tikz = result.tikz
  // SVG: literal label characters survive as escaped text, never as markup.
  assert.ok(svg.includes('A &amp; B &lt; C &gt; D % E # F'))
  assert.ok(!svg.includes('A & B < C > D'))
  assert.ok(svg.includes('aria-label="T &amp; &lt; &gt; % # { } $'))
  assert.ok(!/<title>[^<]*<[A-Za-z]/.test(svg))
  // SVG has no active content and only the SVG namespace URL.
  for (const forbidden of ['<script', '<foreignObject', '<iframe', 'onload=', 'onclick=', 'href=', 'var(--']) {
    assert.ok(!svg.includes(forbidden), `SVG must not contain ${forbidden}`)
  }
  assert.deepEqual(svg.match(/https?:\/\/[^\s"'<>]+/g) ?? [], ['http://www.w3.org/2000/svg'])
  // TikZ: the only real \end{tikzpicture}/\end{document} are the final ones.
  const codeLines = tikz.split('\n').filter(line => !line.startsWith('%'))
  assert.equal(codeLines.filter(line => line === '\\end{tikzpicture}').length, 1)
  assert.equal(codeLines.filter(line => line === '\\end{document}').length, 1)
  assert.equal(codeLines.filter(line => line.includes('\\end{tikzpicture}')).length, 1)
  // Label specials are escaped; the `\end` text is typeset, not executed.
  assert.ok(tikz.includes('A \\& B \\textless{} C \\textgreater{} D \\% E \\# F \\_ G \\textasciicircum{} H \\{ I \\} \\$'))
  assert.ok(tikz.includes('\\textbackslash{}end\\{tikzpicture\\}')) // label must be escaped text
  assert.ok(!codeLines.some(line => line.includes('\\end{tikzpicture}') && !line.startsWith('\\end{')))
  // Header title is a comment and only its first line is embedded.
  assert.ok(tikz.startsWith('% Formula Diagram v0.2.0'))
  assert.ok(tikz.split('\n')[1].startsWith('% Title: T & < > % # { } $ \\end{tikzpicture}'))
  // The embedded source is commented line by line; the injected comment stays a comment.
  const commentLines = tikz.split('\n').filter(line => line.startsWith('%'))
  assert.ok(commentLines.some(line => line.startsWith('% # \\\\end{tikzpicture} % comment')))
  // The label's accessible plain text contains the full literal content.
  assert.equal(graph.outputs[0].label, 'A & B < C > D % E # F _ G ^ H { I } $ ~ | \\end{tikzpicture} \\end{document}')
  // A @title with a newline escape cannot break the comment header.
  const twoLine = compile('y = x + 1\n@title "line1\\nline2\\n\\\\end{tikzpicture}"\n@outputs y')
  assert.ok(twoLine.tikz.startsWith('% Formula Diagram v0.2.0'))
  assert.ok(twoLine.tikz.split('\n')[1] === '% Title: line1')
})

// ---------------------------------------------------------------------------
// 5. Host handler (auth, confinement, limits)
// ---------------------------------------------------------------------------
test('review: Host handler fences auth first, confines names/roots and enforces limits', async () => {
  const base = await mkdtemp(join(tmpdir(), 'fd-review-'))
  const root = join(base, 'ws')
  await mkdir(root, { recursive: true })
  let reject = false
  const handler = createFormulaDiagramHandler({
    listWorkspaces: async () => [{ path: root, title: 'WS' }],
    authenticate: () => (reject ? 401 : undefined),
    libDir: new URL('../lib/', import.meta.url).pathname,
  })
  const server = createServer((req, res) => { handler(req, res).catch(error => { res.statusCode = 500; res.end(String(error)) }) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  const request = async (method, path, body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, body, headers })
    const text = await response.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* plain text auth fence */ }
    return { status: response.status, text, json, type: response.headers.get('content-type') }
  }
  try {
    const good = 'y = x + 1\n@title "My Fig"\n@inputs x\n@outputs y\n'
    // Auth fence runs before routing, including unknown paths.
    reject = true
    for (const [method, path, body, type] of [
      ['GET', '/x-formula-diagram/api/health'],
      ['GET', '/x-formula-diagram/api/workspaces'],
      ['GET', '/x-formula-diagram/lib/core.mjs'],
      ['POST', '/x-formula-diagram/api/save', '{}', 'application/json'],
      ['GET', '/x-formula-diagram/nope'],
      ['GET', '/x-formula-diagram/api/nope'],
      ['GET', '/elsewhere'],
    ]) {
      const response = await request(method, path, body, type ? { 'content-type': type } : {})
      assert.equal(response.status, 401, `${method} ${path} fenced`)
    }
    reject = false
    assert.equal((await request('GET', '/x-formula-diagram/api/health')).status, 200)
    assert.equal((await request('GET', '/x-formula-diagram/api/nope')).status, 404)
    // Static lib: only *.mjs basenames, traversal blocked.
    for (const path of [
      '/x-formula-diagram/lib/..%2f..%2fpackage.json',
      '/x-formula-diagram/lib/%2e%2e%2fserver.mjs',
      '/x-formula-diagram/lib/parse.mjs%00.mjs',
      '/x-formula-diagram/lib/parse.mjs/extra',
      '/x-formula-diagram/lib/',
    ]) assert.equal((await request('GET', path)).status, 404, path)
    const lib = await request('GET', '/x-formula-diagram/lib/core.mjs')
    assert.equal(lib.status, 200)
    assert.equal(lib.type, 'text/javascript; charset=utf-8')
    // Name traversal is reduced to one harmless basename inside the output dir.
    const saved = await request('POST', '/x-formula-diagram/api/save', JSON.stringify({ root, source: good, name: '../../etc/evil' }), { 'content-type': 'application/json' })
    assert.equal(saved.status, 200)
    assert.equal(saved.json.name, 'etc-evil')
    for (const file of saved.json.files) assert.ok(file.path.startsWith('design_solution/figures/formula/'))
    assert.ok((await stat(join(root, 'design_solution/figures/formula/etc-evil.tex'))).isFile())
    assert.equal(safeName('../../etc/passwd'), 'etc-passwd')
    assert.equal(safeName('..\\..\\x'), 'x')
    assert.equal(safeName('....'), 'formula-diagram')
    // Roots outside the registered workspace are rejected.
    for (const bad of ['/etc', root + '/..', 42, 'relative']) {
      const response = await request('POST', '/x-formula-diagram/api/save', JSON.stringify({ root: bad, source: good, name: 'x' }), { 'content-type': 'application/json' })
      assert.ok([400, 403].includes(response.status), `root ${JSON.stringify(bad)} rejected (${response.status})`)
    }
    // Content type, body limit, source limit, bad JSON, 409/overwrite.
    assert.equal((await request('POST', '/x-formula-diagram/api/save', JSON.stringify({ root, source: good }), { 'content-type': 'text/plain' })).status, 415)
    assert.equal((await request('POST', '/x-formula-diagram/api/save', '{bad', { 'content-type': 'application/json' })).status, 400)
    assert.equal((await request('POST', '/x-formula-diagram/api/save', '[]', { 'content-type': 'application/json' })).status, 400)
    assert.equal((await request('POST', '/x-formula-diagram/api/save', JSON.stringify({ root, source: 'y = x\n' + '#'.repeat(600 * 1024) }), { 'content-type': 'application/json' })).status, 413)
    assert.equal((await request('POST', '/x-formula-diagram/api/save', JSON.stringify({ root, source: good, pad: 'a'.repeat(2 * 1024 * 1024) }), { 'content-type': 'application/json' })).status, 413)
    assert.equal((await request('POST', '/x-formula-diagram/api/save', JSON.stringify({ root, source: 'y = ', name: 'bad' }), { 'content-type': 'application/json' })).status, 422)
    const first = await request('POST', '/x-formula-diagram/api/save', JSON.stringify({ root, source: good, name: 'ov' }), { 'content-type': 'application/json' })
    assert.equal(first.status, 200)
    const conflict = await request('POST', '/x-formula-diagram/api/save', JSON.stringify({ root, source: good, name: 'ov' }), { 'content-type': 'application/json' })
    assert.equal(conflict.status, 409)
    assert.equal(conflict.json.code, 'exists')
    assert.equal((await request('POST', '/x-formula-diagram/api/save', JSON.stringify({ root, source: good, name: 'ov', overwrite: true }), { 'content-type': 'application/json' })).status, 200)
    // Prototype keys in the JSON body do not pollute Object.prototype.
    const proto = await request('POST', '/x-formula-diagram/api/save', '{"root":' + JSON.stringify(root) + ',"source":"y = x\\n","name":"proto","__proto__":{"polluted":true}}', { 'content-type': 'application/json' })
    assert.equal(proto.status, 200)
    assert.equal(({}).polluted, undefined)
  } finally {
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
    await rm(base, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------
// 6. Defects found by the independent review (V1–V3). The Lead fixed them;
// these tests are kept as regression coverage (no todo flags).
// ---------------------------------------------------------------------------
test('review DEFECT: a math-role label with "~" before a letter must not emit \\sim<letter>', () => {
  const result = compile('y = x + 1\n@inputs x\n@outputs y\n@label x = "a~b"\n')
  assert.equal(result.ok, true)
  // Any macro emitted for `~` must end in braces so the following letter is not
  // swallowed into the control sequence.
  assert.ok(!/\\sim[A-Za-z]/.test(result.tikz), 'math label emits \\sim followed by a letter (TeX sees an undefined command)')
  assert.ok(result.tikz.includes('\\sim{}'), 'expected a delimited \\sim{}')
})

test('review DEFECT: raw C0 control characters in labels/titles must not reach SVG/TikZ unescaped', () => {
  for (const ctrl of ['\u0000', '\u0001', '\u000b', '\u000c', '\u001f']) {
    const result = compile(`y = x + 1\n@label y = "A${ctrl}B"\n@title "T${ctrl}U"\n@outputs y\n`)
    assert.equal(result.ok, false, 'or sanitize the control character')
    if (result.ok) assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(result.svg), 'SVG must stay valid XML')
  }
})

test('review DEFECT: a pre-existing symlinked output directory must not let a save escape the workspace root', async () => {
  const base = await mkdtemp(join(tmpdir(), 'fd-review-symlink-'))
  const root = join(base, 'ws')
  const outside = join(base, 'outside')
  await mkdir(root, { recursive: true })
  await mkdir(outside, { recursive: true })
  await mkdir(join(root, 'design_solution', 'figures'), { recursive: true })
  await symlink(outside, join(root, 'design_solution', 'figures', 'formula'))
  const handler = createFormulaDiagramHandler({
    listWorkspaces: async () => [{ path: root }],
    authenticate: () => undefined,
    libDir: new URL('../lib/', import.meta.url).pathname,
  })
  const server = createServer((req, res) => { handler(req, res).catch(error => { res.statusCode = 500; res.end(String(error)) }) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  try {
    const response = await fetch(`http://127.0.0.1:${port}/x-formula-diagram/api/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root, source: 'y = x + 1\n', name: 'escape' }),
    })
    // Fix: refuse a symlinked output directory (403) instead of writing outside
    // the root. Accept either that or a 200 that stays inside the real root.
    assert.ok(response.status === 403 || response.status === 200, `unexpected save status ${response.status}`)
    if (response.status === 403) {
      const error = await response.json()
      assert.equal(error.code, 'outside-root')
      const escaped = await stat(join(outside, 'escape.tex')).then(() => true, () => false)
      assert.equal(escaped, false, 'a refused save must not write through the symlink')
    } else {
      const realRoot = await realpath(root)
      const realFile = await realpath(join(root, 'design_solution', 'figures', 'formula', 'escape.tex'))
      assert.ok(realFile.startsWith(realRoot + '/'), `saved file escaped the root: ${realFile} (root ${realRoot})`)
    }
  } finally {
    server.closeAllConnections?.()
    await new Promise(resolve => server.close(resolve))
    await rm(base, { recursive: true, force: true })
  }
})

function textLabels(graph, label) {
  return graph.nodes.filter(node => {
    const text = Array.isArray(node.labelLines) ? node.labelLines.join(' ') : node.label ?? ''
    return text === label
  })
}

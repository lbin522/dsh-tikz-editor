// Lowering tests: Program (AST) -> Graph, per DESIGN.md §1 and §2.2.
//
// Two layers:
//   - hand-built AST fixtures (independent of parse.mjs) for the lowering
//     contract, invariants, LHS validation and size guards;
//   - source-level tests through parseSource for the full language, directives,
//     examples and diagnostics positions.
import test from 'node:test'
import assert from 'node:assert/strict'

import { lowerProgram } from '../lib/lower.mjs'
import { parseSource } from '../lib/parse.mjs'
import { FormulaError } from '../lib/errors.mjs'
import { autoInputLabel, autoOutputLabel, plainLabel } from '../lib/text.mjs'
import { exampleById } from '../lib/examples.mjs'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const S = lines => `${lines.join('\n')}\n`

// Hand-built AST builders (line/column default to 1:1).
const num = (raw, line = 1, column = 1) => ({ kind: 'num', raw, value: Number(raw), line, column })
const v = (name, offset = null, line = 1, column = 1) => ({
  kind: 'var', name, index: offset === null ? null : { offset }, line, column,
})
const call = (name, args = [], line = 1, column = 1) => ({ kind: 'call', name, args, line, column })
/** v0.2 call with named arguments; `namedArgs` is omitted when undefined. */
const callNamed = (name, args, namedArgs, line = 1, column = 1) => ({
  kind: 'call',
  name,
  args,
  ...(namedArgs !== undefined ? { namedArgs } : {}),
  line,
  column,
})
/** v0.2 named argument / `with` option: position is the option NAME token. */
const opt = (name, value, line = 1, column = 1) => ({ name, value, line, column })
const un = (op, arg, line = 1, column = 1) => ({ kind: 'unary', op, arg, line, column })
const bin = (op, left, right, line = 1, column = 1) => ({ kind: 'binary', op, left, right, line, column })
const tgt = (name, offset = null, line = 1, column = 1) => ({
  name, index: offset === null ? null : { offset }, line, column,
})
const stmt = (target, expr, { op = '=', line = 1, column = 1, options } = {}) => ({
  kind: 'assign',
  targets: Array.isArray(target) ? target : [target],
  op,
  expr,
  ...(options !== undefined ? { options } : {}),
  line,
  column,
})
const prog = (
  statements,
  { title = '', inputs = null, outputs = null, labels = {}, style = null, clock = null, ports = [] } = {},
) => ({
  title,
  directives: { inputs, outputs, labels, style, clock, ports },
  statements,
})

const lower = program => lowerProgram(program)

function lowerSrc(source) {
  return lowerProgram(parseSource(source))
}

function expectError(fn, code, where = {}) {
  let thrown = null
  try {
    fn()
  } catch (error) {
    thrown = error
  }
  assert.ok(thrown !== null, `expected FormulaError ${code}, but no error was thrown`)
  assert.equal(thrown instanceof FormulaError, true, `expected FormulaError, got ${thrown && thrown.name}: ${thrown && thrown.message}`)
  assert.equal(thrown.code, code, `expected ${code}, got ${thrown.code}: ${thrown.message}`)
  assert.match(thrown.message, /\S/, 'error message must not be empty')
  if (where.line !== undefined) assert.equal(thrown.line, where.line, 'error line')
  if (where.column !== undefined) assert.equal(thrown.column, where.column, 'error column')
  if (where.message !== undefined) assert.match(thrown.message, where.message)
  return thrown
}

function lowerErr(source, code, where = {}) {
  return expectError(() => lowerSrc(source), code, where)
}

const nodesOfKind = (g, kind) => g.nodes.filter(node => node.kind === kind)
const ownerOf = (g, signal) => g.nodes.find(node => node.outputs.includes(signal))
const byId = (g, id) => g.nodes.find(node => node.id === id)
const inputSignal = (g, name) => {
  const entry = g.inputs.find(item => item.name === name)
  assert.ok(entry, `no input named ${name}`)
  return entry.signal
}
const outputSignal = (g, name) => {
  const entry = g.outputs.find(item => item.name === name)
  assert.ok(entry, `no output named ${name}`)
  return entry.signal
}
const sourceIds = (node, g) => node.inputs.map(ref => {
  if (ref.signal === undefined) return null
  const owner = ownerOf(g, ref.signal)
  assert.ok(owner, `signal ${ref.signal} is not produced by any node`)
  return owner.id
})

/**
 * Structural invariants every Graph must satisfy (DESIGN §2.2).
 * Also asserts the graph is "complete": every node is reachable from outputs
 * (i.e. liveness pruning really happened) and the node order convention holds.
 */
function assertGraphInvariants(g) {
  assert.deepEqual(Object.keys(g).sort(), ['clock', 'diagnostics', 'inputs', 'meta', 'nodes', 'outputs', 'style', 'title'])
  assert.equal(typeof g.title, 'string')
  assert.equal(['clean', 'reference'].includes(g.style), true, `Graph.style ${g.style}`)
  assert.equal(typeof g.clock, 'string')
  assert.ok(g.clock.length > 0, 'Graph.clock must be non-empty')
  assert.equal(typeof g.meta, 'object')

  const ids = new Set()
  const signalOwner = new Map()
  const kindKeys = {
    input: ['id', 'kind', 'label', 'labelKind', 'inputs', 'outputs'],
    const: ['id', 'kind', 'label', 'inputs', 'outputs'],
    mul: ['id', 'kind', 'symbol', 'inputs', 'outputs'],
    add: ['id', 'kind', 'symbol', 'inputs', 'outputs'],
    block: ['id', 'kind', 'labelLines', 'blockStyle', 'inputs', 'outputs'],
    dff: ['id', 'kind', 'inputs', 'outputs', 'clock', 'width'],
  }
  const optionalKindKeys = {
    mul: ['inputSides'],
    add: ['inputSides'],
    block: ['inputSides'],
    dff: ['en', 'rst'],
  }

  for (const node of g.nodes) {
    assert.match(node.id, /^n[1-9]\d*$/, `node id ${node.id}`)
    assert.equal(ids.has(node.id), false, `duplicate node id ${node.id}`)
    ids.add(node.id)
    assert.ok(kindKeys[node.kind], `unknown node kind ${node.kind}`)
    const keys = Object.keys(node)
    for (const key of kindKeys[node.kind]) assert.ok(keys.includes(key), `${node.kind} node ${node.id} is missing '${key}'`)
    for (const key of keys) {
      const allowed = kindKeys[node.kind].includes(key) || (optionalKindKeys[node.kind] ?? []).includes(key)
      assert.equal(allowed, true, `unexpected key '${key}' on ${node.kind} node ${node.id}`)
    }
    assert.equal(Array.isArray(node.outputs), true)
    assert.ok(node.outputs.length >= 1, `node ${node.id} has no outputs`)
    assert.equal(Array.isArray(node.inputs), true)
    for (const signal of node.outputs) {
      assert.equal(typeof signal, 'string')
      assert.equal(signal.startsWith('@v:'), false, `placeholder leaked: ${signal}`)
      assert.match(signal, /^s[1-9]\d*(_\d+)?$/, `signal id ${signal}`)
      assert.equal(signalOwner.has(signal), false, `signal ${signal} produced twice`)
      signalOwner.set(signal, node.id)
    }
    if (node.kind === 'input') {
      assert.equal(node.inputs.length, 0)
      assert.equal(node.outputs.length, 1)
      assert.equal(node.labelKind, 'math')
      assert.equal(typeof node.label, 'string')
    } else if (node.kind === 'const') {
      assert.equal(node.inputs.length, 0)
      assert.equal(node.outputs.length, 1)
      assert.equal(typeof node.label, 'string')
      assert.ok(node.label.length > 0)
    } else if (node.kind === 'mul') {
      assert.equal(node.symbol, '×')
      assert.equal(node.inputs.length, 2)
      assert.equal(node.outputs.length, 1)
    } else if (node.kind === 'add') {
      assert.equal(['+', '−'].includes(node.symbol), true)
      assert.equal(node.inputs.length === 1 || node.inputs.length === 2, true)
      assert.equal(node.outputs.length, 1)
    } else if (node.kind === 'block') {
      assert.ok(Array.isArray(node.labelLines) && node.labelLines.length >= 1)
      for (const line of node.labelLines) assert.equal(typeof line, 'string')
      assert.equal(['plain', 'composite'].includes(node.blockStyle), true)
      if (node.blockStyle === 'composite') assert.equal(node.labelLines.join(' '), 'inv square')
      assert.ok(node.outputs.length >= 1)
    } else if (node.kind === 'dff') {
      assert.equal(node.inputs.length, 1)
      assert.equal(node.outputs.length, 1)
      // v0.2 DFF control fields: clock/width always, en/rst only when given.
      assert.equal(typeof node.clock, 'string')
      assert.ok(node.clock.length > 0, `dff ${node.id} clock label`)
      assert.equal(Number.isInteger(node.width), true, `dff ${node.id} width`)
      assert.ok(node.width >= 1 && node.width <= 256, `dff ${node.id} width range`)
      if (node.en !== undefined) assert.ok(typeof node.en === 'string' && node.en.length > 0, `dff ${node.id} en`)
      if (node.rst !== undefined) assert.ok(typeof node.rst === 'string' && node.rst.length > 0, `dff ${node.id} rst`)
    }
    // v0.2 @ports hints: only mul/add/block may carry inputSides; when present it
    // has one side per input and only normalized top/left/right entries.
    if (node.inputSides !== undefined) {
      assert.equal(['mul', 'add', 'block'].includes(node.kind), true, `inputSides on ${node.kind} node ${node.id}`)
      assert.equal(Array.isArray(node.inputSides), true)
      assert.equal(node.inputSides.length, node.inputs.length, `inputSides length on ${node.id}`)
      for (const side of node.inputSides) assert.equal(['top', 'left', 'right'].includes(side), true, `side ${side}`)
    }
  }

  // Every node input ref must be well-formed and point at a produced signal.
  // (Feedback/forward references are legal, so this is a second pass.)
  for (const node of g.nodes) {
    assert.equal(Array.isArray(node.inputs), true)
    for (const ref of node.inputs) {
      const keys = Object.keys(ref)
      assert.equal(keys.length, 1, `ref must be {signal} or {const}: ${JSON.stringify(ref)}`)
      if (keys[0] === 'const') {
        assert.equal(typeof ref.const, 'string')
      } else {
        assert.equal(keys[0], 'signal')
        assert.equal(typeof ref.signal, 'string')
        assert.equal(ref.signal.startsWith('@v:'), false, `unresolved placeholder ${ref.signal}`)
        assert.equal(signalOwner.has(ref.signal), true, `signal ${ref.signal} is not produced by any node`)
      }
    }
  }

  // Inputs: ordered, each maps to a live input node; input nodes come first in
  // node order and match the Graph.inputs order.
  const inputNodes = g.nodes.filter(node => node.kind === 'input')
  assert.equal(inputNodes.length, g.inputs.length)
  assert.deepEqual(
    g.nodes.slice(0, g.inputs.length).map(node => node.id),
    inputNodes.map(node => node.id),
    'input nodes must be first in Graph.nodes',
  )
  const seenNames = new Set()
  g.inputs.forEach((entry, index) => {
    assert.deepEqual(Object.keys(entry).sort(), ['label', 'labelKind', 'name', 'signal'])
    assert.equal(seenNames.has(entry.name), false, `duplicate input ${entry.name}`)
    seenNames.add(entry.name)
    assert.equal(entry.labelKind, 'math')
    assert.equal(typeof entry.label, 'string')
    const node = ownerOf(g, entry.signal)
    assert.ok(node, `input ${entry.name} signal has no producer`)
    assert.equal(node.kind, 'input')
    assert.equal(node.label, entry.label)
    assert.equal(node.id, inputNodes[index].id, `input ${entry.name} order`)
  })
  for (const node of g.nodes.slice(g.inputs.length)) {
    assert.notEqual(node.kind, 'input', 'input nodes must come before all other nodes')
  }

  // Outputs: ordered, every signal produced; labels are text role.
  const seenOutputs = new Set()
  for (const entry of g.outputs) {
    assert.deepEqual(Object.keys(entry).sort(), ['label', 'labelKind', 'name', 'signal'])
    assert.equal(seenOutputs.has(entry.name), false, `duplicate output ${entry.name}`)
    seenOutputs.add(entry.name)
    assert.equal(entry.labelKind, 'text')
    assert.equal(typeof entry.label, 'string')
    assert.ok(ownerOf(g, entry.signal), `output ${entry.name} signal is not produced by any node`)
  }

  // Liveness: every node is reachable backwards from an output signal.
  const needed = new Set()
  const stack = g.outputs.map(entry => signalOwner.get(entry.signal))
  while (stack.length > 0) {
    const id = stack.pop()
    if (id === undefined || needed.has(id)) continue
    needed.add(id)
    const node = byId(g, id)
    for (const ref of node.inputs) {
      if (ref.signal !== undefined) stack.push(signalOwner.get(ref.signal))
    }
  }
  assert.equal(needed.size, g.nodes.length, 'dead nodes were not pruned')

  // Diagnostics are warnings only.
  for (const diagnostic of g.diagnostics) {
    assert.equal(diagnostic.severity, 'warning')
    assert.equal(typeof diagnostic.code, 'string')
    assert.equal(typeof diagnostic.message, 'string')
    assert.equal(diagnostic.code.startsWith('lower/'), false, 'diagnostics carry warning codes, not error codes')
  }

  // Meta counts.
  assert.equal(g.meta.nodeCount, g.nodes.length)
  assert.equal(g.meta.dffCount, nodesOfKind(g, 'dff').length)
  assert.equal(g.meta.inputCount, g.inputs.length)
  assert.equal(g.meta.outputCount, g.outputs.length)
  assert.equal(g.meta.blockCount, nodesOfKind(g, 'block').length)
  assert.equal(g.meta.constCount, nodesOfKind(g, 'const').length)
  assert.equal(typeof g.meta.statementCount, 'number')
}

// ---------------------------------------------------------------------------
// Hand-built AST: expressions, CSE, division, powers
// ---------------------------------------------------------------------------

test('AST: add / multiply / subtract / unary minus graph shapes', () => {
  const g = lower(prog([
    stmt(tgt('y'), bin('+', v('a'), bin('*', v('b'), v('c')))),
    stmt(tgt('d'), bin('-', v('a'), v('b'))),
    stmt(tgt('n'), un('-', v('a'))),
  ], { inputs: ['a', 'b', 'c'], outputs: ['y', 'd', 'n'] }))
  assertGraphInvariants(g)
  assert.equal(g.meta.nodeCount, 7) // 3 inputs + mul + add + sub + neg
  const a = inputSignal(g, 'a')
  const b = inputSignal(g, 'b')
  const c = inputSignal(g, 'c')
  const mul = nodesOfKind(g, 'mul')[0]
  assert.deepEqual(mul.inputs, [{ signal: b }, { signal: c }])
  const add = nodesOfKind(g, 'add').find(node => node.symbol === '+')
  assert.deepEqual(add.inputs, [{ signal: a }, { signal: mul.outputs[0] }])
  assert.equal(outputSignal(g, 'y'), add.outputs[0])
  const sub = nodesOfKind(g, 'add').find(node => node.symbol === '−' && node.inputs.length === 2)
  assert.deepEqual(sub.inputs, [{ signal: a }, { signal: b }])
  assert.equal(outputSignal(g, 'd'), sub.outputs[0])
  const neg = nodesOfKind(g, 'add').find(node => node.symbol === '−' && node.inputs.length === 1)
  assert.deepEqual(neg.inputs, [{ signal: a }])
  assert.equal(outputSignal(g, 'n'), neg.outputs[0])
})

test('AST: unary + is folded away and yields an alias', () => {
  const g = lower(prog([
    stmt(tgt('y'), un('+', v('x'))),
    stmt(tgt('z'), un('+', un('+', v('x')))),
  ], { inputs: ['x'], outputs: ['y', 'z'] }))
  assertGraphInvariants(g)
  assert.equal(g.nodes.length, 1)
  assert.equal(outputSignal(g, 'y'), inputSignal(g, 'x'))
  assert.equal(outputSignal(g, 'z'), inputSignal(g, 'x'))
})

test('AST: division lowers to inv + multiply, 1/b to inv only, and inv is CSE\'d', () => {
  const g = lower(prog([
    stmt(tgt('p'), bin('/', v('a'), v('c'))),
    stmt(tgt('q'), bin('/', v('b'), v('c'))),
    stmt(tgt('r'), bin('/', num('1'), v('c'))),
    stmt(tgt('s'), bin('^', v('c'), un('-', num('1')))),
    stmt(tgt('t'), call('inv', [v('c')])),
    stmt(tgt('u'), call('recip', [v('c')])),
    stmt(tgt('v'), call('inv_square', [v('c')])),
    stmt(tgt('w'), call('invsq', [v('c')])),
  ], { inputs: ['a', 'b', 'c'], outputs: ['p', 'q', 'r', 's', 't', 'u', 'v', 'w'] }))
  assertGraphInvariants(g)
  const c = inputSignal(g, 'c')
  const a = inputSignal(g, 'a')
  const b = inputSignal(g, 'b')

  const invBlocks = nodesOfKind(g, 'block').filter(node => node.labelLines.join(' ') === 'inv')
  assert.equal(invBlocks.length, 1, 'one shared inv(c) block')
  const inv = invBlocks[0]
  assert.equal(inv.blockStyle, 'plain')
  assert.deepEqual(inv.inputs, [{ signal: c }])
  for (const name of ['r', 's', 't', 'u']) assert.equal(outputSignal(g, name), inv.outputs[0], `${name} is inv(c)`)

  const muls = nodesOfKind(g, 'mul')
  assert.equal(muls.length, 2)
  assert.deepEqual(muls[0].inputs, [{ signal: a }, { signal: inv.outputs[0] }])
  assert.deepEqual(muls[1].inputs, [{ signal: b }, { signal: inv.outputs[0] }])
  assert.equal(outputSignal(g, 'p'), muls[0].outputs[0])
  assert.equal(outputSignal(g, 'q'), muls[1].outputs[0])

  const invsq = nodesOfKind(g, 'block').filter(node => node.labelLines.join(' ') === 'inv square')
  assert.equal(invsq.length, 1, 'inv_square / invsq share one composite block')
  assert.equal(invsq[0].blockStyle, 'composite')
  assert.equal(outputSignal(g, 'v'), invsq[0].outputs[0])
  assert.equal(outputSignal(g, 'w'), invsq[0].outputs[0])
  assert.equal(g.meta.nodeCount, 7) // 3 inputs + inv + 2 mul + invsq
})

test('AST: literal 1 (signed/float) in 1/b shares the inv; other numerators multiply', () => {
  const g = lower(prog([
    stmt(tgt('a'), bin('/', num('1.0'), v('b'))),
    stmt(tgt('c'), bin('/', bin('+', num('1'), num('1')), v('b'))),
  ], { inputs: ['b'], outputs: ['a', 'c'] }))
  assertGraphInvariants(g)
  // a = 1.0 / b -> inv(b); c's numerator 1+1 is not a literal 1 -> mul(add, inv(b)).
  assert.equal(nodesOfKind(g, 'block').length, 1)
  assert.equal(nodesOfKind(g, 'mul').length, 1)
  assert.equal(nodesOfKind(g, 'add').length, 1)
  assert.equal(outputSignal(g, 'a'), nodesOfKind(g, 'block')[0].outputs[0])
  assert.equal(ownerOf(g, outputSignal(g, 'c')).kind, 'mul')
})

test('AST: sqrt(f0/f2) and f1/f2 share one inv(f2); a/b shares nodes with a*inv(b)', () => {
  const g = lower(prog([
    stmt(tgt('a'), call('sqrt', [bin('/', v('f0'), v('f2'))])),
    stmt(tgt('b'), bin('/', v('f1'), v('f2'))),
  ], { inputs: ['f0', 'f1', 'f2'], outputs: ['a', 'b'] }))
  assertGraphInvariants(g)
  const blocks = nodesOfKind(g, 'block')
  assert.equal(blocks.filter(node => node.labelLines.join(' ') === 'inv').length, 1)
  assert.equal(blocks.filter(node => node.labelLines.join(' ') === 'square root').length, 1)
  const inv = blocks.find(node => node.labelLines.join(' ') === 'inv')
  assert.deepEqual(inv.inputs, [{ signal: inputSignal(g, 'f2') }])
  const muls = nodesOfKind(g, 'mul')
  assert.equal(muls.length, 2)
  for (const mul of muls) assert.equal(mul.inputs.some(ref => ref.signal === inv.outputs[0]), true)
  assert.equal(g.meta.nodeCount, 7) // 3 inputs + inv + 2 mul + sqrt

  // Explicit a * inv(b) lands on the same inv and multiply nodes as a / b.
  const g2 = lower(prog([
    stmt(tgt('p'), bin('/', v('a'), v('b'))),
    stmt(tgt('q'), bin('*', v('a'), call('inv', [v('b')]))),
  ], { inputs: ['a', 'b'], outputs: ['p', 'q'] }))
  assertGraphInvariants(g2)
  assert.equal(nodesOfKind(g2, 'block').length, 1)
  assert.equal(nodesOfKind(g2, 'mul').length, 1)
  assert.equal(outputSignal(g2, 'p'), outputSignal(g2, 'q'))
})

test('AST: arbitrary user functions are never CSE\'d; cube(x) is not x^3', () => {
  const g = lower(prog([
    stmt(tgt('c'), call('h', [v('x')])),
    stmt(tgt('d'), call('h', [v('x')])),
    stmt(tgt('e'), bin('^', v('x'), num('3'))),
    stmt(tgt('f'), call('cube', [v('x')])),
  ], { inputs: ['x'], outputs: ['c', 'd', 'e', 'f'] }))
  assertGraphInvariants(g)
  const blocks = nodesOfKind(g, 'block')
  assert.equal(blocks.filter(node => node.labelLines.join(' ') === 'h').length, 2, 'h(x) twice -> two blocks')
  assert.equal(blocks.filter(node => node.labelLines.join(' ') === 'cube').length, 2, 'a^3 and cube(x) stay separate')
  assert.notEqual(outputSignal(g, 'c'), outputSignal(g, 'd'))
  assert.notEqual(outputSignal(g, 'e'), outputSignal(g, 'f'))
  // Both cube-labelled blocks look the same, but only x^3 is a CSE-able power block.
  assert.equal(g.meta.nodeCount, 5) // input + 2 h blocks + 2 cube blocks
})

test('AST: power special cases, power k labels, symbolic pow, and CSE with function forms', () => {
  const g = lower(prog([
    stmt(tgt('p2'), bin('^', v('a'), num('2'))),
    stmt(tgt('p3'), bin('^', v('a'), num('3'))),
    stmt(tgt('pi'), bin('^', v('a'), un('-', num('1')))),
    stmt(tgt('ps'), bin('^', v('a'), bin('/', num('1'), num('2')))),
    stmt(tgt('p4'), bin('^', v('a'), num('4'))),
    stmt(tgt('pb'), bin('^', v('a'), v('b'))),
    stmt(tgt('pz'), bin('^', v('a'), bin('+', num('1'), num('1')))),
    stmt(tgt('p0'), bin('^', v('a'), num('0'))),
    stmt(tgt('p25'), bin('^', v('a'), num('2.5'))),
    stmt(tgt('pn2'), bin('^', v('a'), un('-', num('2')))),
    stmt(tgt('sq'), call('square', [v('a')])),
    stmt(tgt('rt'), call('sqrt', [v('a')])),
    stmt(tgt('rcp'), call('recip', [v('a')])),
    stmt(tgt('root'), call('square_root', [v('a')])),
  ], { inputs: ['a', 'b'], outputs: ['p2', 'p3', 'pi', 'ps', 'p4', 'pb', 'pz', 'p0', 'p25', 'pn2', 'sq', 'rt', 'rcp', 'root'] }))
  assertGraphInvariants(g)
  const a = inputSignal(g, 'a')
  const b = inputSignal(g, 'b')

  // CSE: a^2, a^(1+1), square(a) share one square block.
  const square = nodesOfKind(g, 'block').find(node => node.labelLines.join(' ') === 'square')
  assert.deepEqual(square.inputs, [{ signal: a }])
  assert.equal(outputSignal(g, 'p2'), square.outputs[0])
  assert.equal(outputSignal(g, 'pz'), square.outputs[0])
  assert.equal(outputSignal(g, 'sq'), square.outputs[0])

  // a^3 -> cube.
  const cube = nodesOfKind(g, 'block').find(node => node.labelLines.join(' ') === 'cube')
  assert.equal(outputSignal(g, 'p3'), cube.outputs[0])
  assert.deepEqual(cube.inputs, [{ signal: a }])

  // a^-1, recip(a) share one inv block.
  const inv = nodesOfKind(g, 'block').find(node => node.labelLines.join(' ') === 'inv')
  assert.equal(outputSignal(g, 'pi'), inv.outputs[0])
  assert.equal(outputSignal(g, 'rcp'), inv.outputs[0])

  // a^(1/2), sqrt(a), square_root(a) share one square root block.
  const roots = nodesOfKind(g, 'block').filter(node => node.labelLines.join(' ') === 'square root')
  assert.equal(roots.length, 1)
  assert.equal(outputSignal(g, 'ps'), roots[0].outputs[0])
  assert.equal(outputSignal(g, 'rt'), roots[0].outputs[0])
  assert.equal(outputSignal(g, 'root'), roots[0].outputs[0])
  assert.deepEqual(roots[0].inputs, [{ signal: a }])

  // power k labels.
  const labelOf = name => ownerOf(g, outputSignal(g, name)).labelLines.join(' ')
  assert.equal(labelOf('p4'), 'power 4')
  assert.equal(labelOf('p0'), 'power 0')
  assert.equal(labelOf('p25'), 'power 2.5')
  assert.equal(labelOf('pn2'), 'power -2')
  assert.equal(ownerOf(g, outputSignal(g, 'p4')).blockStyle, 'plain')

  // symbolic exponent -> pow with inputs (a, b).
  const pow = nodesOfKind(g, 'block').find(node => node.labelLines.join(' ') === 'pow')
  assert.deepEqual(pow.inputs, [{ signal: a }, { signal: b }])
  assert.equal(outputSignal(g, 'pb'), pow.outputs[0])

  // No extra blocks: square, cube, inv, sqrt, power4, power0, power2.5, power-2, pow = 9.
  assert.equal(nodesOfKind(g, 'block').length, 9)
})

test('AST: symbolic exponent may itself contain built-in logic', () => {
  const g = lower(prog([
    stmt(tgt('y'), bin('^', v('x'), call('sqrt', [v('k')]))),
  ], { inputs: ['x', 'k'], outputs: ['y'] }))
  assertGraphInvariants(g)
  const pow = nodesOfKind(g, 'block').find(node => node.labelLines.join(' ') === 'pow')
  assert.equal(pow.inputs.length, 2)
  assert.equal(ownerOf(g, pow.inputs[1].signal).kind, 'block')
  assert.equal(ownerOf(g, pow.inputs[1].signal).labelLines.join(' '), 'square root')
})

test('AST: non-special constant exponent expressions are evaluated for the power k label', () => {
  const g = lower(prog([
    stmt(tgt('a'), bin('^', v('x'), bin('*', num('2'), num('2')))),
    stmt(tgt('b'), bin('^', v('x'), bin('/', num('1'), num('3')))),
    stmt(tgt('c'), bin('^', v('x'), un('+', num('5')))),
  ], { inputs: ['x'], outputs: ['a', 'b', 'c'] }))
  assertGraphInvariants(g)
  const labelOf = name => ownerOf(g, outputSignal(g, name)).labelLines.join(' ')
  assert.equal(labelOf('a'), 'power 4')
  assert.equal(labelOf('b'), 'power 0.333333333333')
  assert.equal(labelOf('c'), 'power 5')
})

test('AST: CSE for add / mul / unary minus; operand order matters', () => {
  const g = lower(prog([
    stmt(tgt('a'), bin('+', v('x'), num('2'))),
    stmt(tgt('b'), bin('+', v('x'), num('2'))),
    stmt(tgt('c'), bin('+', num('2'), v('x'))),
    stmt(tgt('d'), bin('*', v('x'), v('y'))),
    stmt(tgt('e'), bin('*', v('x'), v('y'))),
    stmt(tgt('f'), bin('*', v('y'), v('x'))),
    stmt(tgt('g'), un('-', v('x'))),
    stmt(tgt('h'), un('-', v('x'))),
  ], { inputs: ['x', 'y'], outputs: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] }))
  assertGraphInvariants(g)
  assert.equal(outputSignal(g, 'a'), outputSignal(g, 'b'))
  assert.notEqual(outputSignal(g, 'a'), outputSignal(g, 'c'))
  assert.equal(outputSignal(g, 'd'), outputSignal(g, 'e'))
  assert.notEqual(outputSignal(g, 'd'), outputSignal(g, 'f'))
  assert.equal(outputSignal(g, 'g'), outputSignal(g, 'h'))
  assert.equal(nodesOfKind(g, 'add').length, 3) // a/b, c, g/h (neg)
  assert.equal(nodesOfKind(g, 'mul').length, 2)
})

test('AST: CSE keys are canonical across aliases (alias resolved before building)', () => {
  const g = lower(prog([
    stmt(tgt('y'), bin('*', v('a'), num('2'))),
    stmt(tgt('a'), v('x')),
    stmt(tgt('z'), bin('*', v('x'), num('2'))),
    stmt(tgt('w'), bin('*', v('b'), num('2'))),
    stmt(tgt('b'), un('+', v('x'))),
  ], { inputs: ['x'], outputs: ['y', 'z', 'w'] }))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'mul').length, 1)
  assert.equal(outputSignal(g, 'y'), outputSignal(g, 'z'))
  assert.equal(outputSignal(g, 'y'), outputSignal(g, 'w'))
})

// ---------------------------------------------------------------------------
// Hand-built AST: delays, DFFs, registers
// ---------------------------------------------------------------------------

test('AST: [n-k] builds a shared DFF chain per base signal', () => {
  // y = x[n-1] + x[n-2] + x[n-1]
  const g = lower(prog([
    stmt(tgt('y'), bin('+', bin('+', v('x', 1), v('x', 2)), v('x', 1))),
  ], { inputs: ['x'], outputs: ['y'] }))
  assertGraphInvariants(g)
  const x = inputSignal(g, 'x')
  const dffs = nodesOfKind(g, 'dff')
  assert.equal(dffs.length, 2, 'one chain of two DFFs, not three')
  const first = dffs[0]
  const second = dffs[1]
  assert.deepEqual(first.inputs, [{ signal: x }])
  assert.deepEqual(second.inputs, [{ signal: first.outputs[0] }])
  // x[n-1] is Q1, x[n-2] is Q2; both occurrences of x[n-1] are the same Q1.
  const addOuter = ownerOf(g, outputSignal(g, 'y'))
  assert.equal(addOuter.symbol, '+')
  const addInner = ownerOf(g, addOuter.inputs[0].signal)
  assert.equal(addInner.symbol, '+')
  assert.deepEqual(addInner.inputs, [{ signal: first.outputs[0] }, { signal: second.outputs[0] }])
  assert.deepEqual(addOuter.inputs, [{ signal: addInner.outputs[0] }, { signal: first.outputs[0] }])
  assert.equal(g.meta.dffCount, 2)
})

test('AST: [n] (offset 0) is the current signal, not a DFF', () => {
  const g = lower(prog([
    stmt(tgt('y'), bin('+', v('x', 0), v('x'))),
  ], { inputs: ['x'], outputs: ['y'] }))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'dff').length, 0)
  const add = ownerOf(g, outputSignal(g, 'y'))
  assert.deepEqual(add.inputs, [{ signal: inputSignal(g, 'x') }, { signal: inputSignal(g, 'x') }])
})

test('AST: explicit D()/delay()/dff()/reg() never CSE and are separate from [n-k] chains', () => {
  const g = lower(prog([
    stmt(tgt('y'), bin('+', call('D', [v('x')]), call('D', [v('x')]))),
    stmt(tgt('z'), bin('+', v('x', 1), v('x', 1))),
    stmt(tgt('w'), bin('+', v('x', 1), call('delay', [v('x')]))),
    stmt(tgt('v'), call('dff', [call('reg', [v('x')])])),
  ], { inputs: ['x'], outputs: ['y', 'z', 'w', 'v'] }))
  assertGraphInvariants(g)
  const x = inputSignal(g, 'x')
  const dffs = nodesOfKind(g, 'dff')
  // y: two explicit D(x); z: one cached x[n-1]; w: reuses that chain DFF + one delay(x); v: dff(reg(x)).
  assert.equal(dffs.length, 6)
  assert.equal(dffs.filter(node => node.inputs[0].signal === x).length, 5)
  const yAdd = ownerOf(g, outputSignal(g, 'y'))
  assert.notEqual(yAdd.inputs[0].signal, yAdd.inputs[1].signal, 'two D(x) calls are two registers')
  const zAdd = ownerOf(g, outputSignal(g, 'z'))
  assert.equal(zAdd.inputs[0].signal, zAdd.inputs[1].signal, 'x[n-1] is cached')
  const wAdd = ownerOf(g, outputSignal(g, 'w'))
  assert.equal(wAdd.inputs[0].signal, zAdd.inputs[0].signal, 'delay chain shared with explicit chain use')
  assert.notEqual(wAdd.inputs[1].signal, zAdd.inputs[0].signal, 'delay(x) is its own register')
  const reg = ownerOf(g, outputSignal(g, 'v'))
  const regInner = ownerOf(g, reg.inputs[0].signal)
  assert.equal(regInner.kind, 'dff')
  assert.deepEqual(regInner.inputs, [{ signal: x }])
})

test('AST: canonical feedback y = x + a*y[n-1] (D is the adder, Q feeds the multiplier)', () => {
  const g = lower(prog([
    stmt(tgt('y'), bin('+', v('x'), bin('*', v('a'), v('y', 1)))),
  ], { inputs: ['x', 'a'], outputs: ['y'] }))
  assertGraphInvariants(g)
  assert.equal(g.meta.nodeCount, 5)
  assert.equal(g.meta.dffCount, 1)
  const add = ownerOf(g, outputSignal(g, 'y'))
  const mul = nodesOfKind(g, 'mul')[0]
  const dff = nodesOfKind(g, 'dff')[0]
  assert.equal(add.kind, 'add')
  assert.equal(add.symbol, '+')
  assert.equal(dff.inputs[0].signal, add.outputs[0], 'DFF D is the adder output')
  assert.equal(mul.inputs.some(ref => ref.signal === dff.outputs[0]), true, 'Q feeds the multiplier')
  assert.equal(add.inputs.some(ref => ref.signal === mul.outputs[0]), true, 'multiplier feeds the adder')
  assert.equal(add.inputs.some(ref => ref.signal === inputSignal(g, 'x')), true)
  assert.equal(mul.inputs.some(ref => ref.signal === inputSignal(g, 'a')), true)
})

test('AST: q <= expr gives Q = q, D = RHS; output attaches to Q; loops through DFF are legal', () => {
  const g = lower(prog([
    stmt(tgt('q'), bin('+', v('x'), bin('*', v('a'), v('q'))), { op: '<=' }),
  ], { inputs: ['x', 'a'], outputs: ['q'] }))
  assertGraphInvariants(g)
  const dff = nodesOfKind(g, 'dff')[0]
  assert.equal(outputSignal(g, 'q'), dff.outputs[0], 'output q attaches to Q')
  const add = ownerOf(g, dff.inputs[0].signal)
  assert.equal(add.kind, 'add')
  assert.equal(add.symbol, '+')
  const mul = nodesOfKind(g, 'mul')[0]
  assert.equal(add.inputs.some(ref => ref.signal === inputSignal(g, 'x')), true)
  assert.equal(add.inputs.some(ref => ref.signal === mul.outputs[0]), true)
  assert.equal(mul.inputs.some(ref => ref.signal === dff.outputs[0]), true, 'RHS q is Q')
  assert.equal(mul.inputs.some(ref => ref.signal === inputSignal(g, 'a')), true)
  assert.equal(g.meta.nodeCount, 5)
})

test('AST: register Q can itself be delayed (q <= x + q[n-1])', () => {
  const g = lower(prog([
    stmt(tgt('q'), bin('+', v('x'), v('q', 1)), { op: '<=' }),
  ], { inputs: ['x'], outputs: ['q'] }))
  assertGraphInvariants(g)
  const dffs = nodesOfKind(g, 'dff')
  assert.equal(dffs.length, 2)
  const reg = dffs.find(node => node.outputs[0] === outputSignal(g, 'q'))
  assert.ok(reg, 'register DFF produces Q = q')
  const chain = dffs.find(node => node !== reg)
  assert.deepEqual(chain.inputs, [{ signal: reg.outputs[0] }], 'q[n-1] is a DFF after Q')
  const add = ownerOf(g, reg.inputs[0].signal)
  assert.equal(add.symbol, '+')
  assert.equal(add.inputs.some(ref => ref.signal === inputSignal(g, 'x')), true)
  assert.equal(add.inputs.some(ref => ref.signal === chain.outputs[0]), true)
})

test('AST: q <= q and y = y[n-1] are hold registers (self-loop through DFF)', () => {
  const g1 = lower(prog([stmt(tgt('q'), v('q'), { op: '<=' })], { outputs: ['q'] }))
  assertGraphInvariants(g1)
  const dff1 = nodesOfKind(g1, 'dff')[0]
  assert.equal(dff1.inputs[0].signal, dff1.outputs[0])
  assert.equal(outputSignal(g1, 'q'), dff1.outputs[0])

  const g2 = lower(prog([stmt(tgt('y'), v('y', 1))], { outputs: ['y'] }))
  assertGraphInvariants(g2)
  const dff2 = nodesOfKind(g2, 'dff')[0]
  assert.equal(dff2.inputs[0].signal, dff2.outputs[0])
  assert.equal(outputSignal(g2, 'y'), dff2.outputs[0])
})

test('AST: delay on a forward-referenced definition resolves at the end', () => {
  const g = lower(prog([
    stmt(tgt('y'), bin('+', v('a', 1), v('x'))),
    stmt(tgt('a'), bin('*', v('x'), num('2'))),
  ], { inputs: ['x'], outputs: ['y'] }))
  assertGraphInvariants(g)
  const dff = nodesOfKind(g, 'dff')[0]
  const mul = nodesOfKind(g, 'mul')[0]
  assert.deepEqual(dff.inputs, [{ signal: mul.outputs[0] }])
  const add = ownerOf(g, outputSignal(g, 'y'))
  assert.equal(add.inputs.some(ref => ref.signal === dff.outputs[0]), true)
  assert.equal(add.inputs.some(ref => ref.signal === inputSignal(g, 'x')), true)
})

test('AST: delay on a register Q adds a DFF after Q', () => {
  const g = lower(prog([
    stmt(tgt('q'), v('x'), { op: '<=' }),
    stmt(tgt('y'), v('q', 1)),
  ], { inputs: ['x'], outputs: ['y'] }))
  assertGraphInvariants(g)
  const dffs = nodesOfKind(g, 'dff')
  assert.equal(dffs.length, 2)
  const reg = dffs.find(node => node.inputs[0].signal === inputSignal(g, 'x'))
  const chain = dffs.find(node => node !== reg)
  assert.deepEqual(chain.inputs, [{ signal: reg.outputs[0] }])
  assert.equal(outputSignal(g, 'y'), chain.outputs[0])
})

// ---------------------------------------------------------------------------
// Hand-built AST: tuples / multi-output blocks
// ---------------------------------------------------------------------------

test('AST: tuple destructuring makes one multi-output block; blocks are never CSE\'d', () => {
  const g = lower(prog([
    stmt(tgt('t'), bin('*', v('x'), num('2'))),
    stmt([tgt('u'), tgt('v'), tgt('Tr')], call('matrix_mult', [v('t')])),
    stmt([tgt('p'), tgt('q')], call('matrix_mult', [v('t')])),
  ], { inputs: ['x'], outputs: ['u', 'v', 'Tr', 'p', 'q'] }))
  assertGraphInvariants(g)
  const blocks = nodesOfKind(g, 'block')
  assert.equal(blocks.length, 2)
  const [first, second] = blocks
  assert.deepEqual(first.labelLines, ['matrix mult'])
  assert.equal(first.blockStyle, 'plain')
  assert.equal(first.inputs.length, 1)
  assert.equal(first.inputs[0].signal, nodesOfKind(g, 'mul')[0].outputs[0], 't = x * 2')
  assert.equal(first.outputs.length, 3)
  assert.equal(second.outputs.length, 2)
  assert.equal(outputSignal(g, 'u'), first.outputs[0])
  assert.equal(outputSignal(g, 'v'), first.outputs[1])
  assert.equal(outputSignal(g, 'Tr'), first.outputs[2])
  assert.equal(outputSignal(g, 'p'), second.outputs[0])
  assert.equal(outputSignal(g, 'q'), second.outputs[1])
  assert.equal(g.meta.constCount, 0)
})

test('AST: default outputs for tuple targets are in definition order (left-to-right)', () => {
  // (u, v) = f(x); w = u + 1  ->  v and w are outputs, u is referenced by w.
  const g = lower(prog([
    stmt([tgt('u'), tgt('v')], call('f', [v('x')])),
    stmt(tgt('w'), bin('+', v('u'), num('1'))),
  ], { inputs: ['x'] }))
  assertGraphInvariants(g)
  assert.deepEqual(g.outputs.map(entry => entry.name), ['v', 'w'])
  const block = nodesOfKind(g, 'block')[0]
  assert.equal(outputSignal(g, 'v'), block.outputs[1])
  assert.equal(outputSignal(g, 'w'), ownerOf(g, outputSignal(g, 'w')).outputs[0])
  const add = ownerOf(g, outputSignal(g, 'w'))
  assert.equal(add.inputs[0].signal, block.outputs[0])
})

test('AST: a zero-argument user call is a zero-input single-output block', () => {
  const g = lower(prog([stmt(tgt('y'), call('f'))], { outputs: ['y'] }))
  assertGraphInvariants(g)
  const block = nodesOfKind(g, 'block')[0]
  assert.deepEqual(block.labelLines, ['f'])
  assert.equal(block.inputs.length, 0)
  assert.equal(block.outputs.length, 1)
  assert.equal(g.inputs.length, 0)
})

// ---------------------------------------------------------------------------
// Hand-built AST: constants and liveness/inference
// ---------------------------------------------------------------------------

test('AST: local constant pins vs wholly-constant const source nodes', () => {
  const g = lower(prog([
    stmt(tgt('a'), bin('*', num('2'), v('x'))),
    stmt(tgt('b'), bin('+', v('x'), num('1'))),
    stmt(tgt('c'), num('5')),
    stmt(tgt('d'), un('-', num('2'))),
    stmt(tgt('e'), bin('+', num('2'), num('3'))),
  ], { inputs: ['x'], outputs: ['a', 'b', 'c', 'd', 'e'] }))
  assertGraphInvariants(g)
  // No literal became an input.
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'])
  const mul = ownerOf(g, outputSignal(g, 'a'))
  assert.deepEqual(mul.inputs, [{ const: '2' }, { signal: inputSignal(g, 'x') }])
  const add = ownerOf(g, outputSignal(g, 'b'))
  assert.deepEqual(add.inputs, [{ signal: inputSignal(g, 'x') }, { const: '1' }])
  // Bare/signed literal RHS -> const source node with the literal text.
  const c = ownerOf(g, outputSignal(g, 'c'))
  assert.equal(c.kind, 'const')
  assert.equal(c.label, '5')
  const d = ownerOf(g, outputSignal(g, 'd'))
  assert.equal(d.kind, 'const')
  assert.equal(d.label, '-2')
  // 2 + 3 is NOT folded: add node with two const pins, no const source.
  const e = ownerOf(g, outputSignal(g, 'e'))
  assert.equal(e.kind, 'add')
  assert.deepEqual(e.inputs, [{ const: '2' }, { const: '3' }])
  assert.equal(g.meta.constCount, 2)
})

test('AST: literal operands keep their raw text and signed literals fold their sign', () => {
  const g = lower(prog([
    stmt(tgt('y'), bin('+', v('x'), un('-', num('2')))),
    stmt(tgt('z'), bin('*', v('x'), num('2.50'))),
    stmt(tgt('w'), un('-', num('2'))),
  ], { inputs: ['x'], outputs: ['y', 'z', 'w'] }))
  assertGraphInvariants(g)
  const add = ownerOf(g, outputSignal(g, 'y'))
  assert.deepEqual(add.inputs, [{ signal: inputSignal(g, 'x') }, { const: '-2' }])
  assert.equal(nodesOfKind(g, 'add').length, 1, 'x + -2 has no unary-minus node')
  const mul = ownerOf(g, outputSignal(g, 'z'))
  assert.deepEqual(mul.inputs, [{ signal: inputSignal(g, 'x') }, { const: '2.50' }])
  assert.equal(ownerOf(g, outputSignal(g, 'w')).label, '-2')
})

test('AST: a defined constant is a const source node wired into expressions', () => {
  const g = lower(prog([
    stmt(tgt('k'), num('2')),
    stmt(tgt('y'), bin('+', v('k'), v('x'))),
  ], { inputs: ['x'], outputs: ['y'] }))
  assertGraphInvariants(g)
  const k = nodesOfKind(g, 'const')[0]
  assert.equal(k.label, '2')
  const add = ownerOf(g, outputSignal(g, 'y'))
  assert.deepEqual(add.inputs, [{ signal: k.outputs[0] }, { signal: inputSignal(g, 'x') }])
})

test('AST: q <= 2 is a const source into D, while D(2) is a const pin on the DFF', () => {
  const g1 = lower(prog([stmt(tgt('q'), num('2'), { op: '<=' })], { outputs: ['q'] }))
  assertGraphInvariants(g1)
  const dff1 = nodesOfKind(g1, 'dff')[0]
  const src = ownerOf(g1, dff1.inputs[0].signal)
  assert.equal(src.kind, 'const')
  assert.equal(src.label, '2')
  assert.equal(g1.meta.constCount, 1)

  const g2 = lower(prog([stmt(tgt('y'), call('D', [num('2')]))], { outputs: ['y'] }))
  assertGraphInvariants(g2)
  const dff2 = nodesOfKind(g2, 'dff')[0]
  assert.deepEqual(dff2.inputs, [{ const: '2' }])
  assert.equal(g2.meta.constCount, 0)
  assert.equal(g2.meta.nodeCount, 1)
})

test('AST: @outputs claims internal names and prunes everything else with dead-code warnings', () => {
  const g = lower(prog([
    stmt(tgt('s'), bin('+', v('x'), num('1')), { line: 1 }),
    stmt(tgt('y'), bin('*', v('s'), num('2')), { line: 2 }),
  ], { inputs: ['x'], outputs: ['s'] }))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'mul').length, 0, 'dead multiply pruned')
  const deadWarnings = g.diagnostics.filter(item => item.code === 'dead-code')
  assert.equal(deadWarnings.length, 1)
  assert.equal(deadWarnings[0].line, 2)
  assert.match(deadWarnings[0].message, /'y'/)
  assert.match(deadWarnings[0].message, /dead/)
  const live = nodesOfKind(g, 'add')[0]
  assert.equal(outputSignal(g, 's'), live.outputs[0])
})

test('AST: dead code with CSE-shared nodes is kept and not warned', () => {
  // a and y compute the same add; the shared node is needed for y, so no dead-code warning.
  const g = lower(prog([
    stmt(tgt('a'), bin('+', v('x'), num('1'))),
    stmt(tgt('y'), bin('+', v('x'), num('1'))),
  ], { inputs: ['x'], outputs: ['y'] }))
  assertGraphInvariants(g)
  assert.equal(g.diagnostics.filter(item => item.code === 'dead-code').length, 0)
  assert.equal(g.meta.nodeCount, 2)
})

test('AST: default outputs skip variables referenced by another statement, not self-references', () => {
  const g = lower(prog([
    stmt(tgt('a'), bin('+', v('x'), num('1'))),
    stmt(tgt('b'), bin('*', v('a'), num('2'))),
  ], { inputs: ['x'] }))
  assertGraphInvariants(g)
  assert.deepEqual(g.outputs.map(entry => entry.name), ['b'])

  // A variable referenced only inside its own defining statement is an output.
  const g2 = lower(prog([
    stmt(tgt('y'), bin('+', v('x'), bin('*', v('a'), v('y', 1)))),
  ], { inputs: ['x', 'a'] }))
  assertGraphInvariants(g2)
  assert.deepEqual(g2.outputs.map(entry => entry.name), ['y'])
})

test('AST: output can be an input signal (alias), a block port, or shared by two outputs', () => {
  const g = lower(prog([
    stmt(tgt('y'), v('x')),
    stmt(tgt('z'), v('x')),
    stmt([tgt('p'), tgt('q')], call('f', [v('x')])),
  ], { inputs: ['x'], outputs: ['y', 'z', 'q'] }))
  assertGraphInvariants(g)
  assert.equal(outputSignal(g, 'y'), inputSignal(g, 'x'))
  assert.equal(outputSignal(g, 'z'), inputSignal(g, 'x'))
  const block = nodesOfKind(g, 'block')[0]
  assert.equal(outputSignal(g, 'q'), block.outputs[1])
  assert.equal(g.meta.nodeCount, 2) // input x + block
})

// ---------------------------------------------------------------------------
// Hand-built AST: LHS / AST-level validation and size guards
// ---------------------------------------------------------------------------

test('AST: LHS validation errors carry target positions', () => {
  const p = statements => prog(statements, { outputs: ['y'] })

  const e1 = expectError(
    () => lower(p([stmt(tgt('y', 2, 4, 7), v('x'))])),
    'lower/lhs-index',
    { line: 4, column: 7 },
  )
  assert.match(e1.message, /\[n\]/)

  // Indexed tuple target, even [n] (offset 0), is lhs-index.
  expectError(
    () => lower(prog([stmt([tgt('u', 0, 2, 3), tgt('v')], call('f', [v('x')]))], { outputs: ['u'] })),
    'lower/lhs-index',
    { line: 2, column: 3 },
  )
  expectError(
    () => lower(prog([stmt([tgt('u', 1, 2, 3), tgt('v')], call('f', [v('x')]))], { outputs: ['u'] })),
    'lower/lhs-index',
    { line: 2, column: 3 },
  )

  expectError(
    () => lower(prog([stmt([tgt('a'), tgt('b')], call('f', [v('x')]), { op: '<=', line: 3, column: 1 })], { outputs: ['a'] })),
    'lower/register-tuple',
    { line: 3, column: 1 },
  )
  expectError(
    () => lower(prog([stmt(tgt('q', 0, 5, 2), v('x'), { op: '<=' })], { outputs: ['q'] })),
    'lower/register-indexed',
    { line: 5, column: 2 },
  )
  expectError(
    () => lower(prog([stmt(tgt('q', 1, 5, 2), v('x'), { op: '<=' })], { outputs: ['q'] })),
    'lower/register-indexed',
    { line: 5, column: 2 },
  )

  expectError(
    () => lower(prog([stmt([tgt('a'), tgt('b')], v('x'), { line: 2, column: 5 })], { outputs: ['a'] })),
    'lower/tuple-requires-call',
    { line: 2, column: 5 },
  )
  expectError(
    () => lower(prog([stmt([tgt('a'), tgt('b')], bin('+', call('f', [v('x')]), num('1')))], { outputs: ['a'] })),
    'lower/tuple-requires-call',
  )
  expectError(
    () => lower(prog([stmt([tgt('a'), tgt('b')], call('sqrt', [v('x')]))], { outputs: ['a'] })),
    'lower/tuple-targets-count',
  )
  expectError(
    () => lower(prog([stmt([tgt('a'), tgt('b')], call('D', [v('x')]))], { outputs: ['a'] })),
    'lower/tuple-targets-count',
  )
})

test('AST: duplicate definitions are rejected at the second target', () => {
  const e = expectError(
    () => lower(prog([
      stmt(tgt('y'), v('x')),
      stmt(tgt('y', null, 3, 2), bin('+', v('x'), num('1'))),
    ], { outputs: ['y'] })),
    'lower/duplicate-definition',
    { line: 3, column: 2 },
  )
  assert.match(e.message, /'y'/)
  expectError(
    () => lower(prog([stmt([tgt('a', null, 1, 2), tgt('a', null, 1, 5)], call('f', [v('x')]))], { outputs: ['a'] })),
    'lower/duplicate-definition',
    { line: 1, column: 5 },
  )
})

test('AST: unsupported built-in call arities', () => {
  for (const [name, args] of [['sqrt', []], ['sqrt', [v('x'), v('y')]], ['square_root', []], ['square', []],
    ['inv', []], ['recip', []], ['inv_square', [v('x'), v('y')]], ['invsq', []],
    ['D', []], ['D', [v('x'), v('y')]], ['delay', []], ['dff', [v('x'), v('y')]], ['reg', []]]) {
    expectError(
      () => lower(prog([stmt(tgt('y'), call(name, args, 7, 3))], { inputs: ['x', 'y'], outputs: ['y'] })),
      'lower/unsupported-call',
      { line: 7, column: 3 },
    )
  }
  // Arbitrary zero-argument user functions are legal (see block test above).
})

test('AST: alias cycles vs combinational loops', () => {
  expectError(
    () => lower(prog([stmt(tgt('a'), v('b')), stmt(tgt('b'), v('a'))], { outputs: ['a'] })),
    'lower/alias-cycle',
    { message: /a → b → a|b → a → b/ },
  )
  expectError(
    () => lower(prog([stmt(tgt('a'), v('a'))], { outputs: ['a'] })),
    'lower/alias-cycle',
    { message: /a → a/ },
  )
  expectError(
    () => lower(prog([stmt(tgt('a'), un('+', v('b'))), stmt(tgt('b'), un('+', v('a')))], { outputs: ['a'] })),
    'lower/alias-cycle',
  )
  // A cycle through a real node is a combinational loop, even if aliases are involved.
  const e = expectError(
    () => lower(prog([stmt(tgt('a'), v('b')), stmt(tgt('b'), bin('+', v('a'), num('1')))], { outputs: ['a'] })),
    'lower/combinational-loop',
    { message: /b/ },
  )
  assert.equal(e.code, 'lower/combinational-loop')
  // A pure alias that is not part of a cycle is fine.
  const g = lower(prog([stmt(tgt('a'), v('b')), stmt(tgt('b'), v('x')), stmt(tgt('y'), bin('*', v('a'), num('2')))], { inputs: ['x'], outputs: ['y'] }))
  assertGraphInvariants(g)
  assert.equal(g.meta.nodeCount, 2)
})

test('AST: combinational loop detection details', () => {
  // Self-loop at offset 0.
  let e = expectError(
    () => lower(prog([stmt(tgt('y'), bin('+', v('y'), v('x')))], { inputs: ['x'], outputs: ['y'] })),
    'lower/combinational-loop',
    { line: 1, column: 1 },
  )
  assert.match(e.message, /y/)

  // Two-variable loop, names reported.
  e = expectError(
    () => lower(prog([
      stmt(tgt('a'), bin('+', v('b'), num('1'))),
      stmt(tgt('b'), bin('*', v('a'), num('2'))),
    ], { outputs: ['a'] })),
    'lower/combinational-loop',
  )
  assert.match(e.message, /a/)
  assert.match(e.message, /b/)

  // Loop in dead code is still an error (detected on the full graph).
  expectError(
    () => lower(prog([
      stmt(tgt('a'), bin('+', v('b'), num('1'))),
      stmt(tgt('b'), bin('+', v('a'), num('1'))),
      stmt(tgt('y'), v('x')),
    ], { inputs: ['x'], outputs: ['y'] })),
    'lower/combinational-loop',
  )

  // A DFF breaks the loop, including a loop that also contains a combinational cycle:
  // q <= a + q; a = b + q; b = a + 1 has both a DFF cycle and a cycle among a, b.
  expectError(
    () => lower(prog([
      stmt(tgt('q'), bin('+', v('a'), v('q')), { op: '<=' }),
      stmt(tgt('a'), bin('+', v('b'), v('q'))),
      stmt(tgt('b'), bin('+', v('a'), num('1'))),
    ], { outputs: ['q'] })),
    'lower/combinational-loop',
    { message: /a/ },
  )

  // Loop through a multi-output block.
  const blockLoop = expectError(
    () => lower(prog([
      stmt([tgt('u'), tgt('v')], call('f', [v('t')])),
      stmt(tgt('t'), bin('+', v('u'), num('1'))),
    ], { outputs: ['u'] })),
    'lower/combinational-loop',
  )
  assert.match(blockLoop.message, /u/)

  // Loop through a DFF only: legal (canonical feedback and register feedback).
  const ok = lower(prog([
    stmt(tgt('y'), bin('+', v('x'), bin('*', v('a'), v('y', 1)))),
    stmt(tgt('q'), bin('+', v('x'), v('q')), { op: '<=' }),
  ], { inputs: ['x', 'a'], outputs: ['y', 'q'] }))
  assertGraphInvariants(ok)
  assert.equal(ok.meta.dffCount, 2)
})

test('AST: output selection errors (unknown-output, no-outputs, empty)', () => {
  expectError(
    () => lower(prog([stmt(tgt('y'), v('x'))], { inputs: ['x'], outputs: ['y', 'nope'] })),
    'lower/unknown-output',
    { message: /nope/ },
  )
  // An input is not "defined", so claiming it as an output is unknown-output.
  expectError(
    () => lower(prog([stmt(tgt('y'), v('x'))], { inputs: ['x'], outputs: ['x'] })),
    'lower/unknown-output',
    { message: /'x'/ },
  )
  // Register ring: every register is referenced by the other statement -> no outputs.
  expectError(
    () => lower(prog([
      stmt(tgt('q1'), v('q2'), { op: '<=' }),
      stmt(tgt('q2'), v('q1'), { op: '<=' }),
    ])),
    'lower/no-outputs',
  )
  expectError(() => lower(prog([], { outputs: ['y'] })), 'lower/empty')
  expectError(() => lower(prog([])), 'lower/empty')
})

test('AST: input inference, missing-input and unused-input', () => {
  // First use order, delayed-only free variable included.
  const g = lower(prog([
    stmt(tgt('y'), bin('+', v('b'), bin('*', v('a'), v('c', 2)))),
  ], { outputs: ['y'] }))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['b', 'a', 'c'])

  // @inputs order is respected, missing live free input is an error at first use.
  const e = expectError(
    () => lower(prog([stmt(tgt('y'), bin('+', v('a'), v('b')), { line: 1, column: 1 })], { inputs: ['b'], outputs: ['y'] })),
    'lower/missing-input',
    { message: /'a'/ },
  )
  assert.equal(e.line, 1)
  assert.equal(e.column, 1) // position of the first use of a

  // Listed names that are not live free inputs are omitted with warnings.
  const g2 = lower(prog([
    stmt(tgt('dead'), bin('*', v('p'), v('q'))),
    stmt(tgt('y'), bin('+', v('x'), num('1'))),
  ], { inputs: ['q', 'x', 'y', 'ghost'], outputs: ['y'] }))
  assertGraphInvariants(g2)
  assert.deepEqual(g2.inputs.map(entry => entry.name), ['x'])
  const unused = g2.diagnostics.filter(item => item.code === 'unused-input')
  assert.equal(unused.length, 3)
  assert.deepEqual(unused.map(item => /'(\w+)'/.exec(item.message)[1]), ['q', 'y', 'ghost'])
  const dead = g2.diagnostics.filter(item => item.code === 'dead-code')
  assert.equal(dead.length, 1)
})

// ---------------------------------------------------------------------------
// Hand-built AST: size guards
// ---------------------------------------------------------------------------

test('AST: too-large guards trigger before expanding huge delay chains', () => {
  // A huge index must fail instantly, before any of the chain is expanded.
  const e = expectError(
    () => lower(prog([stmt(tgt('y'), v('x', 1000000000, 2, 5))], { inputs: ['x'], outputs: ['y'] })),
    'lower/too-large',
    { line: 2, column: 5 },
  )
  assert.match(e.message, /delay|large/i)
  // 17 exceeds the per-chain cap (16) and is rejected before expansion too.
  expectError(
    () => lower(prog([stmt(tgt('y'), v('x', 17))], { inputs: ['x'], outputs: ['y'] })),
    'lower/too-large',
    { message: /delay/ },
  )
  // 16 is the documented cap and still works.
  const g = lower(prog([stmt(tgt('y'), v('x', 16))], { inputs: ['x'], outputs: ['y'] }))
  assertGraphInvariants(g)
  assert.equal(g.meta.dffCount, 16)
  assert.equal(g.meta.nodeCount, 17)
})

test('AST: too-large guards for statement count and node budget', () => {
  // 3001 statements -> too-large (statement guard runs first).
  const many = []
  for (let i = 0; i < 3001; i += 1) many.push(stmt(tgt(`a${i}`), v('x')))
  expectError(() => lower(prog(many, { inputs: ['x'], outputs: ['a0'] })), 'lower/too-large', { message: /statements/ })

  // 3000 statements are allowed (all aliases -> one input node, three outputs).
  const allowed = many.slice(0, 3000)
  const g = lower(prog(allowed, { inputs: ['x'], outputs: ['a0'] }))
  assertGraphInvariants(g)
  assert.equal(g.meta.statementCount, 3000)

  // 2001 small definitions create 2001 inputs + 2001 add nodes > 4000 -> too-large.
  const wide = []
  for (let i = 0; i < 2001; i += 1) wide.push(stmt(tgt(`y${i}`), bin('+', v(`x${i}`), num('1'))))
  expectError(() => lower(prog(wide, { outputs: ['y0'] })), 'lower/too-large', { message: /nodes/ })
})

test('AST: a delay-chain node budget overflow is rejected as too-large', () => {
  // One statement summing 250 x_i[n-16] taps: 250 inputs + 250*16 DFFs > 4000 nodes.
  let expr = v('x0', 16)
  for (let i = 1; i < 250; i += 1) expr = bin('+', expr, v(`x${i}`, 16))
  expectError(
    () => lower(prog([stmt(tgt('y'), expr)], { outputs: ['y'] })),
    'lower/too-large',
    { message: /nodes/ },
  )
})

// ---------------------------------------------------------------------------
// Hand-built AST: labels and node ordering
// ---------------------------------------------------------------------------

test('AST: labels come from @label or auto labels; warnings for unknown/internal names', () => {
  const g = lower(prog([
    stmt(tgt('y'), bin('+', v('f0'), v('x'))),
    stmt(tgt('i'), bin('*', v('y'), num('2'))),
  ], {
    inputs: ['f0', 'x'],
    outputs: ['y'],
    labels: { f0: 'F_0', y: 'out\nline 2', i: 'internal', ghost: 'G' },
  }))
  assertGraphInvariants(g)
  assert.equal(g.inputs.find(entry => entry.name === 'f0').label, 'F_0')
  assert.equal(g.inputs.find(entry => entry.name === 'x').label, autoInputLabel('x'))
  assert.equal(g.outputs[0].label, 'out\nline 2')
  assert.equal(ownerOf(g, inputSignal(g, 'f0')).label, 'F_0')
  assert.deepEqual(g.diagnostics.map(item => item.code).sort(), ['dead-code', 'label-on-internal', 'unused-label'])
  assert.equal(g.diagnostics.find(item => item.code === 'unused-label').message.includes('ghost'), true)
  assert.equal(g.diagnostics.find(item => item.code === 'label-on-internal').message.includes("'i'"), true)
  // i's computed node is dead because @outputs only claims y.
  assert.equal(g.diagnostics.some(item => item.code === 'dead-code'), true)
})

test('AST: auto labels for inputs and outputs', () => {
  const g = lower(prog([
    stmt(tgt('root_2'), bin('+', v('f0'), v('root1'))),
  ], { inputs: ['f0', 'root1'], outputs: ['root_2'] }))
  assertGraphInvariants(g)
  assert.equal(g.inputs[0].label, 'f_{0}')
  assert.equal(g.inputs[1].label, 'root_{1}')
  assert.equal(g.outputs[0].label, 'root 2')
  assert.equal(g.outputs[0].label, autoOutputLabel('root_2'))
})

test('AST: input nodes appear first in Graph.inputs order, other nodes keep creation order', () => {
  const g = lower(prog([
    stmt(tgt('y'), bin('*', v('b'), v('a'))),
    stmt(tgt('z'), bin('+', v('a'), v('c'))),
  ], { inputs: ['c', 'a', 'b'], outputs: ['y', 'z'] }))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['c', 'a', 'b'])
  assert.deepEqual(g.nodes.slice(0, 3).map(node => node.kind), ['input', 'input', 'input'])
  // Creation order after the inputs: b*a mul, then a+c add.
  assert.deepEqual(g.nodes.slice(3).map(node => node.kind), ['mul', 'add'])
})

test('AST: the AST is not mutated and the title is carried over', () => {
  const program = prog([
    stmt(tgt('y'), bin('*', v('a'), v('b'))),
  ], { title: 'My title', inputs: ['a', 'b'], outputs: ['y'] })
  const before = JSON.stringify(program)
  const g = lower(program)
  assert.equal(JSON.stringify(program), before)
  assert.equal(g.title, 'My title')
  assertGraphInvariants(g)
})

// ---------------------------------------------------------------------------
// Hand-built AST: v0.2 — DFF options, @clock, @style, @ports
// ---------------------------------------------------------------------------

test('AST v0.2: DFF primitives (D/delay/dff/DFF/reg) accept en/rst/clk/width; clock/width always set', () => {
  const g = lower(prog([
    stmt(tgt('a'), callNamed('D', [v('x')], [opt('en', v('enable')), opt('rst', v('reset_n')), opt('width', num('8'))])),
    stmt(tgt('b'), callNamed('delay', [v('x')], [opt('reset', v('r')), opt('clock', v('c2'))])),
    stmt(tgt('c'), callNamed('dff', [v('x')], [opt('clk', v('c3'))])),
    stmt(tgt('d'), callNamed('DFF', [v('x')], [opt('width', num('1'))])),
    stmt(tgt('e'), callNamed('reg', [v('x')], [opt('rst', v('rr')), opt('width', num('16'))])),
  ], { inputs: ['x'], outputs: ['a', 'b', 'c', 'd', 'e'] }))
  assertGraphInvariants(g)
  assert.equal(g.style, 'clean')
  assert.equal(g.clock, 'clk')
  const dffs = nodesOfKind(g, 'dff')
  assert.equal(dffs.length, 5, 'one fresh DFF per call, never CSE\'d')
  assert.equal(g.meta.dffCount, 5)
  const x = inputSignal(g, 'x')
  for (const dff of dffs) assert.deepEqual(dff.inputs, [{ signal: x }])
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'], 'en/rst/clk values are labels, not inputs')
  assert.equal(g.meta.nodeCount, 6, 'control names add no nodes')
  assert.equal(g.diagnostics.length, 0, 'undefined control names are fine')

  const a = ownerOf(g, outputSignal(g, 'a'))
  assert.equal(a.kind, 'dff')
  assert.equal(a.clock, 'clk')
  assert.equal(a.width, 8)
  assert.equal(a.en, 'enable')
  assert.equal(a.rst, 'reset_n')

  const b = ownerOf(g, outputSignal(g, 'b'))
  assert.equal(b.clock, 'c2', 'clock= overrides the default')
  assert.equal(b.width, 1)
  assert.equal(b.rst, 'r', 'reset aliases rst')
  assert.equal('en' in b, false)

  const c = ownerOf(g, outputSignal(g, 'c'))
  assert.equal(c.clock, 'c3', 'clk= overrides the default')
  assert.equal('en' in c, false)
  assert.equal('rst' in c, false)

  const d = ownerOf(g, outputSignal(g, 'd'))
  assert.equal(d.clock, 'clk')
  assert.equal(d.width, 1)
  assert.equal('en' in d, false)
  assert.equal('rst' in d, false)

  const e = ownerOf(g, outputSignal(g, 'e'))
  assert.equal(e.rst, 'rr')
  assert.equal(e.width, 16)
  assert.equal(e.clock, 'clk')
})

test('AST v0.2: q <= expr with en/rst/width builds the register DFF with those controls', () => {
  const g = lower(prog([
    stmt(tgt('q'), bin('+', v('x'), v('q')), {
      op: '<=',
      options: [opt('en', v('en')), opt('rst', v('rst_n')), opt('width', num('8'))],
    }),
  ], { inputs: ['x'], outputs: ['q'] }))
  assertGraphInvariants(g)
  const dff = nodesOfKind(g, 'dff')[0]
  assert.equal(outputSignal(g, 'q'), dff.outputs[0], 'output q still attaches to Q')
  assert.equal(dff.en, 'en')
  assert.equal(dff.rst, 'rst_n')
  assert.equal(dff.width, 8)
  assert.equal(dff.clock, 'clk')
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'])
  assert.equal(g.meta.nodeCount, 3) // input + add + DFF
  assert.equal(g.meta.dffCount, 1)

  // `<=` options accept the rst/reset and clk/clock aliases, and clk overrides.
  const g2 = lower(prog([
    stmt(tgt('q'), v('x'), { op: '<=', options: [opt('reset', v('rn')), opt('clk', v('ck'))] }),
  ], { inputs: ['x'], outputs: ['q'] }))
  const dff2 = nodesOfKind(g2, 'dff')[0]
  assert.equal(dff2.rst, 'rn')
  assert.equal(dff2.clock, 'ck')
  assert.equal(dff2.width, 1)
  assert.equal('en' in dff2, false)
})

test('AST v0.2: @clock sets Graph.clock and the default clock of every DFF kind; per-DFF clk/clock overrides', () => {
  const g = lower(prog([
    stmt(tgt('a'), call('D', [v('x')])),
    stmt(tgt('b'), callNamed('dff', [v('x')], [opt('clk', v('c2'))])),
    stmt(tgt('c'), callNamed('DFF', [v('x')], [opt('clock', v('c3')), opt('width', num('4'))])),
    stmt(tgt('q'), v('x'), { op: '<=', options: [opt('clk', v('c4'))] }),
    stmt(tgt('d'), v('x', 1)),
    stmt(tgt('r'), v('x'), { op: '<=' }),
  ], { inputs: ['x'], outputs: ['a', 'b', 'c', 'q', 'd', 'r'], clock: 'clk2' }))
  assertGraphInvariants(g)
  assert.equal(g.clock, 'clk2', 'Graph.clock is the @clock default')
  const byOutput = name => ownerOf(g, outputSignal(g, name))
  assert.equal(byOutput('a').clock, 'clk2', 'explicit D() uses the @clock default')
  assert.equal(byOutput('b').clock, 'c2')
  assert.equal(byOutput('c').clock, 'c3')
  assert.equal(byOutput('c').width, 4)
  assert.equal(byOutput('q').clock, 'c4', 'with clk= override on <=')
  assert.equal(byOutput('d').clock, 'clk2', '[n-k] chains use the @clock default')
  assert.equal(byOutput('d').width, 1)
  assert.equal('en' in byOutput('d'), false)
  assert.equal(byOutput('r').clock, 'clk2', 'plain register uses the @clock default')
  assert.equal(byOutput('r').width, 1)
  // The [n-1] chain DFF is separate from the plain register and both exist.
  assert.equal(g.meta.dffCount, 6)
})

test('AST v0.2: @style maps to Graph.style (default clean) and @clock/Graph.clock defaults to clk', () => {
  const clean = lower(prog([stmt(tgt('y'), v('x'))], { inputs: ['x'], outputs: ['y'] }))
  assertGraphInvariants(clean)
  assert.equal(clean.style, 'clean')
  assert.equal(clean.clock, 'clk')
  const reference = lower(prog([stmt(tgt('y'), v('x'))], { inputs: ['x'], outputs: ['y'], style: 'reference' }))
  assertGraphInvariants(reference)
  assert.equal(reference.style, 'reference')
  assert.equal(reference.clock, 'clk')
  // Hand-built invalid directive values are rejected defensively (parser
  // normally rejects them as parse/bad-directive).
  expectError(() => lower(prog([stmt(tgt('y'), v('x'))], { inputs: ['x'], outputs: ['y'], style: 'fancy' })), 'lower/bad-option', { message: /@style/ })
  expectError(() => lower(prog([stmt(tgt('y'), v('x'))], { inputs: ['x'], outputs: ['y'], clock: '' })), 'lower/bad-option', { message: /@clock/ })
})

test('AST v0.2: @ports hints attach inputSides to mul/add/block nodes only where hinted', () => {
  // y = (x * a) - b with hints: mul left/right, add auto -> top.
  const g = lower(prog([
    stmt(tgt('m'), bin('*', v('x'), v('a'))),
    stmt(tgt('y'), bin('-', v('m'), v('b'))),
  ], {
    inputs: ['x', 'a', 'b'],
    outputs: ['y'],
    ports: [
      { name: 'm', sides: ['left', 'right'], line: 1, column: 8 },
      { name: 'y', sides: ['auto'], line: 2, column: 8 },
    ],
  }))
  assertGraphInvariants(g)
  const mul = nodesOfKind(g, 'mul')[0]
  const add = nodesOfKind(g, 'add')[0]
  assert.deepEqual(mul.inputSides, ['left', 'right'])
  assert.deepEqual(add.inputSides, ['top', 'top'], 'auto -> top, missing trailing inputs -> top')
  assert.deepEqual(g.nodes.filter(node => node.inputSides !== undefined).map(node => node.kind).sort(), ['add', 'mul'])
  // Unhinted nodes keep the v0.1 shape (no inputSides key at all).
  for (const node of g.nodes) {
    if (node.kind === 'input' || node.kind === 'mul' || node.kind === 'add') continue
    assert.equal('inputSides' in node, false)
  }

  // Shorter side lists pad with top; one-input unary minus accepts a side.
  const neg = lower(prog([stmt(tgt('n'), un('-', v('x')))], {
    inputs: ['x'], outputs: ['n'], ports: [{ name: 'n', sides: ['right'], line: 1, column: 8 }],
  }))
  assertGraphInvariants(neg)
  assert.deepEqual(ownerOf(neg, outputSignal(neg, 'n')).inputSides, ['right'])

  // Two-input add: a single side leaves the second input on top.
  const sub = lower(prog([stmt(tgt('y'), bin('-', v('x'), v('a')))], {
    inputs: ['x', 'a'], outputs: ['y'], ports: [{ name: 'y', sides: ['left'], line: 1, column: 8 }],
  }))
  assertGraphInvariants(sub)
  assert.deepEqual(ownerOf(sub, outputSignal(sub, 'y')).inputSides, ['left', 'top'])

  // Block inputs: hint in order; trailing inputs default to top.
  const block = lower(prog([stmt(tgt('y'), call('f', [v('x'), v('a'), v('b')]))], {
    inputs: ['x', 'a', 'b'],
    outputs: ['y'],
    ports: [{ name: 'y', sides: ['left', 'right'], line: 1, column: 8 }],
  }))
  assertGraphInvariants(block)
  assert.deepEqual(ownerOf(block, outputSignal(block, 'y')).inputSides, ['left', 'right', 'top'])
})

test('AST v0.2: @ports tuple targets address the multi-output block node; CSE-shared targets must agree', () => {
  // A tuple target hints the whole block.
  let g = lower(prog([
    stmt([tgt('u'), tgt('v')], call('f', [v('x'), v('a')])),
  ], {
    inputs: ['x', 'a'],
    outputs: ['u', 'v'],
    ports: [{ name: 'v', sides: ['left'], line: 2, column: 8 }],
  }))
  assertGraphInvariants(g)
  assert.deepEqual(nodesOfKind(g, 'block')[0].inputSides, ['left', 'top'])

  // Both targets hinting the same block with identical normalized lists is fine.
  g = lower(prog([
    stmt([tgt('u'), tgt('v')], call('f', [v('x'), v('a')])),
  ], {
    inputs: ['x', 'a'],
    outputs: ['u', 'v'],
    ports: [
      { name: 'u', sides: ['left'], line: 1, column: 8 },
      { name: 'v', sides: ['left', 'top'], line: 2, column: 8 },
    ],
  }))
  assertGraphInvariants(g)
  assert.deepEqual(nodesOfKind(g, 'block')[0].inputSides, ['left', 'top'])
  expectError(() => lower(prog([
    stmt([tgt('u'), tgt('v')], call('f', [v('x'), v('a')])),
  ], {
    inputs: ['x', 'a'],
    outputs: ['u', 'v'],
    ports: [
      { name: 'u', sides: ['left'], line: 1, column: 8 },
      { name: 'v', sides: ['right'], line: 2, column: 8 },
    ],
  })), 'lower/bad-ports', { line: 2, column: 8, message: /conflict/i })

  // Two definitions CSE'd onto one multiply node.
  const shared = lower(prog([
    stmt(tgt('p'), bin('*', v('x'), v('a'))),
    stmt(tgt('q'), bin('*', v('x'), v('a'))),
  ], {
    inputs: ['x', 'a'],
    outputs: ['p', 'q'],
    ports: [
      { name: 'p', sides: ['left', 'top'], line: 1, column: 8 },
      { name: 'q', sides: ['left'], line: 2, column: 8 },
    ],
  }))
  assertGraphInvariants(shared)
  assert.equal(nodesOfKind(shared, 'mul').length, 1)
  assert.deepEqual(nodesOfKind(shared, 'mul')[0].inputSides, ['left', 'top'])
  expectError(() => lower(prog([
    stmt(tgt('p'), bin('*', v('x'), v('a'))),
    stmt(tgt('q'), bin('*', v('x'), v('a'))),
  ], {
    inputs: ['x', 'a'],
    outputs: ['p', 'q'],
    ports: [
      { name: 'p', sides: ['left'], line: 1, column: 8 },
      { name: 'q', sides: ['right'], line: 2, column: 8 },
    ],
  })), 'lower/bad-ports', { line: 2, column: 8 })

  // Duplicate identical entries for the same target are accepted.
  const dup = lower(prog([stmt(tgt('m'), bin('*', v('x'), v('a')))], {
    inputs: ['x', 'a'],
    outputs: ['m'],
    ports: [
      { name: 'm', sides: ['left'], line: 1, column: 8 },
      { name: 'm', sides: ['left', 'top'], line: 2, column: 8 },
    ],
  }))
  assertGraphInvariants(dup)
  assert.deepEqual(nodesOfKind(dup, 'mul')[0].inputSides, ['left', 'top'])
})

test('AST v0.2: @ports rejects alias/unknown/input/DFF/const targets with lower/bad-ports', () => {
  const ports = (target, sides = ['left'], line = 4, column = 8) => [{ name: target, sides, line, column }]

  // Alias target (even an alias of a multiply) is rejected.
  let e = expectError(() => lower(prog([
    stmt(tgt('al'), v('m')),
    stmt(tgt('m'), bin('*', v('x'), v('a'))),
  ], { inputs: ['x', 'a'], outputs: ['al'], ports: ports('al') })), 'lower/bad-ports', { line: 4, column: 8 })
  assert.match(e.message, /alias/i)

  // Unknown name.
  e = expectError(() => lower(prog([
    stmt(tgt('y'), bin('*', v('x'), v('a'))),
  ], { inputs: ['x', 'a'], outputs: ['y'], ports: ports('ghost') })), 'lower/bad-ports', { line: 4, column: 8 })
  assert.match(e.message, /not a defined variable/i)

  // Free input.
  e = expectError(() => lower(prog([
    stmt(tgt('y'), bin('*', v('x'), v('a'))),
  ], { inputs: ['x', 'a'], outputs: ['y'], ports: ports('x') })), 'lower/bad-ports', { line: 4, column: 8 })
  assert.match(e.message, /input/i)

  // Register DFF and explicit D() DFF.
  e = expectError(() => lower(prog([
    stmt(tgt('q'), v('x'), { op: '<=' }),
  ], { inputs: ['x'], outputs: ['q'], ports: ports('q') })), 'lower/bad-ports', { line: 4, column: 8 })
  assert.match(e.message, /DFF/i)
  expectError(() => lower(prog([
    stmt(tgt('q'), call('D', [v('x')])),
  ], { inputs: ['x'], outputs: ['q'], ports: ports('q') })), 'lower/bad-ports', { line: 4, column: 8 })

  // Constant source node.
  e = expectError(() => lower(prog([
    stmt(tgt('k'), num('2')),
    stmt(tgt('y'), bin('+', v('k'), v('x'))),
  ], { inputs: ['x'], outputs: ['y'], ports: ports('k') })), 'lower/bad-ports', { line: 4, column: 8 })
  assert.match(e.message, /constant/i)

  // More sides than the node has inputs; zero-input block cannot be hinted.
  expectError(() => lower(prog([
    stmt(tgt('y'), bin('*', v('x'), v('a'))),
  ], { inputs: ['x', 'a'], outputs: ['y'], ports: ports('y', ['left', 'left', 'left']) })), 'lower/bad-ports', { line: 4, column: 8 })
  expectError(() => lower(prog([
    stmt(tgt('y'), call('f')),
  ], { outputs: ['y'], ports: ports('y') })), 'lower/bad-ports', { line: 4, column: 8 })

  // Defensive: unknown side token / empty side list from a hand-built AST.
  expectError(() => lower(prog([
    stmt(tgt('y'), bin('*', v('x'), v('a'))),
  ], { inputs: ['x', 'a'], outputs: ['y'], ports: ports('y', ['bottom']) })), 'lower/bad-ports', { line: 4, column: 8 })
  expectError(() => lower(prog([
    stmt(tgt('y'), bin('*', v('x'), v('a'))),
  ], { inputs: ['x', 'a'], outputs: ['y'], ports: ports('y', []) })), 'lower/bad-ports', { line: 4, column: 8 })
})

test('AST v0.2: @ports target that is a valid mul/add/block but dead/unselected is accepted with no effect', () => {
  // `dead` is a valid multiply definition, but only y is selected: the hint has
  // no effect, the multiply is pruned, and only a dead-code warning is emitted.
  const g = lower(prog([
    stmt(tgt('dead'), bin('*', v('x'), v('a'))),
    stmt(tgt('y'), v('x')),
  ], {
    inputs: ['x'],
    outputs: ['y'],
    ports: [{ name: 'dead', sides: ['left'], line: 1, column: 8 }],
  }))
  assertGraphInvariants(g)
  assert.equal(g.nodes.some(node => node.inputSides !== undefined), false)
  assert.equal(g.meta.nodeCount, 1)
  assert.deepEqual(g.diagnostics.map(item => item.code), ['dead-code'])

  // Hint on an internal (live) node: attached to that node, output stays unhinted.
  const g2 = lower(prog([
    stmt(tgt('t'), bin('*', v('x'), v('a'))),
    stmt(tgt('y'), bin('+', v('t'), v('b'))),
  ], {
    inputs: ['x', 'a', 'b'],
    outputs: ['y'],
    ports: [{ name: 't', sides: ['left', 'right'], line: 1, column: 8 }],
  }))
  assertGraphInvariants(g2)
  assert.deepEqual(nodesOfKind(g2, 'mul')[0].inputSides, ['left', 'right'])
  assert.equal('inputSides' in nodesOfKind(g2, 'add')[0], false)
})

test('AST v0.2: DFF option validation — unknown, duplicate logical names, width and label values', () => {
  const dffCall = (namedArgs, args = [v('x')]) => prog(
    [stmt(tgt('q'), callNamed('DFF', args, namedArgs))],
    { inputs: ['x'], outputs: ['q'] },
  )

  // Unknown option (position = option name token).
  let e = expectError(() => lower(dffCall([opt('enable', v('e'), 2, 12)])), 'lower/bad-option', { line: 2, column: 12 })
  assert.match(e.message, /enable/)
  expectError(() => lower(dffCall([opt('with', v('e'), 2, 12)])), 'lower/bad-option', { line: 2, column: 12 })

  // Duplicate logical options: exact duplicates and alias pairs.
  // The error points at the second (duplicate) option.
  expectError(() => lower(dffCall([opt('en', v('a'), 2, 5), opt('en', v('b'), 3, 7)])), 'lower/bad-option', { line: 3, column: 7, message: /duplicate DFF option 'en'/ })
  expectError(() => lower(dffCall([opt('rst', v('a'), 2, 5), opt('reset', v('b'), 3, 7)])), 'lower/bad-option', { line: 3, column: 7 })
  expectError(() => lower(dffCall([opt('clk', v('a'), 2, 5), opt('clock', v('b'), 3, 7)])), 'lower/bad-option', { line: 3, column: 7 })
  expectError(() => lower(dffCall([opt('width', num('8'), 2, 5), opt('width', num('4'), 3, 7)])), 'lower/bad-option', { line: 3, column: 7 })

  // width: integer-valued numeric literals 1..256 are accepted (8, 8.0, 1e1, 1, 256).
  for (const [expr, expected] of [[num('8'), 8], [num('8.0'), 8], [num('1e1'), 10], [num('1'), 1], [num('256'), 256]]) {
    const g = lower(dffCall([opt('width', expr)]))
    assertGraphInvariants(g)
    assert.equal(nodesOfKind(g, 'dff')[0].width, expected)
  }
  // width: anything else is bad-option (non-literal, non-integer, out of range).
  for (const expr of [
    num('0'), num('257'), num('8.5'), un('-', num('8')), un('+', num('8')),
    bin('+', num('2'), num('2')), v('w'), call('f', []),
  ]) {
    expectError(() => lower(dffCall([opt('width', expr, 4, 9)])), 'lower/bad-option', { line: 4, column: 9, message: /width/ })
  }

  // en/rst/reset/clk/clock values must be bare identifiers (bare `var`, no index).
  for (const expr of [bin('+', v('a'), num('1')), v('e', 1), call('f', [v('a')]), num('1'), un('+', v('e')), un('-', v('e'))]) {
    expectError(() => lower(dffCall([opt('en', expr, 5, 7)])), 'lower/bad-option', { line: 5, column: 7 })
  }
  for (const name of ['rst', 'reset', 'clk', 'clock']) {
    expectError(() => lower(dffCall([opt(name, bin('+', v('a'), num('1')), 5, 7)])), 'lower/bad-option', { line: 5, column: 7 })
  }

  // Hand-built `namedArgs: []` means "no options" (parser omits the field).
  const g = lower(prog([stmt(tgt('q'), callNamed('DFF', [v('x')], []))], { inputs: ['x'], outputs: ['q'] }))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'dff')[0].clock, 'clk')
  assert.equal(nodesOfKind(g, 'dff')[0].width, 1)
})

test('AST v0.2: named args on non-DFF calls and with-options on non-registers are lower/bad-option', () => {
  // Non-DFF builtin, arbitrary user function, inv_square, nested call.
  expectError(() => lower(prog([stmt(tgt('y'), callNamed('sqrt', [v('x')], [opt('en', v('e'))], 3, 5))], { inputs: ['x'], outputs: ['y'] })), 'lower/bad-option', { line: 3, column: 5 })
  expectError(() => lower(prog([stmt(tgt('y'), callNamed('f', [v('x')], [opt('k', num('1'))]))], { inputs: ['x'], outputs: ['y'] })), 'lower/bad-option')
  expectError(() => lower(prog([stmt(tgt('y'), callNamed('inv_square', [v('x')], [opt('k', num('1'))]))], { inputs: ['x'], outputs: ['y'] })), 'lower/bad-option')
  const nested = bin('+', v('x'), callNamed('f', [v('x')], [opt('k', num('1'))]))
  expectError(() => lower(prog([stmt(tgt('y'), nested)], { inputs: ['x'], outputs: ['y'] })), 'lower/bad-option')

  // Tuple RHS call with named args (the call is not a DFF).
  expectError(() => lower(prog([stmt([tgt('u'), tgt('v')], callNamed('f', [v('x')], [opt('k', num('1'))], 2, 4))], { inputs: ['x'], outputs: ['u'] })), 'lower/bad-option', { line: 2, column: 4 })
  // A tuple RHS call to a DFF name keeps tuple-targets-count (not bad-option).
  expectError(() => lower(prog([stmt([tgt('u'), tgt('v')], callNamed('DFF', [v('x')], [opt('en', v('e'))]))], { inputs: ['x'], outputs: ['u'] })), 'lower/tuple-targets-count')

  // `with` options on '=' and on tuple '=' are non-DFF use.
  expectError(() => lower(prog([stmt(tgt('y'), v('x'), { options: [opt('en', v('e'))], line: 2, column: 1 })], { inputs: ['x'], outputs: ['y'] })), 'lower/bad-option', { line: 2, column: 1, message: /only allowed on '<='/ })
  expectError(() => lower(prog([stmt([tgt('u'), tgt('v')], call('f', [v('x')]), { options: [opt('width', num('8'))] })], { inputs: ['x'], outputs: ['u'] })), 'lower/bad-option')
  // A malformed hand-built options value.
  expectError(() => lower(prog([stmt(tgt('q'), v('x'), { op: '<=', options: { en: v('e') } })], { inputs: ['x'], outputs: ['q'] })), 'lower/bad-option')

  // `with` options on `<=` go through the same validation (option position).
  const reg = options => prog([stmt(tgt('q'), v('x'), { op: '<=', options })], { inputs: ['x'], outputs: ['q'] })
  expectError(() => lower(reg([opt('enable', v('e'), 3, 6)])), 'lower/bad-option', { line: 3, column: 6 })
  expectError(() => lower(reg([opt('rst', v('a'), 2, 6), opt('reset', v('b'), 3, 8)])), 'lower/bad-option', { line: 3, column: 8 })
  expectError(() => lower(reg([opt('width', num('0'), 3, 6)])), 'lower/bad-option', { line: 3, column: 6 })
  expectError(() => lower(reg([opt('en', bin('+', v('a'), num('1')), 3, 6)])), 'lower/bad-option', { line: 3, column: 6 })

  // Valid options on `<=` still build the register DFF with those controls.
  const ok = lower(reg([opt('en', v('en')), opt('reset', v('rn')), opt('width', num('4'))]))
  assertGraphInvariants(ok)
  const dff = nodesOfKind(ok, 'dff')[0]
  assert.equal(dff.en, 'en')
  assert.equal(dff.rst, 'rn')
  assert.equal(dff.width, 4)

  // Hand-built empty options array on `<=` is harmless.
  const empty = lower(prog([stmt(tgt('q'), v('x'), { op: '<=', options: [] })], { inputs: ['x'], outputs: ['q'] }))
  assertGraphInvariants(empty)
  assert.equal(nodesOfKind(empty, 'dff')[0].width, 1)
})

test('AST v0.2: DFF positional arity errors keep lower/unsupported-call even with named args', () => {
  for (const name of ['D', 'delay', 'dff', 'DFF', 'reg']) {
    // No positional D argument (named options only).
    expectError(
      () => lower(prog([stmt(tgt('q'), callNamed(name, [], [opt('en', v('e'))], 2, 3))], { outputs: ['q'] })),
      'lower/unsupported-call',
      { line: 2, column: 3 },
    )
    // Two positional arguments.
    expectError(
      () => lower(prog([stmt(tgt('q'), callNamed(name, [v('x'), v('y')], [opt('en', v('e'))], 2, 3))], { inputs: ['x', 'y'], outputs: ['q'] })),
      'lower/unsupported-call',
      { line: 2, column: 3 },
    )
  }
  // Named args are not validated when positional arity is already wrong.
  expectError(
    () => lower(prog([stmt(tgt('q'), callNamed('D', [], [opt('bogus', v('e'))]))], { outputs: ['q'] })),
    'lower/unsupported-call',
  )
})

test('AST v0.2: control names are labels, not graph references (no inputs, no liveness, not counted as uses)', () => {
  // Undefined control names are fine and add no inputs.
  let g = lower(prog([
    stmt(tgt('q'), callNamed('DFF', [v('x')], [opt('en', v('en')), opt('rst', v('rst_n')), opt('clk', v('clk_i'))])),
  ], { inputs: ['x'], outputs: ['q'] }))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'])
  assert.equal(g.diagnostics.length, 0)

  // A defined variable used only as a control label is NOT referenced: its
  // definition is dead code, it is not live, and it does not become an input.
  g = lower(prog([
    stmt(tgt('x'), bin('+', v('z'), num('1'))),
    stmt(tgt('q'), callNamed('DFF', [v('q')], [opt('en', v('x'))])),
  ], { inputs: ['z'], outputs: ['q'] }))
  assertGraphInvariants(g)
  const dff = nodesOfKind(g, 'dff')[0]
  assert.equal(dff.en, 'x')
  assert.equal(dff.inputs[0].signal, dff.outputs[0], 'q = DFF(q) is a self-loop through the DFF')
  assert.equal(nodesOfKind(g, 'add').length, 0, 'x = z + 1 is dead because the label does not reference x')
  assert.deepEqual(g.inputs.map(entry => entry.name), [])
  assert.deepEqual(g.diagnostics.map(item => item.code).sort(), ['dead-code', 'unused-input'])

  // The positional D argument IS a graph reference: `en` can be both the signal
  // fed to D and the enable pin label.
  g = lower(prog([
    stmt(tgt('en'), bin('+', v('x'), num('1'))),
    stmt(tgt('q'), callNamed('DFF', [v('en')], [opt('en', v('en'))])),
  ], { inputs: ['x'], outputs: ['q'] }))
  assertGraphInvariants(g)
  const add = nodesOfKind(g, 'add')[0]
  const dff2 = nodesOfKind(g, 'dff')[0]
  assert.deepEqual(dff2.inputs, [{ signal: add.outputs[0] }])
  assert.equal(dff2.en, 'en')
  assert.equal(g.diagnostics.length, 0)

  // With-option values are labels too: `en` is not an input even though it is
  // listed nowhere; only the real RHS inputs are inputs.
  g = lower(prog([
    stmt(tgt('q'), bin('+', v('x'), v('q')), { op: '<=', options: [opt('en', v('en')), opt('rst', v('rst_n'))] }),
  ], { inputs: ['x'], outputs: ['q'] }))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'])
  assert.equal(nodesOfKind(g, 'dff')[0].en, 'en')
  assert.equal(nodesOfKind(g, 'dff')[0].rst, 'rst_n')
})

test('AST v0.2: old ASTs without style/clock/ports/namedArgs/options still lower with v0.2 defaults', () => {
  const legacy = {
    title: 'legacy AST',
    directives: { inputs: ['x'], outputs: ['q', 'y', 'a'], labels: {} },
    statements: [
      stmt(tgt('q'), bin('+', v('x'), v('q')), { op: '<=' }),
      stmt(tgt('y'), v('x', 1)),
      stmt(tgt('a'), call('D', [v('x')])),
    ],
  }
  const g = lower(legacy)
  assertGraphInvariants(g)
  assert.equal(g.title, 'legacy AST')
  assert.equal(g.style, 'clean')
  assert.equal(g.clock, 'clk')
  assert.equal(g.meta.nodeCount, 5) // input + add + register DFF + chain DFF + D(x) DFF
  assert.equal(g.meta.dffCount, 3)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'])
  assert.deepEqual(g.outputs.map(entry => entry.name), ['q', 'y', 'a'])
  for (const dff of nodesOfKind(g, 'dff')) {
    assert.equal(dff.clock, 'clk')
    assert.equal(dff.width, 1)
    assert.equal('en' in dff, false)
    assert.equal('rst' in dff, false)
  }
  assert.equal(g.nodes.some(node => node.inputSides !== undefined), false)
  assert.equal(g.diagnostics.length, 0)
})

// ---------------------------------------------------------------------------
// Source-level tests through parseSource: examples
// ---------------------------------------------------------------------------

const EXAMPLE_EXPECT = {
  'root-solver': {
    nodes: 13, dffs: 0, inputs: ['f1', 'f0', 'f2'], outputs: ['root1', 'root2', 'Tr', 'root2nd'],
    outputLabels: ['root 1', 'root 2', 'Tr', '2nd order root'],
    style: 'reference', inputSides: true,
  },
  'iir-feedback': { nodes: 5, dffs: 1, inputs: ['x', 'a'], outputs: ['y'], outputLabels: ['y[n]'] },
  'fir-delay': { nodes: 11, dffs: 2, inputs: ['h0', 'x', 'h1', 'h2'], outputs: ['y'], outputLabels: ['y[n]'] },
  'pipeline-register': { nodes: 8, dffs: 1, inputs: ['x1', 'h1', 'x2', 'h2'], outputs: ['y'], outputLabels: ['yq'] },
  'simple-expression': { nodes: 9, dffs: 0, inputs: ['a', 'b', 'c', 'd'], outputs: ['y'], outputLabels: ['y'] },
  'explicit-dff': { nodes: 5, dffs: 2, inputs: ['x', 'a'], outputs: ['y'], outputLabels: ['y'] },
  'dff-controls': {
    nodes: 7, dffs: 1, inputs: ['x', 'a', 'b'], outputs: ['y'], outputLabels: ['y'],
    clock: 'i_clk', dffWidth: 8, dffEn: 'en', dffRst: 'rst_n',
  },
}

for (const [id, expected] of Object.entries(EXAMPLE_EXPECT)) {
  test(`source: example ${id} lowers to the expected graph`, () => {
    const g = lowerSrc(exampleById(id).source)
    assertGraphInvariants(g)
    assert.equal(g.meta.nodeCount, expected.nodes, 'node count')
    assert.equal(g.meta.dffCount, expected.dffs, 'DFF count')
    assert.deepEqual(g.inputs.map(entry => entry.name), expected.inputs)
    assert.deepEqual(g.outputs.map(entry => entry.name), expected.outputs)
    assert.deepEqual(g.outputs.map(entry => plainLabel(entry.label)), expected.outputLabels)
    assert.equal(g.diagnostics.filter(item => item.code === 'dead-code').length, 0)
    // v0.2 defaults: clean style, default clock, DFFs always carry clock/width,
    // and clean graphs without @ports carry no inputSides.
    assert.equal(g.style, expected.style ?? 'clean')
    assert.equal(g.clock, expected.clock ?? 'clk')
    assert.equal(g.nodes.some(node => node.inputSides !== undefined), expected.inputSides === true)
    for (const dff of nodesOfKind(g, 'dff')) {
      assert.equal(dff.clock, expected.clock ?? 'clk')
      assert.equal(dff.width, expected.dffWidth ?? 1)
      if (expected.dffEn !== undefined) assert.equal(dff.en, expected.dffEn)
      else assert.equal('en' in dff, false)
      if (expected.dffRst !== undefined) assert.equal(dff.rst, expected.dffRst)
      else assert.equal('rst' in dff, false)
    }
  })
}

test('source: root solver topology (shared inv, composite inv square, 3-output matrix block)', () => {
  const g = lowerSrc(exampleById('root-solver').source)
  const blocks = nodesOfKind(g, 'block')
  const labelled = label => blocks.filter(node => node.labelLines.join(' ') === label)
  assert.equal(labelled('inv square').length, 1)
  assert.equal(labelled('inv square')[0].blockStyle, 'composite')
  assert.equal(labelled('square root').length, 1)
  assert.equal(labelled('inv').length, 1, 'inv(f2) shared between s and u')
  const matrix = labelled('matrix mult')[0]
  assert.equal(matrix.outputs.length, 3)
  assert.equal(matrix.inputs.length, 1)
  assert.equal(g.meta.blockCount, 4)
  assert.equal(nodesOfKind(g, 'mul').length, 6)
  assert.equal(nodesOfKind(g, 'add').length, 0)
  // The shared inv feeds exactly two multipliers.
  const inv = labelled('inv')[0]
  const mulUsers = nodesOfKind(g, 'mul').filter(node => node.inputs.some(ref => ref.signal === inv.outputs[0]))
  assert.equal(mulUsers.length, 2)
  // Input/output labels and kinds.
  assert.deepEqual(g.inputs.map(entry => entry.label), ['f_1', 'f_0', 'f_2'])
  assert.equal(g.outputs[3].label.includes('\n'), true)
  assert.equal(g.outputs.every(entry => entry.labelKind === 'text'), true)
  // t = inv_sq * p, p = f0 * f2 (t/p are internal, so locate them structurally).
  const invSqBlock = labelled('inv square')[0]
  const pMul = nodesOfKind(g, 'mul').find(node =>
    node.inputs.some(ref => ref.signal === inputSignal(g, 'f0'))
    && node.inputs.some(ref => ref.signal === inputSignal(g, 'f2')))
  assert.ok(pMul, 'p = f0 * f2')
  const tMul = nodesOfKind(g, 'mul').find(node =>
    node.inputs.some(ref => ref.signal === invSqBlock.outputs[0])
    && node.inputs.some(ref => ref.signal === pMul.outputs[0]))
  assert.ok(tMul, 't = inv_sq * p')
})

test('source: IIR feedback graph has the adder as y and the DFF closing the loop', () => {
  const g = lowerSrc(exampleById('iir-feedback').source)
  const add = nodesOfKind(g, 'add')[0]
  const mul = nodesOfKind(g, 'mul')[0]
  const dff = nodesOfKind(g, 'dff')[0]
  assert.equal(dff.inputs[0].signal, add.outputs[0])
  assert.equal(mul.inputs.some(ref => ref.signal === dff.outputs[0]), true)
  assert.equal(add.inputs.some(ref => ref.signal === mul.outputs[0]), true)
  assert.equal(outputSignal(g, 'y'), add.outputs[0])
  assert.equal(g.outputs[0].label, 'y[n]')
})

test('source: FIR delay line chains x[n-1] and x[n-2] from the input signal', () => {
  const g = lowerSrc(exampleById('fir-delay').source)
  const x = inputSignal(g, 'x')
  const dffs = nodesOfKind(g, 'dff')
  assert.equal(dffs.length, 2)
  const first = dffs.find(node => node.inputs[0].signal === x)
  assert.ok(first, 'first DFF takes the input')
  const second = dffs.find(node => node !== first && node.inputs[0].signal === first.outputs[0])
  assert.ok(second, 'second DFF chains from the first')
  const muls = nodesOfKind(g, 'mul')
  assert.equal(muls.length, 3)
  assert.equal(muls.filter(node => node.inputs.some(ref => ref.signal === first.outputs[0])).length, 1)
  assert.equal(muls.filter(node => node.inputs.some(ref => ref.signal === second.outputs[0])).length, 1)
  assert.equal(muls.filter(node => node.inputs.some(ref => ref.signal === x)).length, 1, 'h0*x is the only multiplier on the raw input')
  assert.equal(nodesOfKind(g, 'add').length, 2)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['h0', 'x', 'h1', 'h2'])
})

test('source: pipeline register attaches the output to Q and drives D from the MAC', () => {
  const g = lowerSrc(exampleById('pipeline-register').source)
  const dff = nodesOfKind(g, 'dff')[0]
  const add = nodesOfKind(g, 'add')[0]
  assert.equal(dff.inputs[0].signal, add.outputs[0])
  assert.equal(outputSignal(g, 'y'), dff.outputs[0])
  assert.equal(nodesOfKind(g, 'mul').length, 2)
  assert.deepEqual(g.outputs.map(entry => entry.name), ['y'])
})

test('source: explicit D() chain is two DFFs in series', () => {
  const g = lowerSrc(exampleById('explicit-dff').source)
  const x = inputSignal(g, 'x')
  const dffs = nodesOfKind(g, 'dff')
  assert.equal(dffs.length, 2)
  const first = dffs.find(node => node.inputs[0].signal === x)
  assert.ok(first)
  const second = dffs.find(node => node !== first && node.inputs[0].signal === first.outputs[0])
  assert.ok(second)
  const mul = nodesOfKind(g, 'mul')[0]
  assert.equal(mul.inputs.some(ref => ref.signal === second.outputs[0]), true)
})

test('source: simple expression division lowers to inv + mul and d^2 to a square block', () => {
  const g = lowerSrc(exampleById('simple-expression').source)
  const blocks = nodesOfKind(g, 'block')
  assert.equal(blocks.length, 2)
  assert.equal(blocks.filter(node => node.labelLines.join(' ') === 'square').length, 1)
  assert.equal(blocks.filter(node => node.labelLines.join(' ') === 'inv').length, 1)
  assert.equal(nodesOfKind(g, 'mul').length, 1)
  assert.equal(nodesOfKind(g, 'add').length, 2)
  const inv = blocks.find(node => node.labelLines.join(' ') === 'inv')
  assert.deepEqual(inv.inputs, [{ signal: inputSignal(g, 'c') }])
})

// ---------------------------------------------------------------------------
// Source-level tests: language forms
// ---------------------------------------------------------------------------

test('source: forward references (value, alias, register, delay)', () => {
  // Value forward reference.
  let g = lowerSrc(S([
    'y = z * 2',
    'z = x + 1',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.meta.nodeCount, 3)
  const mul = nodesOfKind(g, 'mul')[0]
  const add = nodesOfKind(g, 'add')[0]
  assert.deepEqual(mul.inputs, [{ signal: add.outputs[0] }, { const: '2' }])

  // Alias forward reference: a = x used before its definition; CSE canonicalises to x.
  g = lowerSrc(S([
    'y = a * 2',
    'a = x',
    'z = x * 2',
    '@inputs x',
    '@outputs y, z',
  ]))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'mul').length, 1)
  assert.equal(outputSignal(g, 'y'), outputSignal(g, 'z'))

  // Register forward reference.
  g = lowerSrc(S([
    'y = q * 2',
    'q <= x',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  const dff = nodesOfKind(g, 'dff')[0]
  assert.equal(nodesOfKind(g, 'mul')[0].inputs[0].signal, dff.outputs[0])
  assert.equal(g.outputs[0].signal, nodesOfKind(g, 'mul')[0].outputs[0])

  // Delay on a definition that appears later in the source.
  g = lowerSrc(S([
    'y = a[n-1] + x',
    'a = x * 2',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  const m = nodesOfKind(g, 'mul')[0]
  const d = nodesOfKind(g, 'dff')[0]
  assert.equal(d.inputs[0].signal, m.outputs[0])
  const sum = nodesOfKind(g, 'add')[0]
  assert.deepEqual(sum.inputs.map(ref => ref.signal), [d.outputs[0], inputSignal(g, 'x')])
})

test('source: alias forms (a = b, a = b[n], unary +) and alias delays', () => {
  // Alias chain to an input; output is the input signal.
  let g = lowerSrc(S([
    'a = b',
    'b = x',
    'y = a',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.meta.nodeCount, 1)
  assert.equal(outputSignal(g, 'y'), inputSignal(g, 'x'))

  // y = x[n] is an alias; y = +x is an alias; y = +x[n-1] is a delay, not an alias.
  g = lowerSrc(S([
    'a = x[n]',
    'b = +x',
    'c = +x[n-1]',
    '@inputs x',
    '@outputs a, b, c',
  ]))
  assertGraphInvariants(g)
  assert.equal(outputSignal(g, 'a'), inputSignal(g, 'x'))
  assert.equal(outputSignal(g, 'b'), inputSignal(g, 'x'))
  const dff = nodesOfKind(g, 'dff')[0]
  assert.equal(outputSignal(g, 'c'), dff.outputs[0])
  assert.deepEqual(dff.inputs, [{ signal: inputSignal(g, 'x') }])

  // Delays through an alias share the chain of the base signal (one DFF).
  g = lowerSrc(S([
    'a = x',
    'y = a[n-1] + x[n-1]',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'dff').length, 1)
  const add = nodesOfKind(g, 'add')[0]
  assert.equal(add.inputs[0].signal, add.inputs[1].signal)

  // Alias to a register: the alias is the Q signal.
  g = lowerSrc(S([
    'a = q',
    'q <= x',
    '@inputs x',
    '@outputs a',
  ]))
  assertGraphInvariants(g)
  const reg = nodesOfKind(g, 'dff')[0]
  assert.equal(outputSignal(g, 'a'), reg.outputs[0])
})

test('source: LHS [n] reminder and RHS [n] delays', () => {
  // y[n] = ... behaves exactly like y = ...
  const withReminder = lowerSrc(S([
    'y[n] = x + a * y[n-1]',
    '@inputs x, a',
    '@outputs y',
  ]))
  assertGraphInvariants(withReminder)
  assert.equal(withReminder.meta.nodeCount, 5)
  assert.equal(withReminder.meta.dffCount, 1)
  assert.equal(outputSignal(withReminder, 'y'), nodesOfKind(withReminder, 'add')[0].outputs[0])

  // `[n - 1]` with spaces, and x[n] as a plain reference.
  const g = lowerSrc(S([
    'y = x[n - 1] + x[n]',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'dff').length, 1)
  const add = nodesOfKind(g, 'add')[0]
  assert.deepEqual(add.inputs.map(ref => ref.signal), [nodesOfKind(g, 'dff')[0].outputs[0], inputSignal(g, 'x')])
})

test('source: D is not reserved; D()/delay()/dff()/reg() are DFF calls; D as a variable is fine', () => {
  // Variable named D used arithmetically creates no DFF.
  let g = lowerSrc(S([
    'D = x + 1',
    'y = D * 2',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'dff').length, 0)
  assert.equal(g.meta.nodeCount, 3)

  // A variable D and a call D(x) can coexist; the call still makes a DFF.
  g = lowerSrc(S([
    'D = x + 1',
    'y = D(x)',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'dff').length, 1)
  // D's unused add is dead code; the DFF's D is the input x.
  assert.equal(nodesOfKind(g, 'add').length, 0)
  assert.deepEqual(nodesOfKind(g, 'dff')[0].inputs, [{ signal: inputSignal(g, 'x') }])
  assert.equal(g.diagnostics.some(item => item.code === 'dead-code'), true)

  // All four primitive names create registers; a chain of three.
  g = lowerSrc(S([
    'a = delay(x)',
    'b = dff(a)',
    'c = reg(b)',
    'y = c * 2',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'dff').length, 3)
  // The output y = c * 2 is a multiplier; c is the third DFF's Q.
  const mul = nodesOfKind(g, 'mul')[0]
  const third = ownerOf(g, mul.inputs[0].signal)
  assert.equal(third.kind, 'dff')
  const second = ownerOf(g, third.inputs[0].signal)
  assert.equal(second.kind, 'dff')
  const first = ownerOf(g, second.inputs[0].signal)
  assert.equal(first.kind, 'dff')
  assert.deepEqual(first.inputs, [{ signal: inputSignal(g, 'x') }])
})


test('source: comments, blank lines and unicode identifiers are handled by the pipeline', () => {
  const g = lowerSrc(S([
    '# comment before',
    'α = f0 + root1  # trailing comment',
    '',
    'y = α * 2',
    '@inputs f0, root1',
    '@outputs y, α',
    '@label α = "α_0"',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.inputs.length, 2)
  assert.deepEqual(g.inputs.map(entry => entry.label), ['f_{0}', 'root_{1}'])
  assert.deepEqual(g.outputs.map(entry => entry.name), ['y', 'α'])
  assert.equal(g.outputs.find(entry => entry.name === 'α').label, 'α_0')
  assert.equal(g.outputs.find(entry => entry.name === 'y').label, 'y')
})

test('source: @title becomes Graph.title and does not affect nodes', () => {
  const g = lowerSrc(S([
    '@title "Root solver datapath"',
    'y = x + 1',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.title, 'Root solver datapath')
  const g2 = lowerSrc(S(['y = x', '@inputs x', '@outputs y']))
  assert.equal(g2.title, '')
})

test('source: @outputs reorders and claims outputs; default inference matches the contract', () => {
  // @outputs reorder + claim.
  let g = lowerSrc(S([
    'b = x + 2',
    'a = x + 1',
    '@inputs x',
    '@outputs b, a',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.outputs.map(entry => entry.name), ['b', 'a'])
  assert.equal(g.meta.nodeCount, 3)

  // Default inference: y is referenced by z's RHS, so only z is an output.
  g = lowerSrc(S([
    'z = y + 1',
    'y = x * 2',
    '@inputs x',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.outputs.map(entry => entry.name), ['z'])

  // A variable referenced only by a dead statement is not an output; the dead
  // definitions (a and b) are removed with dead-code warnings.
  g = lowerSrc(S([
    'a = x + 0',
    'b = a * 2',
    'c = x + 1',
    '@inputs x',
    '@outputs c',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.meta.nodeCount, 2)
  assert.deepEqual(g.diagnostics.map(item => item.code).sort(), ['dead-code', 'dead-code'])

  // Default outputs with a tuple and an internal reference.
  g = lowerSrc(S([
    '(u, v) = f(x)',
    'w = u + 1',
    '@inputs x',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.outputs.map(entry => entry.name), ['v', 'w'])
})

// ---------------------------------------------------------------------------
// Source-level tests: constants, dead code, inputs, labels, errors
// ---------------------------------------------------------------------------

test('source: constants — local pins, const sources, raw literal text, no folding', () => {
  let g = lowerSrc(S([
    'y = 2 * a + 1',
    '@inputs a',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  const mul = nodesOfKind(g, 'mul')[0]
  assert.deepEqual(mul.inputs, [{ const: '2' }, { signal: inputSignal(g, 'a') }])
  const add = nodesOfKind(g, 'add')[0]
  assert.deepEqual(add.inputs, [{ signal: mul.outputs[0] }, { const: '1' }])
  assert.deepEqual(g.inputs.map(entry => entry.name), ['a'])
  assert.equal(g.meta.constCount, 0)

  // 2 * 3 is a multiply with two pins, not a const source and not folded to 6.
  g = lowerSrc(S(['y = 2 * 3', '@outputs y']))
  assertGraphInvariants(g)
  const m = nodesOfKind(g, 'mul')[0]
  assert.deepEqual(m.inputs, [{ const: '2' }, { const: '3' }])
  assert.equal(g.inputs.length, 0)
  assert.equal(g.meta.constCount, 0)
  assert.equal(outputSignal(g, 'y'), m.outputs[0])

  // Bare / signed / float / exponent literal RHS -> const source node with raw text.
  g = lowerSrc(S([
    'a = 2',
    'b = -2',
    'c = +2',
    'd = 2.50',
    'e = 1e-3',
    '@outputs a, b, c, d, e',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.outputs.map(entry => ownerOf(g, entry.signal).label), ['2', '-2', '2', '2.50', '1e-3'])
  assert.equal(g.inputs.length, 0)
  assert.equal(g.meta.constCount, 5)

  // 2 + 3 is structural (add with two pins), not folded.
  g = lowerSrc(S(['y = 2 + 3', '@outputs y']))
  assertGraphInvariants(g)
  assert.deepEqual(nodesOfKind(g, 'add')[0].inputs, [{ const: '2' }, { const: '3' }])
  assert.equal(g.meta.constCount, 0)

  // Defined constant becomes a const source wired into the expression.
  g = lowerSrc(S([
    'k = 2',
    'y = k + x',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  const k = nodesOfKind(g, 'const')[0]
  assert.equal(k.label, '2')
  const sum = ownerOf(g, outputSignal(g, 'y'))
  assert.deepEqual(sum.inputs, [{ signal: k.outputs[0] }, { signal: inputSignal(g, 'x') }])
  assert.equal(g.meta.constCount, 1)

  // x + -2 -> const pin '-2', no neg node.
  g = lowerSrc(S(['y = x + -2', '@inputs x', '@outputs y']))
  assertGraphInvariants(g)
  assert.deepEqual(ownerOf(g, outputSignal(g, 'y')).inputs, [{ signal: inputSignal(g, 'x') }, { const: '-2' }])
  assert.equal(nodesOfKind(g, 'add').length, 1)

  // 1 / 2 -> inv block with a const pin, no const source.
  g = lowerSrc(S(['y = 1 / 2', '@outputs y']))
  assertGraphInvariants(g)
  assert.deepEqual(ownerOf(g, outputSignal(g, 'y')).inputs, [{ const: '2' }])
  assert.equal(g.meta.constCount, 0)

  // q <= 2 -> const source into D; D(2) -> const pin on the DFF.
  g = lowerSrc(S(['q <= 2', '@outputs q']))
  assertGraphInvariants(g)
  const dff = nodesOfKind(g, 'dff')[0]
  assert.equal(ownerOf(g, dff.inputs[0].signal).kind, 'const')
  assert.equal(g.meta.constCount, 1)

  g = lowerSrc(S(['y = D(2)', '@outputs y']))
  assertGraphInvariants(g)
  assert.deepEqual(nodesOfKind(g, 'dff')[0].inputs, [{ const: '2' }])
  assert.equal(g.meta.constCount, 0)
  assert.equal(g.meta.nodeCount, 1)
})

test('source: dead code is pruned with dead-code warnings; unused inputs are only warned when listed', () => {
  let g = lowerSrc(S([
    'unused = a + b',
    'y = x * 2',
    '@inputs x, a, b',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.meta.nodeCount, 2)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'])
  assert.deepEqual(g.diagnostics.map(item => item.code), ['dead-code', 'unused-input', 'unused-input'])
  assert.equal(g.diagnostics[0].line, 1)
  const unusedMessages = g.diagnostics.filter(item => item.code === 'unused-input').map(item => item.message)
  assert.equal(unusedMessages.some(message => message.includes("'a'")), true)
  assert.equal(unusedMessages.some(message => message.includes("'b'")), true)
  // a and b are not inputs in the graph (their nodes were pruned).
  assert.equal(g.nodes.some(node => node.kind === 'input' && node.label === 'a'), false)

  // Without @inputs, dead free variables are silently dropped (no unused-input warning).
  g = lowerSrc(S([
    'z = p * q',
    'y = x + 1',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'])
  assert.deepEqual(g.diagnostics.map(item => item.code), ['dead-code'])

  // Dead tuple statement: one dead-code warning naming both targets.
  g = lowerSrc(S([
    '(u, v) = f(x)',
    'y = x',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.meta.nodeCount, 1)
  const dead = g.diagnostics.filter(item => item.code === 'dead-code')
  assert.equal(dead.length, 1)
  assert.match(dead[0].message, /u/)
  assert.match(dead[0].message, /v/)

  // Dead delay chain is pruned entirely.
  g = lowerSrc(S([
    'y = x',
    'z = x[n-2]',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.meta.dffCount, 0)
  assert.equal(g.meta.nodeCount, 1)
  assert.deepEqual(g.diagnostics.map(item => item.code), ['dead-code'])

  // A multi-output block stays live when one of its outputs is selected;
  // the unused sibling target is not dead code.
  g = lowerSrc(S([
    '(u, v) = f(x)',
    '@inputs x',
    '@outputs u',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.meta.nodeCount, 2)
  assert.equal(g.diagnostics.filter(item => item.code === 'dead-code').length, 0)
})

test('source: input inference order, @inputs validation, unused-input and missing-input', () => {
  // Order of first use in the source.
  let g = lowerSrc(S([
    'y = c + a * b',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['c', 'a', 'b'])

  // First use in a dead statement still fixes the order of a live input.
  g = lowerSrc(S([
    'dead = p * q',
    'y = x + 1',
    'z = x * 2',
    '@outputs y, z',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'])

  // @inputs order is authoritative.
  g = lowerSrc(S([
    'y = a + b',
    '@inputs b, a',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['b', 'a'])
  assert.deepEqual(nodesOfKind(g, 'input').map(node => node.id), g.inputs.map(entry => ownerOf(g, entry.signal).id))

  // Missing live free input -> error at first use.
  const err = lowerErr(S([
    'y = b + a',
    '@inputs b',
    '@outputs y',
  ]), 'lower/missing-input', { line: 1 })
  assert.match(err.message, /'a'/)

  // Listed but dead / defined / unknown -> unused-input warnings, omitted.
  g = lowerSrc(S([
    'dead = p * q',
    'y = x + a * q',
    '@inputs q, x, a, y, ghost',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  // q is used by the live y = x + a*q, so it is a live input; y (defined) and
  // ghost (unknown) are omitted with warnings.
  const unused = g.diagnostics.filter(item => item.code === 'unused-input').map(item => /'([^']+)'/.exec(item.message)[1])
  assert.deepEqual(unused, ['y', 'ghost'])
  assert.deepEqual(g.inputs.map(entry => entry.name), ['q', 'x', 'a'])

  // A free variable used only in dead code and NOT listed: no missing-input error.
  g = lowerSrc(S([
    'dead = p + q',
    'y = x',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'])
  assert.equal(g.diagnostics.some(item => item.code === 'unused-input'), false)
  assert.equal(g.diagnostics.some(item => item.code === 'missing-input'), false)

  // A free variable used only in dead code but listed -> unused-input warning.
  g = lowerSrc(S([
    'dead = p + q',
    'y = x',
    '@inputs x, p, q',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.diagnostics.filter(item => item.code === 'unused-input').length, 2)

  // Delayed-only free variable is an input.
  g = lowerSrc(S([
    'y = x[n-2]',
    '@inputs x',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['x'])
  assert.equal(g.meta.dffCount, 2)
})

test('source: label resolution and warnings', () => {
  // Auto labels and overrides (including newline and markup preserved verbatim).
  let g = lowerSrc(S([
    'y = f0 + root1',
    '@inputs f0, root1',
    '@outputs y',
    '@label f0 = "F_0"',
    '@label y = "r_1 + s^{2}\\nline 2"',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.inputs.find(entry => entry.name === 'f0').label, 'F_0')
  assert.equal(g.inputs.find(entry => entry.name === 'root1').label, 'root_{1}')
  assert.equal(g.outputs[0].label, 'r_1 + s^{2}\nline 2')
  assert.equal(plainLabel(g.outputs[0].label), 'r1 + s2 line 2')
  assert.equal(ownerOf(g, inputSignal(g, 'f0')).label, 'F_0')

  // Unknown label -> unused-label; internal label -> label-on-internal; both ignored.
  g = lowerSrc(S([
    'y = i * 2',
    'i = x + 1',
    '@inputs x',
    '@outputs y',
    '@label i = "internal"',
    '@label ghost = "G"',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.outputs[0].label, 'y')
  const codes = g.diagnostics.map(item => item.code).sort()
  assert.deepEqual(codes, ['label-on-internal', 'unused-label'])
  assert.equal(g.diagnostics.find(item => item.code === 'label-on-internal').message.includes("'i'"), true)
  assert.equal(g.diagnostics.find(item => item.code === 'unused-label').message.includes('ghost'), true)

  // Label on a dead / non-output variable has no effect and warns.
  g = lowerSrc(S([
    'y = x',
    'dead = x * 2',
    '@inputs x',
    '@outputs y',
    '@label dead = "D"',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.diagnostics.map(item => item.code), ['dead-code', 'label-on-internal'])

  // Label on an output that is an alias applies to the output.
  g = lowerSrc(S([
    'y = x',
    '@inputs x',
    '@outputs y',
    '@label y = "Y_out"',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.outputs[0].label, 'Y_out')
  assert.equal(g.inputs[0].label, 'x')

  // Label on an input that is only used in dead code is not a port -> warning.
  g = lowerSrc(S([
    'dead = p * 2',
    'y = x',
    '@inputs x',
    '@outputs y',
    '@label p = "P"',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.diagnostics.some(item => item.code === 'label-on-internal'), true)
  assert.equal(g.inputs.some(entry => entry.name === 'p'), false)

  // Output auto label: trailing digits separated from letters.
  g = lowerSrc(S([
    'root_2 = x',
    '@inputs x',
    '@outputs root_2',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.outputs[0].label, 'root 2')
})

test('source: lower/* errors and their codes/positions', () => {
  // LHS / register / tuple rules (parser passes these through).
  lowerErr(S(['y[n-1] = x', '@outputs y']), 'lower/lhs-index', { line: 1, column: 1 })
  lowerErr(S(['(u[n], v) = f(t)', '@outputs u']), 'lower/lhs-index', { line: 1, column: 2 })
  lowerErr(S(['(u[n-1], v) = f(t)', '@outputs u']), 'lower/lhs-index', { line: 1, column: 2 })
  lowerErr(S(['(a, b) <= f(x)', '@outputs a']), 'lower/register-tuple', { line: 1, column: 1 })
  lowerErr(S(['q[n] <= x', '@outputs q']), 'lower/register-indexed', { line: 1, column: 1 })
  lowerErr(S(['q[n-1] <= x', '@outputs q']), 'lower/register-indexed', { line: 1, column: 1 })
  lowerErr(S(['(a, b) = x', '@outputs a']), 'lower/tuple-requires-call', { line: 1, column: 1 })
  lowerErr(S(['(a, b) = f(x) + 1', '@outputs a']), 'lower/tuple-requires-call')
  lowerErr(S(['(a, b) = -f(x)', '@outputs a']), 'lower/tuple-requires-call')
  lowerErr(S(['(a, b) = sqrt(x)', '@outputs a']), 'lower/tuple-targets-count')
  lowerErr(S(['(a, b) = invsq(x)', '@outputs a']), 'lower/tuple-targets-count')
  lowerErr(S(['(a, b) = inv_square(x)', '@outputs a']), 'lower/tuple-targets-count')
  lowerErr(S(['(a, b) = D(x)', '@outputs a']), 'lower/tuple-targets-count')

  // Built-in call arities.
  lowerErr(S(['y = sqrt()', '@outputs y']), 'lower/unsupported-call')
  lowerErr(S(['y = sqrt(a, b)', '@outputs y']), 'lower/unsupported-call')
  lowerErr(S(['y = square()', '@outputs y']), 'lower/unsupported-call')
  lowerErr(S(['y = inv()', '@outputs y']), 'lower/unsupported-call')
  lowerErr(S(['y = inv_square(a, b)', '@outputs y']), 'lower/unsupported-call')
  lowerErr(S(['y = D()', '@outputs y']), 'lower/unsupported-call')
  lowerErr(S(['y = D(a, b)', '@outputs y']), 'lower/unsupported-call')
  lowerErr(S(['y = delay(a, b)', '@outputs y']), 'lower/unsupported-call')
  lowerErr(S(['y = dff()', '@outputs y']), 'lower/unsupported-call')
  lowerErr(S(['y = reg(a, b)', '@outputs y']), 'lower/unsupported-call')

  // Duplicate definitions.
  lowerErr(S(['y = x', 'y = z', '@outputs y']), 'lower/duplicate-definition', { line: 2, column: 1 })
  lowerErr(S(['(a, a) = f(x)', '@outputs a']), 'lower/duplicate-definition', { line: 1, column: 5 })
  lowerErr(S(['q <= x', 'y = q', 'q = x', '@outputs y']), 'lower/duplicate-definition', { line: 3, column: 1 })

  // Alias and combinational cycles.
  lowerErr(S(['a = b', 'b = a', '@outputs a']), 'lower/alias-cycle')
  lowerErr(S(['a = a', '@outputs a']), 'lower/alias-cycle')
  lowerErr(S(['y = y + x', '@outputs y']), 'lower/combinational-loop', { line: 1 })
  lowerErr(S(['a = b + 1', 'b = a * 2', '@outputs a']), 'lower/combinational-loop', { line: 1 })

  // Output / input errors.
  lowerErr(S(['y = x', '@outputs z']), 'lower/unknown-output')
  lowerErr(S(['y = x', '@inputs x', '@outputs y, x']), 'lower/unknown-output')
  lowerErr(S(['q1 <= q2', 'q2 <= q1']), 'lower/no-outputs')
  lowerErr(S(['y = x + a', '@inputs x', '@outputs y']), 'lower/missing-input', { line: 1 })
  lowerErr('', 'lower/empty')
  lowerErr('# only a comment\n\n', 'lower/empty')

  // Delay cap and node budget.
  lowerErr(S(['y = x[n-17]', '@outputs y']), 'lower/too-large')
  lowerErr(S(['y = x[n-1000000000]', '@outputs y']), 'lower/too-large')

  // The maximum allowed chain works (16 DFFs).
  const g = lowerSrc(S(['y = x[n-16]', '@outputs y']))
  assertGraphInvariants(g)
  assert.equal(g.meta.dffCount, 16)
  assert.equal(g.meta.nodeCount, 17)
})

test('source: size guards for statement count and node budget', () => {
  // 3001 one-line statements -> too-large.
  const stmts = []
  for (let i = 0; i < 3001; i += 1) stmts.push(`a${i} = x`)
  lowerErr(S([...stmts, '@inputs x', '@outputs a0']), 'lower/too-large', { message: /statements/ })

  // 2001 small definitions: 2001 input nodes + 2001 add nodes > 4000.
  const wide = []
  for (let i = 0; i < 2001; i += 1) wide.push(`y${i} = x${i} + 1`)
  lowerErr(S([...wide, '@outputs y0']), 'lower/too-large', { message: /nodes/ })

  // 250 chains of x_i[n-16] need 250 + 4000 nodes -> too-large during expansion.
  const terms = []
  for (let i = 0; i < 250; i += 1) terms.push(`x${i}[n-16]`)
  lowerErr(S([`y = ${terms.join(' + ')}`, '@outputs y']), 'lower/too-large', { message: /nodes/ })
})

test('source: errors from the parser are not swallowed by lowering', () => {
  // A syntax error must surface as parse/*, not be converted to lower/*.
  expectError(() => lowerSrc('y = a +\n'), 'parse/unexpected-eof')
  expectError(() => lowerSrc('y = x[n+1]\n@outputs y\n'), 'parse/invalid-index')
})

// ---------------------------------------------------------------------------
// Source-level tests: v0.2 syntax through parseSource
// ---------------------------------------------------------------------------

test('source v0.2: DFF(...) named options, <= ... with, @clock and @style through the parser', () => {
  const g = lowerSrc(S([
    '@style reference',
    '@clock clk2',
    'q = DFF(acc + x, en = en, rst = rst_n, width = 8)',
    'r = dff(x, clk = c3)',
    'p <= x + a*p with en = en, reset = rn, width = 4',
    'y = x[n-1]',
    '@inputs acc, x, a',
    '@outputs q, r, p, y',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.style, 'reference')
  assert.equal(g.clock, 'clk2')
  assert.deepEqual(g.inputs.map(entry => entry.name), ['acc', 'x', 'a'])
  assert.equal(g.diagnostics.length, 0, 'en/rst_n/rn/c3 are labels, not undefined inputs')

  const q = ownerOf(g, outputSignal(g, 'q'))
  assert.equal(q.kind, 'dff')
  assert.equal(q.en, 'en')
  assert.equal(q.rst, 'rst_n')
  assert.equal(q.width, 8)
  assert.equal(q.clock, 'clk2', 'DFF() inherits @clock')
  const qAdd = ownerOf(g, q.inputs[0].signal)
  assert.equal(qAdd.kind, 'add', 'D is acc + x')
  assert.equal(qAdd.inputs.some(ref => ref.signal === inputSignal(g, 'acc')), true)

  const r = ownerOf(g, outputSignal(g, 'r'))
  assert.equal(r.clock, 'c3', 'per-call clk= overrides @clock')
  assert.equal(r.width, 1)
  assert.equal('en' in r, false)
  assert.equal('rst' in r, false)

  const p = ownerOf(g, outputSignal(g, 'p'))
  assert.equal(p.outputs[0], outputSignal(g, 'p'), 'output p attaches to Q')
  assert.equal(p.en, 'en')
  assert.equal(p.rst, 'rn', 'reset aliases rst')
  assert.equal(p.width, 4)
  assert.equal(p.clock, 'clk2')

  const y = ownerOf(g, outputSignal(g, 'y'))
  assert.equal(y.kind, 'dff')
  assert.equal(y.clock, 'clk2', '[n-k] chain inherits @clock')
  assert.equal(y.width, 1)
  assert.equal('en' in y, false)
  assert.equal('rst' in y, false)
  assert.equal(g.meta.dffCount, 4)
})

test('source v0.2: @style clean/reference and @clock defaults through the parser', () => {
  const reference = lowerSrc(S(['@style reference', 'y = x + a', '@inputs x, a', '@outputs y']))
  assertGraphInvariants(reference)
  assert.equal(reference.style, 'reference')
  assert.equal(reference.clock, 'clk')
  const clean = lowerSrc(S(['@style clean', 'y = x + a', '@inputs x, a', '@outputs y']))
  assertGraphInvariants(clean)
  assert.equal(clean.style, 'clean')
  const plain = lowerSrc(S(['y = x + a', '@inputs x, a', '@outputs y']))
  assert.equal(plain.style, 'clean')
  assert.equal(plain.clock, 'clk')
  // Invalid @style value is a parser error, not a lowering option error.
  expectError(() => lowerSrc(S(['@style fancy', 'y = x', '@inputs x', '@outputs y'])), 'parse/bad-directive', { line: 1 })
})

test('source v0.2: @ports hints through the parser (auto, tuple targets, duplicates, conflicts)', () => {
  const g = lowerSrc(S([
    '@ports y = left, right',
    '@ports t = auto',
    't = x * a',
    'y = t + b',
    '@inputs x, a, b',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  const mul = nodesOfKind(g, 'mul')[0]
  const add = nodesOfKind(g, 'add')[0]
  assert.deepEqual(mul.inputSides, ['top', 'top'], '@ports t = auto normalizes to top and pads')
  assert.deepEqual(add.inputSides, ['left', 'right'])
  assert.equal(g.nodes.filter(node => node.inputSides !== undefined).length, 2)

  // Internal live node hint: attached to that node only.
  const internal = lowerSrc(S([
    't = x * a',
    'y = t + b',
    '@inputs x, a, b',
    '@ports t = left, right',
    '@outputs y',
  ]))
  assertGraphInvariants(internal)
  assert.deepEqual(nodesOfKind(internal, 'mul')[0].inputSides, ['left', 'right'])
  assert.equal('inputSides' in nodesOfKind(internal, 'add')[0], false)

  // Duplicate entries for one target: identical normalized lists merge; conflicts
  // are rejected at the second @ports target position.
  const dup = lowerSrc(S([
    '@ports m = left',
    '@ports m = left, top',
    'm = x * a',
    '@inputs x, a',
    '@outputs m',
  ]))
  assertGraphInvariants(dup)
  assert.deepEqual(nodesOfKind(dup, 'mul')[0].inputSides, ['left', 'top'])
  const conflict = lowerErr(S([
    '@ports m = left',
    '@ports m = right',
    'm = x * a',
    '@inputs x, a',
    '@outputs m',
  ]), 'lower/bad-ports', { line: 2, column: 8 })
  assert.match(conflict.message, /conflict/i)

  // Tuple target addresses the multi-output block.
  const tuple = lowerSrc(S([
    '(u, v) = matrix_mult(t, w)',
    't = x',
    'w = a',
    '@inputs x, a',
    '@ports v = left',
    '@outputs u, v',
  ]))
  assertGraphInvariants(tuple)
  assert.deepEqual(nodesOfKind(tuple, 'block')[0].inputSides, ['left', 'top'])

  // More sides than inputs: error at the @ports target position.
  lowerErr(S([
    'y = x * a',
    '@inputs x, a',
    '@ports y = left, top, right',
    '@outputs y',
  ]), 'lower/bad-ports', { line: 3, column: 8 })
})

test('source v0.2: lower/bad-ports targets through the parser', () => {
  // Alias target (even of a multiply).
  let e = lowerErr(S(['al = m', 'm = x * a', '@inputs x, a', '@ports al = left', '@outputs al']), 'lower/bad-ports', { line: 4, column: 8 })
  assert.match(e.message, /alias/i)
  // Free input target.
  e = lowerErr(S(['y = x * a', '@inputs x, a', '@ports x = left', '@outputs y']), 'lower/bad-ports', { line: 3, column: 8 })
  assert.match(e.message, /input/i)
  // Unknown name.
  e = lowerErr(S(['y = x * a', '@inputs x, a', '@ports ghost = left', '@outputs y']), 'lower/bad-ports', { line: 3, column: 8 })
  assert.match(e.message, /not a defined variable/i)
  // Register DFF and explicit D() DFF.
  e = lowerErr(S(['q <= x', '@inputs x', '@ports q = left', '@outputs q']), 'lower/bad-ports', { line: 3, column: 8 })
  assert.match(e.message, /DFF/i)
  lowerErr(S(['q = D(x)', '@inputs x', '@ports q = left', '@outputs q']), 'lower/bad-ports', { line: 3, column: 8 })
  // Constant source.
  e = lowerErr(S(['k = 2', 'y = k + x', '@inputs x', '@ports k = left', '@outputs y']), 'lower/bad-ports', { line: 4, column: 8 })
  assert.match(e.message, /constant/i)
  // Zero-input block cannot be hinted.
  lowerErr(S(['y = f()', '@ports y = left', '@outputs y']), 'lower/bad-ports', { line: 2, column: 8 })
  // An unknown side token is a parser error (not lower/bad-ports).
  expectError(() => lowerSrc(S(['y = x * a', '@inputs x, a', '@ports y = bottom', '@outputs y'])), 'parse/bad-directive', { line: 3 })
})

test('source v0.2: lower/bad-option through the parser (DFF calls, with-options, non-DFF named args)', () => {
  // Unknown / duplicate options; positions are the option name tokens.
  let e = lowerErr(S(['q = DFF(x, enable = e)', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1, column: 12 })
  assert.match(e.message, /enable/)
  lowerErr(S(['q = DFF(x, en = a, en = b)', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1, column: 20 })
  lowerErr(S(['q = DFF(x, rst = a, reset = b)', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1 })
  lowerErr(S(['q = DFF(x, clk = a, clock = b)', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1 })
  lowerErr(S(['q = DFF(x, width = 8, width = 4)', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1 })

  // width: integer-valued numeric literals 1..256 accepted; everything else rejected.
  assert.equal(nodesOfKind(lowerSrc(S(['q = DFF(x, width = 8.0)', '@inputs x', '@outputs q'])), 'dff')[0].width, 8)
  assert.equal(nodesOfKind(lowerSrc(S(['q = DFF(x, width = 1e1)', '@inputs x', '@outputs q'])), 'dff')[0].width, 10)
  assert.equal(nodesOfKind(lowerSrc(S(['q = DFF(x, width = 256)', '@inputs x', '@outputs q'])), 'dff')[0].width, 256)
  for (const bad of ['0', '257', '8.5', '-1', '2 + 2', 'w']) {
    lowerErr(S([`q = DFF(x, width = ${bad})`, '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1 })
  }

  // en/rst/reset/clk/clock values must be bare identifiers.
  lowerErr(S(['q = DFF(x, en = a + b)', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1, column: 12 })
  lowerErr(S(['q = DFF(x, rst = e[n-1])', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1 })
  lowerErr(S(['q = DFF(x, clk = f(x))', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1 })
  lowerErr(S(['q = DFF(x, en = 1)', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1 })

  // `with` options on <= are validated the same way.
  lowerErr(S(['q <= x with enable = e', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1, column: 13 })
  lowerErr(S(['q <= x with rst = a, reset = b', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1, column: 22 })
  lowerErr(S(['q <= x with width = 0', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1, column: 13 })
  lowerErr(S(['q <= x with en = a + b', '@inputs x', '@outputs q']), 'lower/bad-option', { line: 1, column: 13 })

  // Named arguments on non-DFF calls.
  lowerErr(S(['y = sqrt(x, en = e)', '@inputs x', '@outputs y']), 'lower/bad-option', { line: 1, column: 5 })
  lowerErr(S(['y = f(x, k = 1)', '@inputs x', '@outputs y']), 'lower/bad-option')
  lowerErr(S(['(u, v) = f(x, k = 1)', '@inputs x', '@outputs u']), 'lower/bad-option', { line: 1, column: 10 })

  // Positional arity keeps lower/unsupported-call (even with named args).
  lowerErr(S(['q = D(en = e)', '@outputs q']), 'lower/unsupported-call')
  lowerErr(S(['q = D(x, y, en = e)', '@inputs x, y', '@outputs q']), 'lower/unsupported-call')
  lowerErr(S(['q = DFF(x, y)', '@inputs x, y', '@outputs q']), 'lower/unsupported-call')

  // `with` on `=` stays a parser error, not a lowering option error.
  expectError(() => lowerSrc(S(['y = x with en = e', '@inputs x', '@outputs y'])), 'parse/unexpected-token', { line: 1 })
})

test('source v0.2: control pin labels do not become inputs or references', () => {
  const g = lowerSrc(S([
    'q = DFF(acc + x, en = en, rst = rst_n, width = 8)',
    '@inputs acc, x',
    '@outputs q',
  ]))
  assertGraphInvariants(g)
  assert.deepEqual(g.inputs.map(entry => entry.name), ['acc', 'x'])
  assert.equal(g.diagnostics.length, 0)
  const dff = nodesOfKind(g, 'dff')[0]
  assert.equal(dff.en, 'en')
  assert.equal(dff.rst, 'rst_n')
  // NO_DUMMY
  assert.equal(g.nodes.some(node => node.kind === 'input' && (node.label === 'en' || node.label === 'rst_n')), false)
})

test('source v0.2: @clock applies to [n-k] chains and plain registers while per-DFF overrides win', () => {
  const g = lowerSrc(S([
    '@clock sys',
    'y = x[n-1]',
    'd = DFF(x)',
    'q <= x with clk = qclk',
    '@inputs x',
    '@outputs y, d, q',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.clock, 'sys')
  const chain = ownerOf(g, outputSignal(g, 'y'))
  assert.equal(chain.kind, 'dff')
  assert.equal(chain.clock, 'sys')
  assert.equal(chain.width, 1)
  const d = ownerOf(g, outputSignal(g, 'd'))
  assert.equal(d.clock, 'sys')
  assert.equal(d.width, 1)
  const q = ownerOf(g, outputSignal(g, 'q'))
  assert.equal(q.clock, 'qclk', 'with clk= overrides @clock')
  assert.equal(q.width, 1)
  assert.equal(g.meta.dffCount, 3)
})

test('source v0.2: @ports on a dead mul/add/block target is accepted with no effect; directives may follow statements', () => {
  const g = lowerSrc(S([
    'dead = x * a',
    'y = x',
    '@inputs x, a',
    '@ports dead = left',
    '@outputs y',
  ]))
  assertGraphInvariants(g)
  assert.equal(g.nodes.some(node => node.inputSides !== undefined), false)
  assert.equal(g.meta.nodeCount, 1)
  assert.deepEqual(g.diagnostics.map(item => item.code), ['dead-code', 'unused-input'])

  // Directives after statements are collected before lowering (order irrelevant).
  const after = lowerSrc(S([
    't = x * a',
    'y = t + b',
    '@ports t = left, right',
    '@inputs x, a, b',
    '@outputs y',
    '@style reference',
    '@clock sys',
  ]))
  assertGraphInvariants(after)
  assert.equal(after.style, 'reference')
  assert.equal(after.clock, 'sys')
  assert.deepEqual(nodesOfKind(after, 'mul')[0].inputSides, ['left', 'right'])
  assert.equal('inputSides' in nodesOfKind(after, 'add')[0], false)
})

test('source v0.2: DFF is not reserved as a variable name; DFF(...) is still the DFF primitive', () => {
  let g = lowerSrc(S(['DFF = x + 1', 'y = DFF * 2', '@inputs x', '@outputs y']))
  assertGraphInvariants(g)
  assert.equal(nodesOfKind(g, 'dff').length, 0)
  assert.equal(g.meta.nodeCount, 3)

  g = lowerSrc(S(['DFF = x + 1', 'y = DFF(DFF)', '@inputs x', '@outputs y']))
  assertGraphInvariants(g)
  const dff = nodesOfKind(g, 'dff')[0]
  const add = nodesOfKind(g, 'add')[0]
  assert.deepEqual(dff.inputs, [{ signal: add.outputs[0] }], 'positional DFF variable becomes the D input')
  assert.equal(dff.clock, 'clk')
  assert.equal(dff.width, 1)
  assert.equal(g.meta.nodeCount, 3)
  assert.equal(g.diagnostics.length, 0)
})

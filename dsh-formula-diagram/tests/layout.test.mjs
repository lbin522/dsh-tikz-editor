/**
 * Formula Diagram — layout + SVG renderer tests (task-3).
 *
 * Two layers of coverage:
 *   1. Hand-built Graph fixtures in the DESIGN.md §2.2 shape (reference
 *      root-solver graph, IIR feedback, dual feedback, multi-DFF sequential
 *      loop, register swap, self-loop, constants, injection labels, stress
 *      chain/fan-out). These do not depend on parse.mjs/lower.mjs, so the
 *      layout contract is tested in isolation.
 *   2. The real examples (lib/examples.mjs) through lib/core.mjs when it is
 *      importable (skipped otherwise).
 *
 * The invariant checker is independent of layout internals: it only reads the
 * emitted Layout and the input Graph and re-derives the expected signals,
 * edges, ports, feedback reachability and fan-out geometry.
 *
 * Contract additions exercised here (documented in layout.mjs):
 *   node.layer, layout.layers, layout.dummies, constants[].{fontSize,labelKind,
 *   width,height}; node.ports are absolute page coordinates; nodes use x,y =
 *   centre and w,h = full extents; output row ids are `__out_<k>`.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  layoutGraph,
  LAYOUT_STYLES,
  LAYOUT_GEOMETRY,
  dffControlGeometry,
} from '../lib/layout.mjs'
import { renderSvg } from '../lib/render-svg.mjs'
import { FONT_HAND, controlLabelMarkup, escapeXml, measureLabel, plainLabel } from '../lib/text.mjs'
import { HAND_FONT_CSS } from '../lib/hand-font.mjs'
import { EXAMPLES } from '../lib/examples.mjs'

const TOL = 0.011
const PAGE_MARGIN_MIN = 12

/** Number formatting identical to render-svg.mjs's `n()` (for SVG assertions). */
function fmt(value) {
  const num = Number.isFinite(value) ? Math.round(value * 100) / 100 : 0
  return Object.is(num, -0) ? '0' : String(num)
}

/** Style profile a Graph or Layout asks for ('clean' fallback). */
function styleProfile(graphOrLayout) {
  return LAYOUT_STYLES[graphOrLayout?.style === 'reference' ? 'reference' : 'clean']
}

/** Return a shallow copy of a Graph with the requested style. */
function withStyle(graph, style) {
  return { ...graph, style }
}

/** Normalised v0.2 DFF control fields of a Graph node. */
function dffControls(gn) {
  const en = typeof gn?.en === 'string' && gn.en !== '' ? gn.en : null
  const rst = typeof gn?.rst === 'string' && gn.rst !== '' ? gn.rst : null
  const clock = typeof gn?.clock === 'string' && gn.clock !== '' ? gn.clock : 'clk'
  const width = Number.isFinite(gn?.width) ? Math.min(256, Math.max(1, Math.trunc(gn.width))) : 1
  return { en, rst, clock, width, extended: en !== null || rst !== null || width > 1 || clock !== 'clk' }
}

// ---------------------------------------------------------------------------
// Graph fixtures (DESIGN.md §2.2 shape)
// ---------------------------------------------------------------------------

/** Reference root-solver graph, mirroring the user's reference topology. */
function makeReferenceGraph() {
  return {
    title: 'Root solver datapath',
    nodes: [
      { id: 'n1', kind: 'input', label: 'f_1', labelKind: 'math', inputs: [], outputs: ['s1'] },
      { id: 'n2', kind: 'input', label: 'f_0', labelKind: 'math', inputs: [], outputs: ['s2'] },
      { id: 'n3', kind: 'input', label: 'f_2', labelKind: 'math', inputs: [], outputs: ['s3'] },
      { id: 'n4', kind: 'block', labelLines: ['inv', 'square'], blockStyle: 'composite', inputs: [{ signal: 's1' }], outputs: ['s4'] },
      { id: 'n5', kind: 'mul', symbol: '×', inputs: [{ signal: 's2' }, { signal: 's3' }], outputs: ['s5'] },
      { id: 'n6', kind: 'mul', symbol: '×', inputs: [{ signal: 's4' }, { signal: 's5' }], outputs: ['s6'] },
      { id: 'n7', kind: 'block', labelLines: ['inv'], blockStyle: 'plain', inputs: [{ signal: 's3' }], outputs: ['s7'] },
      { id: 'n8', kind: 'mul', symbol: '×', inputs: [{ signal: 's1' }, { signal: 's7' }], outputs: ['s8'] },
      { id: 'n9', kind: 'mul', symbol: '×', inputs: [{ signal: 's2' }, { signal: 's7' }], outputs: ['s9'] },
      { id: 'n10', kind: 'block', labelLines: ['matrix mult'], blockStyle: 'plain', inputs: [{ signal: 's6' }], outputs: ['s10_0', 's10_1', 's10_2'] },
      { id: 'n11', kind: 'mul', symbol: '×', inputs: [{ signal: 's8' }, { signal: 's10_0' }], outputs: ['s11'] },
      { id: 'n12', kind: 'mul', symbol: '×', inputs: [{ signal: 's11' }, { signal: 's10_1' }], outputs: ['s12'] },
      { id: 'n13', kind: 'block', labelLines: ['square', 'root'], blockStyle: 'plain', inputs: [{ signal: 's9' }], outputs: ['s13'] },
    ],
    inputs: [
      { name: 'f1', label: 'f_1', labelKind: 'math', signal: 's1' },
      { name: 'f0', label: 'f_0', labelKind: 'math', signal: 's2' },
      { name: 'f2', label: 'f_2', labelKind: 'math', signal: 's3' },
    ],
    outputs: [
      { name: 'root1', label: 'root 1', labelKind: 'text', signal: 's11' },
      { name: 'root2', label: 'root 2', labelKind: 'text', signal: 's12' },
      { name: 'Tr', label: 'Tr', labelKind: 'text', signal: 's10_2' },
      { name: 'root2nd', label: '2^{nd} order\nroot', labelKind: 'text', signal: 's13' },
    ],
    diagnostics: [],
    meta: { nodeCount: 13, dffCount: 0, inputCount: 3, outputCount: 4 },
  }
}

/** First-order IIR: y = x + a*y[n-1] → DFF Q → × → + → DFF D. */
function makeIirGraph() {
  return {
    title: 'First-order IIR',
    nodes: [
      { id: 'n1', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s1'] },
      { id: 'n2', kind: 'input', label: 'a', labelKind: 'math', inputs: [], outputs: ['s2'] },
      { id: 'n3', kind: 'dff', inputs: [{ signal: 's5' }], outputs: ['s3'] },
      { id: 'n4', kind: 'mul', symbol: '×', inputs: [{ signal: 's2' }, { signal: 's3' }], outputs: ['s4'] },
      { id: 'n5', kind: 'add', symbol: '+', inputs: [{ signal: 's1' }, { signal: 's4' }], outputs: ['s5'] },
    ],
    inputs: [
      { name: 'x', label: 'x', labelKind: 'math', signal: 's1' },
      { name: 'a', label: 'a', labelKind: 'math', signal: 's2' },
    ],
    outputs: [{ name: 'y', label: 'y[n]', labelKind: 'text', signal: 's5' }],
    diagnostics: [],
    meta: { nodeCount: 5, dffCount: 1, inputCount: 2, outputCount: 1 },
  }
}

/** Two independent IIR loops: two DFFs share a layer and both own feedback. */
function makeDualFeedbackGraph() {
  return {
    title: 'Dual IIR',
    nodes: [
      { id: 'n1', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s1'] },
      { id: 'n2', kind: 'input', label: 'a', labelKind: 'math', inputs: [], outputs: ['s2'] },
      { id: 'n3', kind: 'input', label: 'b', labelKind: 'math', inputs: [], outputs: ['s3'] },
      { id: 'n4', kind: 'mul', symbol: '×', inputs: [{ signal: 's2' }, { signal: 's6' }], outputs: ['s4'] },
      { id: 'n5', kind: 'add', symbol: '+', inputs: [{ signal: 's1' }, { signal: 's4' }], outputs: ['s5'] },
      { id: 'n6', kind: 'dff', inputs: [{ signal: 's5' }], outputs: ['s6'] },
      { id: 'n7', kind: 'mul', symbol: '×', inputs: [{ signal: 's3' }, { signal: 's9' }], outputs: ['s7'] },
      { id: 'n8', kind: 'add', symbol: '+', inputs: [{ signal: 's1' }, { signal: 's7' }], outputs: ['s8'] },
      { id: 'n9', kind: 'dff', inputs: [{ signal: 's8' }], outputs: ['s9'] },
    ],
    inputs: [
      { name: 'x', label: 'x', labelKind: 'math', signal: 's1' },
      { name: 'a', label: 'a', labelKind: 'math', signal: 's2' },
      { name: 'b', label: 'b', labelKind: 'math', signal: 's3' },
    ],
    outputs: [
      { name: 'y', label: 'y[n]', labelKind: 'text', signal: 's5' },
      { name: 'z', label: 'z[n]', labelKind: 'text', signal: 's8' },
    ],
    diagnostics: [],
    meta: { nodeCount: 9, dffCount: 2, inputCount: 3, outputCount: 2 },
  }
}

/**
 * Multi-DFF sequential loop:
 *   y = x + a*y[n-1] + b*z[n-1]   (D of y-DSF is s10)
 *   z = y[n-1]*c                  (D of z-DSF is s11)
 * Reciprocal [n-1] taps through two DFFs. Neither Q edge closes a cycle inside
 * the no-Q graph on its own; the greedy feedback-arc set must route the Q edge
 * that closes the forward cycle (here y-Q → mul for z) so the forward graph
 * stays acyclic and no wire is dropped.
 */
function makeCoupledFeedbackGraph() {
  return {
    title: 'Coupled feedback',
    nodes: [
      { id: 'n1', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s1'] },
      { id: 'n2', kind: 'input', label: 'a', labelKind: 'math', inputs: [], outputs: ['s2'] },
      { id: 'n3', kind: 'input', label: 'b', labelKind: 'math', inputs: [], outputs: ['s3'] },
      { id: 'n4', kind: 'input', label: 'c', labelKind: 'math', inputs: [], outputs: ['s4'] },
      { id: 'n5', kind: 'mul', symbol: '×', inputs: [{ signal: 's2' }, { signal: 's5' }], outputs: ['s6'] },
      { id: 'n6', kind: 'add', symbol: '+', inputs: [{ signal: 's1' }, { signal: 's6' }], outputs: ['s7'] },
      { id: 'n7', kind: 'dff', inputs: [{ signal: 's10' }], outputs: ['s5'] },
      { id: 'n8', kind: 'mul', symbol: '×', inputs: [{ signal: 's3' }, { signal: 's8' }], outputs: ['s9'] },
      { id: 'n9', kind: 'add', symbol: '+', inputs: [{ signal: 's7' }, { signal: 's9' }], outputs: ['s10'] },
      { id: 'n10', kind: 'dff', inputs: [{ signal: 's11' }], outputs: ['s8'] },
      { id: 'n11', kind: 'mul', symbol: '×', inputs: [{ signal: 's5' }, { signal: 's4' }], outputs: ['s11'] },
    ],
    inputs: [
      { name: 'x', label: 'x', labelKind: 'math', signal: 's1' },
      { name: 'a', label: 'a', labelKind: 'math', signal: 's2' },
      { name: 'b', label: 'b', labelKind: 'math', signal: 's3' },
      { name: 'c', label: 'c', labelKind: 'math', signal: 's4' },
    ],
    outputs: [
      { name: 'y', label: 'y[n]', labelKind: 'text', signal: 's10' },
      { name: 'z', label: 'z[n]', labelKind: 'text', signal: 's11' },
    ],
    diagnostics: [],
    meta: { nodeCount: 11, dffCount: 2, inputCount: 4, outputCount: 2 },
  }
}

/** Register swap: q1 <= q2; q2 <= q1 (a sequential 2-cycle through two DFFs). */
function makeSwapGraph() {
  return {
    title: 'Register swap',
    nodes: [
      { id: 'n1', kind: 'dff', inputs: [{ signal: 's2' }], outputs: ['s1'] },
      { id: 'n2', kind: 'dff', inputs: [{ signal: 's1' }], outputs: ['s2'] },
    ],
    inputs: [],
    outputs: [
      { name: 'q1', label: 'q1', labelKind: 'text', signal: 's1' },
      { name: 'q2', label: 'q2', labelKind: 'text', signal: 's2' },
    ],
    diagnostics: [],
    meta: { nodeCount: 2, dffCount: 2, inputCount: 0, outputCount: 2 },
  }
}

/** q <= q: the DFF's D is its own Q (self-loop; buffer/feedback through the channel). */
function makeSelfLoopGraph() {
  return {
    title: 'Self loop',
    nodes: [
      { id: 'n1', kind: 'dff', inputs: [{ signal: 's1' }], outputs: ['s1'] },
    ],
    inputs: [],
    outputs: [{ name: 'q', label: 'q', labelKind: 'text', signal: 's1' }],
    diagnostics: [],
    meta: { nodeCount: 1, dffCount: 1, inputCount: 0, outputCount: 1 },
  }
}

/** Const source node (k = 2) plus local const pins (2*... and +3). */
function makeConstantsGraph() {
  return {
    title: 'Constants',
    nodes: [
      { id: 'n1', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s1'] },
      { id: 'n2', kind: 'const', label: '2', inputs: [], outputs: ['s2'] },
      { id: 'n3', kind: 'mul', symbol: '×', inputs: [{ signal: 's2' }, { signal: 's1' }], outputs: ['s3'] },
      { id: 'n4', kind: 'add', symbol: '+', inputs: [{ signal: 's3' }, { const: '3' }], outputs: ['s4'] },
    ],
    inputs: [{ name: 'x', label: 'x', labelKind: 'math', signal: 's1' }],
    outputs: [{ name: 'y', label: 'y', labelKind: 'text', signal: 's4' }],
    diagnostics: [],
    meta: { nodeCount: 4, dffCount: 0, inputCount: 1, outputCount: 1 },
  }
}

/** DFF whose D is a left-side constant pin (D(2)). */
function makeDffConstGraph() {
  return {
    title: 'DFF const pin',
    nodes: [
      { id: 'n1', kind: 'input', label: 'a', labelKind: 'math', inputs: [], outputs: ['s1'] },
      { id: 'n2', kind: 'dff', inputs: [{ const: '0' }], outputs: ['s2'] },
      { id: 'n3', kind: 'mul', symbol: '×', inputs: [{ signal: 's2' }, { signal: 's1' }], outputs: ['s3'] },
    ],
    inputs: [{ name: 'a', label: 'a', labelKind: 'math', signal: 's1' }],
    outputs: [{ name: 'y', label: 'y', labelKind: 'text', signal: 's3' }],
    diagnostics: [],
    meta: { nodeCount: 3, dffCount: 1, inputCount: 1, outputCount: 1 },
  }
}

/** Block fed only by three constant pins (top ports with constant stubs). */
function makeBlockConstGraph() {
  return {
    title: 'Const-fed block',
    nodes: [
      { id: 'n1', kind: 'block', labelLines: ['sum3'], blockStyle: 'plain', inputs: [{ const: '1' }, { const: '2' }, { const: '3' }], outputs: ['s1'] },
    ],
    inputs: [],
    outputs: [{ name: 'y', label: 'y', labelKind: 'text', signal: 's1' }],
    diagnostics: [],
    meta: { nodeCount: 1, dffCount: 0, inputCount: 0, outputCount: 1 },
  }
}

/** Graph whose Graph.inputs order differs from graph node order. */
function makeOrderGraph() {
  return {
    title: 'Order',
    nodes: [
      { id: 'n2', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s2'] },
      { id: 'n1', kind: 'input', label: 'h_{0}', labelKind: 'math', inputs: [], outputs: ['s1'] },
      { id: 'n3', kind: 'mul', symbol: '×', inputs: [{ signal: 's1' }, { signal: 's2' }], outputs: ['s3'] },
      { id: 'n4', kind: 'add', symbol: '+', inputs: [{ signal: 's3' }, { const: '1' }], outputs: ['s4'] },
      { id: 'n5', kind: 'mul', symbol: '×', inputs: [{ signal: 's4' }, { signal: 's2' }], outputs: ['s5'] },
    ],
    inputs: [
      { name: 'h0', label: 'h_{0}', labelKind: 'math', signal: 's1' },
      { name: 'x', label: 'x', labelKind: 'math', signal: 's2' },
    ],
    outputs: [
      { name: 'y2', label: 'y 2', labelKind: 'text', signal: 's5' },
      { name: 'y1', label: 'y 1', labelKind: 'text', signal: 's4' },
    ],
    diagnostics: [],
    meta: { nodeCount: 5, dffCount: 0, inputCount: 2, outputCount: 2 },
  }
}

/** Labels/title full of XML metacharacters and a script-looking payload. */
function makeInjectionGraph() {
  const badTitle = 'Evil <script>alert("x")</script> & "q"'
  const badInput = 'x<y&"z\''
  const badOutput = 'o_1<&>"\''
  return {
    title: badTitle,
    nodes: [
      { id: 'n1', kind: 'input', label: badInput, labelKind: 'math', inputs: [], outputs: ['s1'] },
      { id: 'n2', kind: 'block', labelLines: ['a<b', 'c&d>'], blockStyle: 'plain', inputs: [{ signal: 's1' }], outputs: ['s2'] },
      { id: 'n3', kind: 'mul', symbol: '×', inputs: [{ signal: 's2' }, { const: '2<3' }], outputs: ['s3'] },
      { id: 'n4', kind: 'add', symbol: '+', inputs: [{ signal: 's3' }, { signal: 's3' }], outputs: ['s4'] },
    ],
    inputs: [{ name: 'x', label: badInput, labelKind: 'math', signal: 's1' }],
    outputs: [{ name: 'o', label: badOutput, labelKind: 'text', signal: 's4' }],
    diagnostics: [],
    meta: { nodeCount: 4, dffCount: 0, inputCount: 1, outputCount: 1 },
  }
}

/** Deep chain: add/mul alternating, one node per layer. */
function makeChainGraph(depth) {
  const nodes = [
    { id: 'in_x', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['sx'] },
    { id: 'in_a', kind: 'input', label: 'a', labelKind: 'math', inputs: [], outputs: ['sa'] },
    { id: 'in_b', kind: 'input', label: 'b', labelKind: 'math', inputs: [], outputs: ['sb'] },
  ]
  let prev = 'sx'
  for (let i = 0; i < depth; i += 1) {
    const id = `st${i}`
    const out = `s_${i}`
    if (i % 2 === 0) {
      nodes.push({ id, kind: 'add', symbol: '+', inputs: [{ signal: prev }, { signal: 'sa' }], outputs: [out] })
    } else {
      nodes.push({ id, kind: 'mul', symbol: '×', inputs: [{ signal: prev }, { signal: 'sb' }], outputs: [out] })
    }
    prev = out
  }
  return {
    title: `Chain ${depth}`,
    nodes,
    inputs: [
      { name: 'x', label: 'x', labelKind: 'math', signal: 'sx' },
      { name: 'a', label: 'a', labelKind: 'math', signal: 'sa' },
      { name: 'b', label: 'b', labelKind: 'math', signal: 'sb' },
    ],
    outputs: [{ name: 'y', label: 'y', labelKind: 'text', signal: prev }],
    diagnostics: [],
    meta: { nodeCount: nodes.length, dffCount: 0, inputCount: 3, outputCount: 1 },
  }
}

/** One input fanning out to `branches` parallel multipliers, one output each. */
function makeFanoutGraph(branches) {
  const nodes = [{ id: 'in_x', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['sx'] }]
  const inputs = [{ name: 'x', label: 'x', labelKind: 'math', signal: 'sx' }]
  const outputs = []
  for (let i = 0; i < branches; i += 1) {
    nodes.push({ id: `k${i}`, kind: 'input', label: `k_{${i}}`, labelKind: 'math', inputs: [], outputs: [`sk${i}`] })
    inputs.push({ name: `k${i}`, label: `k_{${i}}`, labelKind: 'math', signal: `sk${i}` })
  }
  for (let i = 0; i < branches; i += 1) {
    nodes.push({ id: `m${i}`, kind: 'mul', symbol: '×', inputs: [{ signal: 'sx' }, { signal: `sk${i}` }], outputs: [`sm${i}`] })
  }
  for (let i = 0; i < branches; i += 1) {
    outputs.push({ name: `y${i}`, label: `y ${i}`, labelKind: 'text', signal: `sm${i}` })
  }
  return {
    title: `Fanout ${branches}`,
    nodes,
    inputs,
    outputs,
    diagnostics: [],
    meta: { nodeCount: nodes.length, dffCount: 0, inputCount: inputs.length, outputCount: branches },
  }
}

// ---------------------------------------------------------------------------
// v0.2 fixtures: DFF controls, reference style, custom input ports
// ---------------------------------------------------------------------------

/**
 * Enabled 8-bit IIR register with reset and a non-default clock:
 *   s = x + a*q;  q <= s with en=en, rst=rst_n, width=8;  y = q.
 * The Q feedback edge leaves the extended DFF and feeds the a*q multiplier.
 */
function makeDffControlsGraph() {
  return {
    title: 'Enabled 8-bit IIR',
    nodes: [
      { id: 'n1', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s_x'] },
      { id: 'n2', kind: 'input', label: 'a', labelKind: 'math', inputs: [], outputs: ['s_a'] },
      { id: 'n3', kind: 'mul', symbol: '×', inputs: [{ signal: 's_a' }, { signal: 's_q' }], outputs: ['s_p'] },
      { id: 'n4', kind: 'add', symbol: '+', inputs: [{ signal: 's_x' }, { signal: 's_p' }], outputs: ['s_d'] },
      {
        id: 'n5', kind: 'dff', inputs: [{ signal: 's_d' }], outputs: ['s_q'],
        clock: 'i_clk', width: 8, en: 'en', rst: 'rst_n',
      },
    ],
    inputs: [
      { name: 'x', label: 'x', labelKind: 'math', signal: 's_x' },
      { name: 'a', label: 'a', labelKind: 'math', signal: 's_a' },
    ],
    outputs: [{ name: 'y', label: 'y', labelKind: 'text', signal: 's_q' }],
    diagnostics: [],
    meta: { nodeCount: 5, dffCount: 1, inputCount: 2, outputCount: 1 },
  }
}

/**
 * Smallest graph that exercises a DFF control variant: x → DFF → q.
 * @param {{clock?: string, width?: number, en?: string, rst?: string, style?: string}} [opts]
 */
function makeDffVariantGraph(opts = {}) {
  const dff = { id: 'n2', kind: 'dff', inputs: [{ signal: 's_x' }], outputs: ['s_q'] }
  if (opts.clock !== undefined) dff.clock = opts.clock
  if (opts.width !== undefined) dff.width = opts.width
  if (opts.en !== undefined) dff.en = opts.en
  if (opts.rst !== undefined) dff.rst = opts.rst
  const graph = {
    title: 'DFF variant',
    nodes: [
      { id: 'n1', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s_x'] },
      dff,
    ],
    inputs: [{ name: 'x', label: 'x', labelKind: 'math', signal: 's_x' }],
    outputs: [{ name: 'q', label: 'q', labelKind: 'text', signal: 's_q' }],
    diagnostics: [],
    meta: { nodeCount: 2, dffCount: 1, inputCount: 1, outputCount: 1 },
  }
  if (opts.style !== undefined) graph.style = opts.style
  return graph
}

/** Clock name long enough that the extended DFF box must grow past 112 px. */
const LONG_CLOCK = 'systemclockfortheaccumulator'
function makeLongClockGraph() {
  return makeDffVariantGraph({ clock: LONG_CLOCK })
}

/**
 * @ports-style graph: mixed side inputs on interior circle/block nodes.
 *   p1 = x*a;  p2 = p1 + b   [left, right];  p3 = p2 * a [left, left];
 *   (u, v) = matrix_mult(p3, w) [left, top].
 */
function makePortsSidesGraph() {
  return {
    title: 'Custom input ports',
    nodes: [
      { id: 'n1', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s_x'] },
      { id: 'n2', kind: 'input', label: 'a', labelKind: 'math', inputs: [], outputs: ['s_a'] },
      { id: 'n3', kind: 'input', label: 'b', labelKind: 'math', inputs: [], outputs: ['s_b'] },
      { id: 'n4', kind: 'input', label: 'w', labelKind: 'math', inputs: [], outputs: ['s_w'] },
      { id: 'n5', kind: 'mul', symbol: '×', inputs: [{ signal: 's_x' }, { signal: 's_a' }], outputs: ['s_p1'] },
      {
        id: 'n6', kind: 'add', symbol: '+', inputs: [{ signal: 's_p1' }, { signal: 's_b' }],
        inputSides: ['left', 'right'], outputs: ['s_p2'],
      },
      {
        id: 'n7', kind: 'mul', symbol: '×', inputs: [{ signal: 's_p2' }, { signal: 's_a' }],
        inputSides: ['left', 'left'], outputs: ['s_p3'],
      },
      {
        id: 'n8', kind: 'block', labelLines: ['matrix mult'], blockStyle: 'plain',
        inputs: [{ signal: 's_p3' }, { signal: 's_w' }], inputSides: ['left', 'top'],
        outputs: ['s8_0', 's8_1'],
      },
    ],
    inputs: [
      { name: 'x', label: 'x', labelKind: 'math', signal: 's_x' },
      { name: 'a', label: 'a', labelKind: 'math', signal: 's_a' },
      { name: 'b', label: 'b', labelKind: 'math', signal: 's_b' },
      { name: 'w', label: 'w', labelKind: 'math', signal: 's_w' },
    ],
    outputs: [
      { name: 'u', label: 'u', labelKind: 'text', signal: 's8_0' },
      { name: 'v', label: 'v', labelKind: 'text', signal: 's8_1' },
    ],
    diagnostics: [],
    meta: { nodeCount: 8, dffCount: 0, inputCount: 4, outputCount: 2 },
  }
}

/**
 * Feedback Q edge that must enter a side port of its target:
 *   q <= x + a*q  with @ports y = top, side (add input 1 = feedback on `side`).
 * `y = x + a*y[n-1]` in the shipped language; outputs y[n].
 */
function makeFbSideGraph(side) {
  return {
    title: `Feedback to ${side} port`,
    nodes: [
      { id: 'n1', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s_x'] },
      { id: 'n2', kind: 'dff', inputs: [{ signal: 's_d' }], outputs: ['s_q'] },
      {
        id: 'n3', kind: 'add', symbol: '+', inputs: [{ signal: 's_x' }, { signal: 's_q' }],
        inputSides: ['top', side], outputs: ['s_d'],
      },
    ],
    inputs: [{ name: 'x', label: 'x', labelKind: 'math', signal: 's_x' }],
    outputs: [{ name: 'y', label: 'y[n]', labelKind: 'text', signal: 's_d' }],
    diagnostics: [],
    meta: { nodeCount: 3, dffCount: 1, inputCount: 1, outputCount: 1 },
  }
}

/** Feedback Q edge into a side port of a block target (e.g. an accumulator). */
function makeFbBlockSideGraph(side) {
  return {
    title: `Feedback to block ${side} port`,
    nodes: [
      { id: 'n1', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s_x'] },
      { id: 'n2', kind: 'dff', inputs: [{ signal: 's_d' }], outputs: ['s_q'] },
      {
        id: 'n3', kind: 'block', labelLines: ['acc'], blockStyle: 'plain',
        inputs: [{ signal: 's_x' }, { signal: 's_q' }], inputSides: ['top', side], outputs: ['s_d'],
      },
    ],
    inputs: [{ name: 'x', label: 'x', labelKind: 'math', signal: 's_x' }],
    outputs: [{ name: 'y', label: 'y[n]', labelKind: 'text', signal: 's_d' }],
    diagnostics: [],
    meta: { nodeCount: 3, dffCount: 1, inputCount: 1, outputCount: 1 },
  }
}

/**
 * Side constant pins: a block with a left const pin, a top wire and a right
 * const pin:  y = 1 (left) + x (top) + 3 (right).
 */
function makeSideConstGraph() {
  return {
    title: 'Side constants',
    nodes: [
      { id: 'n1', kind: 'input', label: 'x', labelKind: 'math', inputs: [], outputs: ['s_x'] },
      {
        id: 'n2', kind: 'block', labelLines: ['mix'], blockStyle: 'plain',
        inputs: [{ const: '1' }, { signal: 's_x' }, { const: '3' }],
        inputSides: ['left', 'top', 'right'], outputs: ['s_y'],
      },
    ],
    inputs: [{ name: 'x', label: 'x', labelKind: 'math', signal: 's_x' }],
    outputs: [{ name: 'y', label: 'y', labelKind: 'text', signal: 's_y' }],
    diagnostics: [],
    meta: { nodeCount: 2, dffCount: 0, inputCount: 1, outputCount: 1 },
  }
}

/** Deep copy of a Graph with v0.2 default DFF/style fields injected (clean). */
function withCleanV02Defaults(graph) {
  const copy = JSON.parse(JSON.stringify(graph))
  if (copy.style === undefined) copy.style = 'clean'
  for (const node of copy.nodes) {
    if (node.kind === 'dff') {
      if (node.clock === undefined) node.clock = 'clk'
      if (node.width === undefined) node.width = 1
    }
  }
  return copy
}

/** Remove the v0.2-only fields from a Layout for v0.1 comparison. */
function stripV02Layout(layout) {
  const copy = JSON.parse(JSON.stringify(layout))
  delete copy.style
  for (const node of copy.nodes) {
    if (node.kind !== 'dff') continue
    delete node.clock
    delete node.width
    delete node.en
    delete node.rst
  }
  return copy
}

// ---------------------------------------------------------------------------
// Independent geometry / graph helpers
// ---------------------------------------------------------------------------

function close(a, b, eps = TOL) {
  return Math.abs(a - b) <= eps
}

function closePoint(a, b, eps = TOL) {
  return close(a.x, b.x, eps) && close(a.y, b.y, eps)
}

/** Is p on the closed segment a-b (axis-aligned or general)? */
function pointOnSegment(p, a, b) {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
  if (Math.abs(cross) > 1e-6) return false
  const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)
  const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
  return dot >= -1e-6 && dot <= len2 + 1e-6
}

function pointOnWire(p, wire) {
  for (let i = 1; i < wire.points.length; i += 1) {
    if (pointOnSegment(p, wire.points[i - 1], wire.points[i])) return true
  }
  return false
}

/** Is p strictly inside segment a-b (not at either endpoint)? */
function strictInsideSegment(p, a, b) {
  if (!pointOnSegment(p, a, b)) return false
  return !closePoint(p, a) && !closePoint(p, b)
}

function wireHasVertex(p, wire) {
  return wire.points.some(q => closePoint(p, q))
}

/** Directions (as "dx,dy" keys) in which wire arms leave from point p. */
function armsAt(p, wire) {
  const dirs = new Set()
  for (let i = 1; i < wire.points.length; i += 1) {
    const a = wire.points[i - 1]
    const b = wire.points[i]
    if (!pointOnSegment(p, a, b)) continue
    const ux = Math.sign(Math.round((b.x - a.x) * 100))
    const uy = Math.sign(Math.round((b.y - a.y) * 100))
    if (ux === 0 && uy === 0) continue
    if (!closePoint(a, p)) dirs.add(`${-ux},${-uy}`)
    if (!closePoint(b, p)) dirs.add(`${ux},${uy}`)
  }
  return dirs
}

/** Length of the common collinear overlap of two wire polylines. */
function collinearOverlap(a, b) {
  let max = 0
  for (let i = 1; i < a.points.length; i += 1) {
    const a0 = a.points[i - 1]
    const a1 = a.points[i]
    const aHoriz = close(a0.y, a1.y)
    for (let j = 1; j < b.points.length; j += 1) {
      const b0 = b.points[j - 1]
      const b1 = b.points[j]
      const bHoriz = close(b0.y, b1.y)
      if (aHoriz !== bHoriz) continue
      if (aHoriz) {
        if (!close(a0.y, b0.y)) continue
        const lo = Math.max(Math.min(a0.x, a1.x), Math.min(b0.x, b1.x))
        const hi = Math.min(Math.max(a0.x, a1.x), Math.max(b0.x, b1.x))
        if (hi - lo > TOL) max = Math.max(max, hi - lo)
      } else {
        if (!close(a0.x, b0.x)) continue
        const lo = Math.max(Math.min(a0.y, a1.y), Math.min(b0.y, b1.y))
        const hi = Math.min(Math.max(a0.y, a1.y), Math.max(b0.y, b1.y))
        if (hi - lo > TOL) max = Math.max(max, hi - lo)
      }
    }
  }
  return max
}

/** Strictly inside a node's drawn shape (inset so boundary ports are fine). */
function strictlyInsideNode(node, px, py) {
  if (node.kind === 'mul' || node.kind === 'add') {
    return Math.hypot(px - node.x, py - node.y) < Math.min(node.w, node.h) / 2 - 1
  }
  const inset = 0.75
  return px > node.x - node.w / 2 + inset && px < node.x + node.w / 2 - inset
    && py > node.y - node.h / 2 + inset && py < node.y + node.h / 2 - inset
}

/** Does a label rectangle intersect a circle-operated node? */
function circleIntersectsRect(cx, cy, r, rect) {
  const nx = Math.max(rect.x0, Math.min(cx, rect.x1))
  const ny = Math.max(rect.y0, Math.min(cy, rect.y1))
  return Math.hypot(cx - nx, cy - ny) < r - 0.5
}

/** Signal producers and graph-node lookup, derived only from the Graph. */
function analyzeGraph(graph) {
  const producers = new Map()
  const graphNodes = new Map()
  for (const node of graph.nodes) {
    graphNodes.set(node.id, node)
    ;(node.outputs ?? []).forEach((signal, port) => {
      if (!producers.has(signal)) producers.set(signal, { node: node.id, port })
    })
  }
  return { producers, graphNodes }
}

/** Expected signal wires: one per Graph input ref that names a signal + one per output entry. */
function expectedEdges(graph, layout) {
  const { producers } = analyzeGraph(graph)
  const outputNodeIds = layout.nodes.filter(node => node.kind === 'output').map(node => node.id)
  const edges = []
  for (const node of graph.nodes) {
    ;(node.inputs ?? []).forEach((ref, port) => {
      if (ref !== null && typeof ref === 'object' && typeof ref.signal === 'string') {
        const producer = producers.get(ref.signal)
        if (producer !== undefined) {
          edges.push({ source: producer.node, sourcePort: producer.port, target: node.id, targetPort: port, signal: ref.signal })
        }
      }
    })
  }
  graph.outputs.forEach((entry, k) => {
    const producer = producers.get(entry.signal)
    if (producer !== undefined && outputNodeIds[k] !== undefined) {
      edges.push({ source: producer.node, sourcePort: producer.port, target: outputNodeIds[k], targetPort: 0, signal: entry.signal, outputIndex: k })
    }
  })
  return edges
}

/** Expected constant pins: one per `{const}` ref on a Graph node input. */
function expectedConstants(graph) {
  const pins = []
  for (const node of graph.nodes) {
    ;(node.inputs ?? []).forEach((ref, port) => {
      if (ref !== null && typeof ref === 'object' && ref.const !== undefined) {
        pins.push({ nodeId: node.id, port, text: String(ref.const) })
      }
    })
  }
  return pins
}

function wireKey(w) {
  return `${w.sourceNode}#${w.sourcePort}->${w.targetNode}#${w.targetPort}`
}

// ---------------------------------------------------------------------------
// Layout contract checker
// ---------------------------------------------------------------------------

/**
 * Assert every structural/routing invariant of the Layout contract.
 * @param {object} layout
 * @param {object} graph
 * @param {string} label - human-readable case name for failure messages.
 */
function checkLayoutContract(layout, graph, label) {
  const where = msg => `${label}: ${msg}`
  assert.ok(layout !== null && typeof layout === 'object', where('layout is an object'))
  assert.ok(Number.isFinite(layout.width) && layout.width > 0, where('width is a positive number'))
  assert.ok(Number.isFinite(layout.height) && layout.height > 0, where('height is a positive number'))
  assert.equal(typeof layout.title, 'string', where('title is a string'))
  assert.equal(layout.title, graph.title, where('title is copied'))
  for (const key of ['nodes', 'wires', 'junctions', 'constants', 'layers']) {
    assert.ok(Array.isArray(layout[key]), where(`${key} is an array`))
  }

  const nodes = new Map(layout.nodes.map(node => [node.id, node]))
  assert.equal(nodes.size, layout.nodes.length, where('node ids are unique'))
  const { producers } = analyzeGraph(graph)
  const isCircle = node => node.kind === 'mul' || node.kind === 'add'
  const profile = styleProfile(graph)
  const styleName = profile.name
  assert.equal(layout.style, styleName, where('layout.style mirrors graph.style'))
  // Missing inputSides / missing trailing entries default to 'top'; 'auto' is
  // normalised to 'top' (the Graph contract only emits top/left/right).
  const expectedSides = gn => {
    const count = Array.isArray(gn.inputs) ? gn.inputs.length : 0
    const raw = Array.isArray(gn.inputSides) ? gn.inputSides : []
    return Array.from({ length: count }, (_, i) => {
      const side = raw[i]
      return side === 'left' || side === 'right' ? side : 'top'
    })
  }

  // ---- 1. node set, kinds, labels ----------------------------------------
  for (const gn of graph.nodes) {
    const ln = nodes.get(gn.id)
    assert.ok(ln !== undefined, where(`layout node for graph node ${gn.id}`))
    assert.equal(ln.kind, gn.kind, where(`kind of ${gn.id}`))
    assert.ok(Number.isFinite(ln.x) && Number.isFinite(ln.y), where(`coordinates of ${gn.id}`))
    assert.ok(ln.w > 0 && ln.h > 0, where(`positive size of ${gn.id}`))
    assert.ok(Number.isInteger(ln.layer) && ln.layer >= 0, where(`layer of ${gn.id}`))
    if (gn.kind === 'input') {
      assert.equal(ln.shape, 'none', where(`${gn.id} input shape`))
      assert.equal(ln.labelKind, 'math', where(`${gn.id} input label role`))
      assert.equal(ln.label, gn.label, where(`${gn.id} input label`))
      assert.equal(ln.fontSize, profile.fonts.port, where(`${gn.id} input font size`))
    } else if (gn.kind === 'const') {
      assert.equal(ln.shape, 'none', where(`${gn.id} const-source shape`))
      assert.equal(ln.label, gn.label, where(`${gn.id} const-source label`))
      assert.equal(ln.fontSize, profile.fonts.const, where(`${gn.id} const-source font size`))
    } else if (gn.kind === 'mul') {
      assert.equal(ln.shape, 'circle', where(`${gn.id} mul shape`))
      assert.equal(ln.symbol, '×', where(`${gn.id} mul symbol`))
      assert.equal(ln.w, profile.circleDiameter, where(`${gn.id} mul circle diameter`))
      assert.equal(ln.h, profile.circleDiameter, where(`${gn.id} mul circle height`))
      assert.equal(ln.fontSize, profile.fonts.symbol, where(`${gn.id} mul symbol font size`))
    } else if (gn.kind === 'add') {
      assert.equal(ln.shape, 'circle', where(`${gn.id} add shape`))
      assert.equal(ln.symbol, gn.symbol, where(`${gn.id} add symbol`))
      assert.equal(ln.w, profile.circleDiameter, where(`${gn.id} add circle diameter`))
      assert.equal(ln.h, profile.circleDiameter, where(`${gn.id} add circle height`))
      assert.equal(ln.fontSize, profile.fonts.symbol, where(`${gn.id} add symbol font size`))
    } else if (gn.kind === 'block') {
      assert.equal(ln.shape, 'rect', where(`${gn.id} block shape`))
      assert.deepEqual(ln.labelLines, gn.labelLines, where(`${gn.id} block labelLines`))
      assert.equal(ln.blockStyle, gn.blockStyle ?? 'plain', where(`${gn.id} block style`))
      assert.ok(ln.w >= profile.blockMinWidth, where(`${gn.id} block width >= ${profile.blockMinWidth}`))
      const minH = ln.blockStyle === 'composite' ? profile.blockCompositeHeight : profile.blockMinHeight
      assert.ok(ln.h >= minH, where(`${gn.id} block height >= ${minH}`))
      assert.equal(ln.fontSize, profile.fonts.block, where(`${gn.id} block font size`))
    } else if (gn.kind === 'dff') {
      assert.equal(ln.shape, 'rect', where(`${gn.id} dff shape`))
      const ctl = dffControls(gn)
      assert.equal(ln.clock, ctl.clock, where(`${gn.id} clock label`))
      assert.equal(ln.width, ctl.width, where(`${gn.id} bus width`))
      if (ctl.en !== null) assert.equal(ln.en, ctl.en, where(`${gn.id} en label`))
      else assert.equal(ln.en, undefined, where(`${gn.id} has no en label`))
      if (ctl.rst !== null) assert.equal(ln.rst, ctl.rst, where(`${gn.id} rst label`))
      else assert.equal(ln.rst, undefined, where(`${gn.id} has no rst label`))
      assert.equal(ln.fontSize, profile.fonts.block, where(`${gn.id} dff font size`))
      if (ctl.extended) {
        assert.equal(ln.h, profile.dff.extendedHeight, where(`${gn.id} extended DFF height`))
        assert.ok(ln.w >= profile.dff.extendedWidth, where(`${gn.id} extended DFF width >= ${profile.dff.extendedWidth}`))
      } else {
        assert.equal(ln.w, profile.dff.baseWidth, where(`${gn.id} base DFF width`))
        assert.equal(ln.h, profile.dff.baseHeight, where(`${gn.id} base DFF height`))
      }
    }
  }
  assert.equal(layout.nodes.length, graph.nodes.length + graph.outputs.length, where('node count = graph nodes + output row'))

  // ---- 2. input row / output row order and labels -------------------------
  const inputNodes = layout.nodes.filter(node => node.kind === 'input')
  const outputNodes = layout.nodes.filter(node => node.kind === 'output')
  assert.equal(inputNodes.length, graph.inputs.length, where('one input node per Graph.inputs entry'))
  const expectedInputIds = graph.inputs.map(entry => producers.get(entry.signal)?.node)
  assert.deepEqual(inputNodes.map(node => node.id), expectedInputIds, where('input row keeps requested left-to-right order'))
  graph.inputs.forEach((entry, i) => {
    assert.equal(inputNodes[i].label, entry.label, where(`input label of ${entry.name}`))
    assert.equal(inputNodes[i].labelKind, 'math', where(`input label kind of ${entry.name}`))
  })
  assert.equal(outputNodes.length, graph.outputs.length, where('one output node per Graph.outputs entry'))
  graph.outputs.forEach((entry, k) => {
    assert.equal(outputNodes[k].label, entry.label, where(`output label of ${entry.name}`))
    assert.equal(outputNodes[k].labelKind, 'text', where(`output label kind of ${entry.name}`))
    assert.deepEqual(outputNodes[k].labelLines, entry.label.split('\n'), where(`output label lines of ${entry.name}`))
  })

  // ---- 3. ports: counts, sides, positions on the node borders -------------
  const portCounts = gn => {
    switch (gn.kind) {
      case 'input':
      case 'const':
        return { inputs: 0, outputs: 1 }
      case 'mul':
        return { inputs: gn.inputs.length, outputs: 1 }
      case 'add':
        return { inputs: gn.inputs.length, outputs: 1 }
      case 'block':
        return { inputs: gn.inputs.length, outputs: gn.outputs.length }
      case 'dff':
        return { inputs: 1, outputs: 1 }
      default:
        return null
    }
  }
  for (const gn of graph.nodes) {
    const ln = nodes.get(gn.id)
    const counts = portCounts(gn)
    assert.ok(Array.isArray(ln.ports?.inputs) && Array.isArray(ln.ports?.outputs), where(`${gn.id} has ports`))
    assert.equal(ln.ports.inputs.length, counts.inputs, where(`${gn.id} input port count`))
    assert.equal(ln.ports.outputs.length, counts.outputs, where(`${gn.id} output port count`))
    for (const port of [...ln.ports.inputs, ...ln.ports.outputs]) {
      assert.ok(Number.isFinite(port.x) && Number.isFinite(port.y), where(`${gn.id} finite port`))
      assert.ok(port.x >= -0.02 && port.x <= layout.width + 0.02 && port.y >= -0.02 && port.y <= layout.height + 0.02, where(`${gn.id} port inside page`))
      assert.ok(['top', 'bottom', 'left', 'right'].includes(port.side), where(`${gn.id} port side`))
    }
    if (gn.kind === 'input' || gn.kind === 'const') {
      const out = ln.ports.outputs[0]
      assert.equal(out.side, 'bottom', where(`${gn.id} output port side`))
      assert.ok(close(out.x, ln.x) && close(out.y, ln.y + ln.h / 2), where(`${gn.id} output port on bottom border`))
    } else if (gn.kind === 'mul' || gn.kind === 'add') {
      const r = ln.w / 2
      const out = ln.ports.outputs[0]
      assert.equal(out.side, 'bottom', where(`${gn.id} output port side`))
      assert.ok(close(out.x, ln.x) && close(out.y, ln.y + r), where(`${gn.id} output port on circle bottom`))
      const sides = expectedSides(gn)
      assert.equal(sides.length, ln.ports.inputs.length, where(`${gn.id} inputSides length matches inputs`))
      const groups = new Map()
      sides.forEach((side, i) => {
        if (!groups.has(side)) groups.set(side, [])
        groups.get(side).push(i)
      })
      for (const [side, idxs] of groups) assert.ok(idxs.length <= 2, where(`${gn.id} at most two inputs on circle side ${side}`))
      sides.forEach((side, i) => {
        const port = ln.ports.inputs[i]
        assert.equal(port.side, side, where(`${gn.id} input ${i} side`))
        assert.ok(close(Math.hypot(port.x - ln.x, port.y - ln.y), r, 0.05), where(`${gn.id} input ${i} on circle`))
        if (side === 'top') assert.ok(port.y < ln.y, where(`${gn.id} input ${i} in top half`))
        else if (side === 'left') assert.ok(port.x < ln.x, where(`${gn.id} input ${i} in left half`))
        else assert.ok(port.x > ln.x, where(`${gn.id} input ${i} in right half`))
      })
      // Exact v0.2 rim positions: top 1/2 = (0,−r)/(±0.6r,−0.8r); left/right
      // 1/2/3 = (∓r,0)/(∓0.8r,∓0.6r)/(∓0.8r,∓0.6r)+(∓r,0).
      for (const side of ['top', 'left', 'right']) {
        const idxs = groups.get(side) ?? []
        const k = idxs.length
        if (k === 0) continue
        const expectedLocal = j => {
          if (side === 'top') {
            if (k === 1) return [0, -r]
            return [j === 0 ? -0.6 * r : 0.6 * r, -0.8 * r]
          }
          const sign = side === 'left' ? -1 : 1
          if (k === 1) return [sign * r, 0]
          if (k === 2) return [sign * 0.8 * r, j === 0 ? -0.6 * r : 0.6 * r]
          return [sign * (j === 1 ? 1 : 0.8) * r, j === 0 ? -0.6 * r : j === 1 ? 0 : 0.6 * r]
        }
        idxs.forEach((inputIndex, j) => {
          const port = ln.ports.inputs[inputIndex]
          const [dx, dy] = expectedLocal(j)
          assert.ok(close(port.x, ln.x + dx, 0.06) && close(port.y, ln.y + dy, 0.06), where(`${gn.id} ${side} input ${j} exact rim position`))
        })
      }
      // Input order (left-to-right / top-to-bottom on their side) is kept.
      for (const side of ['top', 'left', 'right']) {
        const idxs = groups.get(side) ?? []
        for (let j = 1; j < idxs.length; j += 1) {
          const a = ln.ports.inputs[idxs[j - 1]]
          const b = ln.ports.inputs[idxs[j]]
          if (side === 'top') assert.ok(b.x > a.x, where(`${gn.id} top inputs keep input order`))
          else assert.ok(b.y > a.y, where(`${gn.id} ${side} inputs keep input order`))
        }
      }
    } else if (gn.kind === 'block') {
      const sides = expectedSides(gn)
      assert.equal(sides.length, ln.ports.inputs.length, where(`${gn.id} inputSides length matches inputs`))
      const groups = new Map()
      sides.forEach((side, i) => {
        if (!groups.has(side)) groups.set(side, [])
        groups.get(side).push(i)
      })
      for (const [side, idxs] of groups) {
        for (let j = 0; j < idxs.length; j += 1) {
          const port = ln.ports.inputs[idxs[j]]
          assert.equal(port.side, side, where(`${gn.id} input ${idxs[j]} side`))
          if (side === 'top') {
            assert.ok(close(port.y, ln.y - ln.h / 2), where(`${gn.id} input on top edge`))
            assert.ok(port.x >= ln.x - ln.w / 2 - 0.02 && port.x <= ln.x + ln.w / 2 + 0.02, where(`${gn.id} input port within block width`))
            if (j > 0) assert.ok(port.x > ln.ports.inputs[idxs[j - 1]].x, where(`${gn.id} top inputs spread left-to-right`))
          } else {
            assert.ok(close(port.x, ln.x + (side === 'left' ? -1 : 1) * ln.w / 2), where(`${gn.id} input on ${side} edge`))
            assert.ok(port.y >= ln.y - ln.h / 2 - 0.02 && port.y <= ln.y + ln.h / 2 + 0.02, where(`${gn.id} input port within block height`))
            if (j > 0) assert.ok(port.y > ln.ports.inputs[idxs[j - 1]].y, where(`${gn.id} ${side} inputs spread top-to-bottom`))
          }
        }
        // Single side port sits at the middle of its edge.
        if (idxs.length === 1) {
          const port = ln.ports.inputs[idxs[0]]
          if (side === 'top') assert.ok(close(port.x, ln.x), where(`${gn.id} single top input centred`))
          else assert.ok(close(port.y, ln.y), where(`${gn.id} single ${side} input centred`))
        }
      }
      const bottoms = ln.ports.outputs
      for (const port of bottoms) {
        assert.equal(port.side, 'bottom', where(`${gn.id} output side`))
        assert.ok(close(port.y, ln.y + ln.h / 2), where(`${gn.id} output port on bottom edge`))
        assert.ok(port.x >= ln.x - ln.w / 2 - 0.02 && port.x <= ln.x + ln.w / 2 + 0.02, where(`${gn.id} output port within block width`))
      }
      for (let i = 1; i < bottoms.length; i += 1) assert.ok(bottoms[i].x > bottoms[i - 1].x, where(`${gn.id} output ports spread left-to-right`))
    } else if (gn.kind === 'dff') {
      const d = ln.ports.inputs[0]
      const q = ln.ports.outputs[0]
      const ctl = dffControls(gn)
      const dg = profile.dff
      const portDy = ctl.extended ? dg.extendedPortDy : dg.basePortDy
      assert.equal(d.side, 'left', where(`${gn.id} D port side`))
      assert.equal(q.side, 'right', where(`${gn.id} Q port side`))
      assert.ok(close(d.x, ln.x - ln.w / 2) && close(d.y, ln.y + portDy), where(`${gn.id} D port at (left, y${portDy})`))
      assert.ok(close(q.x, ln.x + ln.w / 2) && close(q.y, ln.y + portDy), where(`${gn.id} Q port at (right, y${portDy})`))
      for (const [name, port] of [['D', d], ['Q', q]]) {
        assert.ok(port.y > ln.y - ln.h / 2 && port.y < ln.y, where(`${gn.id} ${name} port in upper half`))
      }
      // The shared DFF control geometry must agree with the layout ports.
      const geom = dffControlGeometry(ln, { style: styleName })
      assert.equal(geom.extended, ctl.extended, where(`${gn.id} dffControlGeometry extended flag`))
      assert.ok(closePoint(geom.dPort, d) && closePoint(geom.qPort, q), where(`${gn.id} dffControlGeometry D/Q ports match layout ports`))
      if (ctl.extended) {
        // The clock label stays clear of the triangle and inside the DFF box.
        const clockW = measureLabel(controlLabelMarkup(ctl.clock), 'text', geom.clock.fontSize, { font: profile.hand ? 'hand' : 'clean' }).width
        assert.ok(geom.clock.x - clockW / 2 >= geom.triangle.apex.x + dg.clockGap - 0.02, where(`${gn.id} clock label clear of the clock triangle`))
        assert.ok(geom.clock.x + clockW / 2 <= geom.right - dg.clockEdgePad + 0.02, where(`${gn.id} clock label inside the DFF box`))
        assert.ok(close(geom.clock.centerY, ln.y + ln.h * dg.clockYExtFrac), where(`${gn.id} extended clock label y`))
      } else {
        assert.ok(close(geom.clock.x, ln.x - ln.w / 2 + ln.w * 0.26), where(`${gn.id} base clock label at 0.26w`))
        assert.ok(close(geom.clock.centerY, ln.y + ln.h * dg.clockYBaseFrac), where(`${gn.id} base clock triangle y`))
      }
      // EN pin: short stub on the left lower edge, tag inside, name outside.
      if (ctl.en !== null) {
        const yEn = ln.y + ln.h * dg.enYFrac
        assert.equal(geom.en.tag.text, 'EN', where(`${gn.id} EN tag text`))
        assert.equal(geom.en.name.text, controlLabelMarkup(ctl.en), where(`${gn.id} EN name text`))
        assert.ok(closePoint(geom.en.stub[0], { x: geom.left, y: yEn }), where(`${gn.id} EN stub starts on the left edge`))
        assert.ok(closePoint(geom.en.stub[1], { x: geom.left - dg.enStub, y: yEn }), where(`${gn.id} EN stub is ${dg.enStub}px long`))
        assert.equal(geom.en.tag.anchor, 'start', where(`${gn.id} EN tag anchor`))
        assert.equal(geom.en.name.anchor, 'end', where(`${gn.id} EN name anchor`))
        assert.equal(geom.en.name.fontSize, profile.dffFonts.name, where(`${gn.id} EN name font size`))
        assert.ok(close(geom.en.tag.centerY, yEn) && close(geom.en.name.centerY, yEn), where(`${gn.id} EN labels centred on the stub`))
      } else {
        assert.equal(geom.en, null, where(`${gn.id} has no EN geometry`))
      }
      // RST pin: short stub at the bottom centre, tag inside, name below.
      if (ctl.rst !== null) {
        const tagCenter = geom.bottom - dg.rstTagFrac * profile.dffFonts.tag
        const nameCenter = geom.bottom + dg.rstNameDrop
        assert.equal(geom.rst.tag.text, 'RST', where(`${gn.id} RST tag text`))
        assert.equal(geom.rst.name.text, controlLabelMarkup(ctl.rst), where(`${gn.id} RST name text`))
        assert.ok(closePoint(geom.rst.stub[0], { x: ln.x, y: geom.bottom }), where(`${gn.id} RST stub starts at the bottom centre`))
        assert.ok(closePoint(geom.rst.stub[1], { x: ln.x, y: geom.bottom + dg.rstStub }), where(`${gn.id} RST stub is ${dg.rstStub}px long`))
        assert.ok(close(geom.rst.tag.centerY, tagCenter), where(`${gn.id} RST tag position`))
        assert.ok(close(geom.rst.name.centerY, nameCenter), where(`${gn.id} RST name position`))
        assert.equal(geom.rst.name.anchor, 'middle', where(`${gn.id} RST name anchor`))
        assert.equal(geom.rst.name.fontSize, profile.dffFonts.name, where(`${gn.id} RST name font size`))
      } else {
        assert.equal(geom.rst, null, where(`${gn.id} has no RST geometry`))
      }
      if (ctl.width > 1) {
        assert.equal(geom.widthLabel.text, `[${ctl.width - 1}:0]`, where(`${gn.id} width annotation text`))
        assert.equal(geom.widthLabel.fontSize, profile.dffFonts.width, where(`${gn.id} width annotation font size`))
        assert.ok(close(geom.widthLabel.centerY, ln.y - ln.h * dg.widthYFrac), where(`${gn.id} width annotation y`))
        assert.equal(geom.busSlashes.length, 2, where(`${gn.id} two bus slashes`))
        const [dSlash, qSlash] = geom.busSlashes
        assert.ok(close(dSlash.x1, geom.left - dg.slashOuter) && close(dSlash.x2, geom.left - dg.slashInner), where(`${gn.id} D bus slash x`))
        assert.ok(close(dSlash.y1, d.y + dg.slashDy) && close(dSlash.y2, d.y - dg.slashDy), where(`${gn.id} D bus slash y`))
        assert.ok(close(qSlash.x1, geom.right + dg.slashInner) && close(qSlash.x2, geom.right + dg.slashOuter), where(`${gn.id} Q bus slash x`))
        assert.ok(close(qSlash.y1, q.y + dg.slashDy) && close(qSlash.y2, q.y - dg.slashDy), where(`${gn.id} Q bus slash y`))
      } else {
        assert.equal(geom.widthLabel, null, where(`${gn.id} no width annotation`))
        assert.equal(geom.busSlashes.length, 0, where(`${gn.id} no bus slashes`))
      }
    }
  }
  for (const on of outputNodes) {
    assert.equal(on.shape, 'none', where(`${on.id} output shape`))
    assert.equal(on.ports.inputs.length, 1, where(`${on.id} one input port`))
    assert.equal(on.ports.outputs.length, 0, where(`${on.id} no output port`))
    const port = on.ports.inputs[0]
    assert.equal(port.side, 'top', where(`${on.id} input port side`))
    assert.ok(close(port.x, on.x) && close(port.y, on.y - on.h / 2), where(`${on.id} input port on top border`))
  }
  // Input row: layer 0, requested order, increasing x, same y.
  for (const node of inputNodes) assert.equal(node.layer, 0, where(`${node.id} input in layer 0`))
  for (let i = 1; i < inputNodes.length; i += 1) {
    assert.ok(inputNodes[i].x > inputNodes[i - 1].x, where('input row increasing x in requested order'))
    assert.ok(close(inputNodes[i].y, inputNodes[0].y), where('input row shares one baseline/band'))
  }
  // Output row: one bottom row, requested order, increasing x, same y.
  const lastLayer = layout.layers.length - 1
  for (const node of outputNodes) assert.equal(node.layer, lastLayer, where(`${node.id} output in the bottom row`))
  for (let k = 1; k < outputNodes.length; k += 1) {
    assert.ok(outputNodes[k].x > outputNodes[k - 1].x, where('output row increasing x in requested order'))
    assert.ok(close(outputNodes[k].y, outputNodes[0].y), where('output row shares one band'))
  }

  // ---- 4. layers bookkeeping ----------------------------------------------
  layout.layers.forEach((layer, i) => {
    assert.equal(layer.index, i, where('layer index'))
    assert.ok(Number.isFinite(layer.top) && Number.isFinite(layer.height), where(`layer ${i} geometry`))
    assert.ok(layer.items.length > 0, where(`layer ${i} is not empty`))
    if (i > 0) {
      const prevBottom = layout.layers[i - 1].top + layout.layers[i - 1].height
      assert.ok(layer.top >= prevBottom - 0.02, where(`layer ${i} starts below layer ${i - 1}`))
    }
  })
  const nodeLayer = new Map()
  const dummyItems = Array.isArray(layout.dummies) ? layout.dummies : []
  const dummyById = new Map(dummyItems.map(dummy => [dummy.id, dummy]))
  for (const layer of layout.layers) {
    for (const id of layer.items) {
      assert.ok(!nodeLayer.has(id), where(`layer item ${id} appears exactly once`))
      nodeLayer.set(id, layer.index)
    }
  }
  for (const node of layout.nodes) {
    assert.equal(nodeLayer.get(node.id), node.layer, where(`${node.id} listed in its layer`))
    const layer = layout.layers[node.layer]
    assert.ok(close(node.y, layer.top + layer.height / 2, 0.02), where(`${node.id} vertically centred in its layer band`))
    assert.ok(node.y - node.h / 2 >= layer.top - 0.02, where(`${node.id} fits in layer band (top)`))
    assert.ok(node.y + node.h / 2 <= layer.top + layer.height + 0.02, where(`${node.id} fits in layer band (bottom)`))
  }
  for (const dummy of dummyItems) {
    assert.equal(nodeLayer.get(dummy.id), dummy.layer, where(`dummy ${dummy.id} listed in its layer`))
    for (const key of ['x', 'y']) assert.ok(Number.isFinite(dummy[key]), where(`dummy ${dummy.id} finite ${key}`))
  }
  assert.equal(nodeLayer.size, layout.nodes.length + dummyItems.length, where('no stray layer items'))

  // ---- 5. wires: coverage, endpoints, orthogonality ------------------------
  const expected = expectedEdges(graph, layout)
  const wireByKey = new Map()
  for (const wire of layout.wires) {
    const key = wireKey(wire)
    assert.ok(!wireByKey.has(key), where(`one wire per signal edge (${key})`))
    wireByKey.set(key, wire)
  }
  assert.equal(layout.wires.length, expected.length, where('one wire per signal edge'))
  const wireIds = new Set()
  for (const wire of layout.wires) {
    assert.ok(typeof wire.id === 'string' && wire.id !== '', where('wire id'))
    assert.ok(!wireIds.has(wire.id), where(`wire id ${wire.id} unique`))
    wireIds.add(wire.id)
    assert.equal(wire.arrow, true, where(`${wire.id} has an arrowhead`))
    assert.equal(typeof wire.feedback, 'boolean', where(`${wire.id} feedback flag`))
    assert.equal(typeof wire.signal, 'string', where(`${wire.id} signal`))
    assert.ok(Array.isArray(wire.points) && wire.points.length >= 2, where(`${wire.id} has a polyline`))
    for (const p of wire.points) {
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), where(`${wire.id} finite point`))
      assert.ok(p.x >= -0.02 && p.x <= layout.width + 0.02 && p.y >= -0.02 && p.y <= layout.height + 0.02, where(`${wire.id} stays inside the page`))
    }
    for (let i = 1; i < wire.points.length; i += 1) {
      const a = wire.points[i - 1]
      const b = wire.points[i]
      const dx = Math.abs(a.x - b.x)
      const dy = Math.abs(a.y - b.y)
      assert.ok(dx <= TOL || dy <= TOL, where(`${wire.id} segment ${i} is orthogonal`))
      assert.ok(dx + dy > TOL, where(`${wire.id} segment ${i} has positive length`))
    }
  }
  for (const e of expected) {
    const key = `${e.source}#${e.sourcePort}->${e.target}#${e.targetPort}`
    const wire = wireByKey.get(key)
    assert.ok(wire !== undefined, where(`wire exists for ${key}`))
    assert.equal(wire.signal, e.signal, where(`signal of ${key}`))
    const source = nodes.get(e.source)
    const target = nodes.get(e.target)
    const sp = source.ports.outputs[e.sourcePort]
    const tp = target.ports.inputs[e.targetPort]
    assert.ok(sp !== undefined && tp !== undefined, where(`ports exist for ${key}`))
    const first = wire.points[0]
    const last = wire.points[wire.points.length - 1]
    assert.ok(closePoint(first, sp), where(`${wire.id} starts exactly at its source port (${sp.x},${sp.y})`))
    assert.ok(closePoint(last, tp), where(`${wire.id} ends exactly at its target port (${tp.x},${tp.y})`))
    // The source/target port is actually used at the right end of the wire.
    assert.equal(wire.sourceNode, e.source, where(`${wire.id} sourceNode`))
    assert.equal(wire.sourcePort, e.sourcePort, where(`${wire.id} sourcePort`))
    assert.equal(wire.targetNode, e.target, where(`${wire.id} targetNode`))
    assert.equal(wire.targetPort, e.targetPort, where(`${wire.id} targetPort`))
  }

  // Every input port of every node is driven by exactly one wire or constant.
  const drivenPorts = new Map()
  const bump = (nodeId, port) => drivenPorts.set(`${nodeId}#${port}`, (drivenPorts.get(`${nodeId}#${port}`) ?? 0) + 1)
  for (const wire of layout.wires) bump(wire.targetNode, wire.targetPort)
  for (const pin of layout.constants) bump(pin.nodeId, pin.port)
  for (const node of layout.nodes) {
    node.ports.inputs.forEach((_, i) => {
      assert.equal(drivenPorts.get(`${node.id}#${i}`) ?? 0, 1, where(`input port ${node.id}#${i} driven exactly once`))
    })
  }

  // ---- 6. no wire through any node box ------------------------------------
  for (const wire of layout.wires) {
    for (let i = 1; i < wire.points.length; i += 1) {
      const a = wire.points[i - 1]
      const b = wire.points[i]
      const steps = Math.max(1, Math.ceil((Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) / 0.5))
      let hit = null
      for (const node of layout.nodes) {
        // Cheap bounding-box reject (0.75 px inset is irrelevant at this scale).
        if (Math.max(a.x, b.x) < node.x - node.w / 2 - 1 || Math.min(a.x, b.x) > node.x + node.w / 2 + 1) continue
        if (Math.max(a.y, b.y) < node.y - node.h / 2 - 1 || Math.min(a.y, b.y) > node.y + node.h / 2 + 1) continue
        for (let k = 0; k <= steps; k += 1) {
          const px = a.x + ((b.x - a.x) * k) / steps
          const py = a.y + ((b.y - a.y) * k) / steps
          if (strictlyInsideNode(node, px, py)) {
            hit = { node, px, py }
            break
          }
        }
        if (hit !== null) break
      }
      assert.equal(hit, null, where(`${wire.id} segment ${i} crosses node box ${hit === null ? '' : `${hit.node.id} at (${hit.node.px.toFixed(1)},${hit.node.py.toFixed(1)})`}`))
    }
  }

  // ---- 7. node boxes do not overlap ---------------------------------------
  for (let i = 0; i < layout.nodes.length; i += 1) {
    for (let j = i + 1; j < layout.nodes.length; j += 1) {
      const a = layout.nodes[i]
      const b = layout.nodes[j]
      const ox = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2)
      const oy = Math.min(a.y + a.h / 2, b.y + b.h / 2) - Math.max(a.y - a.h / 2, b.y - b.h / 2)
      assert.ok(!(ox > 0.01 && oy > 0.01), where(`nodes ${a.id} and ${b.id} do not overlap (overlap ${ox.toFixed(1)}x${oy.toFixed(1)})`))
    }
  }

  // ---- 8. everything inside the page with a margin -------------------------
  const checkBox = (x0, y0, x1, y1, what) => {
    assert.ok(x0 >= PAGE_MARGIN_MIN - 0.01, where(`${what} inside left margin (${x0.toFixed(1)})`))
    assert.ok(y0 >= PAGE_MARGIN_MIN - 0.01, where(`${what} inside top margin (${y0.toFixed(1)})`))
    assert.ok(x1 <= layout.width - PAGE_MARGIN_MIN + 0.01, where(`${what} inside right margin (${x1.toFixed(1)} vs ${layout.width})`))
    assert.ok(y1 <= layout.height - PAGE_MARGIN_MIN + 0.01, where(`${what} inside bottom margin (${y1.toFixed(1)} vs ${layout.height})`))
  }
  for (const node of layout.nodes) {
    checkBox(node.x - node.w / 2, node.y - node.h / 2, node.x + node.w / 2, node.y + node.h / 2, `node ${node.id}`)
  }
  // DFF control decorations (EN/RST stubs + names, bus slashes) stay on the
  // page and their names never cover another node box.
  for (const node of layout.nodes) {
    if (node.kind !== 'dff') continue
    const geom = dffControlGeometry(node, { style: styleName })
    const nameBoxes = []
    for (const slash of geom.busSlashes) {
      checkBox(Math.min(slash.x1, slash.x2), Math.min(slash.y1, slash.y2), Math.max(slash.x1, slash.x2), Math.max(slash.y1, slash.y2), `bus slash of ${node.id}`)
    }
    if (geom.en !== null) {
      for (const p of geom.en.stub) checkBox(p.x, p.y, p.x, p.y, `EN stub of ${node.id}`)
      nameBoxes.push({
        box: {
          x0: geom.en.name.x - geom.en.name.width,
          x1: geom.en.name.x,
          y0: geom.en.name.centerY - 0.75 * geom.en.name.fontSize,
          y1: geom.en.name.centerY + 0.6 * geom.en.name.fontSize,
        },
        what: `EN name of ${node.id}`,
      })
    }
    if (geom.rst !== null) {
      for (const p of geom.rst.stub) checkBox(p.x, p.y, p.x, p.y, `RST stub of ${node.id}`)
      nameBoxes.push({
        box: {
          x0: geom.rst.name.x - geom.rst.name.width / 2,
          x1: geom.rst.name.x + geom.rst.name.width / 2,
          y0: geom.rst.name.centerY - 0.75 * geom.rst.name.fontSize,
          y1: geom.rst.name.centerY + 0.6 * geom.rst.name.fontSize,
        },
        what: `RST name of ${node.id}`,
      })
    }
    for (const { box, what } of nameBoxes) {
      checkBox(box.x0, box.y0, box.x1, box.y1, what)
      for (const other of layout.nodes) {
        if (other.id === node.id) continue
        if (isCircle(other)) {
          assert.ok(!circleIntersectsRect(other.x, other.y, other.w / 2, box), where(`${what} clear of circle ${other.id}`))
        } else {
          const ox = Math.min(box.x1, other.x + other.w / 2) - Math.max(box.x0, other.x - other.w / 2)
          const oy = Math.min(box.y1, other.y + other.h / 2) - Math.max(box.y0, other.y - other.h / 2)
          assert.ok(!(ox > 0.5 && oy > 0.5), where(`${what} clear of node ${other.id}`))
        }
      }
    }
  }
  // The RST name hangs below the symbol; horizontal runs in the corridor below
  // a layer with an RST DFF are pushed down by the +16 px corridor padding.
  for (const node of layout.nodes) {
    if (node.kind !== 'dff' || typeof node.rst !== 'string' || node.rst === '') continue
    const nextTop = node.layer + 1 < layout.layers.length ? layout.layers[node.layer + 1].top : Infinity
    const minRunY = node.y + node.h / 2 + LAYOUT_GEOMETRY.corridorPadTop + LAYOUT_GEOMETRY.rstCorridorExtra - 0.02
    for (const wire of layout.wires) {
      for (let i = 1; i < wire.points.length; i += 1) {
        const a = wire.points[i - 1]
        const b = wire.points[i]
        if (!close(a.y, b.y)) continue
        if (a.y <= node.y + node.h / 2 + 0.01 || a.y >= nextTop - 0.01) continue
        assert.ok(a.y >= minRunY, where(`horizontal run ${wire.id} at y=${a.y} clears the RST label of ${node.id}`))
      }
    }
  }
  for (const wire of layout.wires) {
    for (const p of wire.points) assert.ok(p.x >= PAGE_MARGIN_MIN - 0.01 && p.x <= layout.width - PAGE_MARGIN_MIN + 0.01 && p.y >= PAGE_MARGIN_MIN - 0.01 && p.y <= layout.height - PAGE_MARGIN_MIN + 0.01, where(`${wire.id} point inside page margins`))
  }
  for (const dot of layout.junctions) {
    assert.ok(dot.x >= PAGE_MARGIN_MIN - 0.01 && dot.x <= layout.width - PAGE_MARGIN_MIN + 0.01 && dot.y >= PAGE_MARGIN_MIN - 0.01 && dot.y <= layout.height - PAGE_MARGIN_MIN + 0.01, where('junction inside page margins'))
  }

  // ---- 9. dummies sit on their wire, in the right layer --------------------
  for (const dummy of dummyItems) {
    const wire = layout.wires.find(w => w.id === dummy.wireId)
    assert.ok(wire !== undefined, where(`dummy ${dummy.id} references wire ${dummy.wireId}`))
    assert.ok(pointOnWire({ x: dummy.x, y: dummy.y }, wire), where(`dummy ${dummy.id} lies on wire ${dummy.wireId}`))
  }

  // ---- 10. feedback classification and outer-channel routing --------------
  const noQAdj = new Map()
  for (const node of [...graph.nodes]) noQAdj.set(node.id, [])
  for (const e of expected) {
    const srcKind = graph.nodes.find(node => node.id === e.source)?.kind
    if (srcKind !== 'dff') (noQAdj.get(e.source) ?? []).push(e.target)
  }
  const reachesNoQ = (from, to) => {
    if (from === to) return true
    const seen = new Set([from])
    const stack = [from]
    while (stack.length > 0) {
      const cur = stack.pop()
      for (const next of noQAdj.get(cur) ?? []) {
        if (next === to) return true
        if (!seen.has(next)) {
          seen.add(next)
          stack.push(next)
        }
      }
    }
    return false
  }
  const fbDffIds = new Set()
  const maxRight = Math.max(...layout.nodes.map(node => node.x + node.w / 2))
  for (const wire of layout.wires) {
    const source = nodes.get(wire.sourceNode)
    const target = nodes.get(wire.targetNode)
    if (wire.feedback) {
      assert.equal(source.kind, 'dff', where(`${wire.id} feedback wire leaves a DFF Q port`))
      assert.equal(source.ports.outputs[wire.sourcePort].side, 'right', where(`${wire.id} starts from a right-side Q port`))
      assert.ok(target.layer <= source.layer, where(`${wire.id} feedback consumer is at or above the DFF layer`))
      fbDffIds.add(wire.sourceNode)
      // The route must enter the right outer channel, run vertically there and
      // stay right of every node box.
      const lanePoints = wire.points.filter(p => p.x > maxRight + 1)
      assert.ok(lanePoints.length >= 2, where(`${wire.id} enters the right outer channel`))
      let verticalRun = false
      for (let i = 1; i < wire.points.length; i += 1) {
        const a = wire.points[i - 1]
        const b = wire.points[i]
        if (a.x > maxRight + 1 && close(a.x, b.x) && Math.abs(a.y - b.y) > 1) verticalRun = true
      }
      assert.ok(verticalRun, where(`${wire.id} runs vertically in the right outer channel`))
      const laneX = Math.max(...wire.points.map(p => p.x))
      assert.ok(laneX > maxRight + 10, where(`${wire.id} lane clear of node area (${laneX.toFixed(1)} vs ${maxRight.toFixed(1)})`))
      assert.ok(laneX <= layout.width, where(`${wire.id} lane inside page`))
    } else {
      assert.ok(source.layer < target.layer, where(`${wire.id} forward wire descends at least one layer`))
      if (source.kind === 'dff') {
        assert.equal(source.ports.outputs[wire.sourcePort].side, 'right', where(`${wire.id} forward Q wire starts at the right port`))
        assert.ok(!reachesNoQ(wire.targetNode, wire.sourceNode), where(`${wire.id} forward Q edge must not close a cycle in the no-Q graph`))
      }
    }
  }
  // DFFs that own feedback are pinned to the right end of their layer.
  for (const layer of layout.layers) {
    let seenFeedbackDff = false
    for (const id of layer.items) {
      const node = nodes.get(id)
      if (seenFeedbackDff) {
        assert.ok(node !== undefined && fbDffIds.has(id), where(`layer ${layer.index}: only feedback DFFs may follow a feedback DFF (found ${id})`))
      }
      if (node !== undefined && fbDffIds.has(id)) seenFeedbackDff = true
    }
  }
  // Any feedback source with a forward branch has a split dot; any Q with two
  // feedback edges splits in the channel. (Checked more specifically below.)

  // ---- 11. junctions: only at fan-out splits, never at plain crossings -----
  for (const dot of layout.junctions) {
    let touching = 0
    let vertices = 0
    const arms = new Set()
    for (const wire of layout.wires) {
      if (!pointOnWire(dot, wire)) continue
      touching += 1
      if (wireHasVertex(dot, wire)) vertices += 1
      for (const dir of armsAt(dot, wire)) arms.add(dir)
    }
    assert.ok(touching >= 2, where(`junction (${dot.x},${dot.y}) lies on at least two wires`))
    assert.ok(vertices >= 1, where(`junction (${dot.x},${dot.y}) is a split/corner vertex, not a bare crossing`))
    assert.ok(arms.size >= 3, where(`junction (${dot.x},${dot.y}) joins at least three arms`))
  }
  const junctionAt = p => layout.junctions.find(dot => closePoint(dot, p))
  for (let i = 0; i < layout.wires.length; i += 1) {
    const wa = layout.wires[i]
    for (let j = i + 1; j < layout.wires.length; j += 1) {
      const wb = layout.wires[j]
      for (let ia = 1; ia < wa.points.length; ia += 1) {
        const a0 = wa.points[ia - 1]
        const a1 = wa.points[ia]
        const aHoriz = close(a0.y, a1.y)
        for (let ib = 1; ib < wb.points.length; ib += 1) {
          const b0 = wb.points[ib - 1]
          const b1 = wb.points[ib]
          const bHoriz = close(b0.y, b1.y)
          if (aHoriz === bHoriz) continue
          const p = aHoriz ? { x: b0.x, y: a0.y } : { x: a0.x, y: b0.y }
          if (!strictInsideSegment(p, a0, a1) || !strictInsideSegment(p, b0, b1)) continue
          assert.equal(junctionAt(p), undefined, where(`no junction dot at plain crossing (${p.x},${p.y}) of ${wa.id}/${wb.id}`))
        }
      }
    }
  }

  // ---- 12. different signals never share a collinear wire run --------------
  // Wires from the same output port may share their fan-out trunk; every other
  // pair must be free of collinear overlap (T-junctions/overlaps look like
  // connections in line-art).
  for (let i = 0; i < layout.wires.length; i += 1) {
    for (let j = i + 1; j < layout.wires.length; j += 1) {
      const wa = layout.wires[i]
      const wb = layout.wires[j]
      if (wa.sourceNode === wb.sourceNode && wa.sourcePort === wb.sourcePort) continue
      const overlap = collinearOverlap(wa, wb)
      assert.ok(overlap <= TOL, where(`wires ${wa.id} and ${wb.id} overlap collinearly for ${overlap.toFixed(1)}px`))
    }
  }

  // ---- 13. constants: pins, stubs, labels ----------------------------------
  const pinsExpected = expectedConstants(graph)
  assert.equal(layout.constants.length, pinsExpected.length, where('one constant pin per {const} ref'))
  const pinByKey = new Map(layout.constants.map(pin => [`${pin.nodeId}#${pin.port}`, pin]))
  for (const exp of pinsExpected) {
    const pin = pinByKey.get(`${exp.nodeId}#${exp.port}`)
    assert.ok(pin !== undefined, where(`constant pin for ${exp.nodeId}#${exp.port}`))
    assert.equal(pin.text, exp.text, where(`constant text for ${exp.nodeId}#${exp.port}`))
    const target = nodes.get(exp.nodeId)
    const port = target.ports.inputs[exp.port]
    assert.ok(port !== undefined, where(`constant target port ${exp.nodeId}#${exp.port}`))
    assert.equal(pin.side, port.side, where(`constant pin side for ${exp.nodeId}#${exp.port}`))
    assert.ok(Array.isArray(pin.stub) && pin.stub.length >= 2, where(`constant stub for ${exp.nodeId}#${exp.port}`))
    const stubLast = pin.stub[pin.stub.length - 1]
    assert.ok(closePoint(stubLast, port), where(`constant stub ends at port ${exp.nodeId}#${exp.port}`))
    // Stub is orthogonal, short and outside all node shapes.
    assert.ok(pin.stub.length <= 3, where(`constant stub is a short stub ${exp.nodeId}#${exp.port}`))
    const stubLen = pin.stub.reduce((sum, p, k) => k === 0 ? 0 : sum + Math.abs(p.x - pin.stub[k - 1].x) + Math.abs(p.y - pin.stub[k - 1].y), 0)
    assert.ok(stubLen > 4 && stubLen <= 40, where(`constant stub length ${stubLen.toFixed(1)} for ${exp.nodeId}#${exp.port}`))
    for (let k = 1; k < pin.stub.length; k += 1) {
      const a = pin.stub[k - 1]
      const b = pin.stub[k]
      assert.ok(close(a.x, b.x) || close(a.y, b.y), where(`constant stub orthogonal ${exp.nodeId}#${exp.port}`))
    }
    for (const point of pin.stub) {
      for (const node of layout.nodes) {
        assert.ok(!strictlyInsideNode(node, point.x, point.y), where(`constant stub ${exp.nodeId}#${exp.port} stays outside node ${node.id}`))
      }
    }
    // No wire may also drive this port.
    assert.ok(!layout.wires.some(w => w.targetNode === pin.nodeId && w.targetPort === pin.port), where(`no wire also targets constant port ${exp.nodeId}#${exp.port}`))
    // Side pins attach with a horizontal stub; the label sits beyond the stub.
    if (pin.side === 'left') {
      assert.ok(pin.stub[0].x < stubLast.x, where(`left constant stub approaches the port from the left ${exp.nodeId}#${exp.port}`))
      assert.ok(close(pin.stub[0].y, port.y), where(`left constant stub is horizontal ${exp.nodeId}#${exp.port}`))
      assert.ok(close(pin.y, port.y), where(`left constant label aligned with its side port ${exp.nodeId}#${exp.port}`))
      assert.ok(pin.x + pin.width / 2 < pin.stub[0].x, where(`left constant label sits left of the stub ${exp.nodeId}#${exp.port}`))
    } else if (pin.side === 'right') {
      assert.ok(pin.stub[0].x > stubLast.x, where(`right constant stub approaches the port from the right ${exp.nodeId}#${exp.port}`))
      assert.ok(close(pin.stub[0].y, port.y), where(`right constant stub is horizontal ${exp.nodeId}#${exp.port}`))
      assert.ok(close(pin.y, port.y), where(`right constant label aligned with its side port ${exp.nodeId}#${exp.port}`))
      assert.ok(pin.x - pin.width / 2 > pin.stub[0].x, where(`right constant label sits right of the stub ${exp.nodeId}#${exp.port}`))
    }
    // Label: finite, inside the page, clear of every node shape, sized.
    for (const key of ['x', 'y', 'width', 'height']) assert.ok(Number.isFinite(pin[key]), where(`constant label ${key} for ${exp.nodeId}#${exp.port}`))
    assert.ok(pin.width > 0 && pin.height > 0, where(`constant label box for ${exp.nodeId}#${exp.port}`))
    const rect = { x0: pin.x - pin.width / 2, x1: pin.x + pin.width / 2, y0: pin.y - pin.height / 2, y1: pin.y + pin.height / 2 }
    checkBox(rect.x0, rect.y0, rect.x1, rect.y1, `constant label ${exp.nodeId}#${exp.port}`)
    for (const node of layout.nodes) {
      if (isCircle(node)) {
        assert.ok(!circleIntersectsRect(node.x, node.y, node.w / 2, rect), where(`constant label ${exp.nodeId}#${exp.port} clear of circle ${node.id}`))
      } else {
        const ox = Math.min(rect.x1, node.x + node.w / 2) - Math.max(rect.x0, node.x - node.w / 2)
        const oy = Math.min(rect.y1, node.y + node.h / 2) - Math.max(rect.y0, node.y - node.h / 2)
        assert.ok(!(ox > 0.5 && oy > 0.5), where(`constant label ${exp.nodeId}#${exp.port} clear of node ${node.id} (overlap ${ox.toFixed(1)}x${oy.toFixed(1)})`))
      }
    }
  }
  for (let i = 0; i < layout.constants.length; i += 1) {
    for (let j = i + 1; j < layout.constants.length; j += 1) {
      const a = layout.constants[i]
      const b = layout.constants[j]
      const ox = Math.min(a.x + a.width / 2, b.x + b.width / 2) - Math.max(a.x - a.width / 2, b.x - b.width / 2)
      const oy = Math.min(a.y + a.height / 2, b.y + b.height / 2) - Math.max(a.y - a.height / 2, b.y - b.height / 2)
      assert.ok(!(ox > 0.5 && oy > 0.5), where(`constant labels ${a.nodeId}#${a.port} and ${b.nodeId}#${b.port} do not overlap`))
    }
  }

  return { nodes, fbDffIds, maxRight }
}

/** Find a junction that lies on wires of every given source port. */
function fanoutJunction(layout, sourceNode, sourcePort) {
  const wires = layout.wires.filter(w => w.sourceNode === sourceNode && w.sourcePort === sourcePort)
  assert.ok(wires.length >= 2, `expected a fan-out from ${sourceNode}#${sourcePort}`)
  return layout.junctions.find(dot => wires.every(wire => pointOnWire(dot, wire)))
}

// ---------------------------------------------------------------------------
// SVG assertions
// ---------------------------------------------------------------------------

function extraction(svg) {
  return {
    nodeGroups: (svg.match(/<g class="fd-node /g) ?? []).length,
    wireGroups: (svg.match(/<g class="fd-wire(?: fd-wire--feedback)?"/g) ?? []).length,
    feedbackWires: (svg.match(/fd-wire fd-wire--feedback/g) ?? []).length,
    arrowheads: (svg.match(/class="fd-arrowhead"/g) ?? []).length,
    junctions: (svg.match(/class="fd-junction"/g) ?? []).length,
    constants: (svg.match(/class="fd-constant"/g) ?? []).length,
    dffs: (svg.match(/class="fd-node fd-dff"/g) ?? []).length,
    colors: new Set(svg.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []),
  }
}

/**
 * Assert the standalone-SVG contract.
 * @param {string} svg
 * @param {object} layout
 */
function checkSvg(svg, layout) {
  const where = msg => `svg: ${msg}`
  const profile = styleProfile(layout)
  const styleName = profile.name
  const hand = profile.hand
  assert.equal(typeof svg, 'string', where('returns a string'))
  const trimmed = svg.trim()
  assert.ok(trimmed.startsWith('<?xml version="1.0" encoding="UTF-8"?>') || trimmed.startsWith('<svg'), where('standalone document/root'))
  assert.equal((svg.match(/<svg\b/g) ?? []).length, 1, where('exactly one <svg> root'))
  assert.ok(trimmed.endsWith('</svg>'), where('closes the root element'))
  assert.ok(svg.includes(`viewBox="0 0 ${layout.width} ${layout.height}"`), where('viewBox matches layout size'))
  assert.ok(svg.includes(`width="${layout.width}"`) && svg.includes(`height="${layout.height}"`), where('width/height attributes'))
  assert.ok(svg.includes('xmlns="http://www.w3.org/2000/svg"'), where('SVG namespace'))
  assert.ok(svg.includes('role="img"'), where('role=img'))
  assert.ok(/<title>[^<]*<\/title>/.test(svg), where('has a <title>'))
  assert.ok(/<desc>[^<]*<\/desc>/.test(svg), where('has a <desc>'))
  assert.ok(svg.includes('class="fd-paper"') && svg.includes('fill="#ffffff"'), where('white paper rectangle'))
  // White paper + one near-black ink only (no theme colours, no CSS variables).
  const colors = extraction(svg).colors
  for (const color of colors) {
    assert.ok(['#ffffff', '#111111'].includes(color.toLowerCase()), where(`only paper/ink colours (found ${color})`))
  }
  assert.ok(colors.has('#111111'), where('ink colour present'))
  // Style profile signatures.
  if (hand) {
    const textCount = (svg.match(/<text\b/g) ?? []).length
    const handFamily = `font-family="${escapeXml(FONT_HAND)}"`
    assert.equal(svg.split(handFamily).length - 1, textCount, where('every text label uses the hand font family'))
    assert.ok(textCount > 0, where('reference SVG has text labels'))
    assert.ok(!svg.includes('font-style="italic"'), where('no italic labels in reference style'))
    assert.ok(!/font-weight="(?!400")/.test(svg), where('every hand label uses font-weight 400'))
    assert.ok(!svg.includes('STIX') && !svg.includes('Open Sans'), where('reference style uses no clean font families'))
    assert.ok(!svg.includes('rx="9"'), where('reference blocks/DFF are sharp (no rx 9)'))
    if (svg.includes('<rect x=')) assert.ok(svg.includes('rx="0"'), where('sharp rectangles carry rx 0'))
    assert.ok(!svg.includes(' Q '), where('reference wires have sharp corners (no rounded bends)'))
    assert.ok(svg.includes('stroke-width="2.6"'), where('reference stroke width 2.6'))
    assert.ok(svg.includes('fill="none" stroke="#111111" stroke-width="2.6"'), where('reference strokes 2.6'))
  } else {
    assert.ok(!svg.includes('Comic Neue') && !svg.includes('Formula Diagram Hand'), where('clean style uses no hand font'))
    assert.ok(svg.includes('stroke-width="2.2"'), where('clean stroke width 2.2'))
    if (svg.includes('<rect x=')) assert.ok(svg.includes('rx="9"'), where('clean blocks/DFF are rounded (rx 9)'))
    if (layout.wires.some(wire => Array.isArray(wire.points) && wire.points.length > 2)) {
      assert.ok(svg.includes(' Q '), where('clean wires use rounded corners'))
    }
  }
  // No active/external content. Reference style may embed exactly the
  // self-contained hand-font @font-face (HAND_FONT_CSS with a data: URI); clean
  // output carries no <style> element at all.
  let active = svg
  if (hand) {
    const styleBlocks = svg.match(/<style>[\s\S]*?<\/style>/g) ?? []
    assert.equal(styleBlocks.length, 1, where('exactly one embedded style block'))
    assert.equal(styleBlocks[0], `<style>${HAND_FONT_CSS}</style>`, where('style block is exactly HAND_FONT_CSS'))
    assert.ok(svg.includes('data-style="reference"'), where('reference root carries data-style="reference"'))
    assert.ok(!/@import|url\((?!data:font\/ttf;base64,)|var\(--|<script|<foreignObject/i.test(HAND_FONT_CSS), where('embedded font CSS is self-contained'))
    active = svg.replace(`<style>${HAND_FONT_CSS}</style>`, '')
  } else {
    assert.ok(!svg.includes('<style'), where('clean SVG has no style element'))
    assert.ok(!svg.includes('data-style='), where('clean SVG has no data-style'))
  }
  for (const forbidden of ['<script', '<foreignObject', '<iframe', '<image', '<use', 'href=', 'xlink', 'url(', 'var(--', '@import', '<style', 'onload=', 'onclick=']) {
    assert.ok(!active.includes(forbidden), where(`no ${forbidden}`))
  }
  const urls = active.match(/https?:\/\/[^\s"'<>]+/g) ?? []
  for (const url of urls) assert.equal(url, 'http://www.w3.org/2000/svg', where(`only the SVG namespace URL (found ${url})`))
  // Well-formed enough: tags balance, ampersands are entities.
  assert.equal((svg.match(/<g\b/g) ?? []).length, (svg.match(/<\/g>/g) ?? []).length, where('balanced <g>'))
  assert.equal((svg.match(/<text\b/g) ?? []).length, (svg.match(/<\/text>/g) ?? []).length, where('balanced <text>'))
  const leafElements = (svg.match(/<(?:path|rect|circle|tspan)\b/g) ?? []).length
  const selfClosing = (svg.match(/<(?:path|rect|circle|tspan)\b[^>]*\/>/g) ?? []).length
  const closedTspans = (svg.match(/<\/tspan>/g) ?? []).length
  assert.equal(selfClosing + closedTspans, leafElements, where('path/rect/circle elements self-close and tspans balance'))
  assert.equal((svg.match(/&(?!(amp|lt|gt|quot|#39);)/g) ?? []).length, 0, where('every & is escaped'))
  // Counts match the layout.
  const ex = extraction(svg)
  assert.equal(ex.nodeGroups, layout.nodes.length, where('one group per layout node'))
  assert.equal(ex.wireGroups, layout.wires.length, where('one group per layout wire'))
  assert.equal(ex.feedbackWires, layout.wires.filter(w => w.feedback).length, where('feedback wires marked'))
  assert.equal(ex.arrowheads, layout.wires.length + layout.constants.length, where('open-V arrowhead per wire and constant stub'))
  assert.equal(ex.junctions, layout.junctions.length, where('one dot per junction'))
  assert.equal(ex.constants, layout.constants.length, where('one group per constant pin'))
  assert.equal(ex.dffs, layout.nodes.filter(n => n.kind === 'dff').length, where('one DFF symbol per dff node'))
  // Title, labels and accessible plain text.
  const title = layout.title.trim() !== '' ? layout.title.trim() : 'Formula diagram'
  assert.ok(svg.includes(`<title>${escapeXml(title)}</title>`), where('escaped title'))
  assert.ok(svg.includes(`aria-label="${escapeXml(title)}"`), where('root aria-label'))
  for (const node of layout.nodes) {
    if (node.kind === 'input' || node.kind === 'output') {
      const plain = plainLabel(node.label ?? '')
      assert.ok(svg.includes(`<title>${escapeXml(plain)}</title>`), where(`plain accessible label for ${node.id}`))
      assert.ok(svg.includes(`aria-label="${escapeXml(plain)}"`), where(`aria-label for ${node.id}`))
    }
    if (node.kind === 'block') {
      const lines = node.labelLines ?? []
      for (const line of lines) {
        assert.ok(svg.includes(`>${escapeXml(line)}</text>`), where(`block label line "${line}"`))
      }
    }
  }
  // DFF symbol details (base or extended; clean or hand style).
  const dffNodes = layout.nodes.filter(node => node.kind === 'dff')
  if (dffNodes.length > 0) {
    assert.ok(svg.includes('aria-label="D flip-flop"'), where('DFF accessible label'))
    assert.ok(svg.includes('<title>D flip-flop</title>'), where('DFF title'))
    assert.ok(svg.includes('class="fd-clock"'), where('DFF clock triangle'))
    assert.ok(svg.includes('>D</text>') && svg.includes('>Q</text>'), where('DFF D/Q pin labels'))
    let busSlashCount = 0
    let enCount = 0
    let rstCount = 0
    for (const node of dffNodes) {
      const geom = dffControlGeometry(node, { style: styleName })
      const widthBits = Number.isFinite(node.width) ? Math.min(256, Math.max(1, Math.trunc(node.width))) : 1
      // D/Q/clock/width/EN/RST labels are drawn at the shared geometry anchors.
      assert.ok(svg.includes(`x="${fmt(geom.dLabel.x)}" y="${fmt(geom.dLabel.baselineY)}" text-anchor="start"`), where(`${node.id} D label position`))
      assert.ok(svg.includes(`x="${fmt(geom.qLabel.x)}" y="${fmt(geom.qLabel.baselineY)}" text-anchor="end"`), where(`${node.id} Q label position`))
      assert.ok(svg.includes(`x="${fmt(geom.clock.x)}" y="${fmt(geom.clock.baselineY)}" text-anchor="middle"`), where(`${node.id} clock label position`))
      assert.equal(geom.dLabel.fontSize, profile.dffFonts.pin, where(`${node.id} D/Q font size`))
      assert.equal(geom.clock.fontSize, profile.dffFonts.clock, where(`${node.id} clock font size`))
      if (!/[_^]/.test(geom.clock.text)) {
        assert.ok(svg.includes(`>${escapeXml(geom.clock.text)}</text>`), where(`${node.id} clock text "${geom.clock.text}"`))
      }
      if (widthBits > 1) {
        busSlashCount += 2
        assert.ok(geom.widthLabel !== null, where(`${node.id} width annotation geometry`))
        assert.equal(geom.widthLabel.text, `[${widthBits - 1}:0]`, where(`${node.id} width annotation text`))
        assert.ok(svg.includes(`x="${fmt(geom.widthLabel.x)}" y="${fmt(geom.widthLabel.baselineY)}" text-anchor="middle"`), where(`${node.id} width label position`))
        assert.ok(svg.includes(`>${escapeXml(`[${widthBits - 1}:0]`)}</text>`), where(`${node.id} width annotation rendered`))
        for (const slash of geom.busSlashes) {
          assert.ok(svg.includes(`d="M ${fmt(slash.x1)} ${fmt(slash.y1)} L ${fmt(slash.x2)} ${fmt(slash.y2)}"`), where(`${node.id} bus slash rendered`))
        }
      } else {
        assert.equal(geom.widthLabel, null, where(`${node.id} has no width annotation`))
      }
      if (geom.en !== null) {
        enCount += 1
        assert.ok(svg.includes('class="fd-en-stub"'), where(`${node.id} EN stub rendered`))
        assert.ok(svg.includes(`d="M ${fmt(geom.en.stub[0].x)} ${fmt(geom.en.stub[0].y)} L ${fmt(geom.en.stub[1].x)} ${fmt(geom.en.stub[1].y)}"`), where(`${node.id} EN stub geometry`))
        assert.ok(svg.includes(`x="${fmt(geom.en.tag.x)}" y="${fmt(geom.en.tag.baselineY)}" text-anchor="start"`), where(`${node.id} EN tag position`))
        assert.ok(svg.includes('>EN</text>'), where(`${node.id} EN tag text`))
        assert.ok(svg.includes(`x="${fmt(geom.en.name.x)}" y="${fmt(geom.en.name.baselineY)}" text-anchor="end"`), where(`${node.id} EN name position`))
        if (!/[_^]/.test(geom.en.name.text)) {
          assert.ok(svg.includes(`>${escapeXml(geom.en.name.text)}</text>`), where(`${node.id} EN name text`))
        }
      }
      if (geom.rst !== null) {
        rstCount += 1
        assert.ok(svg.includes('class="fd-rst-stub"'), where(`${node.id} RST stub rendered`))
        assert.ok(svg.includes(`d="M ${fmt(geom.rst.stub[0].x)} ${fmt(geom.rst.stub[0].y)} L ${fmt(geom.rst.stub[1].x)} ${fmt(geom.rst.stub[1].y)}"`), where(`${node.id} RST stub geometry`))
        assert.ok(svg.includes(`x="${fmt(geom.rst.tag.x)}" y="${fmt(geom.rst.tag.baselineY)}" text-anchor="middle"`), where(`${node.id} RST tag position`))
        assert.ok(svg.includes('>RST</text>'), where(`${node.id} RST tag text`))
        assert.ok(svg.includes(`x="${fmt(geom.rst.name.x)}" y="${fmt(geom.rst.name.baselineY)}" text-anchor="middle"`), where(`${node.id} RST name position`))
        if (!/[_^]/.test(geom.rst.name.text)) {
          assert.ok(svg.includes(`>${escapeXml(geom.rst.name.text)}</text>`), where(`${node.id} RST name text`))
        }
      }
    }
    assert.equal((svg.match(/class="fd-bus-slash"/g) ?? []).length, busSlashCount, where('two bus slashes per multibit DFF'))
    assert.equal((svg.match(/class="fd-en-stub"/g) ?? []).length, enCount, where('one EN stub per enabled DFF'))
    assert.equal((svg.match(/class="fd-rst-stub"/g) ?? []).length, rstCount, where('one RST stub per reset DFF'))
  }
  // Output labels without markup appear verbatim as text (inside a tspan run or
  // directly); marked-up labels are covered by their plain title/aria above and
  // by the dedicated tspan test.
  for (const node of layout.nodes.filter(n => n.kind === 'output')) {
    for (const line of String(node.label ?? '').split('\n')) {
      if (!/[_^]/.test(line)) {
        const escaped = escapeXml(line)
        assert.ok(svg.includes(`>${escaped}</text>`) || svg.includes(`>${escaped}</tspan>`), where(`output label text "${line}"`))
      }
    }
  }
  return ex
}

// ---------------------------------------------------------------------------
// Fixtures under test
// ---------------------------------------------------------------------------

const FIXTURES = [
  ['reference', makeReferenceGraph],
  ['iir-feedback', makeIirGraph],
  ['dual-feedback', makeDualFeedbackGraph],
  ['coupled-feedback', makeCoupledFeedbackGraph],
  ['register-swap', makeSwapGraph],
  ['self-loop', makeSelfLoopGraph],
  ['constants', makeConstantsGraph],
  ['dff-const-pin', makeDffConstGraph],
  ['block-const-pins', makeBlockConstGraph],
  ['order', makeOrderGraph],
  ['injection', makeInjectionGraph],
  ['chain', () => makeChainGraph(24)],
  ['fanout', () => makeFanoutGraph(12)],
  // v0.2
  ['reference-style-root', () => withStyle(makeReferenceGraph(), 'reference')],
  ['dff-controls', makeDffControlsGraph],
  ['dff-controls-reference', () => withStyle(makeDffControlsGraph(), 'reference')],
  ['dff-variant-base', () => makeDffVariantGraph()],
  ['dff-variant-width', () => makeDffVariantGraph({ width: 12 })],
  ['dff-variant-en', () => makeDffVariantGraph({ en: 'en' })],
  ['dff-variant-rst', () => makeDffVariantGraph({ rst: 'rst_n' })],
  ['dff-variant-clock', () => makeDffVariantGraph({ clock: 'i_clk' })],
  ['dff-variant-long-clock', makeLongClockGraph],
  ['ports-sides', makePortsSidesGraph],
  ['ports-sides-reference', () => withStyle(makePortsSidesGraph(), 'reference')],
  ['ports-feedback-left', () => makeFbSideGraph('left')],
  ['ports-feedback-right', () => makeFbSideGraph('right')],
  ['ports-feedback-block-left', () => makeFbBlockSideGraph('left')],
  ['ports-feedback-block-right', () => makeFbBlockSideGraph('right')],
  ['ports-side-consts', makeSideConstGraph],
]

function layoutFixture(name) {
  const entry = FIXTURES.find(([key]) => key === name)
  assert.ok(entry !== undefined, `unknown fixture ${name}`)
  const graph = entry[1]()
  return { graph, layout: layoutGraph(graph) }
}

// ---------------------------------------------------------------------------
// Tests: layout
// ---------------------------------------------------------------------------

test('reference graph: layered top-down layout with the full contract', () => {
  const graph = makeReferenceGraph()
  const layout = layoutGraph(graph)
  checkLayoutContract(layout, graph, 'reference')
  // Reference topology: 3 inputs, 4 outputs in the requested order, 20 wires.
  const inputs = layout.nodes.filter(n => n.kind === 'input')
  const outputs = layout.nodes.filter(n => n.kind === 'output')
  assert.deepEqual(inputs.map(n => n.label), ['f_1', 'f_0', 'f_2'])
  assert.deepEqual(outputs.map(n => n.label), ['root 1', 'root 2', 'Tr', '2^{nd} order\nroot'])
  assert.equal(layout.wires.length, 20)
  assert.equal(layout.wires.filter(w => w.feedback).length, 0)
  // Long edges exist and are split through dummy waypoints (f1 -> n8, f0 -> n9,
  // matrix output -> output row, root1 -> output row, ...).
  const dummies = layout.dummies ?? []
  assert.ok(dummies.length >= 6, `expected dummy waypoints for long edges, got ${dummies.length}`)
  // Every layer is populated and the flow is top-to-bottom.
  assert.ok(layout.layers.length >= 6, `expected a multi-layer diagram, got ${layout.layers.length} layers`)
  for (let i = 1; i < layout.layers.length; i += 1) {
    assert.ok(layout.layers[i].top > layout.layers[i - 1].top, 'layers advance downwards')
  }
  // Fan-outs from the inputs and from the shared inv(f2) node get a split dot
  // that lies on all branches.
  for (const [nodeId, port] of [['n1', 0], ['n2', 0], ['n3', 0], ['n7', 0]]) {
    const wires = layout.wires.filter(w => w.sourceNode === nodeId && w.sourcePort === port)
    assert.ok(wires.length >= 2, `${nodeId} fans out`)
    assert.ok(fanoutJunction(layout, nodeId, port) !== undefined, `${nodeId} fan-out has a junction dot`)
  }
  // The multi-output block has three output ports spread along its bottom edge.
  const block = layout.nodes.find(n => n.id === 'n10')
  assert.equal(block.ports.outputs.length, 3)
  assert.ok(block.ports.outputs[0].x < block.ports.outputs[1].x && block.ports.outputs[1].x < block.ports.outputs[2].x)
  // Outputs are one bottom row.
  assert.ok(outputs.every(n => n.layer === layout.layers.length - 1))
  // Reasonable size: reference-shaped diagrams stay compact.
  assert.ok(layout.width <= 1600, `reference width ${layout.width}`)
  assert.ok(layout.height <= 1600, `reference height ${layout.height}`)
})

test('IIR feedback: Q edge is routed in the right outer channel and ends at the target top port', () => {
  const graph = makeIirGraph()
  const layout = layoutGraph(graph)
  const info = checkLayoutContract(layout, graph, 'iir')
  const feedback = layout.wires.filter(w => w.feedback)
  assert.equal(feedback.length, 1, 'exactly one feedback wire')
  const fb = feedback[0]
  assert.equal(fb.sourceNode, 'n3', 'feedback leaves the DFF')
  assert.equal(fb.targetNode, 'n4', 'feedback feeds the multiplier')
  // Starts at the Q port on the right edge.
  const dff = layout.nodes.find(n => n.id === 'n3')
  const qPort = dff.ports.outputs[0]
  assert.equal(qPort.side, 'right')
  assert.ok(closePoint(fb.points[0], qPort), 'feedback starts at the Q port')
  // Target is the multiplier's top port.
  const mul = layout.nodes.find(n => n.id === 'n4')
  const targetPort = mul.ports.inputs[1]
  assert.ok(closePoint(fb.points[fb.points.length - 1], targetPort), 'feedback ends at the multiplier top port')
  // Lane lies beyond every node box; the path goes right, up the outer channel,
  // then left and down into the target.
  assert.ok(info.maxRight > 0)
  assert.ok(Math.max(...fb.points.map(p => p.x)) > info.maxRight + 10)
  let hasUp = false
  for (let i = 1; i < fb.points.length; i += 1) {
    const a = fb.points[i - 1]
    const b = fb.points[i]
    if (a.x > info.maxRight && close(a.x, b.x) && b.y < a.y) hasUp = true
  }
  assert.ok(hasUp, 'the lane runs upward to the target layer')
  // The DFF D input is on the left; the add (id n5) drives it and also the output.
  const dPort = dff.ports.inputs[0]
  assert.equal(dPort.side, 'left')
  const add = layout.nodes.find(n => n.id === 'n5')
  const wiresFromAdd = layout.wires.filter(w => w.sourceNode === 'n5' && w.sourcePort === 0)
  assert.equal(wiresFromAdd.length, 2)
  const dot = fanoutJunction(layout, 'n5', 0)
  assert.ok(dot !== undefined, 'the add output fan-out has a junction dot')
  assert.ok(add.ports.outputs[0].y < dot.y, 'junction sits below the add output port')
  // The DFF is placed below the loop body and the feedback lane does not cross
  // any node box (the invariant checker already sampled every segment).
  assert.ok(feedback.every(w => w.points.some(p => p.x > info.maxRight + 10)))
})

test('dual feedback: a non-rightmost DFF leaves its Q via the gap and joins its own lane', () => {
  const graph = makeDualFeedbackGraph()
  const layout = layoutGraph(graph)
  const info = checkLayoutContract(layout, graph, 'dual')
  const feedback = layout.wires.filter(w => w.feedback)
  assert.equal(feedback.length, 2, 'both DFF loops are feedback')
  const sources = feedback.map(w => w.sourceNode).sort()
  assert.deepEqual(sources, ['n6', 'n9'])
  // The two DFFs share a layer; the second is rightmost, the first is not.
  const dffs = layout.nodes.filter(n => n.kind === 'dff')
  assert.equal(dffs.length, 2)
  assert.equal(dffs[0].layer, dffs[1].layer, 'both DFFs live in the same layer')
  const rightmost = dffs.reduce((a, b) => (a.x + a.w / 2 >= b.x + b.w / 2 ? a : b))
  const notRightmost = dffs.find(n => n !== rightmost)
  assert.ok(notRightmost !== undefined, 'one DFF is not rightmost')
  // Both lanes are distinct and beyond the node area.
  const lanes = feedback.map(w => Math.max(...w.points.map(p => p.x)))
  assert.equal(new Set(lanes).size, 2, 'each feedback source gets its own lane')
  for (const lane of lanes) assert.ok(lane > info.maxRight + 10, 'lanes are in the outer channel')
  // The non-rightmost DFF's Q wire jogs into the gap to the right of its box
  // before climbing into the channel; the rightmost one exits straight right.
  const rightmostFb = feedback.find(w => w.sourceNode === rightmost.id)
  const otherFb = feedback.find(w => w.sourceNode === notRightmost.id)
  assert.ok(rightmostFb !== undefined && otherFb !== undefined)
  const qY = rightmost.ports.outputs[0].y
  assert.ok(close(otherFb.points[1].y, qY), 'non-rightmost DFF leaves Q horizontally with a short jog')
  assert.ok(otherFb.points[1].x > otherFb.points[0].x, 'jog goes right into the gap')
  assert.ok(otherFb.points[1].x < rightmost.x - rightmost.w / 2, 'jog column stays left of the rightmost DFF')
  // DFF pin sides and fan-out split dots.
  for (const d of dffs) {
    assert.equal(d.ports.inputs[0].side, 'left')
    assert.equal(d.ports.outputs[0].side, 'right')
  }
  assert.ok(fanoutJunction(layout, 'n5', 0) !== undefined, 'y-add fan-out dot')
  assert.ok(fanoutJunction(layout, 'n8', 0) !== undefined, 'z-add fan-out dot')
})

test('multi-DFF sequential loop: greedy feedback set keeps the forward graph acyclic and drops no wire', () => {
  const graph = makeCoupledFeedbackGraph()
  const layout = layoutGraph(graph)
  const info = checkLayoutContract(layout, graph, 'coupled')
  const feedback = layout.wires.filter(w => w.feedback)
  // Greedy feedback-arc set: y-Q -> mul(a*y) closes the D-cycle directly; once
  // y-Q -> mul(z) is forward, z-Q -> mul(b*z) is the edge that would close the
  // forward cycle. Both closing edges are routed in the channel; the forward
  // Q edge (z-DFF -> mul(b*z)) stays a normal layered wire.
  const fbKeys = feedback.map(wireKey).sort()
  assert.deepEqual(fbKeys, ['n7#0->n11#0', 'n7#0->n5#1'])
  const forwardQ = layout.wires.filter(w => !w.feedback && w.sourceNode === 'n10')
  assert.ok(forwardQ.length >= 1, 'the z-DFF Q forward edge exists')
  assert.ok(forwardQ.some(w => w.targetNode === 'n8'), 'z-DFF Q drives the b*z multiplier as a forward wire')
  // The previously dropped edge (mul -> z-DFF D) is present and forward.
  const toZ = layout.wires.find(w => w.targetNode === 'n10')
  assert.ok(toZ !== undefined, 'z-DFF D input has a wire')
  assert.equal(toZ.feedback, false, 'the D-input wire is a normal forward wire')
  // All layers strictly descend for forward wires; feedback targets are at or
  // above their DFF. The z-DFF's Q forward edge targets a deeper layer.
  const zDff = layout.nodes.find(n => n.id === 'n10')
  const zFwd = forwardQ.find(w => w.targetNode === 'n8')
  assert.ok(zFwd !== undefined && layout.nodes.find(n => n.id === 'n8').layer > zDff.layer)
  // Two feedback branches from the same Q share the lane and split with a dot
  // in the outer channel.
  const yDff = layout.nodes.find(n => n.id === 'n7')
  const yLane = Math.max(...feedback.map(w => Math.max(...w.points.map(p => p.x))))
  assert.ok(yLane > info.maxRight + 10)
  const laneDot = layout.junctions.find(dot => dot.x > info.maxRight && close(dot.x, yLane))
  assert.ok(laneDot !== undefined, 'multi-branch feedback splits with a junction dot in the outer channel')
  // Fan-outs at the add and mul outputs.
  assert.ok(fanoutJunction(layout, 'n9', 0) !== undefined, 'y output fan-out dot')
  assert.ok(fanoutJunction(layout, 'n11', 0) !== undefined, 'z output fan-out dot')
  // No wire is lost: every graph edge is present (checked by the contract) and
  // the total wire count matches the expected edge count.
  assert.equal(layout.wires.length, expectedEdges(graph, layout).length)
})

test('register swap: one forward Q wire and one feedback wire, layers stay acyclic', () => {
  const graph = makeSwapGraph()
  const layout = layoutGraph(graph)
  checkLayoutContract(layout, graph, 'swap')
  const feedback = layout.wires.filter(w => w.feedback)
  assert.equal(feedback.length, 1, 'exactly one Q edge closes the sequential loop')
  assert.deepEqual(feedback.map(wireKey), ['n1#0->n2#0'])
  const forward = layout.wires.filter(w => !w.feedback)
  const edgeKeys = forward.map(wireKey).sort()
  assert.deepEqual(edgeKeys, ['n1#0->__out_0#0', 'n2#0->__out_1#0', 'n2#0->n1#0'])
  const n1 = layout.nodes.find(n => n.id === 'n1')
  const n2 = layout.nodes.find(n => n.id === 'n2')
  assert.ok(n2.layer < n1.layer, 'the forward Q wire descends from n2 to n1')
  for (const wire of layout.wires) {
    const s = layout.nodes.find(n => n.id === wire.sourceNode)
    const t = layout.nodes.find(n => n.id === wire.targetNode)
    if (wire.feedback) assert.ok(t.layer <= s.layer)
    else assert.ok(s.layer < t.layer)
  }
  assert.equal(layout.layers.length, 3, 'n2 layer 0, n1 layer 1, output row layer 2')
})

test('self-loop DFF: feedback wraps above the top row through the outer channel', () => {
  const graph = makeSelfLoopGraph()
  const layout = layoutGraph(graph)
  const info = checkLayoutContract(layout, graph, 'self-loop')
  const feedback = layout.wires.filter(w => w.feedback)
  assert.equal(feedback.length, 1, 'the self loop is a feedback wire')
  const fb = feedback[0]
  assert.equal(fb.sourceNode, 'n1')
  assert.equal(fb.targetNode, 'n1')
  const dff = layout.nodes.find(n => n.id === 'n1')
  // Starts at Q (right), ends at D (left).
  assert.ok(closePoint(fb.points[0], dff.ports.outputs[0]), 'starts at Q')
  assert.ok(closePoint(fb.points[fb.points.length - 1], dff.ports.inputs[0]), 'ends at D')
  const qLast = fb.points[fb.points.length - 2]
  assert.ok(qLast.x < dff.x - dff.w / 2, 'the wire enters the D port from the left')
  // The loop goes around above the DFF box (the DFF is in layer 0, so the route
  // uses the virtual corridor above the top row).
  const top = dff.y - dff.h / 2
  assert.ok(fb.points.some(p => p.y < top - 5), 'feedback route wraps above the top layer')
  assert.ok(fb.points.some(p => p.x > info.maxRight + 10), 'feedback route uses the right outer channel')
  // The Q port also fans out to the output row; the split has a dot.
  const outputs = layout.wires.filter(w => w.sourceNode === 'n1' && w.targetNode !== 'n1')
  assert.equal(outputs.length, 1)
  assert.ok(fanoutJunction(layout, 'n1', 0) !== undefined, 'Q fan-out to the output row has a junction dot')
  // Only two layers: DFF row + output row.
  assert.equal(layout.layers.length, 2)
  // DFF is the only node in layer 0 (it stayed an anchor at the top row).
  assert.equal(dff.layer, 0)
})

test('constants: local pins (top and left ports) and constant source nodes', () => {
  // Const source k = 2 + local pin "+ 3".
  const graph = makeConstantsGraph()
  const layout = layoutGraph(graph)
  checkLayoutContract(layout, graph, 'constants')
  assert.equal(layout.constants.length, 1, 'one local constant pin')
  const pin = layout.constants[0]
  assert.equal(pin.nodeId, 'n4')
  assert.equal(pin.port, 1)
  assert.equal(pin.text, '3')
  assert.equal(pin.side, 'top')
  const addNode = layout.nodes.find(n => n.id === 'n4')
  assert.ok(closePoint(pin.stub[pin.stub.length - 1], addNode.ports.inputs[1]), 'pin stub ends at the add top port')
  // Source node k = 2 is a bare text node with a bottom output port wired to the mul.
  const source = layout.nodes.find(n => n.id === 'n2')
  assert.equal(source.kind, 'const')
  assert.equal(source.shape, 'none')
  assert.equal(source.label, '2')
  assert.ok(close(source.ports.outputs[0].y, source.y + source.h / 2))
  const fromSource = layout.wires.filter(w => w.sourceNode === 'n2')
  assert.equal(fromSource.length, 1, 'the const source node has one wire')

  // DFF D fed by a left-side constant pin.
  const dffGraph = makeDffConstGraph()
  const dffLayout = layoutGraph(dffGraph)
  checkLayoutContract(dffLayout, dffGraph, 'dff-const-pin')
  assert.equal(dffLayout.constants.length, 1)
  const dPin = dffLayout.constants[0]
  assert.equal(dPin.nodeId, 'n2')
  assert.equal(dPin.port, 0)
  assert.equal(dPin.side, 'left')
  assert.equal(dPin.text, '0')
  const dff = dffLayout.nodes.find(n => n.id === 'n2')
  assert.equal(dff.ports.inputs[0].side, 'left')
  const dPort = dff.ports.inputs[0]
  assert.ok(closePoint(dPin.stub[dPin.stub.length - 1], dPort), 'left pin stub ends at the D port')
  assert.ok(dPin.stub[0].x < dPin.stub[1].x && close(dPin.stub[0].y, dPin.stub[1].y), 'left pin stub is a horizontal stub')
  assert.ok(dPin.x < dPin.stub[0].x, 'left pin label sits to the left of its stub')

  // A block fed only by three constants: three top pins, no wires into it.
  const blockGraph = makeBlockConstGraph()
  const blockLayout = layoutGraph(blockGraph)
  checkLayoutContract(blockLayout, blockGraph, 'block-const-pins')
  assert.equal(blockLayout.constants.length, 3)
  assert.equal(blockLayout.wires.length, 1, 'only the output wire exists')
  assert.deepEqual(blockLayout.constants.map(p => p.text).sort(), ['1', '2', '3'])
})

test('input order follows Graph.inputs, not graph node order; output row follows Graph.outputs', () => {
  const graph = makeOrderGraph()
  const layout = layoutGraph(graph)
  checkLayoutContract(layout, graph, 'order')
  const inputs = layout.nodes.filter(n => n.kind === 'input')
  assert.deepEqual(inputs.map(n => n.id), ['n1', 'n2'], 'h0 (n1) precedes x (n2) as requested')
  assert.ok(inputs[0].x < inputs[1].x)
  const outputs = layout.nodes.filter(n => n.kind === 'output')
  assert.deepEqual(outputs.map(n => n.label), ['y 2', 'y 1'], 'output row order follows Graph.outputs')
  assert.ok(outputs[0].x < outputs[1].x)
  assert.ok(outputs.every(n => n.layer === layout.layers.length - 1))
})

test('large graphs: deep chain and wide fan-out lay out deterministically without overlaps or crossings', () => {
  // Deep chain: 3 inputs + 24 stages + output; each stage adds a layer.
  const chainGraph = makeChainGraph(24)
  const chain = layoutGraph(chainGraph)
  checkLayoutContract(chain, chainGraph, 'chain')
  assert.equal(chain.layers.length, 26, 'one layer per chain stage plus input and output rows')
  assert.equal(chain.nodes.filter(n => n.kind === 'output').length, 1)
  assert.ok(chain.width <= 2400 && chain.height <= 5000, `chain within bounded size (${chain.width}x${chain.height})`)
  // Long-edge dummies: the final output row is fed from the last stage, the
  // inputs only from the first stage, so there are no dummies here; but every
  // wire must still be orthogonal and hit its ports (checked above).

  // Wide fan-out: one input feeding 12 multipliers in parallel, 12 outputs.
  const fanoutGraph = makeFanoutGraph(12)
  const fanout = layoutGraph(fanoutGraph)
  const info = checkLayoutContract(fanout, fanoutGraph, 'fanout')
  assert.equal(fanout.nodes.filter(n => n.kind === 'input').length, 13, 'x + 12 weights')
  assert.equal(fanout.nodes.filter(n => n.kind === 'output').length, 12)
  assert.equal(fanout.wires.length, 36, '12 x fan-out wires + 12 weight wires + 12 output wires')
  // The shared input trunk splits with a dot that lies on all 12 branch wires.
  const xBranches = fanout.wires.filter(w => w.sourceNode === 'in_x' && w.sourcePort === 0)
  assert.equal(xBranches.length, 12)
  const trunkDot = fanout.junctions.find(dot => xBranches.every(w => pointOnWire(dot, w)))
  assert.ok(trunkDot !== undefined, 'x fan-out trunk has a junction dot shared by all branches')
  const xPort = fanout.nodes.find(n => n.id === 'in_x').ports.outputs[0]
  assert.ok(close(trunkDot.x, xPort.x), 'trunk dot sits on the vertical trunk directly below x')
  assert.ok(trunkDot.y > xPort.y, 'trunk dot sits below the x output port')
  assert.ok(fanout.width <= 2400 && fanout.height <= 5000, `fanout within bounded size (${fanout.width}x${fanout.height})`)
  assert.ok(info.maxRight > 0)
})

test('determinism: layout and rendering are pure and repeatable; the Graph is not mutated', () => {
  for (const [name, makeGraph] of FIXTURES) {
    const graph = makeGraph()
    const snapshot = JSON.stringify(graph)
    const a = layoutGraph(graph)
    const b = layoutGraph(graph)
    assert.deepEqual(a, b, `${name}: two layouts are identical`)
    assert.equal(JSON.stringify(graph), snapshot, `${name}: input Graph is not mutated`)
    const roundTrip = layoutGraph(JSON.parse(snapshot))
    assert.deepEqual(a, roundTrip, `${name}: data-only Graph copy yields the same layout`)
    const svgA = renderSvg(a)
    const svgB = renderSvg(a)
    assert.equal(svgA, svgB, `${name}: SVG rendering is deterministic`)
  }
})

test('layout is defensive: empty/odd graphs do not throw', () => {
  const empty = layoutGraph({ title: '', nodes: [], inputs: [], outputs: [], diagnostics: [] })
  assert.equal(empty.nodes.length, 0)
  assert.equal(empty.wires.length, 0)
  assert.ok(empty.width > 0 && empty.height > 0)
  assert.equal(renderSvg(empty).includes('<svg'), true)
  // A graph with no edges at all (single zero-input block -> output).
  const lone = layoutGraph({
    title: 'lone',
    nodes: [{ id: 'b', kind: 'block', labelLines: ['free'], blockStyle: 'plain', inputs: [], outputs: ['s'] }],
    inputs: [],
    outputs: [{ name: 'y', label: 'y', labelKind: 'text', signal: 's' }],
    diagnostics: [],
  })
  checkLayoutContract(lone, {
    title: 'lone',
    nodes: [{ id: 'b', kind: 'block', labelLines: ['free'], blockStyle: 'plain', inputs: [], outputs: ['s'] }],
    inputs: [],
    outputs: [{ name: 'y', label: 'y', labelKind: 'text', signal: 's' }],
    diagnostics: [],
  }, 'lone')
})

// ---------------------------------------------------------------------------
// Tests: SVG renderer
// ---------------------------------------------------------------------------

test('SVG: reference diagram is standalone white-paper black line-art with all labels', () => {
  const graph = makeReferenceGraph()
  const layout = layoutGraph(graph)
  const svg = renderSvg(layout)
  checkSvg(svg, layout)
  // Labels from the reference family are present as text/accessibility strings.
  for (const text of ['root 1', 'root 2', 'Tr', 'matrix mult', 'square', 'root', 'inv']) {
    assert.ok(svg.includes(escapeXml(text)), `contains "${text}"`)
  }
  // Composite inv-square block draws its centre divider; plain square-root
  // block does not.
  assert.equal((svg.match(/class="fd-divider"/g) ?? []).length, 1, 'only the composite block has a divider')
  // Input labels are italic serif, outputs upright sans.
  assert.ok(/font-family="[^"]*STIX[^"]*"[^>]*font-style="italic"/.test(svg), 'input math labels are italic serif')
  assert.ok(/font-family="[^"]*Open Sans[^"]*"[^>]*font-style="normal"/.test(svg), 'output labels are upright sans')
  // Output "2^{nd} order\nroot": script rendered as a smaller tspan and two lines.
  assert.ok(svg.includes('>nd</tspan>'), 'superscript "nd" is a tspan')
  assert.ok(svg.includes('> order</tspan>'), 'order run kept in the same line')
  assert.ok(svg.includes('>root</tspan>'), 'second line "root" is a tspan run')
  assert.ok(svg.includes('aria-label="2nd order root"'), 'plain accessible label')
  // Junction dots: five fan-out splits in the reference graph.
  assert.ok(layout.junctions.length >= 4, 'fan-out dots present')
  // No DFF here.
  assert.ok(!svg.includes('D flip-flop'))
  // Authored dimensions equal the Layout size.
  assert.ok(svg.includes(`width="${layout.width}" height="${layout.height}"`))
})

test('SVG: IIR feedback renders a proper DFF symbol and a marked feedback wire', () => {
  const graph = makeIirGraph()
  const layout = layoutGraph(graph)
  const svg = renderSvg(layout)
  const ex = checkSvg(svg, layout)
  assert.equal(ex.dffs, 1)
  assert.equal(ex.feedbackWires, 1)
  assert.ok(svg.includes('class="fd-wire fd-wire--feedback"'), 'feedback wire class')
  assert.ok(svg.includes('data-feedback="true"'), 'feedback flag attribute')
  assert.ok(svg.includes('data-feedback="false"'), 'forward wire flag attribute')
  // DFF symbol parts.
  assert.ok(svg.includes('aria-label="D flip-flop"'))
  assert.ok(svg.includes('<title>D flip-flop</title>'))
  assert.ok(svg.includes('>D</text>'))
  assert.ok(svg.includes('>Q</text>'))
  assert.ok(svg.includes('>clk</text>'))
  assert.ok(svg.includes('class="fd-clock"'))
  // The clock triangle is an open outline (path with Z, no fill) on the left.
  assert.ok(/class="fd-clock" d="M [^"]+ Z" fill="none"/.test(svg), 'clock triangle is an open outline')
  // Junction dot for the add output fan-out.
  assert.equal(ex.junctions, layout.junctions.length)
  assert.ok(layout.junctions.length >= 1)
})

test('SVG: user text is escaped everywhere (title, labels, block lines, constants, aria)', () => {
  const graph = makeInjectionGraph()
  const layout = layoutGraph(graph)
  checkLayoutContract(layout, graph, 'injection')
  const svg = renderSvg(layout)
  checkSvg(svg, layout)
  // No injected markup survives as markup.
  assert.ok(!svg.includes('<script'))
  assert.ok(!svg.includes('</script>'))
  assert.ok(!svg.includes('<b>'))
  assert.ok(!svg.includes('</b>'))
  assert.ok(!svg.includes('<tag'))
  assert.ok(!svg.includes('alert("x")'), 'raw title text never appears unescaped')
  // Escaped forms are present instead.
  assert.ok(svg.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'))
  assert.ok(svg.includes('Evil &lt;script&gt;'), 'title in <title>')
  assert.ok(svg.includes('aria-label="Evil &lt;script&gt;'), 'title in aria-label')
  // Input label plain text in title/aria.
  assert.ok(svg.includes('aria-label="x&lt;y&amp;&quot;z&#39;"'), 'input aria-label escaped')
  // Output label with markup and metacharacters.
  assert.ok(svg.includes('aria-label="o1&lt;&amp;&gt;&quot;&#39;"'), 'output aria-label escaped')
  // Block lines escaped as text nodes.
  assert.ok(svg.includes('>a&lt;b</text>'), 'block line 1 escaped')
  assert.ok(svg.includes('>c&amp;d&gt;</text>'), 'block line 2 escaped')
  // Constant pin text is escaped in both text and attributes.
  assert.ok(svg.includes('>2&lt;3</text>'), 'constant pin text escaped')
  assert.ok(svg.includes('data-node-id="n3" data-port="1"'), 'constant pin group present')
  // Whole-document escaping: every ampersand is an entity.
  assert.equal((svg.match(/&(?!(amp|lt|gt|quot|#39);)/g) ?? []).length, 0)
  // Still a valid standalone SVG.
  assert.equal((svg.match(/<g\b/g) ?? []).length, (svg.match(/<\/g>/g) ?? []).length)
})

test('SVG: constants render as an arrowed stub plus a label', () => {
  const graph = makeConstantsGraph()
  const layout = layoutGraph(graph)
  const svg = renderSvg(layout)
  checkSvg(svg, layout)
  // One constant pin with an arrowed stub and the text "3"; const source "2".
  assert.ok(svg.includes('class="fd-constant"'))
  assert.ok(svg.includes('>3</text>'))
  assert.ok(svg.includes('class="fd-const-stub"'))
  assert.ok(svg.includes('class="fd-node fd-const-source"'))
  assert.ok(svg.includes('>2</tspan>') || svg.includes('>2</text>'), 'const source label text')
  // DFF constant pin on the left port gets a horizontal stub.
  const dffGraph = makeDffConstGraph()
  const dffLayout = layoutGraph(dffGraph)
  const dffSvg = renderSvg(dffLayout)
  checkSvg(dffSvg, dffLayout)
  assert.ok(dffSvg.includes('class="fd-constant"'))
  assert.ok(dffSvg.includes('>0</text>'))
  // The stub direction for the left pin is horizontal.
  const pin = dffLayout.constants[0]
  assert.ok(close(pin.stub[0].y, pin.stub[1].y) && pin.stub[0].x < pin.stub[1].x)
  assert.ok(dffSvg.includes(`M ${pin.stub[0].x} ${pin.stub[0].y} L ${pin.stub[1].x} ${pin.stub[1].y}`), 'left stub drawn as a horizontal segment')
})

test('SVG: standalone inlining without ids collisions; outputs contain no external references', () => {
  const graph = makeReferenceGraph()
  const layout = layoutGraph(graph)
  const svg = renderSvg(layout)
  // No id attributes at all (safe to inline several previews on one page) and
  // no aria-labelledby references. (`data-node-id` is not an id attribute.)
  assert.ok(!/(?:^|\s)id="/.test(svg), 'no id attributes')
  assert.ok(!svg.includes('aria-labelledby'))
  // Two different diagrams can be concatenated/inlined independently.
  const other = renderSvg(layoutGraph(makeIirGraph()))
  assert.ok(svg.includes('</svg>') && other.includes('</svg>'))
  assert.notEqual(renderSvg(layout), other)
})

// ---------------------------------------------------------------------------
// Tests: v0.2 clean baseline, reference profile, DFF controls, custom ports
// ---------------------------------------------------------------------------

test('v0.2 clean baseline: default style/clock/width fields leave the v0.1 layout and SVG unchanged', () => {
  // Clean profile numbers are locked (v0.1 metrics).
  assert.deepEqual(LAYOUT_STYLES.clean.fonts, { port: 22, block: 18, symbol: 20, const: 18 })
  assert.deepEqual(LAYOUT_STYLES.clean.dffFonts, { pin: 15, clock: 11.5, width: 10.5, tag: 10, name: 12 })
  assert.equal(LAYOUT_STYLES.clean.circleDiameter, 54)
  assert.equal(LAYOUT_STYLES.clean.blockMinWidth, 96)
  assert.equal(LAYOUT_STYLES.clean.blockMinHeight, 50)
  assert.equal(LAYOUT_STYLES.clean.blockCompositeHeight, 70)
  assert.equal(LAYOUT_STYLES.clean.blockLineHeight, 24)
  assert.equal(LAYOUT_STYLES.clean.nodeGap, 46)
  assert.equal(LAYOUT_GEOMETRY.dffWidth, 100)
  assert.equal(LAYOUT_GEOMETRY.dffHeight, 68)
  assert.equal(LAYOUT_GEOMETRY.dffPortDy, -10)
  for (const makeGraph of [makeReferenceGraph, makeIirGraph, makeDffConstGraph, makeBlockConstGraph, makeConstantsGraph]) {
    const plain = makeGraph()
    const defaults = withCleanV02Defaults(plain)
    assert.equal(plain.style, undefined, 'v0.1 graph has no style field')
    assert.ok(defaults.nodes.some(node => node.kind === 'dff' && node.clock === 'clk' && node.width === 1) || makeGraph !== makeIirGraph)
    const a = layoutGraph(plain)
    const b = layoutGraph(defaults)
    assert.equal(a.style, 'clean', 'absent style defaults to clean')
    assert.equal(b.style, 'clean', 'explicit clean style stays clean')
    assert.deepEqual(stripV02Layout(a), stripV02Layout(b), 'clean geometry ignores the v0.2 default fields')
    const svgA = renderSvg(a)
    const svgB = renderSvg(b)
    assert.equal(svgA, svgB, 'clean SVG is byte-identical for v0.1 and v0.2-default graphs')
    checkSvg(svgA, a)
    // No style block, no hand face, no reference marker in clean output.
    assert.ok(!svgA.includes('<style'))
    assert.ok(!svgA.includes('data-style='))
    assert.ok(!svgA.includes('Comic Neue') && !svgA.includes('Formula Diagram Hand'))
  }
  // Clean DFF stays exactly 100×68 with D/Q at y−10; blocks stay 50/66/70 high.
  const iir = layoutGraph(makeIirGraph())
  const dff = iir.nodes.find(node => node.kind === 'dff')
  assert.equal(dff.w, 100)
  assert.equal(dff.h, 68)
  assert.equal(dff.clock, 'clk')
  assert.equal(dff.width, 1)
  assert.equal(dff.en, undefined)
  assert.equal(dff.rst, undefined)
  assert.ok(closePoint(dff.ports.inputs[0], { x: dff.x - 50, y: dff.y - 10 }))
  assert.ok(closePoint(dff.ports.outputs[0], { x: dff.x + 50, y: dff.y - 10 }))
  const root = layoutGraph(makeReferenceGraph())
  assert.equal(root.nodes.find(node => node.id === 'n5').w, 54)
  assert.equal(root.nodes.find(node => node.id === 'n4').h, 70)
  assert.equal(root.nodes.find(node => node.id === 'n7').h, 50)
  const svg = renderSvg(iir)
  assert.ok(svg.includes('rx="9" ry="9"'), 'clean rounded blocks/DFF')
  assert.ok(svg.includes('stroke-width="2.2"'), 'clean 2.2 px strokes')
  assert.ok(svg.includes(' Q '), 'clean rounded wire corners')
  assert.ok(svg.includes('>clk</text>'), 'clean default clock label')
})

test('v0.2 reference style: hand metrics, larger geometry, sharp hand-font SVG and stroked symbols', () => {
  const cleanGraph = makeReferenceGraph()
  const refGraph = withStyle(makeReferenceGraph(), 'reference')
  const cleanLayout = layoutGraph(cleanGraph)
  const refLayout = layoutGraph(refGraph)
  checkLayoutContract(refLayout, refGraph, 'reference-style-root')
  const svg = renderSvg(refLayout)
  checkSvg(svg, refLayout)
  assert.equal(refLayout.style, 'reference')
  // Reference profile numbers (final, agreed with Lead).
  const profile = LAYOUT_STYLES.reference
  assert.deepEqual(profile.fonts, { port: 28, block: 26, symbol: 24, const: 20 })
  assert.deepEqual(profile.dffFonts, { pin: 16, clock: 12, width: 12, tag: 10.5, name: 13 })
  assert.equal(profile.circleDiameter, 64)
  assert.equal(profile.blockMinWidth, 120)
  assert.equal(profile.blockPadX, 26)
  assert.equal(profile.blockLineHeight, 34)
  assert.equal(profile.blockMinHeight, 62)
  assert.equal(profile.blockCompositeHeight, 92)
  assert.equal(profile.nodeGap, 56)
  assert.equal(profile.dummyNodeGap, 26)
  assert.equal(profile.dummyGap, 18)
  assert.equal(profile.laneGap, 30)
  assert.equal(profile.lanePitch, 16)
  assert.equal(profile.hand, true)
  // Layout nodes carry the reference fonts and sizes.
  for (const node of refLayout.nodes) {
    if (node.kind === 'input' || node.kind === 'output') assert.equal(node.fontSize, 28, `${node.id} port font`)
    if (node.kind === 'mul' || node.kind === 'add') {
      assert.equal(node.w, 64, `${node.id} circle diameter`)
      assert.equal(node.h, 64, `${node.id} circle height`)
      assert.equal(node.fontSize, 24, `${node.id} symbol font`)
    }
    if (node.kind === 'block') assert.equal(node.fontSize, 26, `${node.id} block font`)
  }
  // Hand metrics sized the labels: output label box, composite 92, plain 62/86.
  const refInput = refLayout.nodes.find(node => node.id === 'n1')
  const cleanInput = cleanLayout.nodes.find(node => node.id === 'n1')
  const measuredInput = measureLabel('f_1', 'math', 28, { font: 'hand' })
  assert.equal(refInput.w, Math.max(20, Math.ceil(measuredInput.width + 10)))
  assert.equal(refInput.h, Math.max(20, Math.ceil(measuredInput.height + 4)))
  const refOut = refLayout.nodes.find(node => node.id === '__out_0')
  const cleanOut = cleanLayout.nodes.find(node => node.id === '__out_0')
  const measuredOut = measureLabel('root 1', 'text', 28, { font: 'hand' })
  assert.equal(refOut.w, Math.max(20, Math.ceil(measuredOut.width + 12)), 'reference output label width from hand metrics')
  assert.equal(refOut.h, Math.max(20, Math.ceil(measuredOut.height + 4)), 'reference output label height from hand metrics')
  assert.ok(refOut.w > cleanOut.w && refOut.h > cleanOut.h, 'reference output label is larger than clean')
  assert.ok(refInput.h > cleanInput.h, 'reference input label is taller than clean')
  const refComposite = refLayout.nodes.find(node => node.id === 'n4')
  assert.ok(refComposite.w >= 120 && refComposite.h === 92, 'composite block: min width 120, 92 high')
  assert.equal(refLayout.nodes.find(node => node.id === 'n7').h, 62, 'one-line plain block 62 high')
  assert.equal(refLayout.nodes.find(node => node.id === 'n13').h, 86, 'two-line plain block 86 high')
  // Larger geometry grows the page on both axes.
  assert.ok(refLayout.width > cleanLayout.width, `reference width ${refLayout.width} > clean ${cleanLayout.width}`)
  assert.ok(refLayout.height > cleanLayout.height, `reference height ${refLayout.height} > clean ${cleanLayout.height}`)
  // Same topology, layer count and wire count.
  assert.equal(refLayout.layers.length, cleanLayout.layers.length, 'same layer count as clean')
  assert.equal(refLayout.wires.length, cleanLayout.wires.length, 'same wire count as clean')
  assert.equal(refLayout.wires.filter(w => w.feedback).length, 0)
  // SVG: hand face embedded once, sharp corners, thick strokes, hand labels.
  assert.equal((svg.match(/<style>/g) ?? []).length, 1, 'one <style> block')
  assert.ok(svg.includes(`<style>${HAND_FONT_CSS}</style>`), 'HAND_FONT_CSS embedded verbatim')
  assert.ok(svg.includes('data-style="reference"'), 'reference root marker')
  assert.ok(svg.includes('rx="0"'), 'sharp rectangles rx 0')
  assert.ok(!svg.includes('rx="9"'), 'no rounded clean rectangles')
  assert.ok(!svg.includes(' Q '), 'no rounded wire corners')
  assert.ok(svg.includes('stroke-width="2.6"'), '2.6 px strokes')
  assert.ok(!svg.includes('font-style="italic"'), 'no italic labels in hand style')
  assert.ok(!/font-weight="(?!400")/.test(svg), 'every hand label is weight 400')
  assert.ok(!svg.includes('STIX') && !svg.includes('Open Sans'), 'no clean font families')
  assert.ok(svg.includes(`font-family="${escapeXml(FONT_HAND)}"`), 'hand font family')
  assert.equal(svg.split(`font-family="${escapeXml(FONT_HAND)}"`).length - 1, (svg.match(/<text\b/g) ?? []).length, 'every <text> uses the hand face')
  // × symbols are stroked at 0.48*r (reference) vs 0.36*r (clean).
  const refMul = refLayout.nodes.find(node => node.id === 'n5')
  const cleanMul = cleanLayout.nodes.find(node => node.id === 'n5')
  const refT = 0.48 * (refMul.w / 2)
  const refCross = `M ${fmt(refMul.x - refT)} ${fmt(refMul.y - refT)} L ${fmt(refMul.x + refT)} ${fmt(refMul.y + refT)} M ${fmt(refMul.x - refT)} ${fmt(refMul.y + refT)} L ${fmt(refMul.x + refT)} ${fmt(refMul.y - refT)}`
  assert.ok(svg.includes(`<path class="fd-symbol" d="${refCross}" fill="none" stroke="#111111" stroke-width="2.6"`), 'reference × is a 0.48r stroked cross at 2.6 px')
  const cleanSvg = renderSvg(cleanLayout)
  const cleanT = 0.36 * (cleanMul.w / 2)
  const cleanCross = `M ${fmt(cleanMul.x - cleanT)} ${fmt(cleanMul.y - cleanT)} L ${fmt(cleanMul.x + cleanT)} ${fmt(cleanMul.y + cleanT)} M ${fmt(cleanMul.x - cleanT)} ${fmt(cleanMul.y + cleanT)} L ${fmt(cleanMul.x + cleanT)} ${fmt(cleanMul.y - cleanT)}`
  assert.ok(cleanSvg.includes(`<path class="fd-symbol" d="${cleanCross}" fill="none" stroke="#111111" stroke-width="2.2"`), 'clean × keeps the 0.36r stroked cross at 2.2 px')
  assert.equal((svg.match(/class="fd-symbol"/g) ?? []).length, 6, 'six × circles are stroked symbols')
  // Larger junction dots (r 4.4) in reference; clean keeps 3.6.
  assert.ok(svg.includes('class="fd-junction"') && svg.includes('r="4.4"'), 'reference junction dots r 4.4')
  assert.ok(cleanSvg.includes('r="3.6"') && !cleanSvg.includes('r="4.4"'), 'clean junction dots r 3.6')
  // Larger arrowheads: first arrowhead of a known wire spans 12 px back from the tip.
  const arrow = svg.match(/<path class="fd-arrowhead" d="M ([^ ]+) ([^ ]+) L ([^ ]+) ([^ ]+) L ([^ ]+) ([^ ]+)"[^>]*stroke-width="2\.6"/)
  assert.ok(arrow !== null, 'reference arrowhead at 2.6 px')
  const tipX = Number(arrow[3])
  const tipY = Number(arrow[4])
  const leftX = Number(arrow[1])
  const leftY = Number(arrow[2])
  assert.ok(Math.abs(Math.hypot(tipX - leftX, tipY - leftY) - Math.hypot(12, 6)) < 0.05, 'reference arrowhead length 12, half width 6')
  // Output "2nd order\nroot" still renders scripts as tspans on two lines.
  assert.ok(svg.includes('>nd</tspan>') && svg.includes('>root</tspan>'))
  assert.ok(svg.includes('aria-label="2nd order root"'))
  assert.ok(!svg.includes('D flip-flop'), 'no DFF in this graph')
})

test('v0.2 DFF geometry: base 100×68 stays; en/rst/width/clock trigger the 112×88 extended symbol', () => {
  // Base DFF: no controls, width 1, default clock → v0.1 symbol.
  const baseGraph = makeDffVariantGraph()
  const base = layoutGraph(baseGraph)
  checkLayoutContract(base, baseGraph, 'dff base')
  const bd = base.nodes.find(node => node.kind === 'dff')
  assert.equal(bd.w, 100)
  assert.equal(bd.h, 68)
  assert.equal(bd.clock, 'clk')
  assert.equal(bd.width, 1)
  assert.equal(bd.en, undefined)
  assert.equal(bd.rst, undefined)
  assert.ok(closePoint(bd.ports.inputs[0], { x: bd.x - 50, y: bd.y - 10 }))
  assert.ok(closePoint(bd.ports.outputs[0], { x: bd.x + 50, y: bd.y - 10 }))
  let svg = renderSvg(base)
  checkSvg(svg, base)
  assert.ok(svg.includes('>clk</text>'))
  assert.ok(!svg.includes('class="fd-en-stub"') && !svg.includes('class="fd-rst-stub"'), 'no control stubs on base DFF')
  assert.ok(!svg.includes('class="fd-bus-slash"') && !svg.includes('>EN<') && !svg.includes('>RST<'), 'no bus/control decorations on base DFF')
  assert.ok(!svg.includes(':[0]</text>') && !svg.includes('-1:0]'), 'no width annotation on base DFF')
  // Any control, width > 1 or a non-default clock switches to 112×88 / ports y−24.
  const variants = [
    ['width 2', { width: 2 }, '[1:0]'],
    ['en', { en: 'en' }, null],
    ['rst', { rst: 'rst_n' }, null],
    ['clock', { clock: 'i_clk' }, null],
    ['width 8 + en + rst + clock', { width: 8, en: 'en', rst: 'rst_n', clock: 'i_clk' }, '[7:0]'],
    ['width 1, clock clk (explicit)', { width: 1, clock: 'clk' }, null],
  ]
  for (const [name, opts, widthText] of variants) {
    const graph = makeDffVariantGraph(opts)
    const layout = layoutGraph(graph)
    checkLayoutContract(layout, graph, `dff ${name}`)
    const d = layout.nodes.find(node => node.kind === 'dff')
    const s = renderSvg(layout)
    checkSvg(s, layout)
    assert.equal(d.clock, opts.clock ?? 'clk', `${name}: clock field`)
    assert.equal(d.width, opts.width ?? 1, `${name}: width field`)
    if (opts.en !== undefined) assert.equal(d.en, opts.en, `${name}: en field`)
    else assert.equal(d.en, undefined, `${name}: no en`)
    if (opts.rst !== undefined) assert.equal(d.rst, opts.rst, `${name}: rst field`)
    else assert.equal(d.rst, undefined, `${name}: no rst`)
    if (widthText === null && opts.width === 1 && (opts.clock ?? 'clk') === 'clk' && opts.en === undefined && opts.rst === undefined) {
      // Explicit defaults keep the base symbol.
      assert.equal(d.w, 100, `${name}: base width`)
      assert.equal(d.h, 68, `${name}: base height`)
      assert.ok(close(d.ports.inputs[0].y, d.y - 10), `${name}: base D y`)
      assert.ok(close(d.ports.outputs[0].y, d.y - 10), `${name}: base Q y`)
      continue
    }
    assert.equal(d.h, 88, `${name}: extended height`)
    assert.equal(d.w, 112, `${name}: extended width for a short clock`)
    assert.ok(close(d.ports.inputs[0].y, d.y - 24), `${name}: extended D y`)
    assert.ok(close(d.ports.outputs[0].y, d.y - 24), `${name}: extended Q y`)
    const geom = dffControlGeometry(d, { style: 'clean' })
    assert.equal(geom.extended, true, `${name}: helper says extended`)
    assert.equal(geom.busSlashes.length, (opts.width ?? 1) > 1 ? 2 : 0, `${name}: bus slash count`)
    if (widthText !== null) {
      assert.ok(s.includes(`>${widthText}</text>`), `${name}: ${widthText} annotation`)
    } else {
      assert.ok(!s.includes('class="fd-bus-slash"'), `${name}: no bus slashes`)
    }
    if (opts.en !== undefined) {
      assert.ok(s.includes('class="fd-en-stub"') && s.includes('>EN</text>'), `${name}: EN stub + tag`)
      assert.ok(s.includes(`x="${fmt(geom.en.name.x)}" y="${fmt(geom.en.name.baselineY)}" text-anchor="end"`), `${name}: EN name anchored at the stub`)
    } else {
      assert.ok(!s.includes('class="fd-en-stub"'), `${name}: no EN stub`)
    }
    if (opts.rst !== undefined) {
      assert.ok(s.includes('class="fd-rst-stub"') && s.includes('>RST</text>'), `${name}: RST stub + tag`)
      assert.ok(s.includes(`x="${fmt(geom.rst.name.x)}" y="${fmt(geom.rst.name.baselineY)}" text-anchor="middle"`), `${name}: RST name below the box`)
    } else {
      assert.ok(!s.includes('class="fd-rst-stub"'), `${name}: no RST stub`)
    }
    if (opts.clock !== undefined && opts.clock !== 'clk') {
      // Control display: the whole suffix after the first underscore is one
      // subscript (`i_clk` → i + subscript clk), same as TikZ/fragment.
      assert.ok(s.includes('>i</tspan><tspan') && s.includes('>clk</tspan>'), `${name}: clock label markup`)
    }
  }
  // RST hang: tag inside the box, name below the stub, and the corridor below
  // the DFF layer gets +16 px of top padding (name clears the wire runs).
  const rstGraph = makeDffVariantGraph({ rst: 'rst_n', width: 4 })
  const rstLayout = layoutGraph(rstGraph)
  checkLayoutContract(rstLayout, rstGraph, 'dff rst')
  const rd = rstLayout.nodes.find(node => node.kind === 'dff')
  const rstGeom = dffControlGeometry(rd, { style: 'clean' })
  assert.ok(rstGeom.rst.tag.centerY < rstGeom.bottom, 'RST tag inside the box')
  assert.ok(rstGeom.rst.name.centerY > rstGeom.bottom + 14, 'RST name below the stub end')
  const nextTop = rstLayout.layers[rd.layer + 1].top
  assert.ok(nextTop - (rd.y + rd.h / 2) >= LAYOUT_GEOMETRY.minCorridor + LAYOUT_GEOMETRY.rstCorridorExtra, 'corridor below an RST DFF is +16 px taller')
  // Long clock names grow the box so the label never hits the triangle.
  const longGraph = makeLongClockGraph()
  const longLayout = layoutGraph(longGraph)
  checkLayoutContract(longLayout, longGraph, 'dff long clock')
  const ld = longLayout.nodes.find(node => node.kind === 'dff')
  assert.ok(ld.w > 112, `long clock grows the DFF width (got ${ld.w})`)
  assert.equal(ld.h, 88)
  const lgeom = dffControlGeometry(ld, { style: 'clean' })
  const lw = measureLabel(LONG_CLOCK, 'text', lgeom.clock.fontSize, { font: 'clean' }).width
  assert.ok(lgeom.clock.x > lgeom.left + 0.28 * ld.w, 'long clock label shifts right of 0.28w')
  assert.ok(lgeom.clock.x - lw / 2 >= lgeom.triangle.apex.x + 6 - 0.02, 'long clock label clears the triangle')
  assert.ok(lgeom.clock.x + lw / 2 <= lgeom.right - 8 + 0.02, 'long clock label stays inside the box')
  const longSvg = renderSvg(longLayout)
  checkSvg(longSvg, longLayout)
  assert.ok(longSvg.includes(`>${LONG_CLOCK}</text>`), 'long plain clock label rendered')
})

test('v0.2 DFF controls SVG: EN left stub, RST bottom stub, [W-1:0] + bus slashes, clean and hand variants', () => {
  for (const style of ['clean', 'reference']) {
    const graph = style === 'reference' ? withStyle(makeDffControlsGraph(), 'reference') : makeDffControlsGraph()
    const layout = layoutGraph(graph)
    checkLayoutContract(layout, graph, `dff-controls ${style}`)
    const svg = renderSvg(layout)
    checkSvg(svg, layout)
    const profile = LAYOUT_STYLES[style]
    const dff = layout.nodes.find(node => node.kind === 'dff')
    assert.equal(dff.clock, 'i_clk', `${style}: clock`)
    assert.equal(dff.width, 8, `${style}: width`)
    assert.equal(dff.en, 'en', `${style}: en`)
    assert.equal(dff.rst, 'rst_n', `${style}: rst`)
    assert.equal(dff.w, 112, `${style}: extended width`)
    assert.equal(dff.h, 88, `${style}: extended height`)
    assert.equal(layout.wires.filter(w => w.feedback).length, 1, `${style}: Q → a*q feedback`)
    assert.ok(svg.includes('class="fd-wire fd-wire--feedback"'), `${style}: feedback class`)
    const geom = dffControlGeometry(dff, { style })
    assert.equal(geom.extended, true)
    assert.equal(geom.dLabel.fontSize, profile.dffFonts.pin, `${style}: D/Q font`)
    assert.equal(geom.clock.fontSize, profile.dffFonts.clock, `${style}: clock font`)
    assert.equal(geom.widthLabel.fontSize, profile.dffFonts.width, `${style}: width font`)
    // Control-pin geometry is the same in both styles (box-relative).
    assert.ok(closePoint(geom.dPort, { x: dff.x - 56, y: dff.y - 24 }), `${style}: D port`)
    assert.ok(closePoint(geom.qPort, { x: dff.x + 56, y: dff.y - 24 }), `${style}: Q port`)
    assert.ok(close(geom.triangle.apex.x, dff.x - 56 + 112 * 0.11), `${style}: triangle apex at 0.11w`)
    assert.ok(close(geom.en.stub[0].y, dff.y + 0.34 * 88), `${style}: EN stub at 0.34h`)
    assert.ok(closePoint(geom.rst.stub[0], { x: dff.x, y: dff.y + 44 }), `${style}: RST stub at bottom centre`)
    assert.ok(closePoint(geom.rst.stub[1], { x: dff.x, y: dff.y + 58 }), `${style}: RST stub is 14 px`)
    // SVG decorations at the shared anchors.
    assert.ok(svg.includes('class="fd-en-stub"') && svg.includes('class="fd-rst-stub"'), `${style}: stubs`)
    assert.ok(svg.includes('>EN</text>') && svg.includes('>RST</text>'), `${style}: tags`)
    assert.ok(svg.includes('>[7:0]</text>'), `${style}: width annotation`)
    assert.equal((svg.match(/class="fd-bus-slash"/g) ?? []).length, 2, `${style}: two bus slashes`)
    assert.ok(svg.includes(`d="M ${fmt(geom.en.stub[0].x)} ${fmt(geom.en.stub[0].y)} L ${fmt(geom.en.stub[1].x)} ${fmt(geom.en.stub[1].y)}"`), `${style}: EN stub path`)
    assert.ok(svg.includes(`d="M ${fmt(geom.rst.stub[0].x)} ${fmt(geom.rst.stub[0].y)} L ${fmt(geom.rst.stub[1].x)} ${fmt(geom.rst.stub[1].y)}"`), `${style}: RST stub path`)
    assert.ok(svg.includes(`x="${fmt(geom.en.name.x)}" y="${fmt(geom.en.name.baselineY)}" text-anchor="end"`), `${style}: EN name outside`)
    assert.ok(svg.includes(`x="${fmt(geom.rst.name.x)}" y="${fmt(geom.rst.name.baselineY)}" text-anchor="middle"`), `${style}: RST name below`)
    // Control display: `i_clk` = i + subscript clk; `rst_n` = rst + subscript n
    // (same rule in SVG/TikZ/fragment).
    assert.ok(svg.includes('>i</tspan>') && svg.includes('>clk</tspan>'), `${style}: i_clk clock label markup`)
    assert.ok(svg.includes('>rst</tspan>') && svg.includes('>n</tspan>'), `${style}: rst_n name markup`)
    // RST label clears the corridor wires below the DFF layer.
    const nextTop = layout.layers[dff.layer + 1].top
    for (const wire of layout.wires) {
      for (let i = 1; i < wire.points.length; i += 1) {
        const a = wire.points[i - 1]
        const b = wire.points[i]
        if (close(a.y, b.y) && a.y > dff.y + dff.h / 2 + 0.01 && a.y < nextTop - 0.01) {
          assert.ok(a.y >= dff.y + dff.h / 2 + LAYOUT_GEOMETRY.corridorPadTop + LAYOUT_GEOMETRY.rstCorridorExtra - 0.02, `${style}: corridor run at y=${a.y} clears the RST name`)
        }
      }
    }
    if (style === 'reference') {
      assert.ok(svg.includes('data-style="reference"') && svg.includes('<style>'), 'reference markers')
      assert.ok(!svg.includes(' Q ') && !svg.includes('rx="9"'), 'sharp reference corners')
      assert.ok(svg.includes('stroke-width="2.6"'), 'reference 2.6 px strokes')
      assert.ok(!/font-weight="(?!400")/.test(svg), 'all hand labels weight 400')
      assert.equal(geom.fonts.pin, 16)
      assert.equal(geom.fonts.clock, 12)
      assert.equal(geom.fonts.width, 12)
      assert.equal(geom.fonts.tag, 10.5)
      assert.equal(geom.fonts.name, 13)
      // Reference circles are d=64 and the add symbol is a 0.48r stroked cross.
      const add = layout.nodes.find(node => node.kind === 'add')
      assert.equal(add.w, 64)
      const addT = 0.48 * 32
      assert.ok(svg.includes(`M ${fmt(add.x - addT)} ${fmt(add.y)} L ${fmt(add.x + addT)} ${fmt(add.y)} M ${fmt(add.x)} ${fmt(add.y - addT)} L ${fmt(add.x)} ${fmt(add.y + addT)}`), 'reference + is a 0.48r stroked plus')
    } else {
      assert.ok(!svg.includes('<style') && !svg.includes('data-style='), 'clean has no style markers')
      assert.equal(geom.fonts.pin, 15)
      assert.equal(geom.fonts.clock, 11.5)
      assert.equal(geom.fonts.width, 10.5)
      assert.equal(geom.fonts.tag, 10)
      assert.equal(geom.fonts.name, 12)
    }
  }
})

test('v0.2 custom input ports: side ports on circles and blocks route without crossing boxes or sharing runs', () => {
  for (const style of ['clean', 'reference']) {
    const graph = style === 'reference' ? withStyle(makePortsSidesGraph(), 'reference') : makePortsSidesGraph()
    const layout = layoutGraph(graph)
    checkLayoutContract(layout, graph, `ports ${style}`)
    checkSvg(renderSvg(layout), layout)
    const r = LAYOUT_STYLES[style].circleDiameter / 2
    const n5 = layout.nodes.find(node => node.id === 'n5')
    const n6 = layout.nodes.find(node => node.id === 'n6')
    const n7 = layout.nodes.find(node => node.id === 'n7')
    const n8 = layout.nodes.find(node => node.id === 'n8')
    // All three hinted nodes are interior nodes (real wires above and below).
    for (const node of [n6, n7, n8]) {
      assert.ok(node.layer > 0 && node.layer < layout.layers.length - 1, `${style}: ${node.id} is an interior node`)
    }
    // n6 add [left, right]: ports on the rim at (cx∓r, cy).
    assert.ok(closePoint(n6.ports.inputs[0], { x: n6.x - r, y: n6.y }), `${style}: n6 left port at the rim`)
    assert.ok(closePoint(n6.ports.inputs[1], { x: n6.x + r, y: n6.y }), `${style}: n6 right port at the rim`)
    for (const [portIndex, dir] of [[0, 1], [1, -1]]) {
      const wire = layout.wires.find(w => w.targetNode === 'n6' && w.targetPort === portIndex)
      assert.ok(wire !== undefined, `${style}: wire into n6#${portIndex}`)
      const end = wire.points.at(-1)
      const before = wire.points.at(-2)
      assert.ok(closePoint(end, n6.ports.inputs[portIndex]), `${style}: wire ends exactly on n6#${portIndex}`)
      assert.ok(close(before.y, end.y), `${style}: n6#${portIndex} enters horizontally`)
      assert.ok(close(before.x, end.x - dir * 12), `${style}: n6#${portIndex} enters from the gap column 12 px outside the rim`)
    }
    // n7 mul [left, left]: two rim ports at (cx−0.8r, cy∓0.6r), entered through
    // separate staggered columns (edge−12 upper, edge−24 lower).
    assert.ok(closePoint(n7.ports.inputs[0], { x: n7.x - 0.8 * r, y: n7.y - 0.6 * r }), `${style}: n7 upper-left port on the rim`)
    assert.ok(closePoint(n7.ports.inputs[1], { x: n7.x - 0.8 * r, y: n7.y + 0.6 * r }), `${style}: n7 lower-left port on the rim`)
    for (const [portIndex, offset] of [[0, 12], [1, 24]]) {
      const wire = layout.wires.find(w => w.targetNode === 'n7' && w.targetPort === portIndex)
      assert.ok(wire !== undefined, `${style}: wire into n7#${portIndex}`)
      const end = wire.points.at(-1)
      const before = wire.points.at(-2)
      assert.ok(closePoint(end, n7.ports.inputs[portIndex]), `${style}: wire ends exactly on n7#${portIndex}`)
      assert.ok(close(before.y, end.y), `${style}: n7#${portIndex} enters horizontally`)
      assert.ok(close(before.x, n7.x - r - offset), `${style}: n7#${portIndex} enters from edge−${offset}`)
    }
    const colA = layout.wires.find(w => w.targetNode === 'n7' && w.targetPort === 0).points.at(-2).x
    const colB = layout.wires.find(w => w.targetNode === 'n7' && w.targetPort === 1).points.at(-2).x
    assert.ok(close(colA, n7.x - r - 12) && close(colB, n7.x - r - 24) && colA !== colB, `${style}: same-side ports use distinct columns`)
    // n8 block [left, top]: left port at (left edge, cy), top port at (cx, top edge).
    assert.ok(closePoint(n8.ports.inputs[0], { x: n8.x - n8.w / 2, y: n8.y }), `${style}: n8 left port mid-left edge`)
    assert.ok(closePoint(n8.ports.inputs[1], { x: n8.x, y: n8.y - n8.h / 2 }), `${style}: n8 top port mid-top edge`)
    // Every wire ends exactly on its port; side ports are entered horizontally
    // by a stub of at least 12 px from the outside gap column.
    for (const wire of layout.wires) {
      const target = layout.nodes.find(node => node.id === wire.targetNode)
      const port = target.ports.inputs[wire.targetPort]
      const end = wire.points.at(-1)
      const before = wire.points.at(-2)
      assert.ok(closePoint(end, port), `${style}: ${wire.id} ends on ${wire.targetNode}#${wire.targetPort}`)
      if (port.side === 'left' || port.side === 'right') {
        assert.ok(close(before.y, end.y), `${style}: ${wire.id} enters its ${port.side} port horizontally`)
        assert.ok(Math.abs(before.x - end.x) >= 12 - 0.02, `${style}: ${wire.id} has a >= 12 px horizontal stub into the side port`)
      }
    }
    // The two n7 wires remain separate signals with no collinear overlap
    // (the generic contract also checks every pair of wires).
    const n7wires = layout.wires.filter(w => w.targetNode === 'n7')
    assert.equal(n7wires.length, 2)
    assert.notEqual(n7wires[0].signal, n7wires[1].signal)
    // n5 (default top ports) stays a plain top-port circle.
    assert.ok(closePoint(n5.ports.inputs[0], { x: n5.x - 0.6 * r, y: n5.y - 0.8 * r }))
    assert.ok(closePoint(n5.ports.inputs[1], { x: n5.x + 0.6 * r, y: n5.y - 0.8 * r }))
  }
})

test('v0.2 custom ports: feedback Q edges target left/right side ports (add and block)', () => {
  const cases = [
    ['add-left', () => makeFbSideGraph('left'), 'add', 'left'],
    ['add-right', () => makeFbSideGraph('right'), 'add', 'right'],
    ['block-left', () => makeFbBlockSideGraph('left'), 'block', 'left'],
    ['block-right', () => makeFbBlockSideGraph('right'), 'block', 'right'],
  ]
  for (const [name, makeGraph, targetKind, side] of cases) {
    const graph = makeGraph()
    const layout = layoutGraph(graph)
    checkLayoutContract(layout, graph, `feedback ${name}`)
    checkSvg(renderSvg(layout), layout)
    const target = layout.nodes.find(node => node.id === 'n3')
    assert.equal(target.kind, targetKind, `${name}: target kind`)
    const port = target.ports.inputs[1]
    assert.equal(port.side, side, `${name}: feedback target port side`)
    const feedback = layout.wires.filter(w => w.feedback)
    assert.equal(feedback.length, 1, `${name}: one feedback wire`)
    const fb = feedback[0]
    assert.equal(fb.targetNode, 'n3', `${name}: feedback target node`)
    assert.equal(fb.targetPort, 1, `${name}: feedback target port`)
    const end = fb.points.at(-1)
    const before = fb.points.at(-2)
    assert.ok(closePoint(end, port), `${name}: feedback ends exactly on the side port`)
    assert.ok(close(before.y, port.y), `${name}: feedback enters the side port horizontally`)
    const outside = side === 'left' ? target.x - target.w / 2 - 12 : target.x + target.w / 2 + 12
    assert.ok(close(before.x, outside), `${name}: feedback descends the gap column 12 px outside the ${side} edge`)
    // Still the right outer channel route, and the target port is driven once.
    const maxRight = Math.max(...layout.nodes.map(node => node.x + node.w / 2))
    assert.ok(fb.points.some(p => p.x > maxRight + 10), `${name}: feedback runs in the right outer channel`)
    assert.equal(layout.wires.filter(w => w.targetNode === 'n3' && w.targetPort === 1).length, 1, `${name}: side port driven exactly once`)
    if (targetKind === 'block') {
      assert.ok(close(port.y, target.y), `${name}: single block side port sits mid-edge`)
    } else {
      assert.ok(close(port.y, target.y), `${name}: single left/right add port sits on the equator`)
    }
  }
})

test('v0.2 side constant pins: left/right stubs and labels attach to side ports (clean and hand)', () => {
  for (const style of ['clean', 'reference']) {
    const graph = style === 'reference' ? withStyle(makeSideConstGraph(), 'reference') : makeSideConstGraph()
    const layout = layoutGraph(graph)
    checkLayoutContract(layout, graph, `side consts ${style}`)
    const svg = renderSvg(layout)
    checkSvg(svg, layout)
    const block = layout.nodes.find(node => node.id === 'n2')
    assert.ok(closePoint(block.ports.inputs[0], { x: block.x - block.w / 2, y: block.y }), `${style}: left const port mid-left edge`)
    assert.ok(closePoint(block.ports.inputs[1], { x: block.x, y: block.y - block.h / 2 }), `${style}: top wire port mid-top edge`)
    assert.ok(closePoint(block.ports.inputs[2], { x: block.x + block.w / 2, y: block.y }), `${style}: right const port mid-right edge`)
    assert.equal(layout.constants.length, 2, `${style}: two constant pins`)
    const left = layout.constants.find(pin => pin.port === 0)
    const right = layout.constants.find(pin => pin.port === 2)
    assert.equal(left.side, 'left', `${style}: left pin side`)
    assert.equal(right.side, 'right', `${style}: right pin side`)
    assert.equal(left.text, '1')
    assert.equal(right.text, '3')
    // Horizontal stubs pointing into the side ports.
    assert.ok(closePoint(left.stub[1], { x: block.x - block.w / 2, y: block.y }), `${style}: left stub ends on the left port`)
    assert.ok(left.stub[0].x < left.stub[1].x && close(left.stub[0].y, left.stub[1].y), `${style}: left stub is horizontal`)
    assert.ok(closePoint(right.stub[1], { x: block.x + block.w / 2, y: block.y }), `${style}: right stub ends on the right port`)
    assert.ok(right.stub[0].x > right.stub[1].x && close(right.stub[0].y, right.stub[1].y), `${style}: right stub is horizontal`)
    // Labels sit beyond the stub ends, aligned with the port height.
    assert.ok(left.x + left.width / 2 < left.stub[0].x && close(left.y, left.stub[0].y), `${style}: left label left of the stub`)
    assert.ok(right.x - right.width / 2 > right.stub[0].x && close(right.y, right.stub[0].y), `${style}: right label right of the stub`)
    // SVG: 2 constant groups + arrowed stubs; the top wire is a normal wire.
    assert.equal((svg.match(/class="fd-constant"/g) ?? []).length, 2, `${style}: two constant groups`)
    assert.equal((svg.match(/class="fd-arrowhead"/g) ?? []).length, layout.wires.length + 2, `${style}: arrowhead per wire and constant`)
    assert.ok(svg.includes('>1</text>') && svg.includes('>3</text>'), `${style}: constant labels`)
    const topWire = layout.wires.find(w => w.targetNode === 'n2' && w.targetPort === 1)
    assert.ok(topWire !== undefined && close(topWire.points.at(-1).y, block.y - block.h / 2), `${style}: top wire lands on the top port`)
    assert.ok(close(topWire.points.at(-2).x, topWire.points.at(-1).x), `${style}: top wire descends straight into the top port`)
  }
})

test('v0.2 real sources: @style, @ports, DFF controls and @clock through parse + lower', async t => {
  const pipeline = await loadLowerPipeline()
  if (pipeline === null) {
    t.skip('lib/parse.mjs + lib/lower.mjs not available')
    return
  }
  const cases = [
    {
      name: 'reference-iir',
      source: '@style reference\ny = x + a * y[n-1]\n@inputs x, a\n@outputs y\n@label y = "y[n]"',
      check: ({ graph, layout, svg }) => {
        assert.equal(graph.style, 'reference')
        assert.equal(layout.style, 'reference')
        assert.ok(svg.includes(`<style>${HAND_FONT_CSS}</style>`), 'hand CSS embedded')
        assert.ok(svg.includes('data-style="reference"'), 'reference marker')
        assert.ok(!svg.includes(' Q '), 'sharp reference wires')
        const dff = layout.nodes.find(node => node.kind === 'dff')
        assert.equal(dff.clock, 'clk')
        assert.equal(dff.width, 1)
        assert.equal(dff.w, 100)
        assert.equal(dff.h, 68)
        assert.equal(dff.en, undefined)
        assert.equal(dff.rst, undefined)
        assert.equal(layout.wires.filter(w => w.feedback).length, 1, 'one feedback loop')
        assert.ok(svg.includes('class="fd-wire fd-wire--feedback"'))
      },
    },
    {
      name: 'dff-en-rst-width',
      source: 'q = DFF(acc + x, en = en, rst = rst_n, width = 8)\n@inputs x, acc, en, rst_n\n@outputs q\n@clock i_clk',
      check: ({ graph, layout, svg }) => {
        assert.equal(layout.style, 'clean')
        const dff = layout.nodes.find(node => node.kind === 'dff')
        assert.equal(dff.clock, 'i_clk')
        assert.equal(dff.width, 8)
        assert.equal(dff.en, 'en')
        assert.equal(dff.rst, 'rst_n')
        assert.equal(dff.w, 112)
        assert.equal(dff.h, 88)
        assert.equal(layout.wires.filter(w => w.feedback).length, 0)
        assert.ok(svg.includes('>[7:0]</text>') && svg.includes('>EN</text>') && svg.includes('>RST</text>'))
        assert.equal((svg.match(/class="fd-bus-slash"/g) ?? []).length, 2)
        // en / rst_n / i_clk are labels only: unused inputs are dropped and no
        // control nets exist (4 signal wires: x→add, acc→add, add→D, Q→out).
        assert.deepEqual(layout.nodes.filter(node => node.kind === 'input').map(node => node.label), ['x', 'acc'])
        assert.equal(layout.wires.length, 4)
        assert.equal(layout.nodes.filter(node => node.kind === 'dff').length, 1)
        assert.equal(layout.nodes.filter(node => node.kind === 'dff')[0].ports.inputs.length, 1, 'DFF has only the D data port')
        assert.equal(layout.nodes.filter(node => node.kind === 'dff')[0].ports.outputs.length, 1, 'DFF has only the Q port')
        assert.ok(graph.nodes.every(node => node.kind !== 'input' || !['en', 'rst_n', 'i_clk'].includes(node.label)))
      },
    },
    {
      name: 'register-with-controls',
      source: 'q <= x + a * q with en = en, rst = rst_n, width = 8\n@inputs x, a, en, rst_n\n@outputs q\n@clock i_clk',
      check: ({ layout, svg }) => {
        const dff = layout.nodes.find(node => node.kind === 'dff')
        assert.equal(dff.clock, 'i_clk')
        assert.equal(dff.width, 8)
        assert.equal(dff.en, 'en')
        assert.equal(dff.rst, 'rst_n')
        assert.equal(dff.w, 112)
        assert.equal(dff.h, 88)
        assert.equal(layout.wires.filter(w => w.feedback).length, 1, 'a*q feedback loop')
        assert.ok(svg.includes('class="fd-wire fd-wire--feedback"'))
        assert.ok(svg.includes('>[7:0]</text>') && svg.includes('>EN</text>') && svg.includes('>RST</text>'))
      },
    },
    {
      name: 'clock-default',
      source: 'y = x[n-1]\n@clock sys\n@inputs x\n@outputs y',
      check: ({ graph, layout, svg }) => {
        assert.equal(graph.clock, 'sys')
        const dff = layout.nodes.find(node => node.kind === 'dff')
        assert.equal(dff.clock, 'sys')
        assert.equal(dff.width, 1)
        // A non-default clock switches the symbol to the extended geometry.
        assert.equal(dff.w, 112)
        assert.equal(dff.h, 88)
        assert.ok(close(dff.ports.inputs[0].y, dff.y - 24), 'extended D port y')
        assert.ok(svg.includes('>sys</text>'), 'clock label uses the @clock default')
        assert.equal(layout.wires.filter(w => w.feedback).length, 0)
      },
    },
    {
      name: 'ports-add',
      source: '@ports y = left, right\nt = x * a\ny = t + b\n@inputs x, a, b\n@outputs y',
      check: ({ graph, layout }) => {
        const addGraph = graph.nodes.find(node => node.kind === 'add')
        assert.deepEqual(addGraph.inputSides, ['left', 'right'])
        const add = layout.nodes.find(node => node.id === addGraph.id)
        assert.deepEqual(add.ports.inputs.map(port => port.side), ['left', 'right'])
        const r = LAYOUT_STYLES.clean.circleDiameter / 2
        assert.ok(closePoint(add.ports.inputs[0], { x: add.x - r, y: add.y }), 'left port on the rim')
        assert.ok(closePoint(add.ports.inputs[1], { x: add.x + r, y: add.y }), 'right port on the rim')
        const wires = layout.wires.filter(w => w.targetNode === add.id)
        assert.equal(wires.length, 2)
        for (const wire of wires) {
          const end = wire.points.at(-1)
          const before = wire.points.at(-2)
          assert.ok(close(before.y, end.y), 'side-port wire enters horizontally')
          assert.ok(Math.abs(before.x - end.x) >= 12 - 0.02, 'side-port wire has a >= 12 px horizontal stub')
        }
      },
    },
    {
      name: 'ports-block',
      source: '(u, v) = matrix_mult(t, w)\n@ports v = left\nt = x * a\n@inputs x, a, w\n@outputs u, v',
      check: ({ graph, layout }) => {
        const blockGraph = graph.nodes.find(node => node.kind === 'block')
        assert.deepEqual(blockGraph.inputSides, ['left', 'top'])
        const block = layout.nodes.find(node => node.id === blockGraph.id)
        assert.deepEqual(block.ports.inputs.map(port => port.side), ['left', 'top'])
        assert.ok(closePoint(block.ports.inputs[0], { x: block.x - block.w / 2, y: block.y }), 'left port mid-left edge')
        assert.ok(closePoint(block.ports.inputs[1], { x: block.x, y: block.y - block.h / 2 }), 'top port mid-top edge')
        assert.equal(block.ports.outputs.length, 2, 'two block outputs')
      },
    },
    {
      name: 'reference-dff-controls',
      source: '@style reference\nq = DFF(acc + x, en = en, rst = rst_n, width = 8)\n@inputs x, acc, en, rst_n\n@outputs q\n@clock i_clk',
      check: ({ layout, svg }) => {
        assert.equal(layout.style, 'reference')
        const dff = layout.nodes.find(node => node.kind === 'dff')
        assert.equal(dff.w, 112)
        assert.equal(dff.h, 88)
        assert.equal(dff.clock, 'i_clk')
        assert.equal(dff.width, 8)
        assert.equal(dff.en, 'en')
        assert.equal(dff.rst, 'rst_n')
        assert.ok(svg.includes('data-style="reference"') && svg.includes('<style>'))
        assert.ok(!svg.includes(' Q '), 'sharp reference wires')
        assert.ok(!/font-weight="(?!400")/.test(svg), 'hand labels weight 400')
        assert.ok(svg.includes('>EN</text>') && svg.includes('>RST</text>') && svg.includes('>[7:0]</text>'))
        assert.equal((svg.match(/class="fd-bus-slash"/g) ?? []).length, 2)
      },
    },
  ]
  for (const c of cases) {
    const graph = pipeline.lowerProgram(pipeline.parseSource(c.source))
    const layout = layoutGraph(graph)
    const svg = renderSvg(layout)
    checkLayoutContract(layout, graph, `source ${c.name}`)
    checkSvg(svg, layout)
    c.check({ graph, layout, svg })
  }
})

// ---------------------------------------------------------------------------
// Tests: real examples through core (skipped until the compiler modules exist)
// ---------------------------------------------------------------------------

async function loadCore() {
  try {
    const mod = await import('../lib/core.mjs')
    return typeof mod.renderSource === 'function' ? mod : null
  } catch {
    return null
  }
}

async function loadLowerPipeline() {
  try {
    const [parse, lower] = await Promise.all([import('../lib/parse.mjs'), import('../lib/lower.mjs')])
    if (typeof parse.parseSource === 'function' && typeof lower.lowerProgram === 'function') {
      return { parseSource: parse.parseSource, lowerProgram: lower.lowerProgram }
    }
  } catch {
    // fall through
  }
  return null
}

test('real examples: layout contract, dimensions, DFF symbols and feedback wiring', async t => {
  const core = await loadCore()
  const pipeline = core === null ? await loadLowerPipeline() : null
  if (core === null && pipeline === null) {
    t.skip('lib/core.mjs (or parse/lower) not available yet — hand-built fixtures cover the layout engine')
    return
  }
  for (const example of EXAMPLES) {
    let graph
    let layout
    let svg
    if (core !== null) {
      const result = core.renderSource(example.source, { format: 'svg', debug: true })
      assert.equal(result.ok, true, `${example.id}: core.renderSource failed: ${JSON.stringify(result.diagnostics)}`)
      graph = result.graph
      layout = result.layout
      assert.ok(graph && layout, `${example.id}: debug payload present`)
      assert.equal(result.svg, renderSvg(layout), `${example.id}: core SVG equals direct renderSvg(layout)`)
      assert.deepEqual(layoutGraph(graph), layout, `${example.id}: core layout equals direct layoutGraph(graph)`)
      assert.equal(result.meta.width, layout.width, `${example.id}: meta width`)
      assert.equal(result.meta.height, layout.height, `${example.id}: meta height`)
      svg = result.svg
    } else {
      graph = pipeline.lowerProgram(pipeline.parseSource(example.source))
      layout = layoutGraph(graph)
      svg = renderSvg(layout)
    }
    const label = `example ${example.id}`
    checkLayoutContract(layout, graph, label)
    checkSvg(svg, layout)

    const dffCount = graph.nodes.filter(n => n.kind === 'dff').length
    const feedbackWires = layout.wires.filter(w => w.feedback)
    const dffNodes = layout.nodes.filter(n => n.kind === 'dff')
    assert.equal(dffNodes.length, dffCount, `${label}: one DFF per graph DFF`)
    assert.equal(svg.includes('D flip-flop'), dffCount > 0, `${label}: DFF symbol iff the graph has DFFs`)
    // Feedback expectations for the shipped examples.
    if (example.id === 'iir-feedback') {
      assert.equal(feedbackWires.length, 1, `${label}: one feedback loop`)
      assert.equal(feedbackWires[0].sourceNode, dffNodes[0].id, `${label}: feedback leaves the DFF`)
      const fbTarget = layout.nodes.find(n => n.id === feedbackWires[0].targetNode)
      assert.equal(fbTarget.kind, 'mul', `${label}: feedback feeds the a*y multiplier`)
      assert.ok(feedbackWires[0].points.some(p => p.x > Math.max(...layout.nodes.map(n => n.x + n.w / 2)) + 10), `${label}: feedback in the outer channel`)
      assert.ok(svg.includes('class="fd-wire fd-wire--feedback"'), `${label}: feedback class in SVG`)
    } else if (example.id === 'dff-controls') {
      // q <= s with en=en, rst=rst_n, width=8, @clock i_clk: a*q is a Q
      // feedback loop; q*b is the forward output branch.
      assert.equal(feedbackWires.length, 1, `${label}: one feedback loop (q back into a*q)`)
      assert.equal(feedbackWires[0].sourceNode, dffNodes[0].id, `${label}: feedback leaves the DFF`)
      assert.ok(svg.includes('class="fd-wire fd-wire--feedback"'), `${label}: feedback class in SVG`)
    } else {
      assert.equal(feedbackWires.length, 0, `${label}: no feedback Q edges`)
    }
    // Example-specific structure.
    if (example.id === 'root-solver') {
      assert.equal(layout.style, 'reference', `${label}: @style reference reaches the Layout`)
      assert.ok(svg.includes(`<style>${HAND_FONT_CSS}</style>`), `${label}: hand font CSS embedded once`)
      assert.ok(svg.includes('data-style="reference"'), `${label}: reference root marker`)
      assert.ok(!svg.includes(' Q '), `${label}: reference wires are sharp (no rounded bends)`)
      assert.equal(layout.nodes.filter(n => n.kind === 'input').length, 3)
      assert.equal(layout.nodes.filter(n => n.kind === 'output').length, 4)
      assert.equal(layout.wires.filter(w => w.feedback).length, 0)
      assert.ok(svg.includes('>matrix mult</text>'))
      assert.ok(svg.includes('aria-label="2nd order root"'))
      for (const label of ['root 1', 'root 2', 'Tr']) {
        assert.ok(svg.includes(`>${escapeXml(label)}</tspan>`) || svg.includes(`>${escapeXml(label)}</text>`), `output label "${label}" is real text`)
      }
      // @ports: the Graph's inputSides reach the Layout ports for every hinted
      // node (e.g. p = f0*f2 [top, right]; root1 = s*r1b [left, top]).
      let hinted = 0
      for (const gn of graph.nodes) {
        if (!Array.isArray(gn.inputSides)) continue
        hinted += 1
        const ln = layout.nodes.find(n => n.id === gn.id)
        const sides = Array.from({ length: gn.inputs.length }, (_, i) => {
          const side = gn.inputSides[i]
          return side === 'left' || side === 'right' ? side : 'top'
        })
        assert.deepEqual(ln.ports.inputs.map(port => port.side), sides, `${label}: graph inputSides mirrored on ${gn.id}`)
        assert.ok(sides.some(side => side === 'left' || side === 'right'), `${label}: @ports hint on ${gn.id} puts an input on a side`)
      }
      assert.equal(hinted, 6, `${label}: six @ports hints (p, t, s, u, root1, root2)`)
    }
    if (example.id === 'dff-controls') {
      assert.equal(dffCount, 1, `${label}: one DFF`)
      const dff = dffNodes[0]
      assert.equal(dff.clock, 'i_clk', `${label}: @clock reaches the DFF`)
      assert.equal(dff.width, 8, `${label}: width 8`)
      assert.equal(dff.en, 'en', `${label}: EN label`)
      assert.equal(dff.rst, 'rst_n', `${label}: RST label`)
      assert.equal(dff.w, LAYOUT_GEOMETRY.dffExtendedWidth, `${label}: extended DFF width`)
      assert.equal(dff.h, LAYOUT_GEOMETRY.dffExtendedHeight, `${label}: extended DFF height`)
      assert.equal(dff.ports.inputs[0].y, dff.y + LAYOUT_GEOMETRY.dffExtendedPortDy, `${label}: extended D port y`)
      assert.equal(dff.ports.outputs[0].y, dff.y + LAYOUT_GEOMETRY.dffExtendedPortDy, `${label}: extended Q port y`)
      assert.ok(svg.includes('class="fd-en-stub"') && svg.includes('class="fd-rst-stub"'), `${label}: EN/RST stubs in SVG`)
      assert.ok(svg.includes('>EN</text>') && svg.includes('>RST</text>'), `${label}: EN/RST tags in SVG`)
      assert.ok(svg.includes('>[7:0]</text>'), `${label}: [7:0] bus annotation in SVG`)
      assert.equal((svg.match(/class="fd-bus-slash"/g) ?? []).length, 2, `${label}: two bus slashes`)
      // RST label hangs below the box; horizontal runs in the corridor below
      // are pushed down by the +16 px padding (slot 0 at bottom + 38).
      const nextTop = layout.layers[dff.layer + 1]?.top
      assert.ok(Number.isFinite(nextTop), `${label}: a layer follows the DFF`)
      for (const wire of layout.wires) {
        for (let i = 1; i < wire.points.length; i += 1) {
          const a = wire.points[i - 1]
          const b = wire.points[i]
          if (close(a.y, b.y) && a.y > dff.y + dff.h / 2 + 0.01 && a.y < nextTop - 0.01) {
            const minRunY = dff.y + dff.h / 2 + LAYOUT_GEOMETRY.corridorPadTop + LAYOUT_GEOMETRY.rstCorridorExtra - 0.02
            assert.ok(a.y >= minRunY, `${label}: horizontal run at y=${a.y} clears the RST label`)
          }
        }
      }
      // Control names are labels only: not nodes, not wires, no extra ports.
      const inputNames = layout.nodes.filter(n => n.kind === 'input').map(n => n.label)
      assert.ok(!inputNames.includes('en') && !inputNames.includes('rst_n'), `${label}: EN/RST names are not input nodes`)
      assert.equal(layout.wires.length, 8, `${label}: 8 signal wires (no control nets)`)
    }
    if (example.id === 'fir-delay') {
      assert.equal(dffCount, 2, `${label}: two DFF delay taps`)
      // Forward Q edges (x[n-1], x[n-2] are delay chains, not feedback).
      for (const d of dffNodes) {
        assert.ok(layout.wires.some(w => w.sourceNode === d.id && !w.feedback && closePoint(w.points[0], d.ports.outputs[0])), `${label}: DFF Q is a forward wire`)
      }
    }
    if (example.id === 'pipeline-register') {
      assert.equal(dffCount, 1)
      assert.ok(layout.wires.some(w => w.sourceNode === dffNodes[0].id && !w.feedback), `${label}: forward Q wire`)
    }
    if (example.id === 'explicit-dff') {
      assert.equal(dffCount, 2)
      for (const d of dffNodes) {
        assert.ok(layout.wires.some(w => w.sourceNode === d.id && !w.feedback), `${label}: forward Q wire`)
      }
    }
    if (example.id === 'simple-expression') {
      assert.equal(dffCount, 0)
      assert.ok(svg.includes('>inv</text>') && svg.includes('>square</text>'))
    }
    // Preview size: the shipped examples stay compact enough for the panel.
    assert.ok(layout.width <= 1600, `${label}: width ${layout.width} <= 1600`)
    assert.ok(layout.height <= 1600, `${label}: height ${layout.height} <= 1600`)
  }
})

test('real examples: SVG text keeps every output label and the DFF clock label', async t => {
  const core = await loadCore()
  const pipeline = core === null ? await loadLowerPipeline() : null
  if (core === null && pipeline === null) {
    t.skip('compiler modules not available yet')
    return
  }
  for (const example of EXAMPLES) {
    let layout
    let svg
    if (core !== null) {
      const result = core.renderSource(example.source, { format: 'svg', debug: true })
      assert.equal(result.ok, true, `${example.id}: ${JSON.stringify(result.diagnostics)}`)
      layout = result.layout
      svg = result.svg
    } else {
      layout = layoutGraph(pipeline.lowerProgram(pipeline.parseSource(example.source)))
      svg = renderSvg(layout)
    }
    for (const node of layout.nodes.filter(n => n.kind === 'output')) {
      const plain = plainLabel(node.label ?? '')
      assert.ok(svg.includes(`aria-label="${escapeXml(plain)}"`), `${example.id}: output label "${plain}" present in aria-label`)
      assert.ok(svg.includes(`<title>${escapeXml(plain)}</title>`), `${example.id}: output label "${plain}" present in title`)
    }
    for (const node of layout.nodes.filter(n => n.kind === 'input')) {
      const plain = plainLabel(node.label ?? '')
      assert.ok(svg.includes(`aria-label="${escapeXml(plain)}"`), `${example.id}: input label "${plain}" present in aria-label`)
    }
    // Every block label line is drawn as text.
    for (const node of layout.nodes.filter(n => n.kind === 'block')) {
      for (const line of node.labelLines ?? []) {
        assert.ok(svg.includes(`>${escapeXml(line)}</text>`), `${example.id}: block line "${line}" present`)
      }
    }
  }
})

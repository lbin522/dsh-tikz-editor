/**
 * Formula Diagram — lowering: Program (AST) → Graph.
 *
 * Implements DESIGN.md §1 and §2.2:
 *   - expressions → mul / add / block nodes, CSE, division as inv + multiply,
 *     power special cases (`square`, `cube`, `inv`, `square root`, `power k`,
 *     `pow`), local constant pins and wholly-constant RHS → `const` source;
 *   - tuple destructuring → one multi-output block;
 *   - registers (`q <= expr`), `[n-k]` delay chains, explicit
 *     D()/delay()/dff()/DFF()/reg();
 *   - pure alias resolution (forward references allowed), combinational-loop
 *     detection (cycles without a DFF), liveness pruning, input/output
 *     inference, @inputs/@outputs/@label handling, warnings, size guards;
 *   - v0.2: DFF control options (`en`/`rst`/`clock`/`width`) from named
 *     arguments on DFF calls or `with ...` on `<=`; `@clock` supplies the
 *     default clock label; `@style` → `Graph.style`; `@ports` hints →
 *     per-node `inputSides` for mul/add/block inputs.
 *
 * Dependency-free ESM, no Node built-ins: this module runs in the browser.
 *
 * Lowering model (beyond the public Graph shape):
 *   - Every named definition becomes either an alias (a pure `a = b`, `a = b[n]`
 *     or unary `+` wrapped variable) or a value produced by a node. Aliases are
 *     resolved before nodes are built, so references use the ultimate name.
 *   - A reference to a defined (non-alias) name is emitted as a placeholder
 *     `@v:<name>` and rewritten to the real signal id once every definition has
 *     been lowered. This is what allows forward references and the canonical
 *     feedback form `y = x + a*y[n-1]` (the DFF's D is the placeholder for y,
 *     which resolves to the adder that consumes the DFF's Q).
 *   - `[n-k]` chains are cached per resolved base signal; `v[n-1]` and `v[n-2]`
 *     on the same base share a chain (Q1 = DFF(v), Q2 = DFF(Q1)). Explicit
 *     D()/delay()/dff()/DFF()/reg() calls always create their own DFF and
 *     never CSE. DFF control names (en/rst/clock) are labels only: they are
 *     never resolved, never become inputs and never count as references.
 *   - CSE is keyed by canonical operator + operand refs, so `a^2`/`square(a)`,
 *     `a^-1`/`inv(a)`/`a/b`'s inv, `a^(1/2)`/`sqrt(a)`, etc. share nodes.
 *     User functions, multi-output blocks and DFFs are never CSE'd.
 */

import { FormulaError, fail, warning } from './errors.mjs'
import { autoInputLabel, autoOutputLabel, humanizeFunction } from './text.mjs'

/** Size guards (DESIGN §2.2: e.g. > 4000 nodes or > 3000 statements). */
const MAX_STATEMENTS = 3000
const MAX_NODES = 4000
/** A single `[n-k]` chain longer than this is rejected as too large.
 * Long delay chains are rejected up front (before any DFF is expanded) so a
 * huge index such as `[n-1000000000]` cannot hang lowering, and so auto-layout
 * stays bounded: 16 taps is already a tall figure (~2056x2018 px), while 20
 * taps would exceed the core layout guard. */
const MAX_DELAY = 16

/**
 * Built-in single-output function blocks, mapped to their canonical CSE op.
 * Aliases (sqrt/square_root, inv/recip, inv_square/invsq) share CSE keys.
 * Any other function name becomes an arbitrary (non-CSE) block.
 */
const BUILTIN_BLOCKS = new Map([
  ['sqrt', 'sqrt'],
  ['square_root', 'sqrt'],
  ['square', 'square'],
  ['inv', 'inv'],
  ['recip', 'inv'],
  ['inv_square', 'invsq'],
  ['invsq', 'invsq'],
])

/** Explicit one-cycle DFF primitives: each call creates its own register. */
const DFF_CALLS = new Set(['D', 'delay', 'dff', 'DFF', 'reg'])

/** Default clock pin label; `@clock` overrides it for every DFF node. */
const DEFAULT_CLOCK = 'clk'
/** Maximum DFF `width` (1..MAX_WIDTH; width 1 means single-bit, no annotation). */
const MAX_WIDTH = 256
/** `@style` values accepted for `Graph.style`. */
const GRAPH_STYLES = new Set(['clean', 'reference'])

/**
 * DFF option name → normalized field. `rst`/`reset` and `clk`/`clock` are
 * aliases of the same logical option (so giving both is a duplicate).
 */
const DFF_OPTION_FIELDS = new Map([
  ['en', 'en'],
  ['rst', 'rst'],
  ['reset', 'rst'],
  ['clk', 'clock'],
  ['clock', 'clock'],
  ['width', 'width'],
])

/** Numeric literal text as written in the source (falls back to String(value)). */
function numText(expr) {
  return typeof expr.raw === 'string' ? expr.raw : String(expr.value)
}

/**
 * Recognise a (possibly unary +/− signed) numeric literal: `2`, `-2`, `+2.5`.
 * Used for whole-RHS constants, local constant pins, `1 / b`, and `power k`
 * labels. Returns { text, value } or null. Only sign is folded — no arithmetic.
 * @param {object} expr
 * @returns {{text:string, value:number}|null}
 */
function literalInfo(expr) {
  let sign = 1
  let cur = expr
  let steps = 0
  while (cur !== null && typeof cur === 'object' && cur.kind === 'unary') {
    if (cur.op === '-') sign = -sign
    cur = cur.arg
    steps += 1
    if (steps > 1000) return null
  }
  if (cur === null || typeof cur !== 'object' || cur.kind !== 'num') return null
  const raw = numText(cur)
  const value = typeof cur.value === 'number' ? cur.value : Number(raw)
  return { text: (sign < 0 ? '-' : '') + raw, value: sign * value }
}

/**
 * Constant-evaluate an expression for exponent recognition only (numeric
 * literals, unary +/−, binary + − * / ^). Variables and calls make it
 * non-constant. This is the ONLY constant folding in lowering: `a^(1/2)`,
 * `a^(1+1)`, `a^(-1)` are recognised; `2*3` in a value position is not folded.
 * @returns {{isConst:boolean, value:number}}
 */
function evalConst(expr) {
  if (expr === null || typeof expr !== 'object') return { isConst: false, value: 0 }
  switch (expr.kind) {
    case 'num': {
      const value = typeof expr.value === 'number' ? expr.value : Number(numText(expr))
      return { isConst: true, value }
    }
    case 'unary': {
      const inner = evalConst(expr.arg)
      if (!inner.isConst) return { isConst: false, value: 0 }
      return { isConst: true, value: expr.op === '-' ? -inner.value : inner.value }
    }
    case 'binary': {
      const left = evalConst(expr.left)
      if (!left.isConst) return { isConst: false, value: 0 }
      const right = evalConst(expr.right)
      if (!right.isConst) return { isConst: false, value: 0 }
      switch (expr.op) {
        case '+': return { isConst: true, value: left.value + right.value }
        case '-': return { isConst: true, value: left.value - right.value }
        case '*': return { isConst: true, value: left.value * right.value }
        case '/': return { isConst: true, value: left.value / right.value }
        case '^': return { isConst: true, value: Math.pow(left.value, right.value) }
        default: return { isConst: false, value: 0 }
      }
    }
    default:
      return { isConst: false, value: 0 }
  }
}

/**
 * Text for a `power k` block label: raw signed literal when the exponent is a
 * literal (`4`, `-2`, `1e-3`), otherwise the evaluated value (`4` for `2*2`).
 */
function formatPowerExponent(value, expr) {
  const lit = literalInfo(expr)
  if (lit !== null) return lit.text
  if (Number.isInteger(value) && Math.abs(value) < 1e21) return String(value)
  return String(Number(value.toPrecision(12)))
}

/**
 * If `expr` is a pure alias right-hand side — a bare variable, `[n]`-indexed
 * variable, or unary `+` wrapping one — return the target name; else null.
 * `[n-k]` (k > 0) is a delay chain, not an alias.
 */
function aliasTargetOf(expr) {
  let cur = expr
  let steps = 0
  while (cur !== null && typeof cur === 'object' && cur.kind === 'unary' && cur.op === '+') {
    cur = cur.arg
    steps += 1
    if (steps > 1000) return null
  }
  if (cur !== null && typeof cur === 'object' && cur.kind === 'var') {
    const offset = cur.index === null || cur.index === undefined ? 0 : cur.index.offset
    if (offset === 0) return cur.name
  }
  return null
}

/** 1-based source position of a node/expr, falling back to the statement. */
function positionOf(value, fallbackLine, fallbackColumn) {
  const line = Number.isInteger(value?.line) && value.line > 0 ? value.line : fallbackLine
  const column = Number.isInteger(value?.column) && value.column > 0 ? value.column : fallbackColumn
  return { line, column }
}

/** True when a call expression carries any named arguments (empty list = none). */
function hasNamedArgs(expr) {
  if (expr === null || typeof expr !== 'object') return false
  return expr.namedArgs !== undefined && expr.namedArgs !== null
    && !(Array.isArray(expr.namedArgs) && expr.namedArgs.length === 0)
}

/**
 * Validate and normalize DFF control options from either a call's `namedArgs`
 * or a `<=` statement's `with` options. Returns {} for absent/empty lists, or
 * { en?, rst?, clock?, width? }. All errors are `lower/bad-option` at the
 * option's position (the option name token; falls back to the statement/call).
 *
 *   - en / rst / reset / clk / clock: value must be a bare identifier (`var`
 *     without an index) and is a pin LABEL only — never resolved or added to
 *     the graph.
 *   - width: value must be an integer-valued numeric literal (`kind:'num'` with
 *     an integer value) from 1 to 256. So `8`, `8.0` and `1e1` are accepted;
 *     `-1`, `2+2`, a variable, `8.5`, `0` and `257` are rejected.
 *   - Unknown names and duplicate logical options (en twice, rst+reset,
 *     clk+clock, width twice) are rejected.
 * @param {Array<{name:string, value:object, line?:number, column?:number}>|undefined|null} optionList
 * @param {number|null} [fallbackLine]
 * @param {number|null} [fallbackColumn]
 * @returns {{en?:string, rst?:string, clock?:string, width?:number}}
 */
function normalizeDffOptions(optionList, fallbackLine = null, fallbackColumn = null) {
  const out = {}
  if (optionList === undefined || optionList === null) return out
  if (!Array.isArray(optionList)) {
    fail('lower/bad-option', 'DFF options must be a list of name = value pairs', fallbackLine, fallbackColumn)
  }
  const seen = new Map() // normalized field -> original option name
  for (const option of optionList) {
    if (option === null || typeof option !== 'object') {
      fail('lower/bad-option', 'malformed DFF option', fallbackLine, fallbackColumn)
    }
    const p = positionOf(option, fallbackLine, fallbackColumn)
    const name = option.name
    const field = DFF_OPTION_FIELDS.get(name)
    if (field === undefined) {
      fail('lower/bad-option', `unknown DFF option '${String(name)}' (supported: en, rst, reset, clk, clock, width)`, p.line, p.column)
    }
    if (seen.has(field)) {
      const first = seen.get(field)
      const detail = first === name ? '' : ` (it aliases '${first}')`
      fail('lower/bad-option', `duplicate DFF option '${name}'${detail}`, p.line, p.column)
    }
    seen.set(field, name)
    const value = option.value
    if (field === 'width') {
      const valueObject = value !== null && typeof value === 'object'
      if (!valueObject || value.kind !== 'num' || !Number.isInteger(value.value) || value.value < 1 || value.value > MAX_WIDTH) {
        fail('lower/bad-option', `width must be an integer numeric literal from 1 to ${MAX_WIDTH}`, p.line, p.column)
      }
      out.width = value.value
    } else {
      const isBareIdentifier = value !== null && typeof value === 'object' && value.kind === 'var'
        && (value.index === null || value.index === undefined)
      if (!isBareIdentifier) {
        fail('lower/bad-option', `'${name}' must be a bare identifier: it is a pin label, not an expression`, p.line, p.column)
      }
      out[field] = value.name
    }
  }
  return out
}

/**
 * Lower a parsed Program to a Graph.
 * @param {object} program - Program AST from parse.mjs
 * @returns {object} Graph (DESIGN §2.2 + v0.2 fields style/clock/dff options/inputSides)
 * @throws {FormulaError} lower/* errors (and defensive parse/invalid-index)
 */
export function lowerProgram(program) {
  try {
    return lowerProgramImpl(program)
  } catch (error) {
    // A pathologically deep expression can exhaust the JS call stack; report it
    // as a size error instead of leaking a RangeError to the UI.
    if (error instanceof RangeError) {
      throw new FormulaError('lower/too-large', 'the design is too deeply nested or too large to lower')
    }
    throw error
  }
}

function lowerProgramImpl(program) {
  if (program === null || typeof program !== 'object') {
    fail('lower/empty', 'the program has no statements')
  }
  const title = typeof program.title === 'string' ? program.title : ''
  const statements = Array.isArray(program.statements) ? program.statements : []
  const directives = program.directives !== null && typeof program.directives === 'object' ? program.directives : {}

  if (statements.length === 0) fail('lower/empty', 'the program has no statements')
  if (statements.length > MAX_STATEMENTS) {
    fail('lower/too-large', `the program has more than ${MAX_STATEMENTS} statements`)
  }

  // -------------------------------------------------------------------------
  // v0.2 graph-level directives: @style, @clock, @ports. The parser validates
  // directive syntax/values; lowering is strict for hand-built ASTs too.
  // -------------------------------------------------------------------------
  let graphStyle = 'clean'
  if (directives.style !== null && directives.style !== undefined) {
    if (!GRAPH_STYLES.has(directives.style)) {
      fail('lower/bad-option', `@style must be 'clean' or 'reference' (got '${String(directives.style)}')`)
    }
    graphStyle = directives.style
  }
  let graphClock = DEFAULT_CLOCK
  if (directives.clock !== null && directives.clock !== undefined) {
    if (typeof directives.clock !== 'string' || directives.clock === '') {
      fail('lower/bad-option', '@clock must be an identifier')
    }
    graphClock = directives.clock
  }
  let portHints = []
  if (directives.ports !== null && directives.ports !== undefined) {
    if (!Array.isArray(directives.ports)) fail('lower/bad-ports', '@ports must be a list of port hints')
    portHints = directives.ports
  }

  // -------------------------------------------------------------------------
  // Phase A — validate statements, collect definitions, aliases and references.
  // -------------------------------------------------------------------------
  const defs = new Map() // name -> { kind:'comb'|'reg'|'tuple'|'alias', stmtIndex, target, stmt, line, column }
  const defOrder = [] // definition order, tuple targets left-to-right
  const aliasTarget = new Map() // alias name -> immediate target name
  const refsByStmt = [] // stmtIndex -> Set<referenced variable name>
  const firstUse = new Map() // name -> { line, column } of first source use
  const firstUseOrder = [] // referenced names in order of first use
  const stmtInfos = []

  const noteUse = (name, line, column) => {
    if (firstUse.has(name)) return
    firstUse.set(name, {
      line: Number.isInteger(line) && line > 0 ? line : null,
      column: Number.isInteger(column) && column > 0 ? column : null,
    })
    firstUseOrder.push(name)
  }

  const walkExpr = (expr, refs) => {
    if (expr === null || typeof expr !== 'object') return
    switch (expr.kind) {
      case 'var':
        refs.add(expr.name)
        noteUse(expr.name, expr.line, expr.column)
        break
      case 'call':
        for (const arg of Array.isArray(expr.args) ? expr.args : []) walkExpr(arg, refs)
        break
      case 'unary':
        walkExpr(expr.arg, refs)
        break
      case 'binary':
        walkExpr(expr.left, refs)
        walkExpr(expr.right, refs)
        break
      default:
        break
    }
  }

  for (let i = 0; i < statements.length; i += 1) {
    const stmt = statements[i]
    if (stmt === null || typeof stmt !== 'object') throw new Error('lower: malformed statement')
    const op = stmt.op
    if (op !== '=' && op !== '<=') throw new Error(`lower: unsupported statement operator '${String(op)}'`)
    if (stmt.kind !== undefined && stmt.kind !== 'assign') throw new Error('lower: unsupported statement kind')
    const targets = Array.isArray(stmt.targets) ? stmt.targets : []
    if (targets.length === 0) throw new Error('lower: statement without targets')
    const stmtLine = Number.isInteger(stmt.line) && stmt.line > 0 ? stmt.line : null
    const stmtColumn = Number.isInteger(stmt.column) && stmt.column > 0 ? stmt.column : null
    const expr = stmt.expr

    // --- LHS validation (the parser accepts these forms and leaves them to us).
    if (op === '<=') {
      // `<=` is only allowed with one bare identifier target: no tuple, no [n].
      if (targets.length > 1) {
        fail('lower/register-tuple', "'<=' needs exactly one target; tuple targets cannot be registers", stmtLine, stmtColumn)
      }
      const target = targets[0]
      if (target.index !== null && target.index !== undefined) {
        const p = positionOf(target, stmtLine, stmtColumn)
        fail('lower/register-indexed', "'<=' target cannot carry an index", p.line, p.column)
      }
    } else if (targets.length > 1) {
      // Tuple destructuring: targets are bare identifiers (even [n] is rejected),
      // and the RHS must be exactly one function call.
      for (const target of targets) {
        if (target.index !== null && target.index !== undefined) {
          const p = positionOf(target, stmtLine, stmtColumn)
          fail('lower/lhs-index', 'tuple targets cannot carry an index', p.line, p.column)
        }
      }
      if (expr === null || typeof expr !== 'object' || expr.kind !== 'call') {
        fail('lower/tuple-requires-call', 'a tuple assignment needs exactly one function call on the right-hand side', stmtLine, stmtColumn)
      }
      if (BUILTIN_BLOCKS.has(expr.name) || DFF_CALLS.has(expr.name)) {
        const p = positionOf(expr, stmtLine, stmtColumn)
        fail('lower/tuple-targets-count', `'${expr.name}' produces 1 output, but ${targets.length} targets were given`, p.line, p.column)
      }
      if (hasNamedArgs(expr)) {
        const p = positionOf(expr, stmtLine, stmtColumn)
        fail('lower/bad-option', `named arguments are only supported on DFF primitives (D, delay, dff, DFF, reg); '${String(expr.name)}' is not a DFF`, p.line, p.column)
      }
    } else {
      // Single target: only `[n]` (offset 0) is allowed as a reminder.
      const target = targets[0]
      const idx = target.index
      if (idx !== null && idx !== undefined && idx.offset !== 0) {
        const p = positionOf(target, stmtLine, stmtColumn)
        fail('lower/lhs-index', "an assignment target may only use '[n]' as a reminder; delays belong on the right-hand side", p.line, p.column)
      }
    }

    // --- Register options (`<= ... with ...`). Only a `<=` statement creates a
    // register; options on any other statement are rejected as non-DFF use.
    let registerOptions = {}
    if (stmt.options !== undefined && stmt.options !== null) {
      if (!Array.isArray(stmt.options)) {
        fail('lower/bad-option', "register options ('with') must be a list of name = value pairs", stmtLine, stmtColumn)
      }
      if (stmt.options.length > 0) {
        if (op !== '<=') {
          fail('lower/bad-option', "register options ('with') are only allowed on '<=' register statements", stmtLine, stmtColumn)
        }
        registerOptions = normalizeDffOptions(stmt.options, stmtLine, stmtColumn)
      }
    }

    // --- References (for output inference / first-use order) and aliases.
    // Named-argument values and `with` option values are pin LABELS, not graph
    // references, so walkExpr deliberately does not visit them.
    const aliasName = op === '=' && targets.length === 1 ? aliasTargetOf(expr) : null
    const stmtRefs = new Set()
    walkExpr(expr, stmtRefs)
    refsByStmt[i] = stmtRefs

    for (const target of targets) {
      const name = target.name
      if (typeof name !== 'string' || name === '') throw new Error('lower: malformed target')
      const p = positionOf(target, stmtLine, stmtColumn)
      if (defs.has(name)) {
        fail('lower/duplicate-definition', `duplicate definition of '${name}'`, p.line, p.column)
      }
      let kind
      if (op === '<=') kind = 'reg'
      else if (targets.length > 1) kind = 'tuple'
      else if (aliasName !== null) kind = 'alias'
      else kind = 'comb'
      defs.set(name, { kind, stmtIndex: i, target, stmt, line: stmtLine, column: stmtColumn })
      defOrder.push(name)
      if (kind === 'alias') aliasTarget.set(name, aliasName)
    }
    stmtInfos.push({ stmt, op, expr, targets, names: targets.map(target => target.name), stmtLine, stmtColumn, registerOptions })
  }

  // --- Resolve pure alias chains. Cycles made only of aliases are `alias-cycle`;
  // cycles that pass through a real node are caught later as combinational loops.
  const aliasUltimate = new Map() // alias name -> ultimate (non-alias defined or free) name
  for (const name of defOrder) {
    if (defs.get(name).kind !== 'alias') continue
    if (aliasUltimate.has(name)) continue
    const path = []
    const indexInPath = new Map()
    let cur = name
    for (;;) {
      const def = defs.get(cur)
      if (def === undefined || def.kind !== 'alias') break
      if (aliasUltimate.has(cur)) {
        cur = aliasUltimate.get(cur)
        break
      }
      if (indexInPath.has(cur)) {
        const start = indexInPath.get(cur)
        const cycle = path.slice(start).concat(cur)
        const entry = defs.get(cycle[0])
        const p = entry.target !== undefined ? positionOf(entry.target, entry.line, entry.column) : { line: entry.line, column: entry.column }
        fail('lower/alias-cycle', `alias cycle: ${cycle.join(' → ')}`, p.line, p.column)
      }
      indexInPath.set(cur, path.length)
      path.push(cur)
      cur = aliasTarget.get(cur)
    }
    for (const aliasName of path) aliasUltimate.set(aliasName, cur)
  }

  // Free variables: referenced but never on a LHS (whether or not delayed).
  const freeVars = firstUseOrder.filter(name => !defs.has(name))

  // -------------------------------------------------------------------------
  // Phase B — build nodes with `@v:<name>` placeholders for defined values.
  // -------------------------------------------------------------------------
  const nodes = []
  const nodeById = new Map()
  const nodeMeta = new Map() // nodeId -> { line, column, vars:Set<name> }
  const signalOwner = new Map() // signal id -> producing node id
  let nodeSeq = 0

  const allocNode = (fields, meta, outputCount = 1) => {
    if (nodes.length >= MAX_NODES) {
      fail('lower/too-large', `the design is too large: more than ${MAX_NODES} nodes`, meta?.line ?? null, meta?.column ?? null)
    }
    nodeSeq += 1
    const id = `n${nodeSeq}`
    const outputs = outputCount === 1
      ? [`s${nodeSeq}`]
      : Array.from({ length: outputCount }, (_, index) => `s${nodeSeq}_${index}`)
    const node = { id, ...fields, outputs }
    nodes.push(node)
    nodeById.set(id, node)
    nodeMeta.set(id, {
      line: Number.isInteger(meta?.line) && meta.line > 0 ? meta.line : null,
      column: Number.isInteger(meta?.column) && meta.column > 0 ? meta.column : null,
      vars: new Set(),
    })
    for (const signal of outputs) signalOwner.set(signal, id)
    return node
  }

  // Input nodes: one per free variable, in first-use order (reordered at the end
  // to the final Graph.inputs order). Created even if they end up dead/pruned.
  const inputNodes = new Map() // name -> { node, signal }
  for (const name of freeVars) {
    const pos = firstUse.get(name) ?? { line: null, column: null }
    const node = allocNode({ kind: 'input', label: autoInputLabel(name), labelKind: 'math', inputs: [] }, pos, 1)
    inputNodes.set(name, { node, signal: node.outputs[0] })
  }

  let ctx = { line: null, column: null }
  const cse = new Map() // key -> node (ops and CSE'd builtin blocks share one map; keys are namespaced)
  const delayChains = new Map() // base signal (placeholder or input signal) -> [Q1, Q2, ...]
  const varSignals = new Map() // non-alias defined name -> signal (real node output, or a placeholder in the unreachable late-alias case)

  const refKey = ref => (ref.const !== undefined ? `c:${ref.const}` : `s:${ref.signal}`)

  const addNameToSignal = (signal, name) => {
    const owner = signalOwner.get(signal)
    if (owner !== undefined) nodeMeta.get(owner).vars.add(name)
  }

  /** Reference for a variable: placeholder for a defined name, signal for a free input. */
  const baseSignal = name => {
    let resolved = name
    if (defs.has(resolved) && defs.get(resolved).kind === 'alias') resolved = aliasUltimate.get(resolved)
    if (defs.has(resolved)) {
      if (defs.get(resolved).kind === 'alias') throw new Error(`lower: alias '${name}' was not resolved`)
      return `@v:${resolved}`
    }
    const input = inputNodes.get(resolved)
    if (input === undefined) throw new Error(`lower: unresolved variable '${name}'`)
    return input.signal
  }

  /** Extend/get the cached DFF chain for `base`; returns the Q of the k-th DFF. */
  const delaySignal = (base, k) => {
    let chain = delayChains.get(base)
    if (chain === undefined) {
      chain = []
      delayChains.set(base, chain)
    }
    while (chain.length < k) {
      const d = chain.length === 0 ? { signal: base } : { signal: chain[chain.length - 1] }
      // Delay-chain DFFs always use the default clock, no en/rst and width 1.
      const dff = createDff(d, {})
      chain.push(dff.outputs[0])
    }
    return chain[k - 1]
  }

  /** CSE'd arithmetic node: add '+' / sub '−' / neg '−' (one input) / mul '×'. */
  const cseOpNode = (op, symbol, refs) => {
    const key = JSON.stringify([op, ...refs.map(refKey)])
    const hit = cse.get(key)
    if (hit !== undefined) return hit
    let node
    if (op === 'mul') node = allocNode({ kind: 'mul', symbol: '×', inputs: refs }, ctx, 1)
    else node = allocNode({ kind: 'add', symbol, inputs: refs }, ctx, 1)
    cse.set(key, node)
    return node
  }

  /** CSE'd single-output block; labels/style come from the called name. */
  const makeCseBlock = (keyParts, calledName, inputs) => {
    const key = JSON.stringify(['block', ...keyParts])
    const hit = cse.get(key)
    if (hit !== undefined) return hit
    const { lines, blockStyle } = humanizeFunction(calledName)
    const node = allocNode({ kind: 'block', labelLines: lines, blockStyle, inputs }, ctx, 1)
    cse.set(key, node)
    return node
  }

  /** Arbitrary user function block: never CSE'd. */
  const makeBlockNoCse = (name, inputs, outputCount) => {
    const { lines, blockStyle } = humanizeFunction(name)
    return allocNode({ kind: 'block', labelLines: lines, blockStyle, inputs }, ctx, outputCount)
  }

  /**
   * Create a DFF node. `clock` and `width` are always present; `en`/`rst` only
   * when given (they are labels, not signals). `[n-k]` chains call this with {}
   * to get the default clock, no en/rst and width 1.
   */
  const createDff = (d, options) => {
    const node = allocNode({ kind: 'dff', inputs: [d] }, ctx, 1)
    node.clock = options.clock !== undefined ? options.clock : graphClock
    node.width = options.width !== undefined ? options.width : 1
    if (options.en !== undefined) node.en = options.en
    if (options.rst !== undefined) node.rst = options.rst
    return node
  }

  const lowerCall = expr => {
    const name = expr.name
    const args = Array.isArray(expr.args) ? expr.args : []
    const p = positionOf(expr, ctx.line, ctx.column)

    if (DFF_CALLS.has(name)) {
      // Positional arity keeps the existing unsupported-call code; the single
      // positional argument is D and the named arguments are control options.
      if (args.length !== 1) {
        fail('lower/unsupported-call', `'${name}()' takes exactly one positional D argument, got ${args.length}`, p.line, p.column)
      }
      const options = normalizeDffOptions(expr.namedArgs, p.line, p.column)
      const d = lowerExpr(args[0])
      const dff = createDff(d, options)
      return { signal: dff.outputs[0] }
    }

    // Named arguments are DFF options only; any other call rejects them.
    if (hasNamedArgs(expr)) {
      fail('lower/bad-option', `named arguments are only supported on DFF primitives (D, delay, dff, DFF, reg); '${String(name)}' is not a DFF`, p.line, p.column)
    }

    const op = BUILTIN_BLOCKS.get(name)
    if (op !== undefined) {
      if (args.length !== 1) {
        fail('lower/unsupported-call', `'${name}()' takes exactly one argument, got ${args.length}`, p.line, p.column)
      }
      const arg = lowerExpr(args[0])
      const block = makeCseBlock([op, refKey(arg)], name, [arg])
      return { signal: block.outputs[0] }
    }

    // Any other function: single-output block labelled from the name, not CSE'd.
    const argRefs = args.map(arg => lowerExpr(arg))
    const block = makeBlockNoCse(name, argRefs, 1)
    return { signal: block.outputs[0] }
  }

  const lowerBinary = expr => {
    const op = expr.op
    switch (op) {
      case '+': {
        const left = lowerExpr(expr.left)
        const right = lowerExpr(expr.right)
        return { signal: cseOpNode('add', '+', [left, right]).outputs[0] }
      }
      case '-': {
        const left = lowerExpr(expr.left)
        const right = lowerExpr(expr.right)
        return { signal: cseOpNode('sub', '−', [left, right]).outputs[0] }
      }
      case '*': {
        const left = lowerExpr(expr.left)
        const right = lowerExpr(expr.right)
        return { signal: cseOpNode('mul', '×', [left, right]).outputs[0] }
      }
      case '/': {
        // `1 / b` → inv(b) block only. A signed literal 1 counts as 1.
        const leftLit = literalInfo(expr.left)
        if (leftLit !== null && leftLit.value === 1) {
          const right = lowerExpr(expr.right)
          const inv = makeCseBlock(['inv', refKey(right)], 'inv', [right])
          return { signal: inv.outputs[0] }
        }
        // `a / b` → mul(a, inv(b)); inv shared with every other inv(b).
        const left = lowerExpr(expr.left)
        const right = lowerExpr(expr.right)
        const inv = makeCseBlock(['inv', refKey(right)], 'inv', [right])
        const mul = cseOpNode('mul', '×', [left, { signal: inv.outputs[0] }])
        return { signal: mul.outputs[0] }
      }
      case '^': {
        const base = lowerExpr(expr.left)
        const exponent = evalConst(expr.right)
        if (exponent.isConst && Number.isFinite(exponent.value)) {
          const value = exponent.value
          if (value === 2) return { signal: makeCseBlock(['square', refKey(base)], 'square', [base]).outputs[0] }
          if (value === 3) return { signal: makeCseBlock(['cube', refKey(base)], 'cube', [base]).outputs[0] }
          if (value === -1) return { signal: makeCseBlock(['inv', refKey(base)], 'inv', [base]).outputs[0] }
          if (value === 0.5) return { signal: makeCseBlock(['sqrt', refKey(base)], 'sqrt', [base]).outputs[0] }
          const text = formatPowerExponent(value, expr.right)
          return { signal: makeCseBlock(['power', text, refKey(base)], `power ${text}`, [base]).outputs[0] }
        }
        // Symbolic exponent (or a non-finite constant): `pow` with two inputs.
        const exp = lowerExpr(expr.right)
        const block = makeCseBlock(['pow', refKey(base), refKey(exp)], 'pow', [base, exp])
        return { signal: block.outputs[0] }
      }
      default:
        throw new Error(`lower: unsupported binary operator '${String(op)}'`)
    }
  }

  const lowerExpr = expr => {
    if (expr === null || typeof expr !== 'object') throw new Error('lower: malformed expression')
    switch (expr.kind) {
      case 'num':
        return { const: numText(expr) }
      case 'var': {
        let offset = 0
        if (expr.index !== null && expr.index !== undefined) {
          offset = expr.index.offset
          if (!Number.isInteger(offset) || offset < 0) {
            const p = positionOf(expr, ctx.line, ctx.column)
            fail('parse/invalid-index', 'invalid delay index', p.line, p.column)
          }
        }
        const base = baseSignal(expr.name)
        if (offset === 0) return { signal: base }
        if (offset > MAX_DELAY) {
          const p = positionOf(expr, ctx.line, ctx.column)
          fail('lower/too-large', `delay [n-${offset}] is too large (limit ${MAX_DELAY})`, p.line, p.column)
        }
        return { signal: delaySignal(base, offset) }
      }
      case 'unary': {
        if (expr.op === '+') return lowerExpr(expr.arg) // unary + is folded away
        if (expr.op !== '-') throw new Error(`lower: unsupported unary operator '${String(expr.op)}'`)
        // `-<literal>` folds its sign into the constant pin text (e.g. `-2`).
        const lit = literalInfo(expr)
        if (lit !== null) return { const: lit.text }
        const arg = lowerExpr(expr.arg)
        return { signal: cseOpNode('neg', '−', [arg]).outputs[0] }
      }
      case 'binary':
        return lowerBinary(expr)
      case 'call':
        return lowerCall(expr)
      default:
        throw new Error(`lower: unsupported expression kind '${String(expr.kind)}'`)
    }
  }

  /**
   * Lower a statement RHS: a wholly-constant RHS (a signed numeric literal, or
   * anything that reduces to one) becomes a `const` source node; everything
   * else is lowered structurally (numeric operands become local const pins).
   */
  const lowerRhsValue = expr => {
    const lit = literalInfo(expr)
    if (lit !== null) {
      const node = allocNode({ kind: 'const', label: lit.text, inputs: [] }, ctx, 1)
      return { signal: node.outputs[0] }
    }
    const ref = lowerExpr(expr)
    if (ref.const !== undefined) {
      const node = allocNode({ kind: 'const', label: ref.const, inputs: [] }, ctx, 1)
      return { signal: node.outputs[0] }
    }
    return ref
  }

  for (const info of stmtInfos) {
    const { op, expr, targets, names, stmtLine, stmtColumn, registerOptions } = info
    ctx = { line: stmtLine, column: stmtColumn }

    if (op === '<=') {
      // Register: q is the DFF Q output, the RHS is D. References to q in the
      // RHS are placeholders that resolve to this DFF's Q (a loop through DFF).
      const name = names[0]
      const d = lowerRhsValue(expr)
      const dff = createDff(d, info.registerOptions)
      varSignals.set(name, dff.outputs[0])
      nodeMeta.get(dff.id).vars.add(name)
      continue
    }

    if (targets.length > 1) {
      // Tuple destructuring: one multi-output block, never CSE'd.
      const call = expr
      const argRefs = (Array.isArray(call.args) ? call.args : []).map(arg => lowerExpr(arg))
      const block = makeBlockNoCse(call.name, argRefs, targets.length)
      for (let t = 0; t < targets.length; t += 1) {
        const name = names[t]
        const signal = block.outputs[t]
        varSignals.set(name, signal)
        nodeMeta.get(block.id).vars.add(name)
      }
      continue
    }

    const name = names[0]
    if (defs.get(name).kind === 'alias') continue // resolved through aliasUltimate
    const value = lowerRhsValue(expr)
    varSignals.set(name, value.signal)
    addNameToSignal(value.signal, name)
  }

  // -------------------------------------------------------------------------
  // Phase C — resolve placeholders to real signals, then detect combinational
  // loops on the resolved graph (cycles made only of non-DFF nodes).
  // -------------------------------------------------------------------------
  const resolveSignal = signal => {
    let cur = signal
    const seen = new Set()
    while (typeof cur === 'string' && cur.startsWith('@v:')) {
      if (seen.has(cur)) fail('lower/alias-cycle', `alias cycle involving '${cur.slice(3)}'`)
      seen.add(cur)
      const name = cur.slice(3)
      const target = varSignals.get(name)
      if (target === undefined) throw new Error(`lower: unresolved definition '${name}'`)
      cur = target
    }
    return cur
  }

  for (const node of nodes) {
    if (node.kind === 'input' || node.kind === 'const') continue
    node.inputs = node.inputs.map(ref => (
      ref.const !== undefined ? { const: ref.const } : { signal: resolveSignal(ref.signal) }
    ))
  }

  function findCombinationalCycle() {
    // An edge A → B means node A's output feeds node B; DFF nodes break cycles,
    // so a combinational loop is exactly a cycle in the non-DFF subgraph.
    const nodeIndex = new Map()
    nodes.forEach((node, index) => nodeIndex.set(node.id, index))
    const adj = new Map()
    for (const node of nodes) {
      if (node.kind === 'dff') continue
      const preds = new Set()
      for (const ref of node.inputs) {
        if (ref.const !== undefined) continue
        const owner = signalOwner.get(ref.signal)
        if (owner === undefined) continue
        if (nodeById.get(owner).kind === 'dff') continue
        preds.add(owner)
      }
      const sorted = [...preds].sort((a, b) => nodeIndex.get(a) - nodeIndex.get(b))
      for (const pred of sorted) {
        let list = adj.get(pred)
        if (list === undefined) {
          list = []
          adj.set(pred, list)
        }
        list.push(node.id)
      }
    }

    const WHITE = 0
    const GRAY = 1
    const BLACK = 2
    const color = new Map()
    for (const start of nodes) {
      if (start.kind === 'dff') continue
      if ((color.get(start.id) ?? WHITE) !== WHITE) continue
      color.set(start.id, GRAY)
      const parent = new Map([[start.id, null]])
      const stack = [{ id: start.id, next: 0 }]
      while (stack.length > 0) {
        const frame = stack[stack.length - 1]
        const neighbours = adj.get(frame.id) ?? []
        if (frame.next < neighbours.length) {
          const next = neighbours[frame.next]
          frame.next += 1
          const c = color.get(next) ?? WHITE
          if (c === GRAY) {
            // Back edge frame.id → next: rebuild the cycle next → ... → frame.id.
            const cycle = [frame.id]
            let cur = frame.id
            while (cur !== next) {
              cur = parent.get(cur)
              if (cur === null || cur === undefined) break
              cycle.push(cur)
            }
            cycle.reverse()
            return cycle
          }
          if (c === WHITE) {
            color.set(next, GRAY)
            parent.set(next, frame.id)
            stack.push({ id: next, next: 0 })
          }
        } else {
          color.set(frame.id, BLACK)
          stack.pop()
        }
      }
    }
    return null
  }

  {
    const cycle = findCombinationalCycle()
    if (cycle !== null && cycle.length > 0) {
      const nodeIndex = new Map()
      nodes.forEach((node, index) => nodeIndex.set(node.id, index))
      const names = []
      const seen = new Set()
      for (const id of cycle) {
        for (const name of nodeMeta.get(id)?.vars ?? []) {
          if (!seen.has(name)) {
            seen.add(name)
            names.push(name)
          }
        }
      }
      const sorted = cycle.slice().sort((a, b) => nodeIndex.get(a) - nodeIndex.get(b))
      const meta = nodeMeta.get(sorted[0]) ?? nodeMeta.get(cycle[0])
      const involved = names.length > 0 ? names.join(', ') : 'an expression'
      fail('lower/combinational-loop', `combinational loop involving ${involved}`, meta?.line ?? null, meta?.column ?? null)
    }
  }

  /** Final signal for a defined or free name (aliases followed to the real signal). */
  const signalOfName = name => {
    const def = defs.get(name)
    if (def === undefined) {
      const input = inputNodes.get(name)
      if (input === undefined) throw new Error(`lower: unresolved variable '${name}'`)
      return input.signal
    }
    if (def.kind === 'alias') {
      const ultimate = aliasUltimate.get(name)
      if (ultimate === undefined) throw new Error(`lower: alias '${name}' was not resolved`)
      if (defs.has(ultimate)) return resolveSignal(varSignals.get(ultimate))
      const input = inputNodes.get(ultimate)
      if (input === undefined) throw new Error(`lower: unresolved alias target '${ultimate}'`)
      return input.signal
    }
    return resolveSignal(varSignals.get(name))
  }

  // -------------------------------------------------------------------------
  // v0.2 @ports hints: validate target + sides against the built node graph,
  // then attach `inputSides` to the hinted mul/add/block nodes at assembly.
  // Runs after combinational-loop detection and before output selection.
  // -------------------------------------------------------------------------
  const nodeSides = new Map() // nodeId -> normalized sides array (length = node.inputs.length)
  for (const entry of portHints) {
    if (entry === null || typeof entry !== 'object') fail('lower/bad-ports', 'malformed @ports hint', null, null)
    const p = positionOf(entry, null, null)
    const name = entry.name
    const def = typeof name === 'string' ? defs.get(name) : undefined
    if (def === undefined) {
      const why = firstUse.has(name) ? 'it is an input, not a node' : 'it is not a defined variable'
      fail('lower/bad-ports', `@ports target '${String(name)}' cannot be hinted: ${why}`, p.line, p.column)
    }
    if (def.kind === 'alias') {
      fail('lower/bad-ports', `@ports target '${name}' is an alias; hint the variable that produces the node instead`, p.line, p.column)
    }
    const signal = signalOfName(name)
    const ownerId = signalOwner.get(signal)
    const node = ownerId !== undefined ? nodeById.get(ownerId) : undefined
    if (node === undefined) throw new Error(`lower: @ports target '${name}' has no producing node`)
    if (node.kind === 'dff') {
      fail('lower/bad-ports', `@ports target '${name}' is a DFF; DFF ports are fixed (D left, Q right; en/rst/clk are labels)`, p.line, p.column)
    }
    if (node.kind === 'const') {
      fail('lower/bad-ports', `@ports target '${name}' is a constant source; only mul/add/block inputs can be hinted`, p.line, p.column)
    }
    if (node.kind !== 'mul' && node.kind !== 'add' && node.kind !== 'block') {
      fail('lower/bad-ports', `@ports target '${name}' does not address a mul, add or block node`, p.line, p.column)
    }
    const rawSides = Array.isArray(entry.sides) ? entry.sides : []
    if (rawSides.length === 0) {
      fail('lower/bad-ports', `@ports for '${name}' must give at least one side (top, left, right or auto)`, p.line, p.column)
    }
    const normalized = []
    for (const rawSide of rawSides) {
      if (rawSide === 'auto' || rawSide === 'top') normalized.push('top')
      else if (rawSide === 'left' || rawSide === 'right') normalized.push(rawSide)
      else fail('lower/bad-ports', `@ports for '${name}' uses unknown side '${String(rawSide)}' (expected top, left, right or auto)`, p.line, p.column)
    }
    if (normalized.length > node.inputs.length) {
      fail('lower/bad-ports', `@ports for '${name}' gives ${normalized.length} sides but the node has ${node.inputs.length} input${node.inputs.length === 1 ? '' : 's'}`, p.line, p.column)
    }
    while (normalized.length < node.inputs.length) normalized.push('top')
    const existing = nodeSides.get(ownerId)
    if (existing === undefined) {
      nodeSides.set(ownerId, normalized)
    } else {
      let same = existing.length === normalized.length
      if (same) {
        for (let index = 0; index < existing.length; index += 1) {
          if (existing[index] !== normalized[index]) {
            same = false
            break
          }
        }
      }
      if (!same) {
        fail('lower/bad-ports', `@ports hints for '${name}' conflict with another hint on the same node; one node accepts only one side list`, p.line, p.column)
      }
    }
  }

  // -------------------------------------------------------------------------
  // Phase D — select outputs, prune dead code, infer/validate inputs, resolve
  // labels and assemble the Graph.
  // -------------------------------------------------------------------------
  const diagnostics = []

  // --- Outputs (selected before liveness; `@outputs` claims internal names).
  let outputNames
  if (directives.outputs !== null && directives.outputs !== undefined) {
    if (!Array.isArray(directives.outputs)) throw new Error('lower: @outputs must be an array')
    outputNames = []
    const seen = new Set()
    for (const raw of directives.outputs) {
      const name = String(raw)
      if (seen.has(name)) continue
      seen.add(name)
      if (!defs.has(name)) {
        fail('lower/unknown-output', `@outputs refers to '${name}', which is not defined`, null, null)
      }
      outputNames.push(name)
    }
  } else {
    // Default: LHS names not referenced by another statement's RHS. References
    // inside their own defining statement do not count.
    const referencedBy = new Map() // name -> Set<stmtIndex>
    for (let i = 0; i < refsByStmt.length; i += 1) {
      for (const name of refsByStmt[i]) {
        let set = referencedBy.get(name)
        if (set === undefined) {
          set = new Set()
          referencedBy.set(name, set)
        }
        set.add(i)
      }
    }
    outputNames = []
    for (const name of defOrder) {
      const def = defs.get(name)
      let usedElsewhere = false
      const refs = referencedBy.get(name)
      if (refs !== undefined) {
        for (const stmtIndex of refs) {
          if (stmtIndex !== def.stmtIndex) {
            usedElsewhere = true
            break
          }
        }
      }
      if (!usedElsewhere) outputNames.push(name)
    }
  }
  if (outputNames.length === 0) {
    fail('lower/no-outputs', 'no outputs: add an @outputs directive or define a result', null, null)
  }
  const outputSignals = outputNames.map(name => signalOfName(name))

  // --- Liveness: keep only nodes needed by the selected outputs.
  const needed = new Set()
  {
    const stack = []
    for (const signal of outputSignals) {
      const owner = signalOwner.get(signal)
      if (owner === undefined) throw new Error(`lower: output signal '${signal}' has no producing node`)
      stack.push(owner)
    }
    while (stack.length > 0) {
      const id = stack.pop()
      if (needed.has(id)) continue
      needed.add(id)
      const node = nodeById.get(id)
      for (const ref of node.inputs) {
        if (ref.const !== undefined) continue
        const owner = signalOwner.get(ref.signal)
        if (owner !== undefined && !needed.has(owner)) stack.push(owner)
      }
    }
  }

  // Dead-code warnings: one per statement whose targets all produce dead nodes
  // (sources ordered by statement). Aliases share their target's node.
  for (const info of stmtInfos) {
    let alive = false
    for (const name of info.names) {
      const owner = signalOwner.get(signalOfName(name))
      if (owner !== undefined && needed.has(owner)) {
        alive = true
        break
      }
    }
    if (alive) continue
    const what = info.names.length === 1
      ? `definition '${info.names[0]}'`
      : `definitions ${info.names.map(name => `'${name}'`).join(', ')}`
    diagnostics.push(warning('dead-code', `${what} is not used by any output (dead code)`, info.stmtLine, info.stmtColumn))
  }

  // --- Inputs: live free variables only; @inputs order and validation.
  const liveFree = []
  for (const name of freeVars) {
    const input = inputNodes.get(name)
    if (input !== undefined && needed.has(input.node.id)) liveFree.push(name)
  }
  const liveFreeSet = new Set(liveFree)
  let inputNames
  if (directives.inputs !== null && directives.inputs !== undefined) {
    if (!Array.isArray(directives.inputs)) throw new Error('lower: @inputs must be an array')
    inputNames = []
    const listed = new Set()
    for (const raw of directives.inputs) {
      const name = String(raw)
      if (listed.has(name)) continue
      listed.add(name)
      if (liveFreeSet.has(name)) {
        inputNames.push(name)
      } else {
        diagnostics.push(warning('unused-input', `@inputs lists '${name}', which is not a live free input; omitted`, null, null))
      }
    }
    for (const name of liveFree) {
      if (!listed.has(name)) {
        const pos = firstUse.get(name) ?? { line: null, column: null }
        fail('lower/missing-input', `input '${name}' is used in the design but not listed in @inputs`, pos.line, pos.column)
      }
    }
  } else {
    inputNames = liveFree.slice()
  }

  // --- Labels: ports use @label when given, else auto labels; anything else is
  // ignored with a warning (unknown name vs. internal/dead variable).
  const outputSet = new Set(outputNames)
  const inputSet = new Set(inputNames)
  const inputOverrides = new Map()
  const outputOverrides = new Map()
  const labels = directives.labels !== null && typeof directives.labels === 'object' ? directives.labels : {}
  for (const [name, rawValue] of Object.entries(labels)) {
    const value = typeof rawValue === 'string' ? rawValue : String(rawValue ?? '')
    if (inputSet.has(name)) {
      inputOverrides.set(name, value)
    } else if (outputSet.has(name)) {
      outputOverrides.set(name, value)
    } else if (defs.has(name) || firstUse.has(name)) {
      diagnostics.push(warning('label-on-internal', `label for '${name}' has no effect: '${name}' is not an input or output`, null, null))
    } else {
      diagnostics.push(warning('unused-label', `label for unknown variable '${name}' is ignored`, null, null))
    }
  }

  const inputs = inputNames.map(name => {
    const input = inputNodes.get(name)
    const label = inputOverrides.has(name) ? inputOverrides.get(name) : autoInputLabel(name)
    input.node.label = label
    return { name, label, labelKind: 'math', signal: input.signal }
  })

  const outputs = outputNames.map((name, index) => {
    const label = outputOverrides.has(name) ? outputOverrides.get(name) : autoOutputLabel(name)
    return { name, label, labelKind: 'text', signal: outputSignals[index] }
  })

  // --- Final node list: live inputs in Graph.inputs order first, then all other
  // live nodes in creation order. Dead nodes are dropped.
  const inputNodeIds = inputNames.map(name => inputNodes.get(name).node.id)
  const inputIdSet = new Set(inputNodeIds)
  const finalNodes = []
  for (const id of inputNodeIds) {
    if (needed.has(id)) finalNodes.push(nodeById.get(id))
  }
  for (const node of nodes) {
    if (needed.has(node.id) && !inputIdSet.has(node.id)) {
      // @ports hints are attached only to live mul/add/block nodes; unhinted
      // nodes omit `inputSides` entirely (v0.1 shape unchanged).
      if (nodeSides.has(node.id)) node.inputSides = [...nodeSides.get(node.id)]
      finalNodes.push(node)
    }
  }

  let dffCount = 0
  let blockCount = 0
  let constCount = 0
  for (const node of finalNodes) {
    if (node.kind === 'dff') dffCount += 1
    else if (node.kind === 'block') blockCount += 1
    else if (node.kind === 'const') constCount += 1
  }

  const meta = {
    nodeCount: finalNodes.length,
    dffCount,
    inputCount: inputs.length,
    outputCount: outputs.length,
    statementCount: statements.length,
    blockCount,
    constCount,
  }

  return { title, style: graphStyle, clock: graphClock, nodes: finalNodes, inputs, outputs, diagnostics, meta }
}

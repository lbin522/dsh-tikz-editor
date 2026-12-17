/**
 * Tests for lib/parse.mjs — the formula-diagram DSL parser.
 *
 * Run from the workspace root:
 *   node --test tools/dsh-formula-diagram/tests/parse.test.mjs
 *
 * Covers DESIGN.md §1 and §2.1 plus v0.2 spec §1: statements, targets, tuples,
 * `<=`, `[n-k]` indices, calls, unary/binary precedence and right-associative
 * `^`, `{}` groups, directives with quoted strings and escapes, comments,
 * Unicode identifiers, CRLF/BOM, empty input, malformed input (stable parse/*
 * codes with 1-based line/column) and robustness against adversarial input.
 *
 * v0.2 additions covered here: named call arguments (`call.namedArgs`, omitted
 * when none), `<= … with name = expr` register options (`statement.options`,
 * omitted when none), `@style` / `@clock` / `@ports` directives, and the
 * `Program.directives` shape `{inputs, outputs, labels, style, clock, ports}`.
 * The existing v0.1 test cases are unchanged apart from expected `directives`
 * objects now including the three always-present v0.2 fields; call/statement
 * fixtures stay exactly as before because optional fields are omitted.
 *
 * The parser deliberately does NOT enforce target/register/tuple/option
 * semantics; those are lower.mjs's `lower/*` codes. Tests in "LHS and register
 * pass-through" and the v0.2 blocks pin that boundary so the modules cannot
 * drift apart: malformed `with`/`@ports`/`@style` syntax is a parse error here,
 * while unknown/duplicate option names, DFF option values, @ports targets/sides
 * and named args on non-DFF calls are left to `lower/bad-option` and
 * `lower/bad-ports`.
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { FormulaError } from '../lib/errors.mjs'
import { parseSource } from '../lib/parse.mjs'
import { EXAMPLES } from '../lib/examples.mjs'

// ---------------------------------------------------------------------------
// Helpers: exact AST builders. Every expected node is written out with its
// 1-based line/column so position assertions are part of every deepEqual.
// ---------------------------------------------------------------------------

/** Variable node (line defaults to 1). */
const v = (name, column, index = null, line = 1) => ({ kind: 'var', name, index, line, column })
/** Numeric literal node (line defaults to 1); `value` is `Number(raw)`. */
const num = (raw, column, line = 1) => ({ kind: 'num', raw, value: Number(raw), line, column })
/** Binary node at the operator position (line defaults to 1). */
const bin = (op, left, right, column, line = 1) => ({ kind: 'binary', op, left, right, line, column })
/** Unary node at the operator position (line defaults to 1). */
const un = (op, arg, column, line = 1) => ({ kind: 'unary', op, arg, line, column })
/**
 * Call node at the function-name position (line defaults to 1). `namedArgs` is
 * only added to the object when given: the parser omits the field entirely when
 * a call has no named arguments (v0.1 ASTs stay byte-identical).
 */
const call = (name, args, column, line = 1, namedArgs = undefined) => ({
  kind: 'call',
  name,
  args,
  ...(namedArgs === undefined ? {} : { namedArgs }),
  line,
  column,
})
/** Named call argument / `with` option: `name = value`; position = name token. */
const named = (name, value, column, line = 1) => ({ name, value, line, column })
/** `@ports` entry: target name, raw side words, position = target token. */
const port = (name, sides, column, line = 1) => ({ name, sides, line, column })
/** Index object: `[n]` → offset 0, `[n-k]` → offset k. */
const idx = offset => ({ offset })
/** Target of a statement: name + optional index + position of the identifier. */
const tgt = (name, column, index = null, line = 1) => ({ name, index, line, column })
/**
 * Assign statement; `line`/`column` are the first token of the statement.
 * `options` (v0.2 `<= … with …`) is only added when given: the parser omits the
 * field entirely when a statement has no `with` options.
 */
const stmt = (line, column, targets, op, expr, options = undefined) => ({
  kind: 'assign',
  targets,
  op,
  expr,
  ...(options === undefined ? {} : { options }),
  line,
  column,
})

/**
 * Expected `Program.directives`. Since v0.2 the parser always emits
 * `{inputs, outputs, labels, style, clock, ports}` (style/clock `null`, ports
 * `[]` when the directive is absent); pass overrides for the fields a test sets.
 */
const directives = (overrides = {}) => ({
  inputs: null,
  outputs: null,
  labels: {},
  style: null,
  clock: null,
  ports: [],
  ...overrides,
})

const EMPTY_PROGRAM = {
  title: '',
  directives: directives(),
  statements: [],
}

/** Parse and require exactly one statement. */
function parseOne(source) {
  const result = parseSource(source)
  assert.equal(result.statements.length, 1, `expected exactly one statement in ${JSON.stringify(source)}`)
  return result.statements[0]
}

/** Right-hand side of a single-statement source. */
function rhs(source) {
  return parseOne(source).expr
}

/** Run parseSource and return the thrown error (fails if it did not throw). */
function parseError(source) {
  let thrown = null
  try {
    parseSource(source)
  } catch (err) {
    thrown = err
  }
  assert.ok(thrown !== null, `expected parseSource(${JSON.stringify(source)}) to throw, but it returned a Program`)
  return thrown
}

/** Assert a FormulaError with an exact code and 1-based position. */
function expectFormulaError(source, code, line, column) {
  const err = parseError(source)
  assert.ok(
    err instanceof FormulaError,
    `expected FormulaError for ${JSON.stringify(source)}, got ${err?.constructor?.name}: ${err?.message}`,
  )
  assert.equal(err.name, 'FormulaError')
  assert.equal(err.code, code, `code for ${JSON.stringify(source)}: ${err.message}`)
  assert.equal(err.line, line, `line for ${JSON.stringify(source)}: ${err.message}`)
  assert.equal(err.column, column, `column for ${JSON.stringify(source)}: ${err.message}`)
  assert.equal(typeof err.message, 'string')
  assert.ok(err.message.length > 0, 'error message must not be empty')
  return err
}

/** Test-case tables: [source, expected line, expected column]. */
function errorTable(describeName, code, cases) {
  describe(describeName, () => {
    for (const [source, line, column] of cases) {
      test(`${JSON.stringify(source)} @ ${line}:${column}`, () => {
        expectFormulaError(source, code, line, column)
      })
    }
  })
}

// ---------------------------------------------------------------------------
// Program shape and empty input
// ---------------------------------------------------------------------------

describe('Program shape and empty input', () => {
  test('empty string yields an empty Program', () => {
    assert.deepEqual(parseSource(''), EMPTY_PROGRAM)
  })

  test('whitespace-only input yields an empty Program', () => {
    assert.deepEqual(parseSource('   \n\t\n  \n'), EMPTY_PROGRAM)
  })

  test('comment-only input yields an empty Program', () => {
    assert.deepEqual(parseSource('# a comment\n   # indented\n\n#last'), EMPTY_PROGRAM)
  })

  test('a BOM-only input yields an empty Program', () => {
    assert.deepEqual(parseSource('\uFEFF'), EMPTY_PROGRAM)
    assert.deepEqual(parseSource('\uFEFF\r\n# c\r\n'), EMPTY_PROGRAM)
  })

  test('Program has exactly title, directives and statements', () => {
    const program = parseSource('y = x')
    assert.deepEqual(Object.keys(program), ['title', 'directives', 'statements'])
    assert.deepEqual(
      Object.keys(program.directives),
      ['inputs', 'outputs', 'labels', 'style', 'clock', 'ports'],
    )
  })

  test('AST nodes contain exactly the documented fields (no extras)', () => {
    const varStmt = parseOne('y = x')
    assert.deepEqual(Object.keys(varStmt), ['kind', 'targets', 'op', 'expr', 'line', 'column'])
    assert.deepEqual(Object.keys(varStmt.targets[0]), ['name', 'index', 'line', 'column'])
    assert.deepEqual(Object.keys(varStmt.expr), ['kind', 'name', 'index', 'line', 'column'])
    assert.deepEqual(Object.keys(parseOne('y = 2').expr), ['kind', 'raw', 'value', 'line', 'column'])
    assert.deepEqual(Object.keys(parseOne('y = -x').expr), ['kind', 'op', 'arg', 'line', 'column'])
    assert.deepEqual(Object.keys(parseOne('y = x + 1').expr), ['kind', 'op', 'left', 'right', 'line', 'column'])
    assert.deepEqual(Object.keys(parseOne('y = f(a, b)').expr), ['kind', 'name', 'args', 'line', 'column'])
    assert.deepEqual(Object.keys(parseOne('y = x[n-1]').expr.index), ['offset'])
    assert.deepEqual(Object.keys(parseOne('y[n] = x').targets[0].index), ['offset'])
    // v0.2: optional fields are absent from the key set when the new syntax is not used...
    assert.deepEqual(Object.keys(parseOne('q <= x')), ['kind', 'targets', 'op', 'expr', 'line', 'column'])
    assert.equal('namedArgs' in parseOne('y = f(x)').expr, false)
    assert.equal('options' in parseOne('q <= x'), false)
    // ...and present, in the documented order, when it is.
    assert.deepEqual(
      Object.keys(parseOne('y = f(a = 1)').expr),
      ['kind', 'name', 'args', 'namedArgs', 'line', 'column'],
    )
    assert.deepEqual(
      Object.keys(parseOne('y = f(a = 1)').expr.namedArgs[0]),
      ['name', 'value', 'line', 'column'],
    )
    assert.deepEqual(
      Object.keys(parseOne('q <= x with en = en')),
      ['kind', 'targets', 'op', 'expr', 'options', 'line', 'column'],
    )
    assert.deepEqual(
      Object.keys(parseOne('q <= x with en = en').options[0]),
      ['name', 'value', 'line', 'column'],
    )
    assert.deepEqual(parseSource('@ports p = left').directives.ports[0], port('p', ['left'], 8, 1))
    assert.deepEqual(
      Object.keys(parseSource('@ports p = left').directives.ports[0]),
      ['name', 'sides', 'line', 'column'],
    )
  })

  test('Program is JSON-safe and parsing is deterministic', () => {
    const source = '# full\n@title "T"\n@inputs a, b\n(u, v) = matrix_mult(a + b * 2)\n@label u = "U \\"x\\"\\nline"\ny <= D(u)^-1\n'
    const first = parseSource(source)
    const second = parseSource(source)
    assert.deepEqual(second, first)
    assert.deepEqual(JSON.parse(JSON.stringify(first)), first)
    // Every position is a positive integer; every index offset is a nonnegative safe integer.
    for (const statement of first.statements) {
      assert.ok(Number.isInteger(statement.line) && statement.line >= 1)
      assert.ok(Number.isInteger(statement.column) && statement.column >= 1)
    }
  })

  test('parse errors are FormulaErrors whose toDiagnostic() carries code and position', () => {
    const err = parseError('y = x + * 2')
    assert.ok(err instanceof FormulaError)
    const diagnostic = err.toDiagnostic()
    assert.equal(diagnostic.severity, 'error')
    assert.equal(diagnostic.code, 'parse/unexpected-token')
    assert.equal(diagnostic.line, 1)
    assert.equal(diagnostic.column, 9)
    assert.equal(diagnostic.message, err.message)
  })
})

// ---------------------------------------------------------------------------
// Statements and targets
// ---------------------------------------------------------------------------

describe('Statements and targets', () => {
  test('simple combinational definition', () => {
    assert.deepEqual(parseSource('y = x'), {
      title: '',
      directives: directives(),
      statements: [stmt(1, 1, [tgt('y', 1)], '=', v('x', 5))],
    })
  })

  test('canonical feedback form: y = x + a*y[n-1]', () => {
    assert.deepEqual(
      parseOne('y = x + a*y[n-1]'),
      stmt(
        1,
        1,
        [tgt('y', 1)],
        '=',
        bin('+', v('x', 5), bin('*', v('a', 9), v('y', 11, idx(1)), 10), 7),
      ),
    )
  })

  test('LHS [n] reminder: y[n] = x + a*y[n-1]', () => {
    assert.deepEqual(
      parseOne('y[n] = x + a*y[n-1]'),
      stmt(
        1,
        1,
        [tgt('y', 1, idx(0))],
        '=',
        bin('+', v('x', 8), bin('*', v('a', 12), v('y', 14, idx(1)), 13), 10),
      ),
    )
  })

  test('register definition: q <= x + a*q', () => {
    assert.deepEqual(
      parseOne('q <= x + a*q'),
      stmt(
        1,
        1,
        [tgt('q', 1)],
        '<=',
        bin('+', v('x', 6), bin('*', v('a', 10), v('q', 12), 11), 8),
      ),
    )
  })

  test('tuple destructuring with parentheses: (u, v, Tr) = matrix_mult(t)', () => {
    assert.deepEqual(
      parseOne('(u, v, Tr) = matrix_mult(t)'),
      stmt(
        1,
        1,
        [tgt('u', 2), tgt('v', 5), tgt('Tr', 8)],
        '=',
        call('matrix_mult', [v('t', 26)], 14),
      ),
    )
  })

  test('tuple destructuring with brackets: [u, v] = my_block(x)', () => {
    assert.deepEqual(
      parseOne('[u, v] = my_block(x)'),
      stmt(1, 1, [tgt('u', 2), tgt('v', 5)], '=', call('my_block', [v('x', 19)], 10)),
    )
  })

  test('a one-element parenthesized or bracketed LHS is a single target', () => {
    assert.deepEqual(parseOne('(a) = f()'), stmt(1, 1, [tgt('a', 2)], '=', call('f', [], 7)))
    assert.deepEqual(parseOne('[a] = f()'), stmt(1, 1, [tgt('a', 2)], '=', call('f', [], 7)))
  })

  test('no whitespace is required around operators or brackets', () => {
    assert.deepEqual(
      parseOne('y=x+a*y[n-1]'),
      stmt(1, 1, [tgt('y', 1)], '=', bin('+', v('x', 3), bin('*', v('a', 5), v('y', 7, idx(1)), 6), 4)),
    )
    assert.deepEqual(parseOne('q<=x'), stmt(1, 1, [tgt('q', 1)], '<=', v('x', 4)))
    assert.deepEqual(parseOne('(u,v)=f(x)'), stmt(1, 1, [tgt('u', 2), tgt('v', 4)], '=', call('f', [v('x', 9)], 7)))
    assert.deepEqual(parseOne('y=f(-1)'), stmt(1, 1, [tgt('y', 1)], '=', call('f', [un('-', num('1', 6), 5)], 3)))
  })

  test('statements keep source order and forward references are allowed', () => {
    const program = parseSource('a = b + 1\nb = 2\ny <= a')
    assert.deepEqual(program.statements, [
      stmt(1, 1, [tgt('a', 1)], '=', bin('+', v('b', 5), num('1', 9), 7)),
      stmt(2, 1, [tgt('b', 1, null, 2)], '=', num('2', 5, 2)),
      stmt(3, 1, [tgt('y', 1, null, 3)], '<=', v('a', 6, null, 3)),
    ])
  })

  test('statement and target positions account for leading whitespace', () => {
    assert.deepEqual(parseOne('  y = x'), stmt(1, 3, [tgt('y', 3)], '=', v('x', 7)))
  })

  test('line and column positions are 1-based physical source lines', () => {
    const program = parseSource('\n\n  y = x + 1\n\n')
    assert.equal(program.statements.length, 1)
    assert.deepEqual(program.statements[0], stmt(3, 3, [tgt('y', 3, null, 3)], '=', bin('+', v('x', 7, null, 3), num('1', 11, 3), 9, 3)))
  })

  test('D / delay / dff / reg are ordinary identifiers unless called', () => {
    assert.deepEqual(parseSource('D = x\ny = D + 1').statements, [
      stmt(1, 1, [tgt('D', 1)], '=', v('x', 5)),
      stmt(2, 1, [tgt('y', 1, null, 2)], '=', bin('+', v('D', 5, null, 2), num('1', 9, 2), 7, 2)),
    ])
    assert.deepEqual(rhs('y = D + 1'), bin('+', v('D', 5), num('1', 9), 7))
    assert.deepEqual(rhs('y = D(x)'), call('D', [v('x', 7)], 5))
  })

  test('a syntactic self-reference parses (combinational-loop is a lower/* error)', () => {
    assert.deepEqual(
      parseOne('x = x + 1'),
      stmt(1, 1, [tgt('x', 1)], '=', bin('+', v('x', 5), num('1', 9), 7)),
    )
  })

  test('duplicate targets parse and are left to lower/duplicate-definition', () => {
    assert.deepEqual(
      parseOne('(a, a) = f()'),
      stmt(1, 1, [tgt('a', 2), tgt('a', 5)], '=', call('f', [], 10)),
    )
  })
})

// ---------------------------------------------------------------------------
// Expressions: precedence and associativity
// ---------------------------------------------------------------------------

describe('Expressions: precedence and associativity', () => {
  const cases = [
    // + - are weakest, left-associative
    ['y = a + b * c', bin('+', v('a', 5), bin('*', v('b', 9), v('c', 13), 11), 7)],
    ['y = a * b + c', bin('+', bin('*', v('a', 5), v('b', 9), 7), v('c', 13), 11)],
    ['y = a + b + c', bin('+', bin('+', v('a', 5), v('b', 9), 7), v('c', 13), 11)],
    ['y = a - b - c', bin('-', bin('-', v('a', 5), v('b', 9), 7), v('c', 13), 11)],
    ['y = a - b + c', bin('+', bin('-', v('a', 5), v('b', 9), 7), v('c', 13), 11)],
    ['y = a + b * c ^ d', bin('+', v('a', 5), bin('*', v('b', 9), bin('^', v('c', 13), v('d', 17), 15), 11), 7)],
    ['y = a * b + c * d', bin('+', bin('*', v('a', 5), v('b', 9), 7), bin('*', v('c', 13), v('d', 17), 15), 11)],
    // * / bind tighter than + -, left-associative
    ['y = a / b / c', bin('/', bin('/', v('a', 5), v('b', 9), 7), v('c', 13), 11)],
    ['y = a * b / c', bin('/', bin('*', v('a', 5), v('b', 9), 7), v('c', 13), 11)],
    ['y = a / b * c', bin('*', bin('/', v('a', 5), v('b', 9), 7), v('c', 13), 11)],
    // unary + - bind tighter than * / and weaker than ^
    ['y = -a * b', bin('*', un('-', v('a', 6), 5), v('b', 10), 8)],
    ['y = a * -b', bin('*', v('a', 5), un('-', v('b', 10), 9), 7)],
    ['y = -a + b', bin('+', un('-', v('a', 6), 5), v('b', 10), 8)],
    ['y = a + -b', bin('+', v('a', 5), un('-', v('b', 10), 9), 7)],
    ['y = --a', un('-', un('-', v('a', 7), 6), 5)],
    ['y = +a', un('+', v('a', 6), 5)],
    ['y = - - a', un('-', un('-', v('a', 9), 7), 5)],
    // ^ is right-associative and binds tighter than unary on its left
    ['y = a ^ b ^ c', bin('^', v('a', 5), bin('^', v('b', 9), v('c', 13), 11), 7)],
    ['y = a ^ 2 ^ 3', bin('^', v('a', 5), bin('^', num('2', 9), num('3', 13), 11), 7)],
    ['y = -a ^ 2', un('-', bin('^', v('a', 6), num('2', 10), 8), 5)],
    // the exponent of ^ is a unary expression
    ['y = a ^ -1', bin('^', v('a', 5), un('-', num('1', 10), 9), 7)],
    ['y = 2 ^ -3', bin('^', num('2', 5), un('-', num('3', 10), 9), 7)],
    ['y = a ^ -b ^ c', bin('^', v('a', 5), un('-', bin('^', v('b', 10), v('c', 14), 12), 9), 7)],
    ['y = -a ^ -b', un('-', bin('^', v('a', 6), un('-', v('b', 11), 10), 8), 5)],
    // ^ binds tighter than * /; multiplying an exponentiated unary is not the same as unary of a product
    ['y = a ^ b * c', bin('*', bin('^', v('a', 5), v('b', 9), 7), v('c', 13), 11)],
    ['y = a * b ^ c', bin('*', v('a', 5), bin('^', v('b', 9), v('c', 13), 11), 7)],
    ['y = -a * b ^ c', bin('*', un('-', v('a', 6), 5), bin('^', v('b', 10), v('c', 14), 12), 8)],
    ['y = a ^ -1 * b', bin('*', bin('^', v('a', 5), un('-', num('1', 10), 9), 7), v('b', 14), 12)],
  ]

  for (const [source, expected] of cases) {
    test(source, () => {
      assert.deepEqual(rhs(source), expected)
    })
  }
})

// ---------------------------------------------------------------------------
// Expressions: groups, calls and indexing
// ---------------------------------------------------------------------------

describe('Expressions: groups', () => {
  const cases = [
    ['y = (a + b) * c', bin('*', bin('+', v('a', 6), v('b', 10), 8), v('c', 15), 13)],
    ['y = a * (b + c)', bin('*', v('a', 5), bin('+', v('b', 10), v('c', 14), 12), 7)],
    ['y = {a + b} * c', bin('*', bin('+', v('a', 6), v('b', 10), 8), v('c', 15), 13)],
    ['y = (((x)))', v('x', 8)],
    ['y = ((a + b))', bin('+', v('a', 7), v('b', 11), 9)],
    ['y = (a)', v('a', 6)],
    ['y = (a + b) * (c - d)', bin('*', bin('+', v('a', 6), v('b', 10), 8), bin('-', v('c', 16), v('d', 20), 18), 13)],
    ['y = {a} + {b}', bin('+', v('a', 6), v('b', 12), 9)],
    ['y = x^{-1}', bin('^', v('x', 5), un('-', num('1', 9), 8), 6)],
    ['y = x^{1/2}', bin('^', v('x', 5), bin('/', num('1', 8), num('2', 10), 9), 6)],
    ['y = a ^ (b + c)', bin('^', v('a', 5), bin('+', v('b', 10), v('c', 14), 12), 7)],
    ['y = {x ^ 2} / {y + 1}', bin('/', bin('^', v('x', 6), num('2', 10), 8), bin('+', v('y', 16), num('1', 20), 18), 13)],
  ]

  for (const [source, expected] of cases) {
    test(source, () => {
      assert.deepEqual(rhs(source), expected)
    })
  }
})

describe('Expressions: calls', () => {
  const cases = [
    ['y = f()', call('f', [], 5)],
    ['y = f(x)', call('f', [v('x', 7)], 5)],
    ['y = f(a, b)', call('f', [v('a', 7), v('b', 10)], 5)],
    ['y = f(x, y, z)', call('f', [v('x', 7), v('y', 10), v('z', 13)], 5)],
    ['y = f(1, x)', call('f', [num('1', 7), v('x', 10)], 5)],
    ['y = f(g(x), h(y, z))', call('f', [call('g', [v('x', 9)], 7), call('h', [v('y', 15), v('z', 18)], 13)], 5)],
    ['y = f(g())', call('f', [call('g', [], 7)], 5)],
    ['y = D(x)', call('D', [v('x', 7)], 5)],
    ['y = sqrt(f0/f2)', call('sqrt', [bin('/', v('f0', 10), v('f2', 13), 12)], 5)],
    ['y = matrix_mult(t)', call('matrix_mult', [v('t', 17)], 5)],
    ['y = f ( x )', call('f', [v('x', 9)], 5)],
    ['y = f (x, y)', call('f', [v('x', 8), v('y', 11)], 5)],
    ['y = f(x)^2', bin('^', call('f', [v('x', 7)], 5), num('2', 10), 9)],
    ['y = 2 * f(a + b)', bin('*', num('2', 5), call('f', [bin('+', v('a', 11), v('b', 15), 13)], 9), 7)],
  ]

  for (const [source, expected] of cases) {
    test(source, () => {
      assert.deepEqual(rhs(source), expected)
    })
  }
})

describe('Expressions: indexing', () => {
  const cases = [
    ['y = x[n]', v('x', 5, idx(0))],
    ['y = x[n-1]', v('x', 5, idx(1))],
    ['y = x[n - 1]', v('x', 5, idx(1))],
    ['y = x[ n - 12 ]', v('x', 5, idx(12))],
    ['y = x[n-0]', v('x', 5, idx(0))],
    ['y = x[n-10]', v('x', 5, idx(10))],
    ['y = x[ n ]', v('x', 5, idx(0))],
    ['y = x[n- 1]', v('x', 5, idx(1))],
    ['y = x[n-1 ]', v('x', 5, idx(1))],
    ['y = x [n-1]', v('x', 5, idx(1))],
    ['y = f[n-1]', v('f', 5, idx(1))],
    ['y = -x[n]', un('-', v('x', 6, idx(0)), 5)],
    ['y = x[n-1]^2', bin('^', v('x', 5, idx(1)), num('2', 12), 11)],
    ['y = x[n-1] + y[n-2]', bin('+', v('x', 5, idx(1)), v('y', 14, idx(2)), 12)],
    ['y = x[n] * y[n-2]', bin('*', v('x', 5, idx(0)), v('y', 12, idx(2)), 10)],
    ['y = f(x[n-1])', call('f', [v('x', 7, idx(1))], 5)],
    ['y = x ^ y[n]', bin('^', v('x', 5), v('y', 9, idx(0)), 7)],
    ['y = x[n-9007199254740991]', v('x', 5, idx(9007199254740991))],
  ]

  for (const [source, expected] of cases) {
    test(source, () => {
      assert.deepEqual(rhs(source), expected)
    })
  }

  test('index.offset is exactly the normalized delay k (number, not string)', () => {
    const index = rhs('y = x[n - 3]').index
    assert.equal(index.offset, 3)
    assert.equal(typeof index.offset, 'number')
    assert.deepEqual(Object.keys(index), ['offset'])
  })
})

describe('Expressions: numeric literals', () => {
  const cases = [
    ['y = 2', num('2', 5)],
    ['y = 3.5', num('3.5', 5)],
    ['y = 1e-3', num('1e-3', 5)],
    ['y = 1E+3', num('1E+3', 5)],
    ['y = 2e5', num('2e5', 5)],
    ['y = -3', un('-', num('3', 6), 5)],
    ['y = +3', un('+', num('3', 6), 5)],
    ['y = 2*3', bin('*', num('2', 5), num('3', 7), 6)],
    ['y = .5', num('.5', 5)],
    ['y = 5.', num('5.', 5)],
    ['y = 1e-999', num('1e-999', 5)],
    ['y = 1e308', num('1e308', 5)],
    ['y = 2 + 3.5e+2', bin('+', num('2', 5), num('3.5e+2', 9), 7)],
    ['y = 2 * 3 ^ 2', bin('*', num('2', 5), bin('^', num('3', 9), num('2', 13), 11), 7)],
  ]

  for (const [source, expected] of cases) {
    test(source, () => {
      assert.deepEqual(rhs(source), expected)
    })
  }

  test('raw keeps the source spelling and value is Number(raw)', () => {
    const samples = [
      ['y = 2', '2', 2],
      ['y = 3.5', '3.5', 3.5],
      ['y = 1e-3', '1e-3', 0.001],
      ['y = 1E+3', '1E+3', 1000],
      ['y = 1e-999', '1e-999', 0],
      ['y = 1e308', '1e308', 1e308],
    ]
    for (const [source, raw, value] of samples) {
      const node = rhs(source)
      assert.equal(node.raw, raw)
      assert.equal(node.value, value)
    }
  })

  test('sign is a unary operator, never part of the literal', () => {
    assert.deepEqual(rhs('y = -3.5'), un('-', num('3.5', 6), 5))
    assert.deepEqual(rhs('y = -1e-3'), un('-', num('1e-3', 6), 5))
    assert.deepEqual(rhs('y = 2 - 3'), bin('-', num('2', 5), num('3', 9), 7))
    // a signed exponent IS part of the literal
    assert.deepEqual(rhs('y = 1e-3'), num('1e-3', 5))
    assert.deepEqual(rhs('y = 1e+3'), num('1e+3', 5))
  })

  test('numeric literals are not constant-folded by the parser', () => {
    assert.deepEqual(rhs('y = 2 * 3 + 4'), bin('+', bin('*', num('2', 5), num('3', 9), 7), num('4', 13), 11))
    assert.deepEqual(rhs('y = 2 ^ 3'), bin('^', num('2', 5), num('3', 9), 7))
  })
})

// ---------------------------------------------------------------------------
// Tuple LHS vs parenthesized expressions
// ---------------------------------------------------------------------------

describe('Tuple LHS vs parenthesized expressions', () => {
  test('RHS grouping is transparent: (a, b) = (f(x)) still yields a call expression', () => {
    assert.deepEqual(
      parseOne('(a, b) = (f(x))'),
      stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '=', call('f', [v('x', 13)], 11)),
    )
  })

  test('grouped call argument: (a, b) = f((x))', () => {
    assert.deepEqual(
      parseOne('(a, b) = f((x))'),
      stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '=', call('f', [v('x', 13)], 10)),
    )
  })

  test('a unary-wrapped call is not a bare call: (a, b) = -f(x) parses as unary (lower decides)', () => {
    assert.deepEqual(
      parseOne('(a, b) = -f(x)'),
      stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '=', un('-', call('f', [v('x', 13)], 11), 10)),
    )
  })

  test('non-call tuple RHS parses; lower/tuple-requires-call is not a parse error', () => {
    assert.deepEqual(
      parseOne('(a, b) = x'),
      stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '=', v('x', 10)),
    )
    assert.deepEqual(
      parseOne('(a, b) = f(x) + 1'),
      stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '=', bin('+', call('f', [v('x', 12)], 10), num('1', 17), 15)),
    )
    assert.deepEqual(
      parseOne('(a, b) = (f(x)) + 1'),
      stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '=', bin('+', call('f', [v('x', 13)], 11), num('1', 19), 17)),
    )
  })

  test('one-element parenthesized LHS equals a plain single target (targets.length === 1)', () => {
    const parenthesized = parseOne('(a) = f()')
    assert.equal(parenthesized.targets.length, 1)
    assert.deepEqual(parenthesized.targets[0], tgt('a', 2))
    assert.deepEqual(parenthesized, stmt(1, 1, [tgt('a', 2)], '=', call('f', [], 7)))
    // The plain form is the same shape; positions naturally follow each source spelling.
    const plain = parseOne('a = f()')
    assert.equal(plain.targets.length, 1)
    assert.deepEqual(plain, stmt(1, 1, [tgt('a', 1)], '=', call('f', [], 5)))
  })

  test('a parenthesized expression is not a statement target: ((a)) = f() is invalid-lhs', () => {
    expectFormulaError('((a)) = f()', 'parse/invalid-lhs', 1, 2)
  })

  test('parenthesized/braced groups are never index targets', () => {
    expectFormulaError('y = (x)[n-1]', 'parse/unexpected-token', 1, 8)
    expectFormulaError('y = ((x))[n-1]', 'parse/unexpected-token', 1, 10)
    expectFormulaError('y = (x + 1)[n]', 'parse/unexpected-token', 1, 12)
    expectFormulaError('y = {x}[n]', 'parse/unexpected-token', 1, 8)
  })
})

// ---------------------------------------------------------------------------
// LHS and register pass-through: lowering owns the semantic codes
// ---------------------------------------------------------------------------

describe('LHS and register pass-through (lowering owns the semantic codes)', () => {
  // `y[n-1] = x`      → target.index.offset 1 → lower/lhs-index
  // `q[n] <= x`       → target.index.offset 0 + '<=' → lower/register-indexed
  // `(a, b) <= f(x)`  → targets.length 2 + '<=' → lower/register-tuple
  // `(u[n], v) = ...` → indexed tuple target → lower/lhs-index
  const cases = [
    ['y[n-1] = x', stmt(1, 1, [tgt('y', 1, idx(1))], '=', v('x', 10))],
    ['y[n - 1] = x', stmt(1, 1, [tgt('y', 1, idx(1))], '=', v('x', 12))],
    ['q[n] <= x', stmt(1, 1, [tgt('q', 1, idx(0))], '<=', v('x', 9))],
    ['queue[n] <= x', stmt(1, 1, [tgt('queue', 1, idx(0))], '<=', v('x', 13))],
    ['(a, b) <= f(x)', stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '<=', call('f', [v('x', 13)], 11))],
    ['[a, b] <= f(x)', stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '<=', call('f', [v('x', 13)], 11))],
    ['(u[n], v) = matrix_mult(t)', stmt(1, 1, [tgt('u', 2, idx(0)), tgt('v', 8)], '=', call('matrix_mult', [v('t', 25)], 13))],
    ['(u[n-1], v) = f(t)', stmt(1, 1, [tgt('u', 2, idx(1)), tgt('v', 10)], '=', call('f', [v('t', 17)], 15))],
    ['(a, b) = x', stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '=', v('x', 10))],
    ['(a, b) = f(x) + 1', stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '=', bin('+', call('f', [v('x', 12)], 10), num('1', 17), 15))],
    ['(a, a) = f()', stmt(1, 1, [tgt('a', 2), tgt('a', 5)], '=', call('f', [], 10))],
    ['a, b = f(x)', null],
  ]

  for (const [source, expected] of cases) {
    test(`parses: ${source}`, () => {
      if (expected === null) {
        // Bare comma-separated targets without parentheses/brackets are a parse error.
        expectFormulaError(source, 'parse/invalid-lhs', 1, 2)
        return
      }
      assert.deepEqual(parseOne(source), expected)
    })
  }

  test('a single y[n] = ... target keeps index {offset: 0} as a reminder', () => {
    const statement = parseOne('y[n] = x')
    assert.deepEqual(statement.targets, [tgt('y', 1, idx(0))])
    assert.equal(statement.op, '=')
  })
})

// ---------------------------------------------------------------------------
// Directives
// ---------------------------------------------------------------------------

describe('Directives: @title', () => {
  test('@title with a quoted string', () => {
    assert.deepEqual(parseSource('@title "Root solver datapath"'), {
      title: 'Root solver datapath',
      directives: directives(),
      statements: [],
    })
  })

  test('@title "" is an empty title', () => {
    assert.equal(parseSource('@title ""').title, '')
  })

  test('@title strings decode \\n, \\" and \\\\ (and # is not a comment inside a string)', () => {
    assert.equal(parseSource('@title "a\\nb"').title, 'a\nb')
    assert.equal(parseSource('@title "a \\"quoted\\" word"').title, 'a "quoted" word')
    assert.equal(parseSource('@title "C:\\\\path"').title, 'C:\\path')
    assert.equal(parseSource('@title "say \\"hi\\" and \\\\"').title, 'say "hi" and \\')
    assert.equal(parseSource('@title "a # b"').title, 'a # b')
    assert.equal(parseSource('@title "αβ 中文 ✓"').title, 'αβ 中文 ✓')
  })

  test('@title may repeat; the last one wins', () => {
    assert.equal(parseSource('@title "first"\n@title "second"').title, 'second')
    assert.equal(parseSource('@title "first"\n@title "second"\n@title ""').title, '')
    // repeated @title is not a duplicate-directive error
    assert.equal(parseSource('@title "a"\n@title "b"\n@title "c"').title, 'c')
  })

  test('@title may be followed by a comment', () => {
    assert.equal(parseSource('@title "T" # comment').title, 'T')
    assert.equal(parseSource('@title "x" # "unterminated').title, 'x')
  })
})

describe('Directives: @inputs and @outputs', () => {
  test('@inputs keeps the exact order', () => {
    assert.deepEqual(parseSource('@inputs f1, f0, f2').directives, directives({ inputs: ['f1', 'f0', 'f2'] }))
  })

  test('@outputs keeps the exact order', () => {
    assert.deepEqual(
      parseSource('@outputs root1, root2, Tr, root2nd').directives,
      directives({ outputs: ['root1', 'root2', 'Tr', 'root2nd'] }),
    )
  })

  test('@inputs / @outputs accept Unicode names, spaces, tabs and no spaces', () => {
    assert.deepEqual(parseSource('@inputs α, β_1, 输入').directives.inputs, ['α', 'β_1', '输入'])
    assert.deepEqual(parseSource('@inputs a,b,c').directives.inputs, ['a', 'b', 'c'])
    assert.deepEqual(parseSource('@inputs  a ,  b ').directives.inputs, ['a', 'b'])
    assert.deepEqual(parseSource('@inputs\tf1 ,  f0').directives.inputs, ['f1', 'f0'])
    assert.deepEqual(parseSource('@inputs a,\u3000b').directives.inputs, ['a', 'b'])
    assert.deepEqual(parseSource('@outputs 输出, 结果').directives.outputs, ['输出', '结果'])
  })

  test('@inputs with a trailing comment', () => {
    assert.deepEqual(parseSource('@inputs a, b # the inputs').directives.inputs, ['a', 'b'])
  })

  test('blank, comment and directive-only lines produce no statements', () => {
    const program = parseSource('@title "T"\n\n# c\n@inputs a\n@outputs y\n')
    assert.deepEqual(program.statements, [])
    assert.equal(program.title, 'T')
    assert.deepEqual(program.directives.inputs, ['a'])
    assert.deepEqual(program.directives.outputs, ['y'])
  })
})

describe('Directives: @label', () => {
  test('labels are collected in order and markup is preserved verbatim', () => {
    const program = parseSource('@label root1 = "root 1"\n@label root2nd = "2^{nd} order\\nroot"')
    assert.deepEqual(program.directives.labels, {
      root1: 'root 1',
      root2nd: '2^{nd} order\nroot',
    })
  })

  test('label strings decode \\n, \\" and \\\\', () => {
    assert.deepEqual(parseSource('@label y = "y[n]"').directives.labels, { y: 'y[n]' })
    assert.deepEqual(parseSource('@label α = "阿尔法"').directives.labels, { α: '阿尔法' })
    assert.deepEqual(parseSource('@label y = ""').directives.labels, { y: '' })
    assert.deepEqual(parseSource('@label f_1 = "f_1"').directives.labels, { f_1: 'f_1' })
    assert.deepEqual(parseSource('@label y = "say \\"hi\\""').directives.labels, { y: 'say "hi"' })
    // `\\n` is a literal backslash followed by "n", not a line break
    assert.deepEqual(parseSource('@label y = "x\\\\ny"').directives.labels, { y: 'x\\ny' })
    assert.deepEqual(parseSource('@label y = "a#b" # c').directives.labels, { y: 'a#b' })
  })

  test('labels may be given for names that are not defined (lower warns unused-label)', () => {
    const program = parseSource('@label ghost = "G"')
    assert.deepEqual(program.directives.labels, { ghost: 'G' })
    assert.deepEqual(program.statements, [])
  })

  test('label names are case-sensitive and independent of @inputs/@outputs names', () => {
    assert.deepEqual(parseSource('@label Y = "cap"\n@label y = "low"').directives.labels, {
      Y: 'cap',
      y: 'low',
    })
  })

  test('labels object is prototype-safe and JSON-friendly for names like __proto__', () => {
    const program = parseSource('@label __proto__ = "safe"\n@label constructor = "ctor"\n@label toString = "str"')
    const labels = program.directives.labels
    assert.equal(Object.getPrototypeOf(labels), Object.prototype)
    assert.equal(Object.hasOwn(labels, '__proto__'), true)
    assert.equal(labels.__proto__, 'safe')
    assert.equal(Object.hasOwn(labels, 'constructor'), true)
    assert.equal(labels.constructor, 'ctor')
    assert.equal(Object.hasOwn(labels, 'toString'), true)
    assert.equal(labels.toString, 'str')
    assert.equal(JSON.stringify(labels), '{"__proto__":"safe","constructor":"ctor","toString":"str"}')
  })
})

describe('Directives: placement and interaction with statements', () => {
  test('directives may appear before, between and after statements and comments', () => {
    const source =
      '@inputs x\n' +
      '# a comment between directives and statements\n' +
      'y = x + 1\n' +
      '@title "T"\n' +
      '@outputs y\n' +
      '@label y = "out"\n' +
      'z = y * 2\n' +
      '@title "T2"\n'
    const program = parseSource(source)
    assert.equal(program.title, 'T2')
    assert.deepEqual(program.directives, directives({ inputs: ['x'], outputs: ['y'], labels: { y: 'out' } }))
    assert.deepEqual(program.statements, [
      stmt(3, 1, [tgt('y', 1, null, 3)], '=', bin('+', v('x', 5, null, 3), num('1', 9, 3), 7, 3)),
      stmt(7, 1, [tgt('z', 1, null, 7)], '=', bin('*', v('y', 5, null, 7), num('2', 9, 7), 7, 7)),
    ])
  })

  test('full reference-shaped program (comments, directives, tuple, calls, feedback)', () => {
    const source = [
      '# 参考图：根求解数据流（与用户参考图同构）',
      '# t = f0·f2 / f1²；inv(f2) 被两条支路共享；matrix_mult 输出 3 条线',
      'inv_sq = inv_square(f1)',
      'p = f0 * f2',
      't = inv_sq * p',
      'i2 = inv(f2)',
      's = f1 * i2',
      'u = f0 * i2',
      '(r1b, r2b, Tr) = matrix_mult(t)',
      'root1 = s * r1b',
      'root2 = root1 * r2b',
      'root2nd = sqrt(u)',
      '',
      '@title "Root solver datapath"',
      '@inputs f1, f0, f2',
      '@outputs root1, root2, Tr, root2nd',
      '@label f1 = "f_1"',
      '@label f0 = "f_0"',
      '@label f2 = "f_2"',
      '@label root1 = "root 1"',
      '@label root2 = "root 2"',
      '@label root2nd = "2^{nd} order\\nroot"',
      '',
    ].join('\n')
    const program = parseSource(source)
    assert.equal(program.title, 'Root solver datapath')
    assert.deepEqual(program.directives.inputs, ['f1', 'f0', 'f2'])
    assert.deepEqual(program.directives.outputs, ['root1', 'root2', 'Tr', 'root2nd'])
    assert.equal(program.directives.labels.root2nd, '2^{nd} order\nroot')
    assert.equal(program.directives.labels.f1, 'f_1')
    assert.equal(program.statements.length, 10)
    assert.deepEqual(program.statements.map(s => s.line), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12])

    // tuple statement on its source line (line 9): one multi-output call
    assert.deepEqual(
      program.statements[6],
      stmt(9, 1, [tgt('r1b', 2, null, 9), tgt('r2b', 7, null, 9), tgt('Tr', 12, null, 9)], '=', call('matrix_mult', [v('t', 30, null, 9)], 18, 9)),
    )
    // the feedback-ish tap and the sqrt call
    assert.deepEqual(program.statements[2], stmt(5, 1, [tgt('t', 1, null, 5)], '=', bin('*', v('inv_sq', 5, null, 5), v('p', 14, null, 5), 12, 5)))
    assert.deepEqual(program.statements[9], stmt(12, 1, [tgt('root2nd', 1, null, 12)], '=', call('sqrt', [v('u', 16, null, 12)], 11, 12)))
  })

  for (const example of EXAMPLES) {
    test(`built-in example parses: ${example.id}`, () => {
      const program = parseSource(example.source)
      assert.ok(program.statements.length > 0, `example ${example.id} should have statements`)
      assert.equal(typeof program.title, 'string')
      assert.ok(program.directives.inputs === null || Array.isArray(program.directives.inputs))
      assert.ok(program.directives.outputs === null || Array.isArray(program.directives.outputs))
      assert.equal(typeof program.directives.labels, 'object')
      assert.ok(
        program.directives.style === null ||
          program.directives.style === 'clean' ||
          program.directives.style === 'reference',
      )
      assert.ok(program.directives.clock === null || typeof program.directives.clock === 'string')
      assert.ok(Array.isArray(program.directives.ports))
      for (const hint of program.directives.ports) {
        assert.equal(typeof hint.name, 'string')
        assert.ok(Array.isArray(hint.sides) && hint.sides.length >= 1)
        for (const side of hint.sides) assert.ok(['top', 'left', 'right', 'auto'].includes(side))
        assert.ok(Number.isInteger(hint.line) && hint.line >= 1)
        assert.ok(Number.isInteger(hint.column) && hint.column >= 1)
      }
      for (const statement of program.statements) {
        assert.equal(statement.kind, 'assign')
        assert.ok(statement.op === '=' || statement.op === '<=')
        if ('options' in statement) {
          assert.equal(statement.op, '<=')
          assert.ok(Array.isArray(statement.options) && statement.options.length >= 1)
          for (const option of statement.options) {
            assert.equal(typeof option.name, 'string')
            assert.ok(Number.isInteger(option.line) && option.line >= 1)
            assert.ok(Number.isInteger(option.column) && option.column >= 1)
          }
        }
      }
      assert.deepEqual(JSON.parse(JSON.stringify(program)), program)
    })
  }

  test('root-solver example metadata comes through the parser intact', () => {
    const example = EXAMPLES.find(item => item.id === 'root-solver')
    assert.ok(example !== undefined, 'root-solver example should exist')
    const program = parseSource(example.source)
    assert.equal(program.title, 'Root solver datapath')
    assert.deepEqual(program.directives.inputs, ['f1', 'f0', 'f2'])
    assert.deepEqual(program.directives.outputs, ['root1', 'root2', 'Tr', 'root2nd'])
    assert.equal(program.directives.labels.root2nd, '2^{nd} order\nroot')
    assert.equal(program.statements.length, 10)
    const tuple = program.statements[6]
    assert.deepEqual(tuple.targets.map(t => t.name), ['r1b', 'r2b', 'Tr'])
    assert.equal(tuple.expr.kind, 'call')
    assert.equal(tuple.expr.name, 'matrix_mult')
  })
})

// ---------------------------------------------------------------------------
// Comments, CRLF, BOM and whitespace
// ---------------------------------------------------------------------------

describe('Comments, CRLF, BOM and whitespace', () => {
  test('full-line and trailing comments are ignored and do not shift positions', () => {
    const program = parseSource('# comment\ny = x # trailing')
    assert.deepEqual(program, {
      title: '',
      directives: directives(),
      statements: [stmt(2, 1, [tgt('y', 1, null, 2)], '=', v('x', 5, null, 2))],
    })
  })

  test('a quote inside a comment does not start a string', () => {
    assert.deepEqual(parseSource('y = x # "unterminated'), {
      title: '',
      directives: directives(),
      statements: [stmt(1, 1, [tgt('y', 1)], '=', v('x', 5))],
    })
    assert.equal(parseSource('@title "T" # "unterminated').title, 'T')
  })

  test('# needs no whitespace before it', () => {
    assert.deepEqual(rhs('y = x#c'), v('x', 5))
    assert.deepEqual(parseSource('@inputs a,b#c').directives.inputs, ['a', 'b'])
  })

  test('directives and @ inside comments are ignored', () => {
    assert.deepEqual(parseSource('# comment with @title "x"\n   # @inputs a, b\n'), EMPTY_PROGRAM)
  })

  test('trailing comments after directive values are ignored', () => {
    assert.equal(parseSource('@title "a # b" # c').title, 'a # b')
    assert.deepEqual(parseSource('@label y = "a#b" # c').directives.labels, { y: 'a#b' })
  })

  test('comment-only lines and blank lines around a statement do not affect its line', () => {
    const program = parseSource('# c1\n\n# c2\n\ty = 1\n\n')
    assert.equal(program.statements.length, 1)
    assert.deepEqual(program.statements[0], stmt(4, 2, [tgt('y', 2, null, 4)], '=', num('1', 6, 4)))
  })

  test('CRLF line endings: directives, comments and positions', () => {
    const source =
      '# header\r\n' +
      '@title "CRLF"\r\n' +
      '@inputs a, b\r\n' +
      '\r\n' +
      'y = a + b # comment\r\n' +
      '@label y = "out"\r\n'
    const program = parseSource(source)
    assert.equal(program.title, 'CRLF')
    assert.deepEqual(program.directives.inputs, ['a', 'b'])
    assert.deepEqual(program.directives.labels, { y: 'out' })
    assert.deepEqual(program.statements, [
      stmt(5, 1, [tgt('y', 1, null, 5)], '=', bin('+', v('a', 5, null, 5), v('b', 9, null, 5), 7, 5)),
    ])
  })

  test('CRLF error positions use the physical line and do not count the CR', () => {
    expectFormulaError('y = x\r\nz = * 2\r\n', 'parse/unexpected-token', 2, 5)
    expectFormulaError('y = x\r\nz = y +', 'parse/unexpected-eof', 2, 8)
    expectFormulaError('@title "a"\r\n@title 5\r\n', 'parse/bad-directive', 2, 8)
    expectFormulaError('y = x\r\n@label y = "abc\r\n', 'parse/unterminated-string', 2, 12)
    expectFormulaError('y = x\r\nz = 1; w = 2\r\n', 'parse/bad-character', 2, 6)
  })

  test('CRLF does not appear in identifiers, labels or numbers', () => {
    const program = parseSource('y = x\r\n@label y = "Y"\r\n')
    assert.deepEqual(program.statements[0].expr, v('x', 5, null, 1))
    assert.deepEqual(program.directives.labels, { y: 'Y' })
  })

  test('lone CR also terminates a line', () => {
    const program = parseSource('y = x\rz = 1')
    assert.deepEqual(program.statements, [
      stmt(1, 1, [tgt('y', 1)], '=', v('x', 5)),
      stmt(2, 1, [tgt('z', 1, null, 2)], '=', num('1', 5, 2)),
    ])
  })

  test('a UTF-8 BOM at the start of the source is ignored and does not shift columns', () => {
    assert.deepEqual(parseSource('\uFEFFy = x').statements, [stmt(1, 1, [tgt('y', 1)], '=', v('x', 5))])
    const program = parseSource('\uFEFF@title "t"\r\ny = x\r\n')
    assert.equal(program.title, 't')
    assert.deepEqual(program.statements, [stmt(2, 1, [tgt('y', 1, null, 2)], '=', v('x', 5, null, 2))])
  })

  test('a BOM elsewhere is an unexpected character, not whitespace', () => {
    expectFormulaError('y = x\uFEFF', 'parse/bad-character', 1, 6)
  })

  test('spaces, tabs and Unicode spaces separate tokens', () => {
    assert.deepEqual(parseOne('y\u00a0= x'), stmt(1, 1, [tgt('y', 1)], '=', v('x', 5)))
    assert.deepEqual(parseOne('\ty\t=\tx'), stmt(1, 2, [tgt('y', 2)], '=', v('x', 6)))
  })
})

// ---------------------------------------------------------------------------
// Unicode identifiers
// ---------------------------------------------------------------------------

describe('Unicode identifiers', () => {
  const cases = [
    ['α = β + γ', stmt(1, 1, [tgt('α', 1)], '=', bin('+', v('β', 5), v('γ', 9), 7))],
    ['输入 = 数据 * 2', stmt(1, 1, [tgt('输入', 1)], '=', bin('*', v('数据', 6), num('2', 11), 9))],
    [
      'y = f_1 * root2nd + α_2',
      stmt(1, 1, [tgt('y', 1)], '=', bin('+', bin('*', v('f_1', 5), v('root2nd', 11), 9), v('α_2', 21), 19)),
    ],
    ['y = _x + x_1', bin('+', v('_x', 5), v('x_1', 10), 8)],
    ['y = _', v('_', 5)],
    ['y = α(β)', call('α', [v('β', 7)], 5)],
    ['y = α_1(β_2, γ)', call('α_1', [v('β_2', 9), v('γ', 14)], 5)],
    ['y = 函数(输入) + 输出', bin('+', call('函数', [v('输入', 8)], 5), v('输出', 14), 12)],
    // Astral (non-BMP) letters are identifiers and count as one column.
    ['y = 𝑥 + 1', bin('+', v('𝑥', 5), num('1', 9), 7)],
    ['y = 𝑥𝑦(𝑧)', call('𝑥𝑦', [v('𝑧', 8)], 5)],
  ]

  for (const [source, expected] of cases) {
    test(source, () => {
      if (expected.kind === 'assign') {
        assert.deepEqual(parseOne(source), expected)
      } else {
        assert.deepEqual(rhs(source), expected)
      }
    })
  }

  test('Unicode names in @inputs / @outputs / @label', () => {
    const source = '@inputs f1, f0\n@outputs 输出\n输出 = f1 * f0\n@label 输出 = "结果"'
    const program = parseSource(source)
    assert.deepEqual(program.directives.inputs, ['f1', 'f0'])
    assert.deepEqual(program.directives.outputs, ['输出'])
    assert.deepEqual(program.directives.labels, { 输出: '结果' })
    assert.deepEqual(program.statements, [
      stmt(3, 1, [tgt('输出', 1, null, 3)], '=', bin('*', v('f1', 6, null, 3), v('f0', 11, null, 3), 9, 3)),
    ])
  })
})

// ---------------------------------------------------------------------------
// v0.2: named call arguments
// ---------------------------------------------------------------------------

describe('v0.2: named call arguments', () => {
  test('DFF(acc + x, en = en, rst = rst_n, width = 8): positional args first, then named args', () => {
    assert.deepEqual(
      parseOne('y = DFF(acc + x, en = en, rst = rst_n, width = 8)'),
      stmt(
        1,
        1,
        [tgt('y', 1)],
        '=',
        call('DFF', [bin('+', v('acc', 9), v('x', 15), 13)], 5, 1, [
          named('en', v('en', 23), 18),
          named('rst', v('rst_n', 33), 27),
          named('width', num('8', 48), 40),
        ]),
      ),
    )
  })

  test('positional and named arguments with expression values', () => {
    assert.deepEqual(
      rhs('y = f(x, a = 1, b = x + 2)'),
      call('f', [v('x', 7)], 5, 1, [
        named('a', num('1', 14), 10),
        named('b', bin('+', v('x', 21), num('2', 25), 23), 17),
      ]),
    )
  })

  test('named-only calls: args is [] and namedArgs carries the arguments', () => {
    assert.deepEqual(rhs('y = f(a = 1)'), call('f', [], 5, 1, [named('a', num('1', 11), 7)]))
    assert.deepEqual(rhs('y = f(en = en)'), call('f', [], 5, 1, [named('en', v('en', 12), 7)]))
    assert.deepEqual(rhs('y = DFF(en = en)').args, [])
    assert.deepEqual(rhs('y = DFF(en = en)').namedArgs, [named('en', v('en', 14), 9)])
  })

  test('named argument values are ordinary expressions (delays, unary, power, calls)', () => {
    assert.deepEqual(
      rhs('y = f(a = x[n-1], b = -1, c = 2 ^ 3)'),
      call('f', [], 5, 1, [
        named('a', v('x', 11, idx(1)), 7),
        named('b', un('-', num('1', 24), 23), 19),
        named('c', bin('^', num('2', 31), num('3', 35), 33), 27),
      ]),
    )
    assert.deepEqual(
      rhs('y = f(g(x = 1), h(y, a = 2))'),
      call(
        'f',
        [
          call('g', [], 7, 1, [named('x', num('1', 13), 9)]),
          call('h', [v('y', 19)], 17, 1, [named('a', num('2', 26), 22)]),
        ],
        5,
      ),
    )
  })

  test('duplicate named argument names and `with` as a named argument are accepted by the parser', () => {
    assert.deepEqual(
      rhs('y = f(a = 1, a = 2)'),
      call('f', [], 5, 1, [named('a', num('1', 11), 7), named('a', num('2', 18), 14)]),
    )
    assert.deepEqual(
      rhs('y = f(with = with)'),
      call('f', [], 5, 1, [named('with', v('with', 14), 7)]),
    )
  })

  test('Unicode named argument names and values', () => {
    assert.deepEqual(rhs('y = f(α = β)'), call('f', [], 5, 1, [named('α', v('β', 11), 7)]))
  })

  test('named calls work as operands and on tuple RHS calls', () => {
    assert.deepEqual(
      rhs('y = 2 * f(a = 1) + 1'),
      bin('+', bin('*', num('2', 5), call('f', [], 9, 1, [named('a', num('1', 15), 11)]), 7), num('1', 20), 18),
    )
    assert.deepEqual(
      parseOne('(u, v) = f(x, k = 1)'),
      stmt(1, 1, [tgt('u', 2), tgt('v', 5)], '=', call('f', [v('x', 12)], 10, 1, [named('k', num('1', 19), 15)])),
    )
  })

  test('whitespace around named arguments is flexible', () => {
    assert.deepEqual(
      rhs('y = f( a = 1 , b = 2 )'),
      call('f', [], 5, 1, [named('a', num('1', 12), 8), named('b', num('2', 20), 16)]),
    )
    // no whitespace at all: `IDENT '='` lookahead still recognises the named argument
    assert.deepEqual(rhs('y = f(a=1)'), call('f', [], 5, 1, [named('a', num('1', 9), 7)]))
  })

  test('namedArgs is omitted when there are no named arguments, present when there are', () => {
    assert.equal('namedArgs' in parseOne('y = f(x)').expr, false)
    assert.equal('namedArgs' in parseOne('y = f(a = 1)').expr, true)
    assert.deepEqual(parseOne('y = f(a = 1)').expr.args, [])
    assert.deepEqual(parseOne('y = f(x, a = 1)').expr.args, [v('x', 7)])
  })
})

// ---------------------------------------------------------------------------
// v0.2: register options (`<= … with …`)
// ---------------------------------------------------------------------------

describe('v0.2: register options (with)', () => {
  test('q <= x + a*q with en = en, rst = rst_n, width = 8', () => {
    assert.deepEqual(
      parseOne('q <= x + a*q with en = en, rst = rst_n, width = 8'),
      stmt(
        1,
        1,
        [tgt('q', 1)],
        '<=',
        bin('+', v('x', 6), bin('*', v('a', 10), v('q', 12), 11), 8),
        [
          named('en', v('en', 24), 19),
          named('rst', v('rst_n', 34), 28),
          named('width', num('8', 49), 41),
        ],
      ),
    )
  })

  test('single option and expression-valued option', () => {
    assert.deepEqual(
      parseOne('q <= x with en = en'),
      stmt(1, 1, [tgt('q', 1)], '<=', v('x', 6), [named('en', v('en', 18), 13)]),
    )
    assert.deepEqual(
      parseOne('q <= x with width = 2 + 3'),
      stmt(1, 1, [tgt('q', 1)], '<=', v('x', 6), [named('width', bin('+', num('2', 21), num('3', 25), 23), 13)]),
    )
  })

  test('option values may be calls with named arguments; multiple options keep order', () => {
    assert.deepEqual(
      parseOne('q <= x with en = f(a = 1), clk = clk'),
      stmt(1, 1, [tgt('q', 1)], '<=', v('x', 6), [
        named('en', call('f', [], 18, 1, [named('a', num('1', 24), 20)]), 13),
        named('clk', v('clk', 34), 28),
      ]),
    )
  })

  test('`with` stays an ordinary identifier outside the option position', () => {
    assert.deepEqual(parseOne('q <= with'), stmt(1, 1, [tgt('q', 1)], '<=', v('with', 6)))
    assert.deepEqual(parseOne('with = x'), stmt(1, 1, [tgt('with', 1)], '=', v('x', 8)))
    // the keyword is lowercase only: `WITH` is just another identifier
    assert.deepEqual(parseOne('WITH = x'), stmt(1, 1, [tgt('WITH', 1)], '=', v('x', 8)))
    assert.deepEqual(rhs('y = with'), v('with', 5))
    assert.deepEqual(rhs('y = with + 1'), bin('+', v('with', 5), num('1', 12), 10))
    assert.deepEqual(rhs('y = with(x)'), call('with', [v('x', 10)], 5))
    assert.deepEqual(
      parseOne('q <= x + with'),
      stmt(1, 1, [tgt('q', 1)], '<=', bin('+', v('x', 6), v('with', 10), 8)),
    )
    assert.equal('options' in parseOne('q <= with'), false)
    assert.equal('options' in parseOne('with = x'), false)
  })

  test('RHS forms before `with`: grouped and indexed expressions, and `with` inside option values', () => {
    assert.deepEqual(
      parseOne('q <= (x + 1) with en = en'),
      stmt(1, 1, [tgt('q', 1)], '<=', bin('+', v('x', 7), num('1', 11), 9), [named('en', v('en', 24), 19)]),
    )
    assert.deepEqual(
      parseOne('q <= x[n-1] with en = en'),
      stmt(1, 1, [tgt('q', 1)], '<=', v('x', 6, idx(1)), [named('en', v('en', 23), 18)]),
    )
    assert.deepEqual(
      parseOne('q <= x with en = with + 1, rst = with'),
      stmt(1, 1, [tgt('q', 1)], '<=', v('x', 6), [
        named('en', bin('+', v('with', 18), num('1', 25), 23), 13),
        named('rst', v('with', 34), 28),
      ]),
    )
  })

  test('a variable `with` as RHS followed by the option keyword: q <= with with en = en', () => {
    assert.deepEqual(
      parseOne('q <= with with en = en'),
      stmt(1, 1, [tgt('q', 1)], '<=', v('with', 6), [named('en', v('en', 21), 16)]),
    )
  })

  test('`with` as an option name and as an option value', () => {
    assert.deepEqual(
      parseOne('q <= x with with = 1'),
      stmt(1, 1, [tgt('q', 1)], '<=', v('x', 6), [named('with', num('1', 20), 13)]),
    )
    assert.deepEqual(
      parseOne('q <= x with en = with'),
      stmt(1, 1, [tgt('q', 1)], '<=', v('x', 6), [named('en', v('with', 18), 13)]),
    )
  })

  test('combined named-call RHS and register options: q <= DFF(x, en = en) with width = 8', () => {
    assert.deepEqual(
      parseOne('q <= DFF(x, en = en) with width = 8'),
      stmt(
        1,
        1,
        [tgt('q', 1)],
        '<=',
        call('DFF', [v('x', 10)], 6, 1, [named('en', v('en', 18), 13)]),
        [named('width', num('8', 35), 27)],
      ),
    )
  })

  test('options are parsed for any <= target form (lowering rejects tuple/indexed registers)', () => {
    assert.deepEqual(
      parseOne('(a, b) <= f(x) with en = en'),
      stmt(1, 1, [tgt('a', 2), tgt('b', 5)], '<=', call('f', [v('x', 13)], 11), [named('en', v('en', 26), 21)]),
    )
    assert.deepEqual(
      parseOne('q[n] <= x with en = en'),
      stmt(1, 1, [tgt('q', 1, idx(0))], '<=', v('x', 9), [named('en', v('en', 21), 16)]),
    )
  })

  test('leading whitespace and trailing comments on an option statement', () => {
    assert.deepEqual(
      parseOne('  q <= x with en = en'),
      stmt(1, 3, [tgt('q', 3)], '<=', v('x', 8), [named('en', v('en', 20), 15)]),
    )
    assert.deepEqual(
      parseOne('q <= x with en = en # comment'),
      stmt(1, 1, [tgt('q', 1)], '<=', v('x', 6), [named('en', v('en', 18), 13)]),
    )
    // compact spelling without any spaces around `<=` or the option `=`
    assert.deepEqual(
      parseOne('q<=x with en=en'),
      stmt(1, 1, [tgt('q', 1)], '<=', v('x', 4), [named('en', v('en', 14), 11)]),
    )
  })

  test('options are omitted from `=` and option-free `<=` statements', () => {
    assert.equal('options' in parseOne('y = x'), false)
    assert.equal('options' in parseOne('q <= x'), false)
    assert.equal('options' in parseOne('q <= x with en = en'), true)
  })
})

// ---------------------------------------------------------------------------
// v0.2: @style, @clock and @ports directives
// ---------------------------------------------------------------------------

describe('v0.2: @style, @clock and @ports directives', () => {
  test('@style reference / @style clean populate directives.style', () => {
    assert.deepEqual(parseSource('@style reference'), {
      title: '',
      directives: directives({ style: 'reference' }),
      statements: [],
    })
    assert.deepEqual(parseSource('@style clean'), {
      title: '',
      directives: directives({ style: 'clean' }),
      statements: [],
    })
  })

  test('@clock sets the default clock label; bare identifiers only', () => {
    assert.deepEqual(parseSource('@clock clk').directives, directives({ clock: 'clk' }))
    assert.deepEqual(parseSource('@clock 时钟').directives, directives({ clock: '时钟' }))
    assert.deepEqual(parseSource('@clock with').directives, directives({ clock: 'with' }))
    assert.deepEqual(parseSource('  @clock clk # c').directives, directives({ clock: 'clk' }))
  })

  test('@ports stores one entry per line: target, raw sides, target position', () => {
    assert.deepEqual(
      parseSource('@ports p = left, top').directives,
      directives({ ports: [port('p', ['left', 'top'], 8, 1)] }),
    )
    assert.deepEqual(parseSource('@ports p = auto').directives.ports, [port('p', ['auto'], 8, 1)])
    assert.deepEqual(parseSource('@ports p=left,top').directives.ports, [port('p', ['left', 'top'], 8, 1)])
    assert.deepEqual(
      parseSource('@ports p = top, left, right, auto').directives.ports,
      [port('p', ['top', 'left', 'right', 'auto'], 8, 1)],
    )
    assert.deepEqual(parseSource('@ports 块 = right').directives.ports, [port('块', ['right'], 8, 1)])
    assert.deepEqual(parseSource('  @ports p = left').directives.ports, [port('p', ['left'], 10, 1)])
    assert.deepEqual(
      parseSource('@ports p = left, top # comment').directives.ports,
      [port('p', ['left', 'top'], 8, 1)],
    )
  })

  test('@ports may repeat; entries stay in source order, duplicate targets and sides are passed through', () => {
    const program = parseSource('@ports p = left\n@ports p = top, auto\n@ports q = right\n@ports p = left, left')
    assert.deepEqual(program.directives.ports, [
      port('p', ['left'], 8, 1),
      port('p', ['top', 'auto'], 8, 2),
      port('q', ['right'], 8, 3),
      port('p', ['left', 'left'], 8, 4),
    ])
  })

  test('new directives may appear before, between and after statements and combine with the old ones', () => {
    const source = [
      '@style reference',
      '@clock clk',
      'y = a * b',
      '@ports y = left',
      '@inputs a, b',
      '@ports y = top',
      '@outputs y',
      '@title "T"',
      '@label y = "out"',
    ].join('\n')
    const program = parseSource(source)
    assert.equal(program.title, 'T')
    assert.deepEqual(program.directives, directives({
      inputs: ['a', 'b'],
      outputs: ['y'],
      labels: { y: 'out' },
      style: 'reference',
      clock: 'clk',
      ports: [port('y', ['left'], 8, 4), port('y', ['top'], 8, 6)],
    }))
    assert.deepEqual(program.statements, [
      stmt(3, 1, [tgt('y', 1, null, 3)], '=', bin('*', v('a', 5, null, 3), v('b', 9, null, 3), 7, 3)),
    ])
  })

  test('style/clock/ports names remain ordinary variables in statements', () => {
    assert.deepEqual(parseSource('style = x\nclock = y\nports = z').statements, [
      stmt(1, 1, [tgt('style', 1)], '=', v('x', 9)),
      stmt(2, 1, [tgt('clock', 1, null, 2)], '=', v('y', 9, null, 2)),
      stmt(3, 1, [tgt('ports', 1, null, 3)], '=', v('z', 9, null, 3)),
    ])
    assert.deepEqual(parseSource('style = reference').directives, directives())
    assert.deepEqual(parseOne('style = reference'), stmt(1, 1, [tgt('style', 1)], '=', v('reference', 9)))
  })

  test('directives.ports is always an array and style/clock are null when absent', () => {
    const program = parseSource('y = x')
    assert.equal(program.directives.style, null)
    assert.equal(program.directives.clock, null)
    assert.deepEqual(program.directives.ports, [])
    assert.ok(Array.isArray(parseSource('@style clean').directives.ports))
  })
})

// ---------------------------------------------------------------------------
// v0.2: raw C0 control characters in directive strings are rejected
// ---------------------------------------------------------------------------

describe('v0.2: directive strings reject raw C0 control characters', () => {
  // Raw C0 controls (other than tab/newline) cannot be represented in XML 1.0 or
  // safely by TeX; labels/titles are display text, so the parser rejects them at
  // the opening quote with the directive-specific code (bad-label / bad-directive).
  for (const control of ['\u0000', '\u0001', '\u000b', '\u000c', '\u001f']) {
    test(`@label string containing ${JSON.stringify(control)} → parse/bad-label at the opening quote`, () => {
      expectFormulaError(`@label y = "A${control}B"`, 'parse/bad-label', 1, 12)
    })
    test(`@title string containing ${JSON.stringify(control)} → parse/bad-directive at the opening quote`, () => {
      expectFormulaError(`@title "T${control}U"`, 'parse/bad-directive', 1, 8)
    })
  }

  test('a literal tab and the \\n escape in a directive string are allowed', () => {
    assert.equal(parseSource('@title "a\tb"').title, 'a\tb')
    assert.deepEqual(parseSource('@label y = "a\tb"').directives.labels, { y: 'a\tb' })
    assert.equal(parseSource('@title "a\\nb"').title, 'a\nb')
  })

  test('control characters in comments are ignored; outside strings they are bad-character', () => {
    assert.deepEqual(parseSource('# a\u0000b\ny = x').statements, [
      stmt(2, 1, [tgt('y', 1, null, 2)], '=', v('x', 5, null, 2)),
    ])
    expectFormulaError('y = x\u0001', 'parse/bad-character', 1, 6)
  })
})

// ---------------------------------------------------------------------------
// Error diagnostics: every parse/* code with exact 1-based line/column
// ---------------------------------------------------------------------------

errorTable('error: parse/unexpected-token', 'parse/unexpected-token', [
  ['y = x 2', 1, 7],
  ['y = * x', 1, 5],
  ['y = x + * 2', 1, 9],
  ['y = x ^ * 2', 1, 9],
  ['y = x + )', 1, 9],
  ['y = x + + )', 1, 11],
  ['y = )', 1, 5],
  ['y = [1, 2]', 1, 5],
  ['y = (x]', 1, 7],
  ['y = (x}]', 1, 7],
  ['y = (x, y)', 1, 7],
  ['y = (a, b', 1, 7],
  ['y = ()', 1, 6],
  ['y = ( )', 1, 7],
  ['y = {}', 1, 6],
  ['y = "abc"', 1, 5],
  ['y = {x + 1)', 1, 11],
  ['y = x { 1 }', 1, 7],
  ['y = x, y', 1, 6],
  ['y = x = 2', 1, 7],
  ['y = x <= 2', 1, 7],
  ['q <= x <= y', 1, 8],
  ['y = x y', 1, 7],
  ['y = 2x', 1, 6],
  ['y = 1e', 1, 6],
  ['y = 1.2.3', 1, 8],
  ['y = 2 (3)', 1, 7],
  ['y = x @title "t"', 1, 7],
  ['y = f(x y)', 1, 9],
  ['y = f(1 2)', 1, 9],
  ['y = f(a, b c)', 1, 12],
  ['y = f(x,)', 1, 9],
  ['y = f(,x)', 1, 7],
  ['y = f(a))', 1, 9],
  ['y = f(x) g', 1, 10],
  ['y = 2[n-1]', 1, 6],
  ['y = 2[n]', 1, 6],
  ['y = (x)[n-1]', 1, 8],
  ['y = (x) [n-1]', 1, 9],
  ['y = ((x))[n-1]', 1, 10],
  ['y = (x + 1)[n]', 1, 12],
  ['y = {x}[n]', 1, 8],
  ['y = f(x)[n-1]', 1, 9],
  ['y = x[n-1][n-2]', 1, 11],
  ['y = x [n-1] [n-2]', 1, 13],
  ['(a, b) = f(x) extra', 1, 15],
  ['(a, b) = f(x), g(y)', 1, 14],
  ['y = x // 2', 1, 8],
  // v0.2: named call arguments — positional after named, trailing/leading commas, bad shapes
  ['y = f(a = 1, b)', 1, 14],
  ['y = f(a = 1, 2)', 1, 14],
  ['y = f(a = 1, -x)', 1, 14],
  ['y = f(a = 1, (b))', 1, 14],
  ['y = f(a = 1, b[n])', 1, 14],
  ['y = f(a = 1, b', 1, 14],
  ['y = f(a = 1,)', 1, 13],
  ['y = f(a = 1,, b = 2)', 1, 13],
  ['y = f(, a = 1)', 1, 7],
  ['y = f(a = )', 1, 11],
  ['y = f(a = 1, b = )', 1, 18],
  ['y = f(a = 1, b = 2 c)', 1, 20],
  ['y = f(a = 1 b)', 1, 13],
  ['y = f(a == 1)', 1, 10],
  ['y = f(a = b = c)', 1, 13],
  ['y = x\nz = f(a = 1, 2)', 2, 14],
  // v0.2: `with` is only an option keyword on `<=`; elsewhere it is an identifier and `=` is junk
  ['y = x with en = en', 1, 7],
  ['y = f(x) with en = en', 1, 10],
  ['(a, b) = f(x) with en = en', 1, 15],
  // v0.2: malformed `with` option syntax (wrong token / trailing junk)
  ['q <= x with = 1', 1, 13],
  ['q <= x with 1 = 2', 1, 13],
  ['q <= x with en 1', 1, 16],
  ['q <= x with en = 1 extra', 1, 20],
  ['q <= x with en = 1 with rst = 2', 1, 20],
  ['q <= x with en = 1,, rst = 2', 1, 20],
  ['q <= x with en = 1, 2 = 3', 1, 21],
  ['q <= x with en = 1, rst = 2 3', 1, 29],
  ['q <= x with en = 1, = 2', 1, 21],
  ['q <= with = 1', 1, 11],
  ['q <= x WITH en = en', 1, 8],
])

errorTable('error: parse/unexpected-eof', 'parse/unexpected-eof', [
  ['y =', 1, 4],
  ['y', 1, 2],
  ['y = x +', 1, 8],
  ['y = x ^', 1, 8],
  ['y = -', 1, 6],
  ['y = 2 *', 1, 8],
  ['y = a ^ b ^', 1, 12],
  ['y = (x', 1, 7],
  ['y = (x +', 1, 9],
  ['y = {x', 1, 7],
  ['y = a + (b *', 1, 13],
  ['y = f(', 1, 7],
  ['y = f(x', 1, 8],
  ['y = f(a', 1, 8],
  ['y = f(a,', 1, 9],
  ['y = f(x,', 1, 9],
  ['y = x[', 1, 7],
  ['y = x[n', 1, 8],
  ['y = x[n-', 1, 9],
  ['y = x[n-1', 1, 10],
  ['y = x[n-1 ', 1, 11],
  ['y = x[n-1] +', 1, 13],
  ['x[n', 1, 4],
  ['(a, b) =', 1, 9],
  ['(a, b) <= ', 1, 11],
  ['(a, b', 1, 6],
  ['(a,', 1, 4],
  ['(', 1, 2],
  ['[a', 1, 3],
  ['[u, v] =', 1, 9],
  ['(a, b)', 1, 7],
  ['y = x + # comment', 1, 9],
  ['y = x +\nz = 1', 1, 8],
  // v0.2: running out of line inside a named argument list
  ['y = f(a =', 1, 10],
  ['y = f(a = 1', 1, 12],
  ['y = f(a = 1,', 1, 13],
  ['y = f(a = 1, b =', 1, 17],
  ['y = f(a = 1, # c', 1, 14],
  // v0.2: running out of line inside a `with` option list
  ['q <= x with', 1, 12],
  ['q <= x with # c', 1, 13],
  ['q <= x with en', 1, 15],
  ['q <= x with en =', 1, 17],
  ['q <= x with en = 1,', 1, 20],
  ['q <= x with en = 1, # c', 1, 21],
  ['q <= x with en = 1, rst', 1, 24],
  ['q <= x with en = 1, rst =', 1, 26],
  ['q <= x with en = 1, rst = 2,', 1, 29],
])

errorTable('error: parse/invalid-index', 'parse/invalid-index', [
  ['y = x[n+1]', 1, 8],
  ['y = x[n + 1]', 1, 9],
  ['y = x[m]', 1, 7],
  ['y = x[N]', 1, 7],
  ['y = x[2]', 1, 7],
  ['y = x[0]', 1, 7],
  ['y = x[]', 1, 7],
  ['y = x[ ]', 1, 8],
  ['y = x[n-1.5]', 1, 9],
  ['y = x[n-1.0]', 1, 9],
  ['y = x[n-1e2]', 1, 9],
  ['y = x[n--1]', 1, 9],
  ['y = x[n-1-2]', 1, 10],
  ['y = x[n-1x]', 1, 10],
  ['y = x[n - k]', 1, 11],
  ['y = x[n-]', 1, 9],
  ['y = x[n-+1]', 1, 9],
  ['y = x[n - -2]', 1, 11],
  ['y = x[2n]', 1, 7],
  ['y = x[n-2x]', 1, 10],
  ['y = x[n-1 2]', 1, 11],
  ['y = x[n - 1 - ]', 1, 13],
  ['y = x[n-1e]', 1, 10],
  ['y = x[n-0x10]', 1, 10],
  ['y = x[ν-1]', 1, 7],
  ['y = x[n-99999999999999999999]', 1, 9],
  ['y = x[n-9007199254740992]', 1, 9],
  ['y = f(x[m])', 1, 9],
  ['x[n+1] = 1', 1, 4],
  ['y[n+1] = x', 1, 4],
  ['x[] = 1', 1, 3],
  ['x[m] = 1', 1, 3],
])

errorTable('error: parse/invalid-lhs', 'parse/invalid-lhs', [
  ['= x', 1, 1],
  ['<= x', 1, 1],
  ['2 = x', 1, 1],
  ['1x = 2', 1, 1],
  ['{a} = f()', 1, 1],
  ['{a, b} = f()', 1, 1],
  ['"quoted" = x', 1, 1],
  ['x + y = 1', 1, 3],
  ['x - y = 1', 1, 3],
  ['x * y = 1', 1, 3],
  ['x + = 1', 1, 3],
  ['x y = 1', 1, 3],
  ['x, y = f()', 1, 2],
  ['a, b = f(x)', 1, 2],
  ['f(x) = y', 1, 2],
  ['f (x) = y', 1, 3],
  ['(a + b) = f(x)', 1, 4],
  ['(a, 2) = f(x)', 1, 5],
  ['(a, (b, c)) = f()', 1, 5],
  ['((a)) = f()', 1, 2],
  ['() = f()', 1, 2],
  ['[] = f()', 1, 2],
  ['(a,) = f()', 1, 4],
  ['(a, b,) = f()', 1, 7],
  ['(a b) = f()', 1, 4],
  ['(a, b] = f()', 1, 6],
  ['[a, b) = f()', 1, 6],
  ['(a, b) f(x)', 1, 8],
  ['(a, b) + f(x)', 1, 8],
  ['x[n-1] y = 1', 1, 8],
  ['x[n-1] + z = 1', 1, 8],
  ['x[n] [m] = 1', 1, 6],
  ['// comment', 1, 1],
  ['// y = x\ny = x', 1, 1],
])

errorTable('error: parse/bad-directive', 'parse/bad-directive', [
  ['@foo', 1, 1],
  ['@foo bar', 1, 1],
  ['@Title "x"', 1, 1],
  ['@input a', 1, 1],
  ['@123', 1, 2],
  ['@', 1, 2],
  ['@ = x', 1, 3],
  ['@title', 1, 7],
  ['@title foo', 1, 8],
  ['@title 5', 1, 8],
  ['@title "a" "b"', 1, 12],
  ['@title "a" extra', 1, 12],
  ['@title "x" @inputs a', 1, 12],
  ['@title "x" @foo', 1, 12],
  ['@title "" extra', 1, 11],
  ['@title "bad\\q"', 1, 12],
  ['@title "a\\tb"', 1, 10],
  ['@inputs', 1, 8],
  ['@inputs = f1', 1, 9],
  ['@inputs f1 f2', 1, 12],
  ['@inputs f1,', 1, 12],
  ['@inputs f1,, f2', 1, 12],
  ['@inputs 5', 1, 9],
  ['@inputs "a"', 1, 9],
  ['@inputs , a', 1, 9],
  ['@inputs a, 2', 1, 12],
  ['@inputs a, a', 1, 12],
  ['@inputs a, # c', 1, 12],
  ['@inputs a, b, # c', 1, 15],
  ['@outputs', 1, 9],
  ['@outputs a b', 1, 12],
  ['@outputs = a', 1, 10],
  ['@outputs y, y', 1, 13],
  ['y = x\n@title\n', 2, 7],
  // v0.2: @style
  ['@style', 1, 7],
  ['@style fancy', 1, 8],
  ['@style Clean', 1, 8],
  ['@style 5', 1, 8],
  ['@style "clean"', 1, 8],
  ['@style clean extra', 1, 14],
  ['@style clean, reference', 1, 13],
  // v0.2: @clock
  ['@clock', 1, 7],
  ['@clock 5', 1, 8],
  ['@clock "clk"', 1, 8],
  ['@clock clk extra', 1, 12],
  ['@clock clk, CLK', 1, 11],
  // v0.2: @ports
  ['@ports', 1, 7],
  ['@ports 5 = left', 1, 8],
  ['@ports = left', 1, 8],
  ['@ports p', 1, 9],
  ['@ports p left', 1, 10],
  ['@ports p =', 1, 11],
  ['@ports p = # c', 1, 12],
  ['@ports p = , left', 1, 12],
  ['@ports p = left,', 1, 17],
  ['@ports p = left, # c', 1, 18],
  ['@ports p = left, bottom', 1, 18],
  ['@ports p = left, q = top', 1, 18],
  ['@ports p = Left', 1, 12],
  ['@ports p = left top', 1, 17],
  ['@ports p = left, top extra', 1, 22],
  ['@ports p = left, top = right', 1, 22],
  ['@ports p = left = top', 1, 17],
  ['@ports p = left, top,', 1, 22],
  // v0.2: directive names stay case-sensitive
  ['@styles reference', 1, 1],
  ['@Style reference', 1, 1],
  ['@Clock clk', 1, 1],
  ['@Ports p = left', 1, 1],
])

errorTable('error: parse/bad-label', 'parse/bad-label', [
  ['@label', 1, 7],
  ['@label = "x"', 1, 8],
  ['@label 5', 1, 8],
  ['@label 5 = "x"', 1, 8],
  ['@label root1', 1, 13],
  ['@label root1 "x"', 1, 14],
  ['@label root1 "a\\q"', 1, 14],
  ['@label root1 = root2', 1, 16],
  ['@label root1 = 5', 1, 16],
  ['@label root1 =', 1, 15],
  ['@label root1 == "x"', 1, 15],
  ['@label root1 = = "x"', 1, 16],
  ['@label root1 = "x" extra', 1, 20],
  ['@label a b = "x"', 1, 10],
  ['@label a = "x" y', 1, 16],
  ['@label root1 = "a\\q"', 1, 18],
  ['@label a = "x\\ty"', 1, 14],
])

errorTable('error: parse/duplicate-directive', 'parse/duplicate-directive', [
  ['@inputs a\n@inputs b', 2, 1],
  ['@inputs a\n@inputs a', 2, 1],
  ['@inputs a, b\n@inputs c', 2, 1],
  ['@outputs a\n@outputs b', 2, 1],
  ['@outputs a\n\n@outputs b', 3, 1],
  ['@inputs a\n@title "t"\n@inputs b', 3, 1],
  ['@label y = "a"\n@label y = "b"', 2, 1],
  ['@label y="a"\n@label y = "b"', 2, 1],
  ['@label y = "a"\n@label z = "b"\n@label y = "c"', 3, 1],
  ['@label y = "a"\n@label y = "b" # c', 2, 1],
  // v0.2: @style / @clock may appear at most once (`@ports` may repeat for any target)
  ['@style clean\n@style reference', 2, 1],
  ['@style reference\n@style reference', 2, 1],
  ['@clock clk\n@clock clk', 2, 1],
  ['@clock clk\n@title "t"\n@clock CLK', 3, 1],
])

errorTable('error: parse/unterminated-string', 'parse/unterminated-string', [
  ['@title "abc', 1, 8],
  ['@title "abc\\"', 1, 8],
  ['@title "a\\"', 1, 8],
  ['@title "a # b', 1, 8],
  ['@label y = "abc', 1, 12],
  ['@label y = "a\\', 1, 12],
  ['@label y = "x\ny = 1', 1, 12],
  ['y = x\n@title "abc', 2, 8],
  ['y = "abc', 1, 5],
])

errorTable('error: parse/bad-character', 'parse/bad-character', [
  ['y = x; z = 1', 1, 6],
  ['y = x % 2', 1, 7],
  ['y = x & 1', 1, 7],
  ['y = x!', 1, 6],
  ['y = x < 2', 1, 7],
  ['q < x', 1, 3],
  ['y = x > 2', 1, 7],
  ['y = x . y', 1, 7],
  ["y = x 'a'", 1, 7],
  ['y = x \\ y', 1, 7],
  ['y = x ? 1 : 2', 1, 7],
  ['y = x | 1', 1, 7],
  ['y = x $ 1', 1, 7],
  ['y = 2 ≠ 3', 1, 7],
  ['y = 2 × 3', 1, 7],
  ['y = x\t; z = 1', 1, 7],
  ['y = α + β;', 1, 10],
  ['y = 𝑥 + ;', 1, 9],
  ['y = x²', 1, 6],
  ['y = 😀', 1, 5],
  ['y = x\n;', 2, 1],
  ['y = \u0000', 1, 5],
])

errorTable('error: parse/bad-number', 'parse/bad-number', [
  ['y = 1e999', 1, 5],
  ['y = 1e309', 1, 5],
  ['y = 1e999 + 1', 1, 5],
  ['y = f(1e999)', 1, 7],
  ['y = x\nz = 1e999', 2, 5],
])

describe('error: parse/too-deep', () => {
  test('500 nested groups with an operand hit the limit at the innermost operand', { timeout: 5000 }, () => {
    expectFormulaError('y = ' + '('.repeat(500) + 'x' + ')'.repeat(500), 'parse/too-deep', 1, 505)
  })

  test('600 nested groups hit the limit at the 501st "("', { timeout: 5000 }, () => {
    expectFormulaError('y = ' + '('.repeat(600) + 'x' + ')'.repeat(600), 'parse/too-deep', 1, 505)
  })

  test('unclosed deep groups fail fast with parse/too-deep (not a stack overflow)', { timeout: 5000 }, () => {
    expectFormulaError('y = ' + '('.repeat(20000), 'parse/too-deep', 1, 505)
  })

  test('long unary chains fail with parse/too-deep', { timeout: 5000 }, () => {
    expectFormulaError('y = ' + '-'.repeat(20000) + 'x', 'parse/too-deep', 1, 505)
  })

  test('long power chains fail with parse/too-deep', { timeout: 5000 }, () => {
    expectFormulaError('y = ' + 'x^'.repeat(20000) + 'x', 'parse/too-deep', 1, 1005)
  })

  test('a chain just under the limit still parses (499 nested groups)', { timeout: 5000 }, () => {
    const depth = 499
    const program = parseSource('y = ' + '('.repeat(depth) + 'x' + ')'.repeat(depth))
    assert.equal(program.statements.length, 1)
    assert.deepEqual(program.statements[0].expr, v('x', 5 + depth))
  })

  test('deep-but-legal nested calls parse', { timeout: 5000 }, () => {
    const depth = 100
    const source = 'y = ' + 'f('.repeat(depth) + 'x' + ')'.repeat(depth)
    const program = parseSource(source)
    let node = program.statements[0].expr
    let calls = 0
    while (node.kind === 'call') {
      assert.equal(node.name, 'f')
      assert.equal(node.args.length, 1)
      calls += 1
      node = node.args[0]
    }
    assert.equal(calls, depth)
    assert.deepEqual(node, v('x', 5 + 2 * depth))
  })
})

// ---------------------------------------------------------------------------
// Robustness and adversarial input
// ---------------------------------------------------------------------------

describe('Robustness and adversarial input', () => {
  test('long flat additive chains are parsed iteratively (20000 terms, left-deep, no stack growth)', { timeout: 10000 }, () => {
    const terms = 20000
    const program = parseSource('y = ' + Array.from({ length: terms }, () => 'x').join(' + '))
    assert.equal(program.statements.length, 1)
    let node = program.statements[0].expr
    let binaries = 0
    while (node.kind === 'binary') {
      assert.equal(node.op, '+')
      binaries += 1
      node = node.left
    }
    assert.equal(binaries, terms - 1)
    assert.deepEqual(node, { kind: 'var', name: 'x', index: null, line: 1, column: 5 })
  })

  test('long flat multiplicative chains are parsed iteratively (5000 terms)', { timeout: 10000 }, () => {
    const terms = 5000
    const program = parseSource('y = ' + Array.from({ length: terms }, () => 'a').join(' * '))
    let node = program.statements[0].expr
    let binaries = 0
    while (node.kind === 'binary') {
      assert.equal(node.op, '*')
      binaries += 1
      node = node.left
    }
    assert.equal(binaries, terms - 1)
    assert.equal(node.kind, 'var')
    assert.equal(node.name, 'a')
  })

  test('a call with 3000 arguments parses without excessive recursion', { timeout: 10000 }, () => {
    const names = Array.from({ length: 3000 }, (_, i) => `a${i}`)
    const program = parseSource('y = f(' + names.join(', ') + ')')
    const expression = program.statements[0].expr
    assert.equal(expression.kind, 'call')
    assert.equal(expression.name, 'f')
    assert.equal(expression.args.length, 3000)
    assert.equal(expression.args[0].name, 'a0')
    assert.equal(expression.args[2999].name, 'a2999')
  })

  test('2000 statements parse in order with correct line numbers', { timeout: 10000 }, () => {
    const lines = Array.from({ length: 2000 }, (_, i) => `x${i} = x${i} + 1`)
    const program = parseSource(lines.join('\n'))
    assert.equal(program.statements.length, 2000)
    assert.equal(program.statements[0].targets[0].name, 'x0')
    assert.equal(program.statements[0].line, 1)
    assert.equal(program.statements[1999].targets[0].name, 'x1999')
    assert.equal(program.statements[1999].line, 2000)
  })

  test('very long identifiers and comments parse linearly', { timeout: 10000 }, () => {
    const longName = 'a'.repeat(10000)
    const program = parseSource('y = ' + longName)
    assert.equal(program.statements[0].expr.name, longName)
    assert.equal(program.statements[0].expr.column, 5)

    const commented = parseSource('# ' + 'x'.repeat(100000) + '\ny = x')
    assert.equal(commented.statements.length, 1)
    assert.equal(commented.statements[0].line, 2)
    assert.deepEqual(commented.statements[0].expr, v('x', 5, null, 2))
  })

  test('a huge delay literal is rejected as invalid-index rather than becoming Infinity', () => {
    expectFormulaError('y = x[n-' + '9'.repeat(400) + ']', 'parse/invalid-index', 1, 9)
    expectFormulaError('y = x[n-9007199254740992]', 'parse/invalid-index', 1, 9)
  })

  test('huge numeric literals are rejected as bad-number', () => {
    expectFormulaError('y = ' + '9'.repeat(400), 'parse/bad-number', 1, 5)
  })

  test('unclosed string at the end of a very long line fails fast with unterminated-string', { timeout: 5000 }, () => {
    expectFormulaError('@title "' + 'x'.repeat(100000), 'parse/unterminated-string', 1, 8)
  })

  test('deterministic fuzz: arbitrary input yields a Program or a parse/* FormulaError', { timeout: 20000 }, () => {
    const alphabet = [
      'y', 'x', 'f', 'n', 'a', '1', '2', '0', '.', 'e', '+', '-', '*', '/', '^',
      '(', ')', '{', '}', '[', ']', ',', '=', '<', '>', '@', '#', '"', '\\', ' ',
      '\t', '\n', '\r', '_', 'α', '中', ';', ':', '!', "'",
      // v0.2 tokens/words so the fuzz also exercises named args, `with` options and the new directives
      'with', 'en', 'rst', 'width', 'left', 'top', 'auto', 'style', 'clock', 'ports',
      '@style', 'clean', 'reference', '@clock', '@ports', 'DFF',
    ]
    let state = 0x9e3779b9
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 0x100000000
    }
    const allowedSides = new Set(['top', 'left', 'right', 'auto'])
    const checkExprShape = node => {
      assert.ok(node !== null && typeof node === 'object')
      if (node.kind === 'call') {
        assert.ok(Array.isArray(node.args))
        assert.ok(Number.isInteger(node.line) && node.line >= 1)
        assert.ok(Number.isInteger(node.column) && node.column >= 1)
        for (const arg of node.args) checkExprShape(arg)
        if ('namedArgs' in node) {
          assert.ok(Array.isArray(node.namedArgs) && node.namedArgs.length >= 1)
          for (const namedArg of node.namedArgs) {
            assert.equal(typeof namedArg.name, 'string')
            assert.ok(Number.isInteger(namedArg.line) && namedArg.line >= 1)
            assert.ok(Number.isInteger(namedArg.column) && namedArg.column >= 1)
            checkExprShape(namedArg.value)
          }
        }
      } else if (node.kind === 'binary') {
        checkExprShape(node.left)
        checkExprShape(node.right)
      } else if (node.kind === 'unary') {
        checkExprShape(node.arg)
      } else {
        assert.ok(node.kind === 'var' || node.kind === 'num')
      }
    }
    let parsed = 0
    let errors = 0
    for (let iteration = 0; iteration < 500; iteration += 1) {
      const length = Math.floor(random() * 32)
      let source = ''
      for (let k = 0; k < length; k += 1) source += alphabet[Math.floor(random() * alphabet.length)]
      let program = null
      let thrown = null
      try {
        program = parseSource(source)
      } catch (err) {
        thrown = err
      }
      if (thrown !== null) {
        assert.ok(
          thrown instanceof FormulaError,
          `non-FormulaError ${thrown?.constructor?.name} for ${JSON.stringify(source)}: ${thrown?.message}`,
        )
        errors += 1
        assert.match(thrown.code, /^parse\//, `code for ${JSON.stringify(source)}`)
        assert.ok(Number.isInteger(thrown.line) && thrown.line >= 1, `line for ${JSON.stringify(source)}`)
        assert.ok(Number.isInteger(thrown.column) && thrown.column >= 1, `column for ${JSON.stringify(source)}`)
        assert.ok(typeof thrown.message === 'string' && thrown.message.length > 0)
        // Deterministic: parsing again throws the same error.
        let again = null
        try {
          parseSource(source)
        } catch (err) {
          again = err
        }
        assert.ok(again instanceof FormulaError)
        assert.equal(again.code, thrown.code)
        assert.equal(again.line, thrown.line)
        assert.equal(again.column, thrown.column)
        continue
      }
      parsed += 1
      assert.equal(typeof program.title, 'string')
      assert.ok(Array.isArray(program.statements))
      assert.ok(program.directives !== null && typeof program.directives === 'object')
      assert.ok(program.directives.inputs === null || Array.isArray(program.directives.inputs))
      assert.ok(program.directives.outputs === null || Array.isArray(program.directives.outputs))
      assert.ok(program.directives.labels !== null && typeof program.directives.labels === 'object')
      assert.ok(
        program.directives.style === null ||
          program.directives.style === 'clean' ||
          program.directives.style === 'reference',
      )
      assert.ok(program.directives.clock === null || typeof program.directives.clock === 'string')
      assert.ok(Array.isArray(program.directives.ports))
      for (const hint of program.directives.ports) {
        assert.equal(typeof hint.name, 'string')
        assert.ok(Array.isArray(hint.sides) && hint.sides.length >= 1)
        for (const side of hint.sides) assert.ok(allowedSides.has(side))
        assert.ok(Number.isInteger(hint.line) && hint.line >= 1)
        assert.ok(Number.isInteger(hint.column) && hint.column >= 1)
      }
      for (const statement of program.statements) {
        assert.equal(statement.kind, 'assign')
        assert.ok(Array.isArray(statement.targets) && statement.targets.length >= 1)
        assert.ok(statement.op === '=' || statement.op === '<=')
        assert.ok(Number.isInteger(statement.line) && statement.line >= 1)
        assert.ok(Number.isInteger(statement.column) && statement.column >= 1)
        checkExprShape(statement.expr)
        if ('options' in statement) {
          assert.equal(statement.op, '<=')
          assert.ok(Array.isArray(statement.options) && statement.options.length >= 1)
          for (const option of statement.options) {
            assert.equal(typeof option.name, 'string')
            assert.ok(Number.isInteger(option.line) && option.line >= 1)
            assert.ok(Number.isInteger(option.column) && option.column >= 1)
            checkExprShape(option.value)
          }
        }
      }
      // JSON-safe and deterministic.
      assert.deepEqual(JSON.parse(JSON.stringify(program)), program)
      assert.deepEqual(parseSource(source), program)
    }
    assert.ok(parsed > 0, 'fuzz should produce at least one valid Program')
    assert.ok(errors > 0, 'fuzz should produce at least one parse error')
  })
})

// ---------------------------------------------------------------------------
// Module contract: dependency-free browser-safe ESM, documented AST
// ---------------------------------------------------------------------------

describe('Module contract', () => {
  const moduleSource = readFileSync(new URL('../lib/parse.mjs', import.meta.url), 'utf8')

  test('parseSource is the only runtime export and is a function', async () => {
    const namespace = await import('../lib/parse.mjs')
    assert.deepEqual(Object.keys(namespace), ['parseSource'])
    assert.equal(typeof namespace.parseSource, 'function')
  })

  test('parse.mjs imports only ./errors.mjs: no dependencies, no Node built-ins, no dynamic code', () => {
    const specifiers = [...moduleSource.matchAll(/^\s*import\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/gm)].map(match => match[1])
    assert.deepEqual(specifiers, ['./errors.mjs'])
    assert.ok(!/\bfrom\s+['"]node:/.test(moduleSource), 'must not import node:* built-ins')
    assert.ok(!/\brequire\s*\(/.test(moduleSource), 'must not use require()')
    assert.ok(!/\bprocess\s*\./.test(moduleSource), 'must not use process.*')
    assert.ok(!/\beval\s*\(/.test(moduleSource), 'must not use eval()')
    assert.ok(!/\bnew\s+Function\s*\(/.test(moduleSource), 'must not use new Function()')
  })

  test('JSDoc typedefs for the AST contract are present', () => {
    for (const name of ['Program', 'Statement', 'Expr', 'Target', 'Index', 'NamedArg', 'StatementOption', 'PortHint', 'NumExpr', 'VarExpr', 'CallExpr', 'UnaryExpr', 'BinaryExpr', 'Directives']) {
      assert.ok(new RegExp(`@typedef[^\\n]*\\b${name}\\b`).test(moduleSource), `missing @typedef ${name}`)
    }
    assert.ok(moduleSource.includes('@returns {Program}'), 'parseSource should document its Program return type')
  })

  test('every parse/* code thrown by the parser is one of the documented codes', () => {
    const documented = new Set([
      'parse/unexpected-token',
      'parse/unexpected-eof',
      'parse/invalid-index',
      'parse/invalid-lhs',
      'parse/bad-directive',
      'parse/bad-label',
      'parse/duplicate-directive',
      'parse/unterminated-string',
      'parse/bad-character',
      'parse/bad-number',
      'parse/too-deep',
    ])
    const thrown = new Set([...moduleSource.matchAll(/['"](parse\/[a-z-]+)['"]/g)].map(match => match[1]))
    for (const code of thrown) {
      assert.ok(documented.has(code), `parser references undocumented code ${code}`)
    }
    // Exercise every documented code somewhere in this test file's expectations.
    for (const code of documented) {
      assert.ok(thrown.has(code), `documented code ${code} is never used by the parser`)
    }
  })
})

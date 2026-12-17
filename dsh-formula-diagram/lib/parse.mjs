/**
 * Formula Diagram — parser for the formula-diagram DSL.
 *
 * `parseSource(source)` turns UTF-8 text into a `Program` (see DESIGN.md §1 and
 * §2.1 for the contract). It is a small line-oriented recursive-descent parser:
 * every physical line is either blank, a `#` comment, one statement, or one
 * directive (`@title` / `@inputs` / `@outputs` / `@label` / `@style` / `@clock`
 * / `@ports`). There are no line continuations: a statement or directive must
 * fit on one line (use `\n` inside a directive string for a line break in a
 * label).
 *
 * v0.2 syntax (see DESIGN.md §7):
 *   - Named arguments in calls, after the positional ones:
 *     `DFF(acc + x, en = en, rst = rst_n, width = 8)` adds
 *     `call.namedArgs: Array<{name, value, line, column}>` (the field is omitted
 *     entirely when a call has no named arguments). `args` stays positional-only.
 *   - Register options on `<=` statements, after the RHS and on the same line:
 *     `q <= x + a*q with en = en, rst = rst_n, width = 8` adds
 *     `statement.options: Array<{name, value, line, column}>` (omitted when
 *     absent). `with` is only a keyword in that exact position; everywhere else
 *     (`with = x`, `q <= with`, `x + with`, option values, named arg names, …)
 *     it is an ordinary identifier. `=` statements reject `with` as trailing
 *     junk.
 *   - Directives `@style clean|reference`, `@clock clk`, and
 *     `@ports target = left, top` (repeatable, one target per line) populate
 *     `Program.directives.style`, `.clock` and `.ports`.
 *
 * `Program.directives` always has the shape
 * `{ inputs, outputs, labels, style, clock, ports }`: `style`/`clock` are `null`
 * when their directive is absent, `ports` is always an array (`[]` when none).
 * Optional call/statement fields (`namedArgs`, `options`) are omitted when
 * absent, so ASTs for sources without the new syntax are unchanged.
 *
 * Directives may appear before, between or after statements; all of them are
 * collected before lowering, so their position relative to statements is
 * irrelevant. `@title` may repeat (last wins); `@inputs`, `@outputs`, `@style`,
 * `@clock` and a given `@label` name may appear only once; `@ports` may repeat
 * (one entry per line, the same target may be named on several lines).
 *
 * Error handling: every user-facing problem throws a `FormulaError` with a
 * stable `parse/*` code and 1-based `line` / `column`. Codes used here:
 *   - `parse/unexpected-token` — a token where it cannot appear (bad operand,
 *     trailing junk after a statement, wrong closing bracket, a positional
 *     argument after a named argument, malformed `with` option syntax, …)
 *   - `parse/unexpected-eof` — a statement/expression ended while more was
 *     required, including inside a call argument list or a `with` option list
 *     (incomplete directives use `bad-directive` / `bad-label`)
 *   - `parse/invalid-index` — anything other than `[n]` / `[n-k]` (`k` a
 *     non-negative safe-integer literal), on either side of `=`
 *   - `parse/invalid-lhs` — the statement does not start with a valid target
 *     (or target list) followed by `=` / `<=`
 *   - `parse/bad-directive` — malformed `@title` / `@inputs` / `@outputs` /
 *     `@style` / `@clock` / `@ports`, unknown directive, unknown `@style` value
 *     (anything other than `clean` / `reference`), unknown `@ports` side
 *     (anything other than `top` / `left` / `right` / `auto`), unknown escape
 *     in a `@title` string, or a duplicate name inside one `@inputs` /
 *     `@outputs` list
 *   - `parse/bad-label` — malformed `@label`, non-string label value, unknown
 *     escape in a label string
 *   - `parse/duplicate-directive` — second `@inputs` / `@outputs` / `@style` /
 *     `@clock`, or a second `@label` for the same name
 *   - `parse/unterminated-string` — a double-quoted string with no closing quote
 *     on its line (reported at the opening quote)
 *   - `parse/bad-character` — a character outside the language (including a
 *     lone `<`; use `<=`)
 *   - `parse/bad-number` — a syntactically valid numeric literal whose value is
 *     not finite (e.g. `1e999`)
 *   - `parse/too-deep` — expression nesting beyond MAX_EXPRESSION_DEPTH
 *
 * Columns count Unicode code points (so `α` is one column, as is an astral
 * letter). Errors that mean "the line ended while more was expected" use
 * `parse/unexpected-eof` and point just past the last token of the line (at the
 * `#` of a trailing comment, or at the end of the line when there is no
 * comment).
 *
 * Boundary with lowering: this parser only builds syntax. It does NOT enforce
 * semantic target rules — it accepts and normalizes them so `lower.mjs` can
 * report the specific `lower/*` code:
 *   - `(a, b) <= f(x)`  → targets.length 2, op '<='      (lower/register-tuple)
 *   - `q[n] <= x`       → target.index = {offset: 0}, op '<=' (lower/register-indexed)
 *   - `y[n-1] = x`      → target.index = {offset: 1}       (lower/lhs-index)
 *   - `(a, b) = x`      → targets.length 2, expr not a call (lower/tuple-requires-call)
 *   - `(u[n], v) = f(t)` → indexed tuple target          (lower/lhs-index)
 *   - `(a, a) = f()` / repeated LHS names            (lower/duplicate-definition)
 *   - named call arguments and `with` options are passed through as written:
 *     named args on non-DFF calls, unknown/duplicate option names, and option
 *     values on non-DFF registers are `lower/bad-option`; the parser only checks
 *     syntax (positional-before-named, `name = value` shape, non-empty option
 *     list). Duplicate named argument names are passed as separate entries.
 *   - `@style` (only `clean` / `reference`), `@clock` (one identifier) and
 *     `@ports` (one target per line, sides from `top|left|right|auto`, at least
 *     one) are syntax-checked here. Duplicate `@style` / `@clock` are
 *     `parse/duplicate-directive`; repeated `@ports` entries for the same target
 *     are allowed and passed to lower in source order (`sides` as written,
 *     duplicate sides included) for `lower/bad-ports` validation/merging.
 * LHS indices use the same grammar as RHS indices, so `[n-k]` on a target is
 * parsed and normalized (`[n]` → offset 0); malformed or future indices
 * (`[n+1]`, `[m]`, `[n-1.5]`, `[2]`, `[]`, …) always throw `parse/invalid-index`.
 * An empty / comment-only / BOM-only source yields an empty `Program`; the
 * `lower/empty` diagnostic belongs to lowering.
 *
 * No dependencies (only `./errors.mjs`) and no Node built-ins, so this module
 * runs both in the browser and in Node.
 */

import { FormulaError } from './errors.mjs'

/**
 * @typedef {{ offset: number }} Index
 *   Delay of a signal: `[n]` → `{offset: 0}`, `[n-k]` → `{offset: k}`.
 * @typedef {{ name: string, index: Index | null, line: number, column: number }} Target
 * @typedef {{ name: string, value: Expr, line: number, column: number }} NamedArg
 *   A named call argument (`en = en`); `line`/`column` point at the name token.
 * @typedef {{ name: string, value: Expr, line: number, column: number }} StatementOption
 *   A `<= … with name = value` option; `line`/`column` point at the name token.
 * @typedef {{ name: string, sides: string[], line: number, column: number }} PortHint
 *   One `@ports target = side, …` entry; `line`/`column` point at the target token.
 *   `sides` holds the side words as written (`top` | `left` | `right` | `auto`).
 * @typedef {{ kind: 'num', raw: string, value: number, line: number, column: number }} NumExpr
 * @typedef {{ kind: 'var', name: string, index: Index | null, line: number, column: number }} VarExpr
 * @typedef {{ kind: 'call', name: string, args: Expr[], namedArgs?: NamedArg[], line: number, column: number }} CallExpr
 * @typedef {{ kind: 'unary', op: '+' | '-', arg: Expr, line: number, column: number }} UnaryExpr
 * @typedef {{ kind: 'binary', op: '+' | '-' | '*' | '/' | '^', left: Expr, right: Expr, line: number, column: number }} BinaryExpr
 * @typedef {NumExpr | VarExpr | CallExpr | UnaryExpr | BinaryExpr} Expr
 * @typedef {{ kind: 'assign', targets: Target[], op: '=' | '<=', expr: Expr, options?: StatementOption[], line: number, column: number }} Statement
 * @typedef {{ inputs: string[] | null, outputs: string[] | null, labels: Record<string, string>, style: 'clean' | 'reference' | null, clock: string | null, ports: PortHint[] }} Directives
 * @typedef {{ title: string, directives: Directives, statements: Statement[] }} Program
 */

/** Maximum expression nesting depth; keeps pathological input from exhausting the JS call stack. */
const MAX_EXPRESSION_DEPTH = 500

/** Identifier: Unicode letter or `_` first, then Unicode letters, decimal digits or `_`. */
const IDENTIFIER_RE = /[\p{L}_][\p{L}\p{Nd}_]*/uy
/** Numeric literal: `2`, `3.5`, `.5`, `5.`, `1e-3`, `1E+3` (sign is a unary operator, never part of the literal). */
const NUMBER_RE = /(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y
/** Inline whitespace: ASCII space/tab plus common Unicode spaces (NBSP, en/em spaces, ideographic space, …). */
const INLINE_SPACE_RE = /[\t \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/
/** Single-character operators and punctuation. `<=` is handled separately. */
const SINGLE_OPS = new Set(['+', '-', '*', '/', '^', '(', ')', '{', '}', '[', ']', ',', '=', '@'])
/** Supported escapes inside directive strings (DESIGN §1.4). */
const ESCAPES = new Map([['n', '\n'], ['"', '"'], ['\\', '\\']])
/** The only accepted `@style` values (bare, case-sensitive identifiers). */
const STYLE_VALUES = new Set(['clean', 'reference'])
/** Accepted `@ports` side words (case-sensitive; `auto` is normalized to `top` by lowering). */
const PORT_SIDES = new Set(['top', 'left', 'right', 'auto'])

/** @param {string} text @returns {number} number of Unicode code points */
function countCodePoints(text) {
  let count = 0
  for (const _char of text) count += 1
  return count
}

/**
 * @param {object | undefined} token
 * @param {string} value
 * @returns {boolean} true when `token` is the operator/punctuation `value`.
 */
function isOp(token, value) {
  return token !== undefined && token.type === 'op' && token.value === value
}

/**
 * @param {object | undefined} token
 * @param {string} name
 * @returns {boolean} true when `token` is the identifier `name` (the word `with` is a keyword only in its option position).
 */
function isIdentNamed(token, name) {
  return token !== undefined && token.type === 'ident' && token.value === name
}

/** Human-readable token description for error messages. */
function describeToken(token) {
  if (token === undefined) return 'end of line'
  if (token.type === 'string') return 'a string literal'
  if (token.type === 'number') return `number '${token.value}'`
  if (token.type === 'ident') return `name '${token.value}'`
  return `'${token.value}'`
}

/**
 * Tokenize one physical line (without its line break).
 *
 * Tokens: `{type:'ident'|'number'|'string'|'op', value:string, line, column}`.
 * A `#` outside a double-quoted string starts a comment that runs to the end of
 * the line. Strings keep their escapes raw here; directive parsing decodes them
 * (so an unknown escape can be reported as `bad-directive` vs `bad-label`).
 *
 * @param {string} line
 * @param {number} lineNumber 1-based line number.
 * @returns {{ tokens: Array<{type:'ident'|'number'|'string'|'op', value:string, line:number, column:number}>, endColumn:number }}
 *   `endColumn` is the 1-based column where the token stream ends (the `#` of a
 *   trailing comment, or one past the last character of the line).
 */
function tokenizeLine(line, lineNumber) {
  const tokens = []
  const length = line.length
  let i = 0
  let column = 1
  while (i < length) {
    const ch = line[i]
    if (INLINE_SPACE_RE.test(ch)) {
      i += 1
      column += 1
      continue
    }
    if (ch === '#') break // comment to end of line (outside strings only)
    if (ch === '"') {
      const startColumn = column
      let j = i + 1
      let raw = ''
      let closed = false
      while (j < length) {
        const c = line[j]
        if (c === '\\') {
          if (j + 1 >= length) {
            j = length
            break
          }
          raw += c + line[j + 1]
          j += 2
          continue
        }
        if (c === '"') {
          j += 1
          closed = true
          break
        }
        raw += c
        j += 1
      }
      if (!closed) {
        throw new FormulaError(
          'parse/unterminated-string',
          'Unterminated string literal: add the closing double quote (use \\n inside a string for a line break).',
          lineNumber,
          startColumn,
        )
      }
      tokens.push({ type: 'string', value: raw, line: lineNumber, column: startColumn })
      column = startColumn + 2 + countCodePoints(raw)
      i = j
      continue
    }
    const isDigit = ch >= '0' && ch <= '9'
    if (isDigit || (ch === '.' && i + 1 < length && line[i + 1] >= '0' && line[i + 1] <= '9')) {
      NUMBER_RE.lastIndex = i
      const match = NUMBER_RE.exec(line)
      if (match === null) {
        // Unreachable: the checks above guarantee a match; keep a clean error anyway.
        throw new FormulaError('parse/bad-character', "Unexpected character '.'", lineNumber, column)
      }
      const raw = match[0]
      tokens.push({ type: 'number', value: raw, line: lineNumber, column })
      i += raw.length
      column += raw.length // numeric literals are ASCII
      continue
    }
    IDENTIFIER_RE.lastIndex = i
    const identMatch = IDENTIFIER_RE.exec(line)
    if (identMatch !== null) {
      const name = identMatch[0]
      tokens.push({ type: 'ident', value: name, line: lineNumber, column })
      i += name.length
      column += countCodePoints(name)
      continue
    }
    if (ch === '<' && line[i + 1] === '=') {
      tokens.push({ type: 'op', value: '<=', line: lineNumber, column })
      i += 2
      column += 2
      continue
    }
    if (SINGLE_OPS.has(ch)) {
      tokens.push({ type: 'op', value: ch, line: lineNumber, column })
      i += 1
      column += 1
      continue
    }
    // Anything else is not part of the language.
    const codePoint = line.codePointAt(i)
    const shown = codePoint >= 0x20 && codePoint < 0x7f
      ? `'${String.fromCodePoint(codePoint)}'`
      : `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`
    let hint = ''
    if (ch === '<') hint = " (use '<=' for a register definition)"
    else if (ch === '>') hint = ' (comparisons are not part of the language)'
    throw new FormulaError('parse/bad-character', `Unexpected character ${shown}${hint}.`, lineNumber, column)
  }
  return { tokens, endColumn: column }
}

/**
 * Decode the escapes of a directive string token. Supported: `\n`, `\"`, `\\`.
 * Any other escape is an error (`bad-directive` for @title, `bad-label` for @label).
 *
 * @param {{value:string, line:number, column:number}} token - string token; `value` is the raw text between the quotes.
 * @param {string} code - FormulaError code to use for an unknown escape.
 * @param {string} directive - directive name for the message (e.g. '@title').
 * @returns {string}
 */
function decodeDirectiveString(token, code, directive) {
  const raw = token.value
  let out = ''
  for (let i = 0; i < raw.length; ) {
    const ch = raw[i]
    if (ch !== '\\') {
      out += ch
      i += 1
      continue
    }
    const escape = raw[i + 1]
    const replacement = ESCAPES.get(escape)
    if (replacement === undefined) {
      // Column of the backslash: opening quote + raw text before it.
      const column = token.column + 1 + countCodePoints(raw.slice(0, i))
      const shown = escape === undefined ? '\\' : `\\${escape}`
      throw new FormulaError(
        code,
        `Unknown escape sequence '${shown}' in ${directive} string; supported escapes are \\n, \\" and \\\\.`,
        token.line,
        column,
      )
    }
    out += replacement
    i += 2
  }
  // Raw C0 controls (except tab/newline) cannot be represented in XML 1.0 or
  // safely by TeX. Labels/titles are display text: reject them with the same
  // directive-specific code as other malformed strings instead of emitting a
  // broken SVG/TikZ or silently dropping characters.
  const control = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.exec(out)
  if (control !== null) {
    const codePoint = out.codePointAt(control.index)
    throw new FormulaError(
      code,
      `${directive} string contains control character U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}; labels/titles must be printable text (use \\n for a line break).`,
      token.line,
      token.column,
    )
  }
  return out
}

/**
 * Per-line parser state. Holds the token stream of one line plus the expression
 * nesting depth. All parse functions below are pure w.r.t. module state: they
 * only touch the passed parser and return plain AST objects.
 */
class LineParser {
  /**
   * @param {Array<{type:string, value:string, line:number, column:number}>} tokens
   * @param {number} lineNumber
   * @param {number} endColumn
   */
  constructor(tokens, lineNumber, endColumn) {
    this.tokens = tokens
    this.index = 0
    this.lineNumber = lineNumber
    this.endColumn = endColumn
    this.depth = 0
  }

  /** @returns {object | undefined} current token, or undefined at end of line. */
  peek() {
    return this.tokens[this.index]
  }

  /** @param {number} offset @returns {object | undefined} token at `index + offset` (for `IDENT '='` lookahead). */
  peekAt(offset) {
    return this.tokens[this.index + offset]
  }

  /** @returns {object} consumes and returns the current token. */
  next() {
    const token = this.tokens[this.index]
    this.index += 1
    return token
  }

  /**
   * Throw a FormulaError at an explicit position.
   * @returns {never}
   */
  fail(code, message, line, column) {
    throw new FormulaError(code, message, line, column)
  }

  /**
   * Throw at the current token, or at the end of the line when out of tokens.
   * @returns {never}
   */
  failHere(code, message) {
    const token = this.peek()
    if (token === undefined) this.fail(code, message, this.lineNumber, this.endColumn)
    this.fail(code, message, token.line, token.column)
  }

  /**
   * Throw at a specific token.
   * @returns {never}
   */
  failAt(code, message, token) {
    this.fail(code, message, token.line, token.column)
  }

  /**
   * Throw `parse/unexpected-eof` for "the line ended while more was expected".
   * @returns {never}
   */
  failEof(message) {
    this.fail('parse/unexpected-eof', message, this.lineNumber, this.endColumn)
  }

  /**
   * Throw a given code for "the line ended" (used by directives, where an
   * incomplete directive is `bad-directive` / `bad-label`, not `unexpected-eof`).
   * @returns {never}
   */
  failLineEnd(code, message) {
    this.fail(code, message, this.lineNumber, this.endColumn)
  }

  /**
   * Enter one more level of recursive expression parsing; throws a FormulaError
   * once the depth limit is exceeded.
   * @returns {void}
   */
  enterDepth() {
    this.depth += 1
    if (this.depth > MAX_EXPRESSION_DEPTH) {
      this.failHere(
        'parse/too-deep',
        `Expression is nested too deeply (limit ${MAX_EXPRESSION_DEPTH} levels).`,
      )
    }
  }

  /** @returns {void} */
  leaveDepth() {
    this.depth -= 1
  }
}

// ---------------------------------------------------------------------------
// Statements and targets
// ---------------------------------------------------------------------------

/**
 * Parse the option list that follows `with` on a `<=` statement:
 * `name = expr (',' name = expr)*`, at least one option. Option names are plain
 * identifiers and values are ordinary expressions; duplicate names are passed
 * through for lowering to reject (`lower/bad-option`). Each option's
 * `line`/`column` is its name token. Missing pieces at end of line are
 * `unexpected-eof`; any other wrong token (including trailing junk) is
 * `unexpected-token`.
 * @param {LineParser} p - current token is the first option name (or end of line).
 * @returns {StatementOption[]}
 */
function parseOptionList(p) {
  /** @type {StatementOption[]} */
  const options = []
  for (;;) {
    const nameToken = p.peek()
    if (nameToken === undefined) {
      p.failEof("Expected 'name = expression' after 'with', but the line ended.")
    }
    if (nameToken.type !== 'ident') {
      p.failAt(
        'parse/unexpected-token',
        `Expected an option name after 'with' (found ${describeToken(nameToken)}).`,
        nameToken,
      )
    }
    p.next()
    const equals = p.peek()
    if (equals === undefined) {
      p.failEof(`Expected '=' after option '${nameToken.value}', but the line ended.`)
    }
    if (!isOp(equals, '=')) {
      p.failAt(
        'parse/unexpected-token',
        `Expected '=' after option '${nameToken.value}' (found ${describeToken(equals)}).`,
        equals,
      )
    }
    p.next()
    const value = parseExpression(p)
    options.push({ name: nameToken.value, value, line: nameToken.line, column: nameToken.column })
    const separator = p.peek()
    if (separator === undefined) break
    if (isOp(separator, ',')) {
      p.next()
      continue
    }
    p.failAt(
      'parse/unexpected-token',
      `Expected ',' or the end of the line after the value of option '${nameToken.value}' (found ${describeToken(separator)}).`,
      separator,
    )
  }
  return options
}

/**
 * Parse a statement: one target, or a parenthesized/bracketed target list,
 * followed by `=` or `<=` and one expression. The caller already checked that
 * the line does not start with a directive. Statement `line`/`column` point at
 * the first token (`(` / `[` for a target list, the name for a single target).
 *
 * v0.2: a `<=` statement may carry `with name = expr, …` options immediately
 * after the RHS on the same line; they become `statement.options` (the field is
 * omitted when there is no `with`). `with` after an `=` statement is ordinary
 * trailing junk, and `with` elsewhere is an ordinary identifier.
 * @param {LineParser} p
 * @returns {Statement}
 */
function parseStatement(p) {
  const start = p.peek()
  /** @type {Target[]} */
  let targets
  if (start.type === 'ident') {
    targets = [parseTarget(p)]
  } else if (isOp(start, '(') || isOp(start, '[')) {
    targets = parseTargetList(p)
  } else {
    p.failAt(
      'parse/invalid-lhs',
      `A statement must start with a target name, e.g. 'y = x' (found ${describeToken(start)}).`,
      start,
    )
  }
  const opToken = p.peek()
  if (opToken === undefined) {
    p.failEof(`Expected '=' or '<=' after the target${targets.length > 1 ? ' list' : ''}, but the line ended.`)
  }
  if (!(isOp(opToken, '=') || isOp(opToken, '<='))) {
    p.failAt(
      'parse/invalid-lhs',
      `Expected '=' or '<=' after the target${targets.length > 1 ? ' list' : ''} (found ${describeToken(opToken)}).`,
      opToken,
    )
  }
  p.next()
  const expr = parseExpression(p)
  // `with` options are recognised only immediately after the RHS of a `<=`
  // statement, on the same line. The RHS parser stops at the bare `with` token
  // (an identifier cannot continue an expression), so `q <= x + a*q with …`
  // and `q <= with with …` both work while `q <= with` stays a variable.
  let options = null
  if (opToken.value === '<=' && isIdentNamed(p.peek(), 'with')) {
    p.next() // 'with'
    options = parseOptionList(p)
  }
  const trailing = p.peek()
  if (trailing !== undefined) {
    p.failAt(
      'parse/unexpected-token',
      `Unexpected ${describeToken(trailing)} after the expression; each statement must be on its own line.`,
      trailing,
    )
  }
  /** @type {Statement} */
  const statement = { kind: 'assign', targets, op: opToken.value, expr }
  if (options !== null) statement.options = options
  statement.line = start.line
  statement.column = start.column
  return statement
}

/**
 * Parse one target: identifier with an optional `[n]` / `[n-k]` index.
 * The caller guarantees the current token is an identifier.
 * @param {LineParser} p
 * @returns {Target}
 */
function parseTarget(p) {
  const nameToken = p.next()
  let index = null
  if (isOp(p.peek(), '[')) index = parseIndex(p)
  return { name: nameToken.value, index, line: nameToken.line, column: nameToken.column }
}

/**
 * Parse a parenthesized `(a, b, …)` or bracketed `[a, b, …]` target list.
 * A one-element list is allowed (`(a) = f()` is a single-target parenthesized
 * LHS); `Statement.targets.length > 1` is what marks a tuple target.
 * @param {LineParser} p
 * @returns {Target[]}
 */
function parseTargetList(p) {
  const open = p.next()
  const close = open.value === '(' ? ')' : ']'
  /** @type {Target[]} */
  const targets = []
  for (;;) {
    const token = p.peek()
    if (token === undefined) {
      p.failEof(`Expected a target name in the target list opened at column ${open.column}, but the line ended.`)
    }
    if (isOp(token, close) && targets.length === 0) {
      p.failAt(
        'parse/invalid-lhs',
        `Empty target list '${open.value}${close}': a tuple target needs at least one name.`,
        token,
      )
    }
    if (token.type !== 'ident') {
      const message = isOp(token, close)
        ? `Expected a target name after ',' (found '${close}').`
        : `Expected a target name in the target list (found ${describeToken(token)}).`
      p.failAt('parse/invalid-lhs', message, token)
    }
    targets.push(parseTarget(p))
    const separator = p.peek()
    if (separator === undefined) {
      p.failEof(`Expected ',' or '${close}' to close the target list opened at column ${open.column}, but the line ended.`)
    }
    if (isOp(separator, ',')) {
      p.next()
      continue
    }
    if (isOp(separator, close)) {
      p.next()
      break
    }
    p.failAt(
      'parse/invalid-lhs',
      `Expected ',' or '${close}' in the target list (found ${describeToken(separator)}).`,
      separator,
    )
  }
  return targets
}

/**
 * Parse an index after `[`: only `[n]` (offset 0) and `[n-k]` / `[n - k]`
 * (offset k) are valid, where k is a non-negative integer literal. Everything
 * else throws `parse/invalid-index`. Runs out of line → `parse/unexpected-eof`.
 * @param {LineParser} p - current token must be `[`.
 * @returns {Index}
 */
function parseIndex(p) {
  p.next() // '['
  let token = p.peek()
  if (token === undefined) {
    p.failEof("Expected an index like '[n]' or '[n-1]' after '[', but the line ended.")
  }
  if (!(token.type === 'ident' && token.value === 'n')) {
    p.failAt(
      'parse/invalid-index',
      `Invalid index: only '[n]' or '[n-k]' (k a non-negative integer) is allowed; found ${describeToken(token)}.`,
      token,
    )
  }
  p.next() // 'n'
  token = p.peek()
  if (token === undefined) {
    p.failEof("Expected ']' or '- k' in the index, but the line ended.")
  }
  if (isOp(token, ']')) {
    p.next()
    return { offset: 0 }
  }
  if (!isOp(token, '-')) {
    p.failAt(
      'parse/invalid-index',
      `Invalid index: expected ']' or '- k' after 'n' (found ${describeToken(token)}).`,
      token,
    )
  }
  p.next() // '-'
  token = p.peek()
  if (token === undefined) {
    p.failEof("Expected a non-negative integer delay after 'n-', but the line ended.")
  }
  if (token.type !== 'number') {
    p.failAt(
      'parse/invalid-index',
      `Invalid index: expected a non-negative integer delay after 'n-' (found ${describeToken(token)}).`,
      token,
    )
  }
  if (!/^\d+$/.test(token.value)) {
    p.failAt(
      'parse/invalid-index',
      `Invalid index: the delay in '[n-k]' must be a non-negative integer literal (found '${token.value}').`,
      token,
    )
  }
  const offset = Number(token.value)
  if (!Number.isSafeInteger(offset)) {
    p.failAt('parse/invalid-index', `Invalid index: the delay '${token.value}' is too large.`, token)
  }
  p.next() // delay literal
  token = p.peek()
  if (token === undefined) {
    p.failEof("Expected ']' to close the index, but the line ended.")
  }
  if (!isOp(token, ']')) {
    p.failAt(
      'parse/invalid-index',
      `Invalid index: only '[n]' or '[n-k]' is allowed (found ${describeToken(token)} after the delay).`,
      token,
    )
  }
  p.next() // ']'
  return { offset }
}

// ---------------------------------------------------------------------------
// Expressions
// Precedence, weakest → strongest:
//   + -   |   * /   |   unary + -   |   ^ (right-assoc)   |   identifier/index   |   primary
// `[index]` is only parsed directly after an identifier (never after a group,
// call or literal); groups are transparent and produce no AST node.
// ---------------------------------------------------------------------------

/** @param {LineParser} p @returns {Expr} */
function parseExpression(p) {
  return parseAdditive(p)
}

/** @param {LineParser} p @returns {Expr} */
function parseAdditive(p) {
  let left = parseMultiplicative(p)
  for (;;) {
    const token = p.peek()
    if (token !== undefined && token.type === 'op' && (token.value === '+' || token.value === '-')) {
      p.next()
      const right = parseMultiplicative(p)
      left = { kind: 'binary', op: token.value, left, right, line: token.line, column: token.column }
      continue
    }
    return left
  }
}

/** @param {LineParser} p @returns {Expr} */
function parseMultiplicative(p) {
  let left = parseUnary(p)
  for (;;) {
    const token = p.peek()
    if (token !== undefined && token.type === 'op' && (token.value === '*' || token.value === '/')) {
      p.next()
      const right = parseUnary(p)
      left = { kind: 'binary', op: token.value, left, right, line: token.line, column: token.column }
      continue
    }
    return left
  }
}

/**
 * Prefix unary `+` / `-`. Binds weaker than `^`, so `-x^2` is `-(x^2)` and
 * `x^-1` is `x^(-1)`. Unary `+` is preserved in the AST; lowering folds it away.
 * Also guards the expression nesting depth.
 * @param {LineParser} p
 * @returns {Expr}
 */
function parseUnary(p) {
  p.enterDepth()
  try {
    const token = p.peek()
    if (token !== undefined && token.type === 'op' && (token.value === '+' || token.value === '-')) {
      p.next()
      const arg = parseUnary(p)
      return { kind: 'unary', op: token.value, arg, line: token.line, column: token.column }
    }
    return parsePower(p)
  } finally {
    p.leaveDepth()
  }
}

/**
 * `^` is right-associative and its exponent is a full unary expression, so
 * `a^b^c` is `a^(b^c)` and `a^-1` is `a^(-1)`. Its base is a primary (or
 * indexed variable), so `-x^2` is `-(x^2)` (unary wraps the power, not the
 * reverse).
 * @param {LineParser} p
 * @returns {Expr}
 */
function parsePower(p) {
  const base = parsePrimary(p)
  const token = p.peek()
  if (token !== undefined && token.type === 'op' && token.value === '^') {
    p.next()
    const exponent = parseUnary(p)
    return { kind: 'binary', op: '^', left: base, right: exponent, line: token.line, column: token.column }
  }
  return base
}

/**
 * Parse a call's argument list after its name, starting at `(`.
 *
 * v0.2 grammar: `call := ident '(' [arg (',' arg)*] ')'` with
 * `arg := (ident '=' expr) | expr`. A named argument is recognised only when
 * the argument starts with `IDENT '='`; positional arguments must come before
 * named ones. Named arguments become `namedArgs: [{name, value, line, column}]`
 * (position = the name token); duplicate names and option semantics are left to
 * lowering (`lower/bad-option`). `args` keeps the positional expressions.
 * `namedArgs` is omitted entirely when there are none, so calls without named
 * arguments keep exactly the v0.1 shape.
 *
 * Errors: a positional argument after a named one, trailing/leading commas and
 * wrong separators are `unexpected-token`; running out of line inside the
 * parentheses is `unexpected-eof`.
 * @param {LineParser} p - current token must be `(`.
 * @param {{type:'ident', value:string, line:number, column:number}} nameToken - the call name.
 * @returns {CallExpr}
 */
function parseCallArguments(p, nameToken) {
  p.next() // '('
  /** @type {Expr[]} */
  const args = []
  /** @type {NamedArg[]} */
  const namedArgs = []
  let sawNamed = false
  let nextToken = p.peek()
  if (nextToken === undefined) {
    p.failEof(`Expected ')' to close the call to '${nameToken.value}', but the line ended.`)
  }
  if (!isOp(nextToken, ')')) {
    for (;;) {
      const start = p.peek()
      if (start === undefined) {
        p.failEof(`Expected an argument in the call to '${nameToken.value}', but the line ended.`)
      }
      if (isOp(start, ')')) {
        // Only reachable after a comma: `f(a,)`.
        p.failAt(
          'parse/unexpected-token',
          `Expected an argument after ',' in the call to '${nameToken.value}' (found ')').`,
          start,
        )
      }
      if (isOp(start, ',')) {
        p.failAt(
          'parse/unexpected-token',
          `Expected an argument in the call to '${nameToken.value}' (found ',').`,
          start,
        )
      }
      // A named argument is `IDENT '='` at the start of the argument. `=` is
      // not an expression operator, so this never steals a valid positional arg.
      if (start.type === 'ident' && isOp(p.peekAt(1), '=')) {
        p.next() // name
        p.next() // '='
        const value = parseExpression(p)
        namedArgs.push({ name: start.value, value, line: start.line, column: start.column })
        sawNamed = true
      } else {
        if (sawNamed) {
          p.failAt(
            'parse/unexpected-token',
            `Positional argument is not allowed after a named argument in the call to '${nameToken.value}'; named arguments (name = value) must come last.`,
            start,
          )
        }
        args.push(parseExpression(p))
      }
      nextToken = p.peek()
      if (nextToken === undefined) {
        p.failEof(`Expected ',' or ')' in the call to '${nameToken.value}', but the line ended.`)
      }
      if (isOp(nextToken, ',')) {
        p.next()
        continue
      }
      if (isOp(nextToken, ')')) break
      p.failAt(
        'parse/unexpected-token',
        `Expected ',' or ')' in the call to '${nameToken.value}' (found ${describeToken(nextToken)}).`,
        nextToken,
      )
    }
  }
  p.next() // ')'
  /** @type {CallExpr} */
  const callNode = { kind: 'call', name: nameToken.value, args }
  if (namedArgs.length > 0) callNode.namedArgs = namedArgs
  callNode.line = nameToken.line
  callNode.column = nameToken.column
  return callNode
}

/**
 * Primary expressions: numeric literal, variable (optionally indexed), function
 * call, or a parenthesized/braced group.
 *
 * Grouping: `(…)` and `{…}` are transparent — there is no `group` AST node, so
 * `(a + b)` yields the same node as `a + b`, and `x^{-1}` / `x^{1/2}` work
 * because `{…}` groups like `(…)`. A group is never an index target: indexing
 * is a postfix operator on an identifier only, so `(x)[n-1]`, `f(x)[n-1]` and
 * `2[n-1]` are all rejected (`unexpected-token` at `[`).
 *
 * Calls: `f(...)` is a call with zero or more comma-separated arguments;
 * whitespace is allowed between the name and `(`. Positional arguments come
 * first, then optional named arguments `name = expr` (see parseCallArguments),
 * which are stored in `namedArgs` (omitted when none). Calls and literals
 * cannot be indexed. `f(x)(y)` is not a call of a call: the second `(` is
 * unexpected.
 * @param {LineParser} p
 * @returns {Expr}
 */
function parsePrimary(p) {
  const token = p.peek()
  if (token === undefined) {
    p.failEof('Expected an expression, but the line ended.')
  }
  if (token.type === 'number') {
    const value = Number(token.value)
    if (!Number.isFinite(value)) {
      p.failAt(
        'parse/bad-number',
        `Numeric literal '${token.value}' is too large to represent as a finite number.`,
        token,
      )
    }
    p.next()
    return { kind: 'num', raw: token.value, value, line: token.line, column: token.column }
  }
  if (token.type === 'ident') {
    p.next()
    if (isOp(p.peek(), '(')) {
      return parseCallArguments(p, token)
    }
    // Indexing is a postfix operator on an identifier only: consume `[index]`
    // right after a variable, before any group/call could wrap it.
    const index = isOp(p.peek(), '[') ? parseIndex(p) : null
    return { kind: 'var', name: token.value, index, line: token.line, column: token.column }
  }
  if (isOp(token, '(') || isOp(token, '{')) {
    const open = p.next()
    const close = open.value === '(' ? ')' : '}'
    const inner = parseExpression(p)
    const end = p.peek()
    if (end === undefined) {
      p.failEof(`Expected '${close}' to close '${open.value}' opened at column ${open.column}, but the line ended.`)
    }
    if (!isOp(end, close)) {
      p.failAt(
        'parse/unexpected-token',
        `Expected '${close}' to close '${open.value}' opened at column ${open.column} (found ${describeToken(end)}).`,
        end,
      )
    }
    p.next() // closing bracket
    return inner
  }
  p.failAt('parse/unexpected-token', `Expected an expression or operand (found ${describeToken(token)}).`, token)
}

// ---------------------------------------------------------------------------
// Directives
// ---------------------------------------------------------------------------

/**
 * Parse a comma-separated list of bare identifiers (`@inputs`, `@outputs`).
 * At least one name is required; duplicates inside one list are rejected.
 * @param {LineParser} p
 * @param {string} directive - 'inputs' or 'outputs' (for messages).
 * @returns {string[]}
 */
function parseNameList(p, directive) {
  /** @type {string[]} */
  const names = []
  /** @type {Set<string>} */
  const seen = new Set()
  if (p.peek() === undefined) {
    p.failLineEnd('parse/bad-directive', `Directive '@${directive}' expects at least one name, e.g. @${directive} a, b.`)
  }
  for (;;) {
    const token = p.peek()
    if (token === undefined) {
      p.failLineEnd('parse/bad-directive', `Directive '@${directive}' expects a name after ',' (the line ended).`)
    }
    if (token.type !== 'ident') {
      p.failAt(
        'parse/bad-directive',
        `Directive '@${directive}' expects a comma-separated list of names (found ${describeToken(token)}).`,
        token,
      )
    }
    if (seen.has(token.value)) {
      p.failAt('parse/bad-directive', `Duplicate name '${token.value}' in '@${directive}'.`, token)
    }
    seen.add(token.value)
    names.push(token.value)
    p.next()
    const separator = p.peek()
    if (separator === undefined) break
    if (isOp(separator, ',')) {
      p.next()
      continue
    }
    p.failAt(
      'parse/bad-directive',
      `Directive '@${directive}' expects names separated by commas (found ${describeToken(separator)}).`,
      separator,
    )
  }
  return names
}

/**
 * Parse `@label name = "text"`. Malformed label directives (including a
 * non-string value or an unknown escape) throw `parse/bad-label`; a second
 * label for the same name throws `parse/duplicate-directive`.
 * @param {LineParser} p
 * @param {object} state
 * @param {object} at - the `@` token (position for duplicate-directive errors).
 * @returns {void}
 */
function parseLabelDirective(p, state, at) {
  let token = p.peek()
  if (token === undefined) {
    p.failLineEnd('parse/bad-label', "Directive '@label' expects 'name = \"text\"', e.g. @label root1 = \"root 1\".")
  }
  if (token.type !== 'ident') {
    p.failAt('parse/bad-label', `Directive '@label' expects a variable name (found ${describeToken(token)}).`, token)
  }
  const nameToken = p.next()
  token = p.peek()
  if (token === undefined) {
    p.failLineEnd('parse/bad-label', `Directive '@label' for '${nameToken.value}' expects '= "text"' (the line ended).`)
  }
  if (!isOp(token, '=')) {
    p.failAt(
      'parse/bad-label',
      `Directive '@label' for '${nameToken.value}' expects '=' after the name (found ${describeToken(token)}).`,
      token,
    )
  }
  p.next()
  token = p.peek()
  if (token === undefined) {
    p.failLineEnd('parse/bad-label', `Directive '@label' for '${nameToken.value}' expects a double-quoted string value (the line ended).`)
  }
  if (token.type !== 'string') {
    p.failAt(
      'parse/bad-label',
      `Directive '@label' for '${nameToken.value}' expects a double-quoted string value (found ${describeToken(token)}).`,
      token,
    )
  }
  const valueToken = p.next()
  const value = decodeDirectiveString(valueToken, 'parse/bad-label', '@label')
  const rest = p.peek()
  if (rest !== undefined) {
    p.failAt(
      'parse/bad-label',
      `Unexpected ${describeToken(rest)} after the @label string; directives take exactly one value.`,
      rest,
    )
  }
  if (state.labels.has(nameToken.value)) {
    p.failAt(
      'parse/duplicate-directive',
      `Duplicate '@label' for '${nameToken.value}' (the first one is on line ${state.labelLines.get(nameToken.value)}).`,
      at,
    )
  }
  state.labels.set(nameToken.value, value)
  state.labelLines.set(nameToken.value, p.lineNumber)
}

/**
 * Parse `@style clean|reference`. The value is a bare identifier and must be
 * exactly `clean` or `reference`; anything else is `parse/bad-directive`
 * (unknown values report at the value token and list both allowed values).
 * A second `@style` is `parse/duplicate-directive`.
 * @param {LineParser} p
 * @param {object} state
 * @param {object} at - the `@` token (position for duplicate-directive errors).
 * @returns {void}
 */
function parseStyleDirective(p, state, at) {
  if (state.style !== null) {
    p.failAt(
      'parse/duplicate-directive',
      `Duplicate '@style' directive (the first one is on line ${state.styleLine}).`,
      at,
    )
  }
  const valueToken = p.peek()
  if (valueToken === undefined) {
    p.failLineEnd('parse/bad-directive', "Directive '@style' expects 'clean' or 'reference', e.g. @style reference.")
  }
  if (valueToken.type !== 'ident') {
    p.failAt(
      'parse/bad-directive',
      `Directive '@style' expects the bare word 'clean' or 'reference' (found ${describeToken(valueToken)}).`,
      valueToken,
    )
  }
  if (!STYLE_VALUES.has(valueToken.value)) {
    p.failAt(
      'parse/bad-directive',
      `Unknown style '${valueToken.value}': @style expects 'clean' or 'reference'.`,
      valueToken,
    )
  }
  p.next()
  const rest = p.peek()
  if (rest !== undefined) {
    p.failAt(
      'parse/bad-directive',
      `Unexpected ${describeToken(rest)} after the @style value; @style takes exactly one of 'clean' or 'reference'.`,
      rest,
    )
  }
  state.style = valueToken.value
  state.styleLine = p.lineNumber
}

/**
 * Parse `@clock name` (one bare identifier: the default clock pin label, not a
 * net). A second `@clock` is `parse/duplicate-directive`; malformed input is
 * `parse/bad-directive`.
 * @param {LineParser} p
 * @param {object} state
 * @param {object} at - the `@` token (position for duplicate-directive errors).
 * @returns {void}
 */
function parseClockDirective(p, state, at) {
  if (state.clock !== null) {
    p.failAt(
      'parse/duplicate-directive',
      `Duplicate '@clock' directive (the first one is on line ${state.clockLine}).`,
      at,
    )
  }
  const valueToken = p.peek()
  if (valueToken === undefined) {
    p.failLineEnd('parse/bad-directive', "Directive '@clock' expects a single bare identifier, e.g. @clock clk.")
  }
  if (valueToken.type !== 'ident') {
    p.failAt(
      'parse/bad-directive',
      `Directive '@clock' expects a bare identifier (found ${describeToken(valueToken)}).`,
      valueToken,
    )
  }
  p.next()
  const rest = p.peek()
  if (rest !== undefined) {
    p.failAt(
      'parse/bad-directive',
      `Unexpected ${describeToken(rest)} after the @clock name; @clock takes exactly one identifier.`,
      rest,
    )
  }
  state.clock = valueToken.value
  state.clockLine = p.lineNumber
}

/**
 * Parse `@ports target = side, side, …` (one target per directive line).
 * `target` is any identifier (lower checks that it resolves to a `mul` / `add` /
 * `block` node); sides are bare identifiers from `top`, `left`, `right`,
 * `auto`, at least one, comma-separated, kept as written. Duplicate sides and
 * repeated targets across `@ports` lines are allowed and passed to lower for
 * merging/validation. Each accepted line appends `{name, sides, line, column}`
 * in source order with `line`/`column` at the target identifier. Malformed
 * input is `parse/bad-directive` (at the offending token, or at the end of the
 * line when the line ended too early). `@ports` may repeat; only `@style` /
 * `@clock` are `parse/duplicate-directive`.
 * @param {LineParser} p
 * @param {object} state
 * @returns {void}
 */
function parsePortsDirective(p, state) {
  let token = p.peek()
  if (token === undefined) {
    p.failLineEnd(
      'parse/bad-directive',
      "Directive '@ports' expects 'target = side, side, ...' with sides from top, left, right, auto, e.g. @ports p = left, top.",
    )
  }
  if (token.type !== 'ident') {
    p.failAt('parse/bad-directive', `Directive '@ports' expects a target name (found ${describeToken(token)}).`, token)
  }
  const nameToken = p.next()
  token = p.peek()
  if (token === undefined) {
    p.failLineEnd(
      'parse/bad-directive',
      `Directive '@ports' for '${nameToken.value}' expects '= side, ...' (the line ended).`,
    )
  }
  if (!isOp(token, '=')) {
    p.failAt(
      'parse/bad-directive',
      `Directive '@ports' for '${nameToken.value}' expects '=' after the target (found ${describeToken(token)}).`,
      token,
    )
  }
  p.next()
  /** @type {string[]} */
  const sides = []
  for (;;) {
    token = p.peek()
    if (token === undefined) {
      p.failLineEnd(
        'parse/bad-directive',
        `Directive '@ports' for '${nameToken.value}' expects at least one side (top, left, right, auto); the line ended.`,
      )
    }
    if (token.type !== 'ident') {
      p.failAt(
        'parse/bad-directive',
        `Directive '@ports' for '${nameToken.value}' expects a side name (top, left, right, auto) (found ${describeToken(token)}).`,
        token,
      )
    }
    if (!PORT_SIDES.has(token.value)) {
      p.failAt(
        'parse/bad-directive',
        `Unknown port side '${token.value}' in '@ports'; allowed sides are top, left, right, auto.`,
        token,
      )
    }
    sides.push(token.value)
    p.next()
    const separator = p.peek()
    if (separator === undefined) break
    if (isOp(separator, ',')) {
      p.next()
      continue
    }
    p.failAt(
      'parse/bad-directive',
      `Directive '@ports' expects sides separated by commas (found ${describeToken(separator)}).`,
      separator,
    )
  }
  state.ports.push({ name: nameToken.value, sides, line: nameToken.line, column: nameToken.column })
}

/**
 * Parse a directive line (`@title`, `@inputs`, `@outputs`, `@label`, `@style`,
 * `@clock`, `@ports`).
 * `@title` may be repeated (the last one wins). `@inputs` / `@outputs` /
 * `@style` / `@clock` may appear at most once; `@label` once per name; `@ports`
 * may repeat (one entry per line, the same target is allowed). Unknown
 * directives, malformed arguments and duplicate directives throw the
 * appropriate `parse/*` error.
 * @param {LineParser} p - current token must be `@`.
 * @param {object} state - parse-wide directive accumulator.
 * @returns {void}
 */
function parseDirective(p, state) {
  const at = p.next() // '@'
  const nameToken = p.peek()
  if (nameToken === undefined) {
    p.failLineEnd(
      'parse/bad-directive',
      "Expected a directive name after '@' (one of @title, @inputs, @outputs, @label, @style, @clock, @ports).",
    )
  }
  if (nameToken.type !== 'ident') {
    p.failAt('parse/bad-directive', `Expected a directive name after '@' (found ${describeToken(nameToken)}).`, nameToken)
  }
  p.next()
  switch (nameToken.value) {
    case 'title': {
      const valueToken = p.peek()
      if (valueToken === undefined) {
        p.failLineEnd('parse/bad-directive', 'Directive \'@title\' expects a double-quoted string, e.g. @title "My diagram".')
      }
      if (valueToken.type !== 'string') {
        p.failAt(
          'parse/bad-directive',
          `Directive '@title' expects a double-quoted string (found ${describeToken(valueToken)}).`,
          valueToken,
        )
      }
      p.next()
      const value = decodeDirectiveString(valueToken, 'parse/bad-directive', '@title')
      const rest = p.peek()
      if (rest !== undefined) {
        p.failAt(
          'parse/bad-directive',
          `Unexpected ${describeToken(rest)} after the @title string; directives take exactly one value.`,
          rest,
        )
      }
      state.title = value
      return
    }
    case 'inputs':
    case 'outputs': {
      const key = nameToken.value
      const existing = state[key]
      if (existing !== null) {
        p.failAt(
          'parse/duplicate-directive',
          `Duplicate '@${key}' directive (the first one is on line ${existing.line}).`,
          at,
        )
      }
      const names = parseNameList(p, key)
      state[key] = { names, line: p.lineNumber }
      return
    }
    case 'label': {
      parseLabelDirective(p, state, at)
      return
    }
    case 'style': {
      parseStyleDirective(p, state, at)
      return
    }
    case 'clock': {
      parseClockDirective(p, state, at)
      return
    }
    case 'ports': {
      parsePortsDirective(p, state)
      return
    }
    default: {
      p.failAt(
        'parse/bad-directive',
        `Unknown directive '@${nameToken.value}'. Supported directives: @title, @inputs, @outputs, @label, @style, @clock, @ports.`,
        at,
      )
    }
  }
}

/**
 * Parse one non-empty line: a directive when it starts with `@`, otherwise a
 * statement.
 * @param {Array<object>} tokens
 * @param {number} lineNumber
 * @param {number} endColumn
 * @param {object} state
 * @returns {Statement | null} the statement, or null when the line was a directive.
 */
function parseLine(tokens, lineNumber, endColumn, state) {
  const p = new LineParser(tokens, lineNumber, endColumn)
  const first = tokens[0]
  if (isOp(first, '@')) {
    parseDirective(p, state)
    return null
  }
  return parseStatement(p)
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Parse formula-diagram source text into a `Program` (DESIGN.md §1, §2.1).
 *
 * The parser is line-oriented and stateless between calls. It never executes
 * or imports source text, uses only linear scans (no backtracking regexes), and
 * bounds expression nesting depth so adversarial input fails with a
 * `FormulaError` instead of exhausting the call stack.
 *
 * @param {string} source - UTF-8 source text.
 * @returns {Program}
 *   `{ title, directives: { inputs, outputs, labels, style, clock, ports }, statements }`.
 *   `inputs`/`outputs` are `null` when the directive was absent; `labels` is a
 *   plain object mapping a name to already-decoded label markup (`\n`, `\"`,
 *   `\\` decoded); `style` is `'clean' | 'reference' | null`; `clock` is the
 *   `@clock` name or `null`; `ports` is always an array of
 *   `{name, sides, line, column}` entries in source order (`[]` when none).
 *   Optional `call.namedArgs` and `statement.options` are omitted when absent.
 * @throws {FormulaError} with a stable `parse/*` code and 1-based line/column.
 */
export function parseSource(source) {
  // Be forgiving about non-string input (the contract says string): treat
  // nullish as empty and stringify anything else, so callers never get a
  // TypeError from the parser.
  const input = typeof source === 'string' ? source : source === null || source === undefined ? '' : String(source)
  // Strip a single leading UTF-8 BOM; a BOM elsewhere is an unexpected character.
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
  // Physical lines: CRLF, LF and lone CR all terminate a line.
  const lines = text.split(/\r\n|\n|\r/)
  const state = {
    /** @type {string} */ title: '',
    /** @type {{names:string[], line:number} | null} */ inputs: null,
    /** @type {{names:string[], line:number} | null} */ outputs: null,
    /** @type {Map<string, string>} */ labels: new Map(),
    /** @type {Map<string, number>} */ labelLines: new Map(),
    /** @type {'clean' | 'reference' | null} */ style: null,
    /** @type {number | null} */ styleLine: null,
    /** @type {string | null} */ clock: null,
    /** @type {number | null} */ clockLine: null,
    /** @type {PortHint[]} */ ports: [],
  }
  /** @type {Statement[]} */
  const statements = []
  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1
    const { tokens, endColumn } = tokenizeLine(lines[index], lineNumber)
    if (tokens.length === 0) continue // blank or comment-only line
    const statement = parseLine(tokens, lineNumber, endColumn, state)
    if (statement !== null) statements.push(statement)
  }
  return {
    title: state.title,
    directives: {
      inputs: state.inputs === null ? null : state.inputs.names,
      outputs: state.outputs === null ? null : state.outputs.names,
      // Object.fromEntries defines own data properties, so names like
      // `__proto__` or `constructor` are safe and the result stays a plain
      // object with Object.prototype (JSON/deepEqual friendly).
      labels: Object.fromEntries(state.labels),
      // v0.2: always present. Null when the directive was absent; `ports` is
      // always an array (empty when no @ports line appeared).
      style: state.style,
      clock: state.clock,
      ports: state.ports,
    },
    statements,
  }
}

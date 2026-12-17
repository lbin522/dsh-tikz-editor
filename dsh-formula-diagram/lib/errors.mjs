/**
 * Formula Diagram — shared error/diagnostic types.
 *
 * parse.mjs / lower.mjs throw FormulaError for user-facing problems. The core
 * catches it and returns a diagnostic; warnings are plain objects. This module
 * has no dependencies so every layer (including the browser) can import it.
 */

/** User-facing error with a stable code and optional 1-based source position. */
export class FormulaError extends Error {
  /**
   * @param {string} code - stable diagnostic code (e.g. 'parse/unexpected-token').
   * @param {string} message - human-readable explanation.
   * @param {number|null} [line] - 1-based line.
   * @param {number|null} [column] - 1-based column.
   */
  constructor(code, message, line = null, column = null) {
    super(message)
    this.name = 'FormulaError'
    this.code = code
    this.line = Number.isInteger(line) && line > 0 ? line : null
    this.column = Number.isInteger(column) && column > 0 ? column : null
  }

  /** @returns {{severity:'error', code:string, message:string, line?:number, column?:number}} */
  toDiagnostic() {
    const out = { severity: 'error', code: this.code, message: this.message }
    if (this.line !== null) out.line = this.line
    if (this.column !== null) out.column = this.column
    return out
  }
}

/**
 * Build a warning diagnostic.
 * @param {string} code - stable code (e.g. 'unused-input').
 * @param {string} message - human-readable explanation.
 * @param {number|null} [line]
 * @param {number|null} [column]
 */
export function warning(code, message, line = null, column = null) {
  const out = { severity: 'warning', code, message }
  if (Number.isInteger(line) && line > 0) out.line = line
  if (Number.isInteger(column) && column > 0) out.column = column
  return out
}

/** @param {string} code @param {string} message @param {number|null} [line] @param {number|null} [column] */
export function fail(code, message, line = null, column = null) {
  throw new FormulaError(code, message, line, column)
}

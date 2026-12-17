/**
 * Formula Diagram — orchestration entry point.
 *
 * source → parseSource → lowerProgram → layoutGraph → renderSvg / renderTikz.
 * This module is browser-safe and Node-safe (no Node built-ins), so the Client
 * can dynamic-import it from /x-formula-diagram/lib/core.mjs and the Host can
 * import it directly for POST /api/save.
 */
import { FormulaError } from './errors.mjs'
import { parseSource } from './parse.mjs'
import { lowerProgram } from './lower.mjs'
import { layoutGraph } from './layout.mjs'
import { renderSvg } from './render-svg.mjs'
import { renderTikz } from './render-tikz.mjs'
import { renderTikzFragment } from './render-tikz-fragment.mjs'
import { plainLabel } from './text.mjs'

/** Version of the generator language/engine. Keep in sync with package.json. */
export const VERSION = '0.2.0'

/** Default output directory inside a workspace (Host save route). */
export const DEFAULT_OUTPUT_DIR = 'design_solution/figures/formula'

/** Layout-size guard: a preview larger than this is rejected, not rendered. */
export const MAX_LAYOUT_WIDTH = 3600
export const MAX_LAYOUT_HEIGHT = 5000

function diagnosticFor(error) {
  if (error instanceof FormulaError) return error.toDiagnostic()
  const code = typeof error?.code === 'string' && error.code !== '' ? error.code : 'internal/error'
  const out = {
    severity: 'error',
    code,
    message: String(error?.message ?? error),
  }
  if (Number.isInteger(error?.line) && error.line > 0) out.line = error.line
  if (Number.isInteger(error?.column) && error.column > 0) out.column = error.column
  return out
}

/**
 * Compile one Formula Diagram source to an SVG and/or a standalone TikZ file.
 *
 * Expected user errors (syntax, semantics, size guards) resolve to
 * `{ok:false, diagnostics}`. Unexpected engine errors are reported as
 * `internal/error` diagnostics as well so a bug can never blank the Web slot;
 * unit tests that want the raw exception can call the lower-level modules.
 *
 * @param {string} source
 * `fragment: true` additionally returns `fragment`: a centred, self-contained TikZ
 * snippet (no preamble/styles/arrows library) for inserting into an existing
 * figure. The main SVG/TikZ outputs are still produced unless `format` narrows them.
 * @param {{format?: 'both'|'svg'|'tikz', debug?: boolean, fragment?: boolean, source?: string}} [options]
 * @returns {{ok:boolean, diagnostics:Array<object>, svg?:string, tikz?:string, fragment?:string, meta?:object, program?:object, graph?:object, layout?:object}}
 */
export function renderSource(source, options = {}) {
  const format = options.format === 'svg' || options.format === 'tikz' ? options.format : 'both'
  const input = typeof source === 'string' ? source : String(source ?? '')
  let program
  let graph
  let layout
  try {
    program = parseSource(input)
    graph = lowerProgram(program)
    layout = layoutGraph(graph)
    if (
      !(Number.isFinite(layout.width) && Number.isFinite(layout.height))
      || layout.width > MAX_LAYOUT_WIDTH
      || layout.height > MAX_LAYOUT_HEIGHT
    ) {
      throw new FormulaError(
        'layout/too-large',
        `diagram is too large to preview (${Math.round(Number(layout.width) || 0)}×${Math.round(Number(layout.height) || 0)} px; limit ${MAX_LAYOUT_WIDTH}×${MAX_LAYOUT_HEIGHT} px); reduce delays or split the design`,
      )
    }
    const diagnostics = Array.isArray(graph.diagnostics) ? graph.diagnostics.map(item => ({ ...item })) : []
    const svg = format === 'both' || format === 'svg' ? renderSvg(layout) : undefined
    const tikz = format === 'both' || format === 'tikz'
      ? renderTikz(layout, { source: typeof options.source === 'string' ? options.source : input })
      : undefined
    const fragment = options.fragment === true ? renderTikzFragment(layout) : undefined
    const meta = {
      version: VERSION,
      title: graph.title || '',
      width: layout.width,
      height: layout.height,
      inputs: (graph.inputs ?? []).map(entry => ({ name: entry.name, label: plainLabel(entry.label) })),
      outputs: (graph.outputs ?? []).map(entry => ({ name: entry.name, label: plainLabel(entry.label) })),
      nodeCount: graph.meta?.nodeCount ?? (Array.isArray(graph.nodes) ? graph.nodes.length : 0),
      dffCount: graph.meta?.dffCount ?? 0,
      style: layout.style === 'reference' ? 'reference' : 'clean',
    }
    const result = { ok: true, diagnostics, meta }
    if (svg !== undefined) result.svg = svg
    if (tikz !== undefined) result.tikz = tikz
    if (fragment !== undefined) result.fragment = fragment
    if (options.debug === true) {
      result.program = program
      result.graph = graph
      result.layout = layout
    }
    return result
  } catch (error) {
    return {
      ok: false,
      diagnostics: [diagnosticFor(error)],
      ...(options.debug === true
        ? {
            ...(program !== undefined ? { program } : {}),
            ...(graph !== undefined ? { graph } : {}),
            ...(layout !== undefined ? { layout } : {}),
          }
        : {}),
    }
  }
}

/**
 * Convenience wrapper used by the Host: compile and require a successful
 * result, throwing the first diagnostic as a FormulaError.
 * @param {string} source
 * @param {{format?: 'both'|'svg'|'tikz'}} [options]
 */
export function compileSource(source, options = {}) {
  const result = renderSource(source, options)
  if (!result.ok) {
    const first = result.diagnostics[0] ?? { code: 'internal/error', message: 'unknown error' }
    throw new FormulaError(first.code, first.message, first.line ?? null, first.column ?? null)
  }
  return result
}

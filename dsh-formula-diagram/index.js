/**
 * Host half of the Formula Diagram bundle (@local/formula-diagram).
 *
 * Mounts lib/server.mjs on the composition's existing `webServer` at
 * /x-formula-diagram — no extra port, no separate process:
 *
 *   /x-formula-diagram/lib/*   browser-safe generator modules (client import)
 *   /x-formula-diagram/api/*   health, workspace list, compile + save .tex/.svg
 *
 * Every request passes connection.requestRejection first (the same browser-auth
 * + Host/Origin fence used by the shipped routes and the TikZ editor plugin).
 * All filesystem work goes through lib/server.mjs: roots are limited to the
 * Host's registered workspaces (+ optional config.extraRoots), saves go to a
 * fixed relative output directory under the selected root, and the requested
 * file name is reduced to a single sanitized basename.
 *
 * No @deepseek-ai package is imported; capabilities arrive through injected
 * Cordis services.
 */
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ROUTE_PREFIX,
  createFormulaDiagramHandler,
} from './lib/server.mjs'

/** Plugin name shown in diagnostics. */
export const name = 'formula-diagram'

/** Route carrier + trust fence; `workspaceRegistry` is optional. */
export const inject = ['webServer', 'connection']

/**
 * Mount the Host half.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {unknown} config - the Loader row's config (optional).
 */
export function apply(ctx, config) {
  const pluginDir = dirname(fileURLToPath(import.meta.url))

  const listWorkspaces = async () => {
    const out = []
    try {
      const registry = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : undefined
      if (registry !== undefined && registry !== null && typeof registry.list === 'function') {
        for (const workspace of registry.list()) {
          if (workspace === null || typeof workspace !== 'object') continue
          if (typeof workspace.path !== 'string') continue
          out.push({
            path: workspace.path,
            title: typeof workspace.title === 'string' ? workspace.title : workspace.path,
            source: 'workspace',
          })
        }
      }
    } catch (error) {
      warn(ctx, `workspace registry unavailable: ${String(error?.message ?? error)}`)
    }
    return out
  }

  const authenticate = req => {
    let connection
    try {
      connection = typeof ctx.get === 'function' ? ctx.get('connection') : undefined
    } catch {
      connection = undefined
    }
    if (connection === undefined || connection === null) connection = ctx.connection
    if (connection === undefined || connection === null) return 401
    if (typeof connection.requestRejection !== 'function') return undefined
    return connection.requestRejection(req)
  }

  const handler = createFormulaDiagramHandler({
    listWorkspaces,
    authenticate,
    config,
    libDir: `${pluginDir}/lib`,
    logger: { warn: message => warn(ctx, message) },
  })

  ctx.effect(() => {
    const disposers = []
    try {
      disposers.push(ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler }))
    } catch (error) {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          // best-effort cleanup of a failed registration
        }
      }
      throw error
    }
    return () => {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          // A disposer that already ran is not an error.
        }
      }
    }
  }, 'formula-diagram: routes')
}

function warn(ctx, message) {
  try {
    ctx.logger?.warn?.(`formula-diagram: ${message}`)
  } catch {
    // Logging must never affect the response.
  }
}

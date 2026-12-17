/**
 * Host half of the TikZ editor bundle (@local/tikz-editor).
 *
 * It mounts the shared HTTP handler from `lib/core.mjs` on the composition's
 * existing `webServer` — no extra port, no separate process:
 *
 *   /x-tikz-editor/api/*   workspace registry read, figure list/read/save,
 *                          raw previews, and the server-side figure build
 *   /x-tikz-editor/editor/ static editor build (or the stub page)
 *
 * Every route first passes the composition's `connection.requestRejection`
 * fence (browser auth + Host/Origin checks), exactly like the shipped
 * open-in-app routes and the local skill-manager plugin. All filesystem and
 * process work goes through `lib/core.mjs`, which confines roots to the
 * Host's registered workspaces, confines paths to the selected root, and runs
 * only the configured build script.
 *
 * Builds run asynchronously through `ctx.subprocess` when the profile provides
 * it, falling back to a plain child process. Neither blocks the Host event
 * loop; the HTTP response is produced when the compile finishes.
 *
 * No `@deepseek-ai` package is imported: every Harness capability arrives
 * through injected Cordis services.
 */
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ROUTE_PREFIX,
  VERSION,
  createTikzEditorHandler,
  normalizeConfig,
  runBuildWithChildProcess,
  runBuildWithSubprocess,
} from './lib/core.mjs'

/** Plugin name shown in diagnostics. */
export const name = 'tikz-editor'

/** The route carrier and the trust fence. `workspaceRegistry` and `subprocess` are optional. */
export const inject = ['webServer', 'connection']

/**
 * Mount the Host half.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context carrying `webServer` and `connection`.
 * @param {unknown} config - the Loader row's `config` (all fields optional).
 */
export function apply(ctx, config) {
  const settings = normalizeConfig(config)
  const pluginDir = dirname(fileURLToPath(import.meta.url))
  // Empty editorDir means the plugin's own editor/ directory. A trial can
  // point at a stock TikZ Editor dist without copying it into the bundle.
  const editorDir = settings.editorDir === ''
    ? join(pluginDir, 'editor')
    : (isAbsolute(settings.editorDir) ? resolve(settings.editorDir) : resolve(pluginDir, settings.editorDir))

  /**
   * Allowed roots: every workspace the Host registers, in registry order. The
   * shared core adds the configured `extraRoots` and canonicalizes both.
   * @returns {Promise<Array<{path: string, title: string, source: string}>>} registry rows.
   */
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

  /**
   * Start the configured build script without blocking the event loop.
   * @param {{script: string, args: string[], cwd: string, timeoutMs: number}} input - command facts.
   */
  const runBuild = async input => {
    let subprocess
    try {
      subprocess = typeof ctx.get === 'function' ? ctx.get('subprocess') : undefined
    } catch {
      subprocess = undefined
    }
    if (subprocess !== undefined && subprocess !== null && typeof subprocess.spawn === 'function') {
      return runBuildWithSubprocess(subprocess, input)
    }
    // The web profile mounts `subprocess`; this keeps a reduced composition working.
    return runBuildWithChildProcess(input)
  }

  /**
   * Ask the live connection service for a rejection first, so both the browser
   * authentication cookie and the Host/Origin fence guard every route.
   * @param {import('node:http').IncomingMessage} req - incoming request.
   * @returns {number|undefined} 401/403 when refused.
   */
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

  const handler = createTikzEditorHandler({
    config: settings,
    editorDir,
    listWorkspaces,
    runBuild,
    authenticate,
    version: VERSION,
    logger: { warn: message => warn(ctx, message) },
  })

  ctx.effect(() => {
    const disposers = []
    try {
      disposers.push(ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler }))
      // A custom editor mount outside the API prefix needs its own route. With
      // the default editor path the API prefix already covers the static build.
      if (!settings.editorPath.startsWith(`${ROUTE_PREFIX}/`)) {
        disposers.push(ctx.webServer.register({
          kind: 'prefix',
          path: settings.editorPath.replace(/\/$/, ''),
          handler,
        }))
      }
    } catch (error) {
      for (const dispose of disposers) {
        try {
          dispose()
        } catch {
          // A failed registration's partial cleanup is best-effort.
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
  }, 'tikz-editor: routes')
}

/**
 * Log through the Host logger without letting logging break a request.
 * @param {object} ctx - plugin context.
 * @param {string} message - diagnostic text.
 */
function warn(ctx, message) {
  try {
    ctx.logger?.warn?.(`tikz-editor: ${message}`)
  } catch {
    // Logging must never affect the response.
  }
}

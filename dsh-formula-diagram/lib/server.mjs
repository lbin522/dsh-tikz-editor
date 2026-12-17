/**
 * Formula Diagram — Host HTTP handler.
 *
 * Mounted by index.js on the composition's existing webServer at
 * /x-formula-diagram (no extra port, no separate process):
 *
 *   GET  /x-formula-diagram/api/health       liveness + prefixes
 *   GET  /x-formula-diagram/api/workspaces   registered workspaces (+ extras)
 *   POST /x-formula-diagram/api/save         compile & write <name>.tex/.svg
 *   GET  /x-formula-diagram/lib/<file>.mjs   browser-safe generator modules
 *
 * The handler is independent of DSH so tests can drive it with node:http.
 * index.js supplies the auth fence (connection.requestRejection) and the
 * workspace registry lookup. Every path is confined: roots must be one of the
 * allowed canonical roots, the output directory is a fixed relative path under
 * that root, and the user-supplied file name is a single sanitized basename.
 */
import { mkdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FormulaError } from './errors.mjs'
import { DEFAULT_OUTPUT_DIR, VERSION, renderSource } from './core.mjs'

/** URL prefixes. Kept in one place so index.js and tests agree. */
export const ROUTE_PREFIX = '/x-formula-diagram'
export const API_PREFIX = `${ROUTE_PREFIX}/api`
export const LIB_PREFIX = `${ROUTE_PREFIX}/lib`

const LIB_DIR = dirname(fileURLToPath(import.meta.url))
const MAX_BODY_BYTES = 2 * 1024 * 1024
const MAX_SOURCE_BYTES = 512 * 1024
const NAME_RE = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u

/** Small HTTP error with a stable machine code. */
class HttpError extends Error {
  constructor(status, code, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.code = code
  }
}

function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('referrer-policy', 'no-referrer')
  res.end(body)
}

async function readBoundedBody(req, maxBytes) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.byteLength
    if (size > maxBytes) {
      req.resume()
      return null
    }
    chunks.push(buffer)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

async function readJsonObject(req, maxBytes) {
  const essence = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase()
  if (essence !== 'application/json') {
    throw new HttpError(415, 'unsupported-media-type', 'content-type must be application/json')
  }
  let text
  try {
    text = await readBoundedBody(req, maxBytes)
  } catch {
    throw new HttpError(400, 'bad-request', 'request body unreadable')
  }
  if (text === null) throw new HttpError(413, 'payload-too-large', 'request body is too large')
  if (text.trim() === '') throw new HttpError(400, 'bad-request', 'request body is empty')
  let value
  try {
    value = JSON.parse(text)
  } catch {
    throw new HttpError(400, 'bad-request', 'request body is not valid JSON')
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'bad-request', 'request body must be a JSON object')
  }
  return value
}

function isWithin(root, target) {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel))
}

function cleanRelative(input) {
  const rel = String(input ?? '').replace(/\\/g, '/').trim()
  if (rel === '' || rel.startsWith('/') || rel.includes('\0')) return null
  const parts = rel.split('/').filter(part => part !== '' && part !== '.')
  if (parts.length === 0 || parts.some(part => part === '..')) return null
  return parts.join('/')
}

/** Try to stat a path; return null for ENOENT. */
async function statOrNull(target) {
  try {
    return await stat(target)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

/** Find the deepest existing ancestor of a (possibly missing) path and canonicalize it. */
async function realExistingAncestor(target) {
  let current = target
  for (;;) {
    try {
      return { real: await realpath(current), path: current }
    } catch (error) {
      if (error?.code !== 'ENOENT') return null
    }
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

/** Canonicalize one directory path; skip missing/inaccessible entries. */
async function canonicalDir(requested) {
  if (typeof requested !== 'string' || requested.trim() === '' || requested.includes('\0') || !isAbsolute(requested)) return null
  try {
    const real = await realpath(requested)
    const info = await stat(real)
    return info.isDirectory() ? real : null
  } catch {
    return null
  }
}

async function collectRoots(listWorkspaces, extraRoots) {
  const out = []
  const seen = new Set()
  let items = []
  try {
    items = await listWorkspaces()
  } catch {
    items = []
  }
  for (const item of items) {
    if (item === null || typeof item !== 'object' || typeof item.path !== 'string') continue
    const real = await canonicalDir(item.path)
    if (real === null || seen.has(real)) continue
    seen.add(real)
    out.push({
      path: real,
      title: typeof item.title === 'string' && item.title.trim() !== '' ? item.title : basename(real),
      source: typeof item.source === 'string' ? item.source : 'workspace',
    })
  }
  for (const extra of extraRoots) {
    const real = await canonicalDir(extra)
    if (real === null || seen.has(real)) continue
    seen.add(real)
    out.push({ path: real, title: basename(real), source: 'config' })
  }
  return out
}

async function requireRoot(listWorkspaces, extraRoots, requested) {
  const real = await canonicalDir(requested)
  if (real === null) throw new HttpError(400, 'bad-root', 'root must be an existing absolute directory')
  const roots = await collectRoots(listWorkspaces, extraRoots)
  if (!roots.some(root => root.path === real)) {
    throw new HttpError(403, 'root-not-allowed', 'root is not a registered workspace or configured extra root')
  }
  return real
}

function normalizeSettings(config) {
  const raw = config !== null && typeof config === 'object' ? config : {}
  let outputDir = typeof raw.outputDir === 'string' && raw.outputDir.trim() !== ''
    ? raw.outputDir.trim()
    : DEFAULT_OUTPUT_DIR
  const clean = cleanRelative(outputDir)
  if (clean === null) outputDir = DEFAULT_OUTPUT_DIR
  else outputDir = clean
  let maxSourceBytes = MAX_SOURCE_BYTES
  if (Number.isFinite(raw.maxSourceBytes) && raw.maxSourceBytes >= 1024) {
    maxSourceBytes = Math.min(Math.floor(raw.maxSourceBytes), MAX_BODY_BYTES / 2)
  }
  const extraRoots = Array.isArray(raw.extraRoots)
    ? raw.extraRoots.filter(item => typeof item === 'string' && item.trim() !== '')
    : []
  return { outputDir, maxSourceBytes, extraRoots }
}

/** Collapse a display/title into a safe basename; never returns path separators. */
export function safeName(input, fallback = 'formula-diagram') {
  let text = String(input ?? '').trim().replace(/\.(tex|svg|fd)$/i, '')
  text = text.replace(/[^\p{L}\p{N}_.-]+/gu, '-').replace(/^[.\-]+|[.\-]+$/g, '')
  if (text.length > 80) text = text.slice(0, 80).replace(/[.\-]+$/g, '')
  if (text === '' || !NAME_RE.test(text)) return fallback
  return text
}

/**
 * Build the Node request handler.
 * @param {object} options
 * @param {() => Promise<Array<{path:string,title?:string,source?:string}>>} options.listWorkspaces
 * @param {(req:object)=>number|undefined|Promise<number|undefined>} [options.authenticate]
 * @param {{warn?: (message:string)=>void}} [options.logger]
 * @param {object} [options.config]
 * @param {string} [options.libDir]
 */
export function createFormulaDiagramHandler(options = {}) {
  const listWorkspaces = typeof options.listWorkspaces === 'function' ? options.listWorkspaces : async () => []
  const authenticate = options.authenticate
  const logger = options.logger
  const settings = normalizeSettings(options.config)
  const libDir = resolve(options.libDir ?? LIB_DIR)

  async function handleHealth(res) {
    sendJson(res, 200, {
      ok: true,
      name: 'formula-diagram',
      version: VERSION,
      apiPrefix: API_PREFIX,
      libPrefix: LIB_PREFIX,
      outputDir: settings.outputDir,
    })
  }

  async function handleWorkspaces(res) {
    const roots = await collectRoots(listWorkspaces, settings.extraRoots)
    sendJson(res, 200, {
      ok: true,
      workspaces: roots.map(root => ({ path: root.path, title: root.title, source: root.source })),
    })
  }

  async function handleSave(req, res) {
    const body = await readJsonObject(req, Math.max(MAX_BODY_BYTES, settings.maxSourceBytes * 2 + 64 * 1024))
    const root = await requireRoot(listWorkspaces, settings.extraRoots, typeof body.root === 'string' ? body.root : '')
    if (typeof body.source !== 'string') throw new HttpError(400, 'bad-source', 'source must be a string')
    if (Buffer.byteLength(body.source, 'utf8') > settings.maxSourceBytes) {
      throw new HttpError(413, 'too-large', `source is larger than ${settings.maxSourceBytes} bytes`)
    }
    let compiled
    try {
      compiled = renderSource(body.source, { format: 'both' })
    } catch (error) {
      throw new HttpError(500, 'internal', String(error?.message ?? error))
    }
    if (!compiled.ok) {
      const first = compiled.diagnostics?.[0] ?? { code: 'invalid-source', message: 'source is invalid' }
      sendJson(res, 422, {
        ok: false,
        code: first.code ?? 'invalid-source',
        message: first.message ?? 'source is invalid',
        diagnostics: compiled.diagnostics ?? [],
      })
      return
    }
    const title = compiled.meta?.title || ''
    const name = safeName(body.name, safeName(title, 'formula-diagram'))
    const requestedOutDir = resolve(root, settings.outputDir)
    if (!isWithin(root, requestedOutDir)) throw new HttpError(403, 'outside-root', 'output directory escapes the workspace root')
    // A symlink anywhere on the output path must not let the save escape the
    // workspace. Check the deepest existing ancestor BEFORE mkdir (so we do not
    // create directories outside the root), then re-check the canonical final
    // directory and use it for every file operation.
    const ancestor = await realExistingAncestor(requestedOutDir)
    if (ancestor === null || !isWithin(root, ancestor.real)) {
      throw new HttpError(403, 'outside-root', 'output directory resolves outside the workspace root')
    }
    await mkdir(requestedOutDir, { recursive: true })
    let outDir
    try {
      outDir = await realpath(requestedOutDir)
    } catch {
      throw new HttpError(403, 'outside-root', 'output directory cannot be resolved inside the workspace root')
    }
    if (!isWithin(root, outDir)) throw new HttpError(403, 'outside-root', 'output directory resolves outside the workspace root')
    const texPath = join(outDir, `${name}.tex`)
    const svgPath = join(outDir, `${name}.svg`)
    const existing = []
    for (const [kind, target] of [['tex', texPath], ['svg', svgPath]]) {
      if (await statOrNull(target) !== null) existing.push({ kind, path: relative(root, target).split(sep).join('/') })
    }
    if (existing.length > 0 && body.overwrite !== true) {
      sendJson(res, 409, {
        ok: false,
        code: 'exists',
        message: 'the target figure already exists; confirm overwrite',
        files: existing,
      })
      return
    }
    const pid = process.pid
    const nonce = Math.random().toString(36).slice(2, 10)
    const tmpTex = join(outDir, `.${name}.${pid}.${nonce}.tex.tmp`)
    const tmpSvg = join(outDir, `.${name}.${pid}.${nonce}.svg.tmp`)
    try {
      await writeFile(tmpTex, compiled.tikz, 'utf8')
      await writeFile(tmpSvg, compiled.svg, 'utf8')
      await rename(tmpTex, texPath)
      await rename(tmpSvg, svgPath)
    } catch (error) {
      for (const tmp of [tmpTex, tmpSvg]) {
        try {
          await unlink(tmp)
        } catch {
          // best-effort cleanup
        }
      }
      throw error
    }
    const files = []
    for (const [kind, target] of [['tex', texPath], ['svg', svgPath]]) {
      const info = await stat(target)
      files.push({ kind, path: relative(root, target).split(sep).join('/'), bytes: info.size })
    }
    sendJson(res, 200, {
      ok: true,
      root,
      name,
      title,
      width: compiled.meta?.width ?? null,
      height: compiled.meta?.height ?? null,
      files,
    })
  }

  async function serveLib(req, res, pathname) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method-not-allowed', 'use GET')
    const match = /^\/x-formula-diagram\/lib\/([A-Za-z0-9_-]+\.mjs)$/.exec(pathname)
    if (match === null) throw new HttpError(404, 'not-found', 'not found')
    const file = join(libDir, match[1])
    if (dirname(file) !== libDir) throw new HttpError(404, 'not-found', 'not found')
    let data
    try {
      data = await readFile(file)
    } catch {
      throw new HttpError(404, 'not-found', 'not found')
    }
    res.statusCode = 200
    res.setHeader('content-type', 'text/javascript; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('referrer-policy', 'no-referrer')
    res.setHeader('content-length', String(data.byteLength))
    if (req.method === 'HEAD') res.end()
    else res.end(data)
  }

  async function handleApi(req, res, url) {
    const sub = url.pathname.slice(API_PREFIX.length)
    if (sub === '/health') {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method-not-allowed', 'use GET')
      await handleHealth(res)
      return
    }
    if (sub === '/workspaces') {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method-not-allowed', 'use GET')
      await handleWorkspaces(res)
      return
    }
    if (sub === '/save') {
      if (req.method !== 'POST') throw new HttpError(405, 'method-not-allowed', 'use POST')
      await handleSave(req, res)
      return
    }
    throw new HttpError(404, 'not-found', 'not found')
  }

  return async function handle(req, res) {
    try {
      if (typeof authenticate === 'function') {
        const rejection = await authenticate(req)
        if (rejection !== undefined && rejection !== null) {
          res.statusCode = rejection
          res.setHeader('content-type', 'text/plain; charset=utf-8')
          res.end(rejection === 401 ? 'authentication required\n' : 'request rejected\n')
          return
        }
      }
      const url = new URL(String(req.url ?? '/'), 'http://localhost')
      const pathname = url.pathname
      if (pathname.startsWith(`${API_PREFIX}/`)) {
        await handleApi(req, res, url)
        return
      }
      if (pathname.startsWith(`${LIB_PREFIX}/`)) {
        await serveLib(req, res, pathname)
        return
      }
      if (pathname === ROUTE_PREFIX || pathname === `${ROUTE_PREFIX}/`) {
        sendJson(res, 200, { ok: true, name: 'formula-diagram', version: VERSION, apiPrefix: API_PREFIX, libPrefix: LIB_PREFIX })
        return
      }
      throw new HttpError(404, 'not-found', 'not found')
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      const code = error instanceof HttpError ? error.code : 'internal'
      const message = String(error?.message ?? error)
      if (!res.headersSent && !res.writableEnded) {
        const payload = { ok: false, code, message }
        if (error instanceof FormulaError) {
          payload.line = error.line
          payload.column = error.column
        }
        sendJson(res, status, payload)
      } else if (!res.writableEnded) {
        res.destroy()
      }
      if (status >= 500) {
        try {
          logger?.warn?.(`formula-diagram request failed: ${message}`)
        } catch {
          // Logging must never affect the response.
        }
      }
    }
  }
}

export default createFormulaDiagramHandler

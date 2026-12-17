// Host handler tests: workspace list, static lib serving, save/overwrite, auth
// fence, path confinement and request validation. Uses a real node:http server
// on a loopback ephemeral port and a temporary workspace under tests/.tmp.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, realpath, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createFormulaDiagramHandler, safeName } from '../lib/server.mjs'
import { VERSION } from '../lib/core.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const TMP_ROOT = join(HERE, '.tmp')

async function makeWorkspace() {
  await mkdir(TMP_ROOT, { recursive: true })
  return mkdtemp(join(TMP_ROOT, 'ws-'))
}

async function withServer(options, fn) {
  const workspace = options.workspace ?? await makeWorkspace()
  const handler = createFormulaDiagramHandler({
    listWorkspaces: async () => [{ path: workspace, title: 'test workspace', source: 'workspace' }],
    ...options,
    workspace,
  })
  const server = createServer((req, res) => {
    handler(req, res).catch(error => {
      res.statusCode = 500
      res.end(String(error?.message ?? error))
    })
  })
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolvePromise)
  })
  const address = server.address()
  const base = `http://127.0.0.1:${address.port}`
  try {
    await fn({ workspace, base })
  } finally {
    await new Promise(resolvePromise => server.close(resolvePromise))
    await rm(workspace, { recursive: true, force: true })
  }
}

test('health and workspace list', async () => {
  await withServer({}, async ({ workspace, base }) => {
    const health = await (await fetch(`${base}/x-formula-diagram/api/health`)).json()
    assert.equal(health.ok, true)
    assert.equal(health.version, VERSION)
    assert.equal(health.apiPrefix, '/x-formula-diagram/api')
    assert.equal(health.libPrefix, '/x-formula-diagram/lib')
    const list = await (await fetch(`${base}/x-formula-diagram/api/workspaces`)).json()
    assert.equal(list.ok, true)
    assert.equal(list.workspaces.length, 1)
    assert.equal(list.workspaces[0].path, await realpath(workspace))
    assert.equal(list.workspaces[0].title, 'test workspace')
  })
})

test('static lib serves browser modules and rejects other paths', async () => {
  await withServer({}, async ({ base }) => {
    for (const file of ['core.mjs', 'parse.mjs', 'examples.mjs', 'render-svg.mjs']) {
      const response = await fetch(`${base}/x-formula-diagram/lib/${file}`)
      assert.equal(response.status, 200, file)
      assert.match(response.headers.get('content-type') ?? '', /^text\/javascript/)
      assert.match(await response.text(), /export /)
    }
    assert.equal((await fetch(`${base}/x-formula-diagram/lib/../index.js`)).status, 404)
    assert.equal((await fetch(`${base}/x-formula-diagram/lib/parse.mjs%00`)).status, 404)
    assert.equal((await fetch(`${base}/x-formula-diagram/lib/nope.mjs`)).status, 404)
    assert.equal((await fetch(`${base}/x-formula-diagram/lib/core.mjs`, { method: 'POST' })).status, 405)
  })
})

test('save writes .tex and .svg, then requires overwrite', async () => {
  const source = `# save test
y = a * b + c

@title "Save unit test"
@inputs a, b, c
@outputs y
@label y = "prod + c"
`
  await withServer({}, async ({ workspace, base }) => {
    const url = `${base}/x-formula-diagram/api/save`
    const first = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: workspace, source, name: 'unit-test' }),
    })
    assert.equal(first.status, 200)
    const saved = await first.json()
    assert.equal(saved.ok, true)
    assert.equal(saved.name, 'unit-test')
    assert.equal(saved.title, 'Save unit test')
    const paths = saved.files.map(file => file.path).sort()
    assert.deepEqual(paths, [
      'design_solution/figures/formula/unit-test.svg',
      'design_solution/figures/formula/unit-test.tex',
    ])
    const svg = await readFile(join(workspace, 'design_solution/figures/formula/unit-test.svg'), 'utf8')
    const tex = await readFile(join(workspace, 'design_solution/figures/formula/unit-test.tex'), 'utf8')
    assert.match(svg, /<svg\b/)
    assert.match(svg, /Save unit test/)
    assert.match(tex, /\\documentclass\[border=6mm\]\{standalone\}/)
    assert.match(tex, /Save unit test/)
    assert.match(tex, /% y = a \* b \+ c/)

    const second = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: workspace, source, name: 'unit-test' }),
    })
    assert.equal(second.status, 409)
    assert.equal((await second.json()).code, 'exists')

    const overwrite = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: workspace, source: source.replace('prod + c', 'updated'), name: 'unit-test', overwrite: true }),
    })
    assert.equal(overwrite.status, 200)
    const next = await readFile(join(workspace, 'design_solution/figures/formula/unit-test.svg'), 'utf8')
    assert.match(next, /updated/)
  })
})

test('invalid source is a 422 with diagnostics and writes nothing', async () => {
  await withServer({}, async ({ workspace, base }) => {
    const response = await fetch(`${base}/x-formula-diagram/api/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: workspace, source: 'y = a +', name: 'bad' }),
    })
    assert.equal(response.status, 422)
    const payload = await response.json()
    assert.equal(payload.ok, false)
    assert.equal(payload.code.startsWith('parse/'), true)
    assert.equal(Array.isArray(payload.diagnostics), true)
    assert.equal(await stat(join(workspace, 'design_solution/figures/formula/bad.svg')).then(() => true, () => false), false)
  })
})

test('roots outside the workspace list and malformed requests are rejected', async () => {
  const outside = await makeWorkspace()
  try {
    await withServer({}, async ({ workspace, base }) => {
      const url = `${base}/x-formula-diagram/api/save`
      const source = 'y = a\n@outputs y\n'
      const forbidden = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ root: outside, source, name: 'x' }),
      })
      assert.equal(forbidden.status, 403)
      assert.equal((await forbidden.json()).code, 'root-not-allowed')

      const wrongType = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ root: workspace, source, name: 'x' }),
      })
      assert.equal(wrongType.status, 415)

      const badJson = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"root":',
      })
      assert.equal(badJson.status, 400)

      const missingSource = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ root: workspace, name: 'x' }),
      })
      assert.equal(missingSource.status, 400)
    })
  } finally {
    await rm(outside, { recursive: true, force: true })
  }
})

test('authentication fence rejects before any route runs', async () => {
  await withServer({ authenticate: async () => 401 }, async ({ base }) => {
    assert.equal((await fetch(`${base}/x-formula-diagram/api/health`)).status, 401)
    assert.equal((await fetch(`${base}/x-formula-diagram/lib/core.mjs`)).status, 401)
    assert.equal((await fetch(`${base}/x-formula-diagram/api/save`, { method: 'POST' })).status, 401)
  })
  await withServer({ authenticate: async () => 403 }, async ({ base }) => {
    assert.equal((await fetch(`${base}/x-formula-diagram/api/workspaces`)).status, 403)
  })
})

test('file names are sanitized to one basename and cannot escape the output dir', async () => {
  assert.equal(safeName('../../etc/passwd'), 'etc-passwd')
  assert.equal(safeName('..\\..\\evil'), 'evil')
  assert.equal(safeName('.hidden'), 'hidden')
  assert.equal(safeName(''), 'formula-diagram')
  assert.equal(safeName('我的 图 / 1'), '我的-图-1')
  assert.equal(safeName('a'.repeat(200)).length <= 80, true)
  await withServer({}, async ({ workspace, base }) => {
    const response = await fetch(`${base}/x-formula-diagram/api/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: workspace, source: 'y = a\n@outputs y\n', name: '../../escape' }),
    })
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.equal(payload.name, 'escape')
    for (const file of payload.files) {
      assert.equal(file.path.startsWith('design_solution/figures/formula/escape.'), true, file.path)
      const real = await realpath(join(workspace, file.path))
      assert.equal(real.startsWith(await realpath(workspace) + '/design_solution/figures/formula/'), true)
    }
    assert.equal(await stat(join(workspace, 'design_solution/escape.tex')).then(() => true, () => false), false)
  })
})

test('oversized source and non-object bodies are rejected', async () => {
  await withServer({ config: { maxSourceBytes: 1024 } }, async ({ workspace, base }) => {
    const source = `y = a\n@outputs y\n${'# '.repeat(900)}\n`
    const big = await fetch(`${base}/x-formula-diagram/api/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: workspace, source, name: 'big' }),
    })
    assert.equal(big.status, 413)
    for (const body of ['[]', 'null', '"text"', '42']) {
      const response = await fetch(`${base}/x-formula-diagram/api/save`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      })
      assert.equal(response.status, 400, body)
    }
  })
})

test('custom outputDir is honored and still confined', async () => {
  await withServer({ config: { outputDir: 'figures/generated' } }, async ({ workspace, base }) => {
    const response = await fetch(`${base}/x-formula-diagram/api/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: workspace, source: 'y = a\n@outputs y\n', name: 'custom' }),
    })
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.deepEqual(payload.files.map(file => file.path).sort(), [
      'figures/generated/custom.svg',
      'figures/generated/custom.tex',
    ])
  })
  await withServer({ config: { outputDir: '../../outside' } }, async ({ workspace, base }) => {
    const response = await fetch(`${base}/x-formula-diagram/api/save`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root: workspace, source: 'y = a\n@outputs y\n', name: 'safe' }),
    })
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.equal(payload.files[0].path.startsWith('design_solution/figures/formula/'), true)
  })
})

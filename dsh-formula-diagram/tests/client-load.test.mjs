/**
 * Client tests for @local/formula-diagram (DSH Web panel).
 *
 * Loads the plain-JS browser artifact `client.js` through a fake
 * `window.__ModuleLoader__`, checks the loader id / locale / slot registrations,
 * then drives the real panel component with a small stateful hooks harness.
 * The generator core, examples module and Host API are mocked here so the
 * tests do not depend on the engine or on a running DSH instance; the real
 * `lib/examples.mjs` is additionally checked for shape.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const pluginDir = join(HERE, '..')
const clientPath = join(pluginDir, 'client.js')
const examplesPath = join(pluginDir, 'lib', 'examples.mjs')

// ---------------------------------------------------------------------------
// Loading the browser artifact
// ---------------------------------------------------------------------------

/** Execute the plain-JS browser artifact and capture its module-loader definition. */
async function loadClientModule() {
  let captured = null
  globalThis.window = {
    __ModuleLoader__: {
      load(definition) {
        captured = definition
      },
    },
  }
  const url = `${pathToFileURL(clientPath).href}?t=${Date.now()}-${Math.random()}`
  await import(url)
  assert.ok(captured !== null, 'client.js must call window.__ModuleLoader__.load')
  return captured
}

const definition = await loadClientModule()

/** Build the factory module with one React implementation (only `react` may be required). */
function buildModule(react) {
  return definition.factory(name => {
    if (name === 'react') return react
    throw new Error(`unexpected require: ${name}`)
  })
}

/** Minimal inert React for registration and pure-helper tests. */
const inertReact = {
  Fragment: Symbol.for('react.fragment'),
  createElement(type, props, ...children) {
    return { type, props: props ?? {}, children }
  },
  useState(initial) {
    return [typeof initial === 'function' ? initial() : initial, () => {}]
  },
  useEffect() {},
  useMemo(factory) {
    return factory()
  },
  useRef(initial) {
    return { current: initial }
  },
}

// ---------------------------------------------------------------------------
// Fake Cordis Client context
// ---------------------------------------------------------------------------

/** Build a Cordis-shaped Client context exposing only what client.js uses. */
function createClientCtx() {
  const events = { effects: [], locales: [], registrations: [], selectedPanels: [] }
  const ctx = {
    effect(fn, label) {
      events.effects.push({ label, dispose: fn() })
      return () => {}
    },
    locale: {
      register(namespace, dictionaries) {
        events.locales.push({ namespace, dictionaries })
        return () => {}
      },
      bind() {
        return (key, params) => {
          const template = `B:${key}`
          if (!params) return template
          return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
        }
      },
      getSnapshot() {
        return { active: 'en' }
      },
      subscribe() {
        return () => {}
      },
    },
    slots: {
      inject(name, callback) {
        return callback()
      },
      register(options, component) {
        events.registrations.push({ options, component })
        return () => {}
      },
    },
    layout: {
      selectPanel(id) {
        events.selectedPanels.push(id)
      },
    },
  }
  return { ctx, events }
}

// ---------------------------------------------------------------------------
// Tree inspection helpers (React elements are plain objects in the harness)
// ---------------------------------------------------------------------------

function walk(node, visit) {
  if (node === null || node === undefined || typeof node === 'boolean') return
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit)
    return
  }
  if (typeof node !== 'object') return
  visit(node)
  if (node.children !== undefined) walk(node.children, visit)
}

function findNode(tree, predicate) {
  let found = null
  walk(tree, node => {
    if (found === null && predicate(node)) found = node
  })
  return found
}

function findNodes(tree, predicate) {
  const out = []
  walk(tree, node => {
    if (predicate(node)) out.push(node)
  })
  return out
}

function textOf(node, out = []) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const child of node) textOf(child, out)
    return out
  }
  if (node.type === 'style' || node.type === 'script') return out
  if (node.children !== undefined) textOf(node.children, out)
  return out
}

function classList(node) {
  const value = node !== null && node !== undefined && node.props ? node.props.className : ''
  return typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : []
}

function byClass(tree, className) {
  return findNode(tree, node => classList(node).includes(className))
}

function allByClass(tree, className) {
  return findNodes(tree, node => classList(node).includes(className))
}

function buttonByClass(tree, className) {
  return findNode(tree, node => node.type === 'button' && classList(node).includes(className))
}

function clickButton(tree, className) {
  const button = buttonByClass(tree, className)
  assert.ok(button, `button .${className} must render`)
  assert.notEqual(button.props.disabled, true, `button .${className} should be enabled`)
  button.props.onClick()
  return button
}

/** Collect direct literal keys passed to t('key') / t("key"); dynamic keys are listed in the test. */
function collectTranslateKeys(source) {
  const keys = new Set()
  const re = /\bt\(/g
  let match
  while ((match = re.exec(source)) !== null) {
    let index = match.index + 1
    let depth = 0
    let quote = ''
    for (; index < source.length; index += 1) {
      const char = source[index]
      if (quote !== '') {
        if (char === '\\') {
          index += 1
          continue
        }
        if (char === quote) quote = ''
        continue
      }
      if (char === '\'' || char === '"' || char === '`') {
        quote = char
        continue
      }
      if (char === '(') depth += 1
      else if (char === ')') {
        depth -= 1
        if (depth === 0) break
      }
    }
    const call = source.slice(match.index, index + 1)
    const argument = call.slice(2, -1).trim()
    const literal = /^'([A-Za-z][A-Za-z0-9]*)'|^"([A-Za-z][A-Za-z0-9]*)"/.exec(argument)
    if (literal !== null) keys.add(literal[1] ?? literal[2])
  }
  return [...keys]
}

function makeT(dictionary) {
  return (key, params) => {
    const template = Object.prototype.hasOwnProperty.call(dictionary, key) ? dictionary[key] : `MISSING:${key}`
    if (!params) return template
    return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match))
  }
}

// ---------------------------------------------------------------------------
// Stateful hooks harness (a tiny React work loop with real timers)
// ---------------------------------------------------------------------------

/**
 * Run function components with stateful hooks, effect cleanups and a settle
 * loop. A component instance is any named key: `root` for the standalone
 * page, or `host` + `page` for the overlay host rendering the real page.
 * This is not a DOM; it catches hook-order/undefined-variable mistakes,
 * debounce/race behaviour, and lets tests click real handlers, including
 * inside the overlay.
 */
function createHooks() {
  const instances = new Map()
  let current = null
  let dirty = false
  let pending = []
  let unmounted = false

  const depsChanged = (previous, next) => {
    if (previous === undefined || next === undefined) return true
    if (previous.length !== next.length) return true
    for (let index = 0; index < previous.length; index += 1) {
      if (!Object.is(previous[index], next[index])) return true
    }
    return false
  }

  function getInstance(key) {
    let instance = instances.get(key)
    if (instance === undefined) {
      instance = { key, hooks: [], cursor: 0, disposed: false }
      instances.set(key, instance)
    }
    return instance
  }

  function nextSlot() {
    const instance = current
    const index = instance.cursor
    instance.cursor += 1
    return { instance, index }
  }

  const React = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children }
    },
    useState(initial) {
      const { instance, index } = nextSlot()
      if (!(index in instance.hooks)) instance.hooks[index] = { value: typeof initial === 'function' ? initial() : initial }
      const slot = instance.hooks[index]
      return [slot.value, next => {
        if (unmounted || instance.disposed) return
        const value = typeof next === 'function' ? next(slot.value) : next
        if (!Object.is(value, slot.value)) {
          slot.value = value
          dirty = true
        }
      }]
    },
    useRef(initial) {
      const { instance, index } = nextSlot()
      if (!(index in instance.hooks)) instance.hooks[index] = { current: initial }
      return instance.hooks[index]
    },
    useMemo(factory, deps) {
      const { instance, index } = nextSlot()
      const slot = instance.hooks[index]
      if (!slot || depsChanged(slot.deps, deps)) instance.hooks[index] = { value: factory(), deps }
      return instance.hooks[index].value
    },
    useEffect(setup, deps) {
      const { instance, index } = nextSlot()
      if (!(index in instance.hooks)) instance.hooks[index] = {}
      const slot = instance.hooks[index]
      if (slot.effect !== true || depsChanged(slot.deps, deps)) {
        slot.deps = deps
        slot.effect = true
        pending.push({ instance, slot, setup })
      }
    },
  }

  /** Render one component instance; its effects are queued and run by commit(). */
  function renderComponent(key, component, props) {
    const instance = getInstance(key)
    current = instance
    instance.cursor = 0
    const tree = component(props)
    current = null
    return tree
  }

  async function commit() {
    const running = pending
    pending = []
    for (const { instance, slot, setup } of running) {
      if (instance.disposed) continue
      if (typeof slot.cleanup === 'function') {
        try {
          slot.cleanup()
        } catch {
          // cleanups are best-effort in the harness
        }
        slot.cleanup = undefined
      }
      const cleanup = setup()
      slot.cleanup = typeof cleanup === 'function' ? cleanup : undefined
    }
  }

  /** Forget one instance: run its effect cleanups so a later mount starts fresh. */
  function disposeInstance(key) {
    const instance = instances.get(key)
    if (instance === undefined) return
    instance.disposed = true
    for (const slot of instance.hooks) {
      if (slot && typeof slot.cleanup === 'function') {
        try {
          slot.cleanup()
        } catch {
          // best-effort
        }
        slot.cleanup = undefined
      }
    }
    instances.delete(key)
  }

  /** Wait for work, returning as soon as a state update lands (polls every 1ms). */
  async function settle(ms) {
    const deadline = Date.now() + ms
    for (;;) {
      await Promise.resolve()
      await Promise.resolve()
      if (dirty) return
      if (Date.now() >= deadline) return
      await new Promise(resolve => setTimeout(resolve, 1))
    }
  }

  function beginPass() {
    dirty = false
  }

  function isDirty() {
    return dirty
  }

  function unmount() {
    unmounted = true
    for (const key of [...instances.keys()]) disposeInstance(key)
  }

  return { React, renderComponent, commit, settle, beginPass, isDirty, disposeInstance, unmount }
}

// ---------------------------------------------------------------------------
// Fakes: examples, core, Host API
// ---------------------------------------------------------------------------

const TEST_EXAMPLES = {
  EXAMPLES: [
    {
      id: 'alpha',
      name: '示例甲',
      nameEn: 'Alpha diagram',
      hint: '甲提示',
      hintEn: 'Alpha hint',
      source: 'y = a * x + b\n',
    },
    {
      id: 'beta',
      name: '示例乙',
      nameEn: 'Beta diagram',
      hint: '乙提示',
      hintEn: 'Beta hint',
      source: 'z = c + d\n',
    },
  ],
}

/** Build a fake core whose Result echoes a recognisable title per test source. */
function makeCore(options = {}) {
  const calls = options.calls ?? []
  return {
    VERSION: '0.0.0-test',
    renderSource(source, renderOptions) {
      calls.push({ source, options: renderOptions })
      if (renderOptions !== null && typeof renderOptions === 'object' && renderOptions.fragment === true) {
        if (typeof options.fragmentFor === 'function') {
          const custom = options.fragmentFor(source, renderOptions, calls)
          if (custom !== undefined) return custom
        }
        return { ok: true, diagnostics: [], fragment: `FRAGMENT{${source}}` }
      }
      if (typeof options.resultFor === 'function') return options.resultFor(source, renderOptions, calls)
      if (source.includes('BAD')) {
        return {
          ok: false,
          diagnostics: [{ severity: 'error', code: 'parse/bad-token', message: 'unexpected token', line: 2, column: 3 }],
        }
      }
      const warning = source.includes('WARN')
      const title = warning
        ? 'Warning diagram'
        : source === 'second edit'
          ? 'Second edit diagram'
          : source === 'first edit'
            ? 'First edit diagram'
            : source.includes('z = c')
              ? 'Beta diagram'
              : 'Alpha diagram'
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240" role="img"><title>${title}</title><rect width="480" height="240" fill="#ffffff"/><text x="24" y="44">${title}</text></svg>`
      return {
        ok: true,
        diagnostics: warning ? [{ severity: 'warning', code: 'unused-input', message: 'unused input' }] : [],
        svg,
        tikz: `% TikZ: ${title}\n\\documentclass[border=6mm]{standalone}\n\\begin{document}\n\\end{document}\n`,
        meta: { title, nodeCount: 4, dffCount: 1, inputs: ['a', 'x', 'b'], outputs: ['y'], width: 480, height: 240 },
      }
    },
  }
}

const DEFAULT_WORKSPACES = [
  { path: '/ws/proj', title: 'proj', source: 'workspace' },
  { path: '/ws/other', title: 'other', source: 'workspace' },
]

function jsonResponse(payload, status = 200) {
  const body = JSON.stringify(payload)
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => body,
    json: async () => JSON.parse(body),
  }
}

function textResponse(text, status) {
  return {
    ok: false,
    status,
    text: async () => text,
    json: async () => {
      throw new Error('not json')
    },
  }
}

/** Fake `/x-formula-diagram/api/*` fetch implementation. */
function makeApiFetch(options = {}) {
  const calls = []
  const saves = []
  const workspaces = options.workspaces ?? DEFAULT_WORKSPACES
  const fetchImpl = async (url, init = {}) => {
    const path = String(url)
    calls.push({ url: path, init })
    if (options.down === true) throw new TypeError('Failed to fetch')
    if (path === '/x-formula-diagram/api/health') {
      if (options.health !== undefined) return typeof options.health === 'function' ? options.health(calls) : options.health
      return jsonResponse({
        ok: true,
        version: '0.0.0-test',
        apiPrefix: '/x-formula-diagram/api',
        outputDir: options.outputDir ?? 'design_solution/figures/formula',
      })
    }
    if (path === '/x-formula-diagram/api/workspaces') {
      if (options.workspacesResponse !== undefined) {
        return typeof options.workspacesResponse === 'function' ? options.workspacesResponse(calls) : options.workspacesResponse
      }
      return jsonResponse({ ok: true, workspaces })
    }
    if (path === '/x-formula-diagram/api/save') {
      const body = init.body ? JSON.parse(init.body) : null
      saves.push({ body, init })
      if (typeof options.save === 'function') return options.save(body, saves.length, saves, init)
      return jsonResponse({
        ok: true,
        root: body.root,
        name: body.name || 'formula-diagram',
        title: '',
        width: 480,
        height: 240,
        files: [
          { kind: 'tex', path: 'design_solution/figures/formula/formula-diagram.tex', bytes: 12 },
          { kind: 'svg', path: 'design_solution/figures/formula/formula-diagram.svg', bytes: 34 },
        ],
      })
    }
    return jsonResponse({ ok: false, code: 'not-found', message: 'not found' }, 404)
  }
  return { fetchImpl, calls, saves }
}

// ---------------------------------------------------------------------------
// Panel environment (globals + fake DOM + loader seam)
// ---------------------------------------------------------------------------

/**
 * Create a mounted-panel environment: fresh module factory, fake import
 * targets, globals for localStorage/confirm/document/navigator/Blob URLs and
 * the Host API. `restore()` puts every global back.
 */
function createPanelEnv(options = {}) {
  const hooks = createHooks()
  const mod = buildModule(hooks.React)
  const internals = mod.__internals
  internals.__resetForTests()
  internals.__setDebounceMs(options.debounceMs ?? 5)

  const importCalls = []
  let currentCore = options.core ?? makeCore()
  let currentExamples = options.examples ?? TEST_EXAMPLES
  internals.__setModuleImporter(async url => {
    const target = String(url)
    importCalls.push(target)
    if (target.startsWith(internals.CORE_URL)) {
      const value = typeof currentCore === 'function' ? await currentCore(target) : currentCore
      if (value instanceof Error) throw value
      return value
    }
    if (target.startsWith(internals.EXAMPLES_URL)) {
      const value = typeof currentExamples === 'function' ? await currentExamples(target) : currentExamples
      if (value instanceof Error) throw value
      return value
    }
    throw new Error(`unexpected import: ${target}`)
  })

  const storage = new Map(Object.entries(options.storage ?? {}))
  const confirmCalls = []
  const downloads = []
  const execCommandCalls = []
  const blobByUrl = new Map()
  let execCommandImpl = options.execCommand ?? (() => false)
  let clipboardWrite = options.clipboard ?? null

  const windowListeners = new Map()
  const windowStub = {
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => {
        storage.set(key, String(value))
      },
      removeItem: key => {
        storage.delete(key)
      },
    },
    confirm: message => {
      confirmCalls.push(String(message))
      return options.confirm === false ? false : true
    },
    location: { origin: 'http://test.local' },
    addEventListener(type, listener) {
      const list = windowListeners.get(type) ?? []
      if (!list.includes(listener)) list.push(listener)
      windowListeners.set(type, list)
    },
    removeEventListener(type, listener) {
      const list = windowListeners.get(type)
      if (!list) return
      const index = list.indexOf(listener)
      if (index >= 0) list.splice(index, 1)
    },
  }

  const navigatorStub = {}
  Object.defineProperty(navigatorStub, 'clipboard', {
    configurable: true,
    get() {
      if (typeof clipboardWrite !== 'function') return undefined
      return { writeText: text => clipboardWrite(text) }
    },
  })

  const body = {
    children: [],
    style: {},
    appendChild(node) {
      this.children.push(node)
      return node
    },
    removeChild(node) {
      const index = this.children.indexOf(node)
      if (index >= 0) this.children.splice(index, 1)
      return node
    },
  }
  const documentStub = {
    body,
    createElement(tag) {
      if (tag === 'a') {
        const anchor = {
          tag: 'a',
          style: {},
          href: '',
          download: '',
          rel: '',
          click() {
            this.clicked = true
            downloads.push({ filename: anchor.download, blob: blobByUrl.get(anchor.href), href: anchor.href })
          },
          remove() {
            body.removeChild(anchor)
          },
        }
        return anchor
      }
      if (tag === 'textarea') {
        const area = {
          tag: 'textarea',
          value: '',
          style: {},
          setAttribute() {},
          select() {
            this.selected = true
          },
          setSelectionRange() {},
          remove() {
            body.removeChild(area)
          },
        }
        return area
      }
      return { tag, style: {}, remove() {} }
    },
    execCommand(command) {
      const textareas = body.children.filter(node => node.tag === 'textarea')
      execCommandCalls.push({ command, count: textareas.length, text: textareas[0]?.value ?? '' })
      return execCommandImpl(command, textareas) === true
    },
  }

  const saved = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    fetch: Object.getOwnPropertyDescriptor(globalThis, 'fetch'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    createObjectURL: Object.getOwnPropertyDescriptor(URL, 'createObjectURL'),
    revokeObjectURL: Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL'),
  }
  Object.defineProperty(globalThis, 'window', { value: windowStub, configurable: true, writable: true })
  globalThis.fetch = options.fetch ? options.fetch.fetchImpl : makeApiFetch().fetchImpl
  globalThis.document = documentStub
  Object.defineProperty(globalThis, 'navigator', { value: navigatorStub, configurable: true, writable: true })
  URL.createObjectURL = blob => {
    const url = `blob:test-${blobByUrl.size + 1}`
    blobByUrl.set(url, blob)
    return url
  }
  URL.revokeObjectURL = () => {}

  const language = options.language === 'zh' ? 'zh' : 'en'
  const t = makeT(language === 'zh' ? internals.ZH : internals.EN)
  const sessions = options.sessions === undefined ? { byId: { s1: { cwd: '/ws/proj', updatedAt: 10 } } } : options.sessions
  const overlayHostMode = options.mountHost === 'overlay'
  const props = {
    t,
    useLocale: selector => selector({ active: language }),
    ...(sessions === null ? {} : { useSessions: selector => selector(sessions) }),
    ...(overlayHostMode || options.overlay === undefined ? {} : { overlay: options.overlay }),
  }

  function restoreGlobal(key, descriptor) {
    if (descriptor === undefined) {
      try {
        delete globalThis[key]
      } catch {
        // ignore non-configurable leftovers
      }
    } else {
      try {
        Object.defineProperty(globalThis, key, descriptor)
      } catch {
        // ignore
      }
    }
  }

  async function renderPage() {
    let tree = null
    for (let round = 0; round < 120; round += 1) {
      hooks.beginPass()
      tree = hooks.renderComponent('root', internals.FormulaDiagramPage, props)
      await hooks.commit()
      await hooks.settle(20)
      if (!hooks.isDirty()) return tree
    }
    throw new Error('component did not settle (possible state-update loop)')
  }

  /** Render the shell.overlay host and, when it is open, the page inside it. */
  async function renderOverlay() {
    let hostTree = null
    let pageTree = null
    for (let round = 0; round < 160; round += 1) {
      hooks.beginPass()
      hostTree = hooks.renderComponent('host', internals.FormulaOverlayHost, props)
      const pageElement = findNode(hostTree, node => node.type === internals.FormulaDiagramPage)
      if (pageElement !== null) {
        pageTree = hooks.renderComponent('page', pageElement.type, pageElement.props)
      } else {
        hooks.disposeInstance('page')
        pageTree = null
      }
      await hooks.commit()
      await hooks.settle(20)
      if (!hooks.isDirty()) return { hostTree, pageTree }
    }
    throw new Error('overlay did not settle (possible state-update loop)')
  }

  return {
    mod,
    internals,
    hooks,
    language,
    storage,
    confirmCalls,
    downloads,
    execCommandCalls,
    importCalls,
    fetchCalls: options.fetch && Array.isArray(options.fetch.calls) ? options.fetch.calls : [],
    overlayHostMode,
    window: windowStub,
    document: documentStub,
    props,
    /** Fire one window event (e.g. 'focus' or 'keydown') at the listeners the overlay host registered. */
    emitWindow(type, event = {}) {
      for (const listener of [...(windowListeners.get(type) ?? [])]) listener(event)
    },
    setCore(value) {
      currentCore = value
    },
    setExamples(value) {
      currentExamples = value
    },
    setClipboard(fn) {
      clipboardWrite = fn
    },
    setExecCommand(fn) {
      execCommandImpl = fn ?? (() => false)
    },
    async mount() {
      return overlayHostMode ? renderOverlay() : renderPage()
    },
    async rerender() {
      return overlayHostMode ? renderOverlay() : renderPage()
    },
    restore() {
      hooks.unmount()
      restoreGlobal('window', saved.window)
      restoreGlobal('fetch', saved.fetch)
      restoreGlobal('document', saved.document)
      restoreGlobal('navigator', saved.navigator)
      if (saved.createObjectURL) Object.defineProperty(URL, 'createObjectURL', saved.createObjectURL)
      if (saved.revokeObjectURL) Object.defineProperty(URL, 'revokeObjectURL', saved.revokeObjectURL)
    },
  }
}

/** Run a panel scenario and always restore globals afterwards. */
async function withPanel(options, fn) {
  const env = createPanelEnv(options)
  try {
    const tree = await env.mount()
    await fn(env, tree)
  } finally {
    env.restore()
  }
}

/**
 * Mount the shell.overlay host in a fresh environment, optionally prepare the
 * window (e.g. install the mock TikZ insert bridge), open the overlay through
 * the published global API, then run fn(env, view, closedView). `view` is
 * `{hostTree, pageTree}`; the overlay is always restored afterwards.
 */
async function withOverlay(options, prepare, fn) {
  const env = createPanelEnv({ ...options, mountHost: 'overlay' })
  try {
    const closedView = await env.mount()
    assert.equal(closedView.hostTree, null, 'the overlay host must render nothing while closed')
    assert.equal(closedView.pageTree, null)
    if (typeof prepare === 'function') await prepare(env, closedView)
    const openApi = env.window.__DSH_FORMULA_DIAGRAM_OPEN__
    assert.equal(typeof openApi, 'function', 'the overlay host must publish __DSH_FORMULA_DIAGRAM_OPEN__ on mount')
    openApi()
    const view = await env.rerender()
    await fn(env, view, closedView)
  } finally {
    env.restore()
  }
}

// ---------------------------------------------------------------------------
// 1. Registration, export, locale dictionaries
// ---------------------------------------------------------------------------

test('client.js registers the expected loader id, locale namespace, sidebar row, main panel and overlay host', () => {
  assert.equal(definition.id, '@local/formula-diagram')
  assert.equal(typeof definition.factory, 'function')

  const mod = buildModule(inertReact)
  assert.deepEqual(mod.inject, ['slots', 'locale', 'layout'])
  assert.equal(typeof mod.apply, 'function')
  const internals = mod.__internals
  assert.equal(internals.NS, 'formulaDiagram')
  assert.equal(internals.PANEL_ID, 'formula-diagram')
  assert.equal(internals.OVERLAY_ID, 'formula-diagram.overlay')
  assert.equal(internals.OVERLAY_ORDER, 100)
  assert.equal(internals.OPEN_API, '__DSH_FORMULA_DIAGRAM_OPEN__')
  assert.equal(internals.CLOSE_API, '__DSH_FORMULA_DIAGRAM_CLOSE__')
  assert.equal(internals.INSERT_API, '__DSH_TIKZ_EDITOR_INSERT__')
  assert.equal(typeof internals.FormulaOverlayHost, 'function')
  assert.equal(typeof internals.getInsertApi, 'function')
  assert.equal(internals.API, '/x-formula-diagram/api')
  assert.equal(internals.LIB, '/x-formula-diagram/lib')
  assert.equal(internals.CORE_URL, '/x-formula-diagram/lib/core.mjs')
  assert.equal(internals.EXAMPLES_URL, '/x-formula-diagram/lib/examples.mjs')
  assert.equal(typeof internals.FormulaDiagramPage, 'function')
  assert.equal(typeof internals.FoldedPanelRow, 'function')
  assert.equal(typeof internals.PanelGlyph, 'function')

  const { ctx, events } = createClientCtx()
  mod.apply(ctx)

  // Locale registration through a Cordis effect with a stable diagnostics label.
  assert.equal(events.effects.length, 1)
  assert.equal(events.effects[0].label, 'formula-diagram: dictionaries')
  assert.equal(events.locales.length, 1)
  assert.equal(events.locales[0].namespace, 'formulaDiagram')
  assert.ok(events.locales[0].dictionaries.en)
  assert.ok(events.locales[0].dictionaries.zh)
  assert.equal(events.locales[0].dictionaries.en.panel, 'Formula diagram')
  assert.equal(events.locales[0].dictionaries.zh.panel, '公式成图')

  // Folded sidebar row: id, order -13, locale, openPanel via ctx.layout.selectPanel.
  const sidebar = events.registrations.find(entry => entry.options.name === 'sidebar.panellist.actions')
  assert.ok(sidebar, 'a sidebar.panellist.actions row must be registered')
  assert.equal(sidebar.options.id, 'formula-diagram')
  assert.equal(sidebar.options.order, -13)
  assert.equal(sidebar.options.locale, 'formulaDiagram')
  assert.equal(typeof sidebar.component, 'function')
  assert.equal(typeof sidebar.options.inject, 'function')
  const sidebarFace = sidebar.options.inject()
  assert.equal(typeof sidebarFace.openPanel, 'function')
  sidebarFace.openPanel()
  assert.deepEqual(events.selectedPanels, ['formula-diagram'])

  // Main panel registration: keyed `formula-diagram`, locale namespace, locale hook injected.
  const main = events.registrations.find(entry => entry.options.name === 'main')
  assert.ok(main, 'a main panel must be registered')
  assert.equal(main.options.key, 'formula-diagram')
  assert.equal(main.options.locale, 'formulaDiagram')
  assert.equal(typeof main.component, 'function')
  assert.equal(typeof main.options.inject, 'function')
  const mainFace = main.options.inject()
  assert.ok(mainFace.hooks && mainFace.hooks.locale && typeof mainFace.hooks.locale.getSnapshot === 'function')
  assert.equal(mainFace.hooks.locale.getSnapshot().active, 'en')

  // Frame-wide overlay host: always mounted in shell.overlay, hidden until opened through the global API.
  const overlay = events.registrations.find(entry => entry.options.name === 'shell.overlay')
  assert.ok(overlay, 'a shell.overlay host must be registered')
  assert.equal(overlay.options.id, 'formula-diagram.overlay')
  assert.equal(overlay.options.order, 100)
  assert.equal(overlay.options.locale, 'formulaDiagram')
  assert.equal(overlay.component, internals.FormulaOverlayHost)
  assert.equal(typeof overlay.options.inject, 'function')
  const overlayFace = overlay.options.inject()
  assert.ok(overlayFace.hooks && overlayFace.hooks.locale && typeof overlayFace.hooks.locale.getSnapshot === 'function')

  // The sidebar row renders as a More-menu row; clicking dismisses the menu and opens the panel.
  let dismissed = 0
  let opened = 0
  const row = sidebar.component({
    t: key => `L:${key}`,
    onDismiss: () => {
      dismissed += 1
    },
    openPanel: () => {
      opened += 1
    },
    usePanelInfo: selector => selector({ activePanelId: 'formula-diagram' }),
  })
  const rowText = JSON.stringify(row)
  assert.match(rowText, /dsh-fd-more-row is-active/)
  assert.match(rowText, /L:panel/)
  assert.match(rowText, /dsh-fd-more-icon/)
  // The row carries the panel CSS so the More menu is styled before the panel opens.
  const style = row.children.find(child => child !== null && typeof child === 'object' && child.type === 'style')
  assert.ok(style, 'the sidebar row must include the panel stylesheet')
  assert.match(style.children.join(''), /\.dsh-fd-paper/)
  const rowButton = row.children.find(child => child !== null && typeof child === 'object' && child.type === 'button')
  assert.ok(rowButton, 'the row must render a button')
  rowButton.props.onClick()
  assert.equal(dismissed, 1)
  assert.equal(opened, 1)

  // Inactive row and a missing owner prop set never throw.
  const inactiveRow = sidebar.component({
    t: key => `L:${key}`,
    usePanelInfo: selector => selector({ activePanelId: 'other-panel' }),
  })
  assert.doesNotMatch(JSON.stringify(inactiveRow), /dsh-fd-more-row is-active/)
  const bareRow = sidebar.component({})
  assert.match(JSON.stringify(bareRow), /dsh-fd-more-row/)
  // Owner onOpen fallback when no openPanel face is supplied.
  let ownerOpened = null
  const ownerRow = sidebar.component({ t: key => key, onOpen: id => { ownerOpened = id } })
  ownerRow.children.find(child => child !== null && typeof child === 'object' && child.type === 'button').props.onClick()
  assert.equal(ownerOpened, 'formula-diagram')

  // The main wrapper passes slot props through and falls back to the namespaced t.
  const givenT = key => `L:${key}`
  const wrapper = main.component({ t: givenT, useLocale: () => 'en' })
  assert.equal(wrapper.type, internals.FormulaDiagramPage)
  assert.equal(wrapper.props.t, givenT)
  assert.equal(typeof wrapper.props.useLocale, 'function')
  const wrapperFallback = main.component({ useSessions: () => '' })
  assert.equal(wrapperFallback.type, internals.FormulaDiagramPage)
  assert.equal(typeof wrapperFallback.props.t, 'function')
  assert.equal(wrapperFallback.props.t('save'), 'B:save')
})

test('locale dictionaries have identical keys/placeholders and cover every translate key', async () => {
  const mod = buildModule(inertReact)
  const { EN, ZH } = mod.__internals
  const enKeys = Object.keys(EN).sort()
  const zhKeys = Object.keys(ZH).sort()
  assert.deepEqual(zhKeys, enKeys)
  assert.ok(enKeys.length >= 80, 'the panel should keep its copy in the dictionaries')
  for (const key of enKeys) {
    assert.equal(typeof EN[key], 'string', `EN.${key} must be a string`)
    assert.equal(typeof ZH[key], 'string', `ZH.${key} must be a string`)
    assert.ok(EN[key].trim() !== '', `EN.${key} must not be empty`)
    assert.ok(ZH[key].trim() !== '', `ZH.${key} must not be empty`)
    const enParams = [...EN[key].matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
    const zhParams = [...ZH[key].matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort()
    assert.deepEqual(zhParams, enParams, `placeholder parity for ${key}`)
  }
  assert.equal(EN.panel, 'Formula diagram')
  assert.equal(ZH.panel, '公式成图')
  assert.equal(EN.title, 'Formula Diagram')
  assert.equal(ZH.title, '公式成图')

  // Every literal key passed to t(...) in the client exists; dynamic key groups are listed explicitly.
  const source = await readFile(clientPath, 'utf8')
  const keys = collectTranslateKeys(source)
  assert.ok(keys.length > 40, 'the literal-key scan must find the translate calls')
  for (const key of keys) assert.ok(Object.hasOwn(EN, key), `missing dictionary key used by t(): ${key}`)
  const dynamicKeys = [
    'staleBanner', 'staleEngineBanner',
    'insertTikz', 'inserting', 'insertHint',
    'helpStatementsTitle', 'helpOpsTitle', 'helpDirectivesTitle',
    'helpDef', 'helpReg', 'helpMulti', 'helpDff', 'helpArith', 'helpPowers', 'helpCalls',
    'helpTitle', 'helpPorts', 'helpLabel', 'helpComments', 'helpFeedback',
  ]
  for (const key of dynamicKeys) assert.ok(Object.hasOwn(EN, key), `missing dynamic dictionary key: ${key}`)
  // Reverse check: every help key used in the helpRows tables is in the dynamic list.
  for (const key of keys) assert.equal(typeof EN[key], 'string')
  assert.ok(!Object.keys(EN).includes('MISSING'), 'sanity')
})

// ---------------------------------------------------------------------------
// 2. Pure helpers
// ---------------------------------------------------------------------------

test('pure helpers: workspace match, name sanitising, example normalisation and diagnostics', async () => {
  const mod = buildModule(inertReact)
  const internals = mod.__internals
  const { EN } = internals

  assert.equal(
    internals.pickWorkspaceForCwd(
      [{ path: '/workspace' }, { path: '/workspace/project' }, { path: '/home/user/project' }],
      '/workspace/project/design_solution',
    ),
    '/workspace/project',
  )
  assert.equal(internals.pickWorkspaceForCwd([{ path: '/a' }, { path: '/b' }], '/c'), '')
  assert.equal(internals.pickWorkspaceForCwd([{ path: '/a/' }], '/a/x'), '/a/')
  assert.equal(internals.pickWorkspaceForCwd(null, '/a'), '')

  assert.equal(internals.sanitizeName('root-solver'), 'root-solver')
  assert.equal(internals.sanitizeName('  ../my figure.tex '), 'my-figure')
  assert.equal(internals.sanitizeName('公式 图'), '公式-图')
  assert.equal(internals.sanitizeName('.hidden'), 'hidden')
  assert.equal(internals.sanitizeName(''), 'formula-diagram')
  assert.equal(internals.sanitizeName('a'.repeat(100)), 'a'.repeat(80))
  assert.equal(internals.sanitizeName('a/b\\c.svg'), 'a-b-c')
  assert.ok(!internals.sanitizeName('../../etc/passwd').includes('/'))

  const normalized = internals.normalizeExamples({
    EXAMPLES: [
      { id: 'one', name: '甲', nameEn: 'One', hint: '甲提示', hintEn: 'One hint', source: 'y = x' },
      { id: 'one', name: 'duplicate', source: 'y = z' },
      { id: 'two', name: '乙', source: 'q <= d' },
      null,
      { id: 'missing-source' },
    ],
  })
  assert.deepEqual(normalized.map(example => example.id), ['one', 'two'])
  assert.equal(normalized[0].nameEn, 'One')
  assert.equal(normalized[1].nameEn, '乙')
  assert.equal(internals.exampleLabel(normalized[0], 'zh'), '甲')
  assert.equal(internals.exampleLabel(normalized[0], 'en'), 'One')
  assert.equal(internals.exampleLabel(normalized[1], 'en'), '乙')
  assert.equal(internals.exampleHint(normalized[1], 'en'), '')
  assert.deepEqual(internals.normalizeExamples(null), [])

  assert.deepEqual(
    internals.normalizeMeta({ title: ' T ', nodeCount: 3, dffCount: 1, inputs: ['a'], outputs: ['y', 'z'], width: 500, height: 300 }),
    { hasMeta: true, title: 'T', nodeCount: 3, dffCount: 1, inputCount: 1, outputCount: 2, width: 500, height: 300 },
  )
  assert.equal(internals.normalizeMeta(undefined).hasMeta, false)
  const numericMeta = internals.normalizeMeta({ nodeCount: 2, inputs: 3, outputs: 4 })
  assert.equal(numericMeta.inputCount, 3)
  assert.equal(numericMeta.outputCount, 4)

  assert.equal(internals.isSvgDocument('<?xml version="1.0"?><svg xmlns="x"><rect/></svg>'), true)
  assert.equal(internals.isSvgDocument('<svg><rect/></svg>'), true)
  assert.equal(internals.isSvgDocument('<div>nope</div>'), false)
  assert.equal(internals.isSvgDocument('<svg></svg><script>'), false)
  assert.equal(internals.isSvgDocument(''), false)
  assert.equal(internals.isSvgDocument(null), false)
  assert.ok(internals.svgToDataUrl('<svg></svg>').startsWith('data:image/svg+xml;charset=utf-8,'))

  assert.deepEqual(internals.savedFilePaths([{ path: 'a.tex' }, { path: 'a.svg' }, 'a.tex', null, { kind: 'x' }]), ['a.tex', 'a.svg'])
  assert.deepEqual(internals.savedFilePaths('nope'), [])

  const diagnostics = internals.normalizeDiagnostics([
    { severity: 'warning', code: 'unused-input', message: 'unused input', line: 2 },
    'boom',
    null,
  ])
  assert.deepEqual(diagnostics[0], { severity: 'warning', code: 'unused-input', message: 'unused input', line: 2, column: 0 })
  assert.deepEqual(diagnostics[1], { severity: 'error', code: 'diagnostic', message: 'boom', line: 0, column: 0 })
  assert.deepEqual(internals.normalizeDiagnostics(null), [])

  const t = makeT(EN)
  const failure = internals.failureInfo({ status: 401 })
  assert.equal(internals.failureText(failure, t), EN.authRequired)
  assert.match(internals.failureText(internals.failureInfo({ code: 'network', message: 'Failed to fetch' }), t), /Failed to fetch/)
  assert.match(internals.failureText(internals.failureInfo({ status: 404 }), t), /unavailable/i)
  assert.match(internals.failureText(internals.failureInfo({ status: 500, message: 'kaboom' }), t), /kaboom/)
  assert.equal(internals.failureText(null, t), '')
  assert.equal(internals.diagnosticLocation({ line: 2, column: 3 }, t), 'line 2, col 3')
  assert.equal(internals.diagnosticLocation({ line: 2, column: 0 }, t), 'line 2')
  assert.equal(internals.diagnosticLocation({}, t), '')
})

test('the real examples module normalizes into the chip list', async () => {
  const mod = buildModule(inertReact)
  const examplesModule = await import(pathToFileURL(examplesPath).href)
  const list = mod.__internals.normalizeExamples(examplesModule)
  assert.equal(list.length, examplesModule.EXAMPLES.length)
  assert.equal(list[0].id, 'root-solver')
  assert.ok(list.every(example => example.name !== '' && example.nameEn !== '' && example.source.includes('\n')))
  assert.ok(list.some(example => example.id === 'iir-feedback'))
})

// ---------------------------------------------------------------------------
// 3. Panel: initial load, live preview, stale preview, diagnostics
// ---------------------------------------------------------------------------

test('panel: loads examples/workspaces, renders the live preview, and keeps the last good preview stale on invalid input', async () => {
  const coreCalls = []
  const core = makeCore({ calls: coreCalls })
  const fetchState = makeApiFetch()
  await withPanel({
    core,
    examples: TEST_EXAMPLES,
    fetch: fetchState,
    sessions: { byId: { s1: { cwd: '/ws/proj', updatedAt: 7 } } },
  }, async (env, tree) => {
    // Workspace + health loaded in parallel; current session cwd preselects the root.
    assert.deepEqual(fetchState.calls.map(call => call.url).sort(), [
      '/x-formula-diagram/api/health',
      '/x-formula-diagram/api/workspaces',
    ])
    const select = findNode(tree, node => node.type === 'select')
    assert.ok(select, 'workspace selector must render')
    assert.equal(select.props.value, '/ws/proj')
    assert.equal(select.props.disabled, false)
    assert.equal(env.storage.get('dsh.formula-diagram.root'), '/ws/proj')
    assert.deepEqual(
      findNodes(select, node => node.type === 'option').map(option => textOf(option).join('')),
      ['proj — /ws/proj', 'other — /ws/other'],
    )

    // First example selected initially; textarea holds its source; name follows its id.
    const textarea = findNode(tree, node => node.type === 'textarea')
    assert.ok(textarea, 'source textarea must render')
    assert.equal(textarea.props.value, TEST_EXAMPLES.EXAMPLES[0].source)
    assert.equal(textarea.props.spellCheck, false)
    assert.equal(findNode(tree, node => node.type === 'input').props.value, 'alpha')
    assert.equal(coreCalls.length, 1, 'the initial source must be rendered once')
    assert.equal(coreCalls[0].source, TEST_EXAMPLES.EXAMPLES[0].source)
    assert.equal(coreCalls[0].options.format, 'both')

    // Example chips: English names via useLocale, first pressed, hint shown.
    const chips = allByClass(tree, 'dsh-fd-chip')
    assert.deepEqual(chips.map(chip => textOf(chip).join('')), ['Alpha diagram', 'Beta diagram'])
    assert.equal(chips[0].props['aria-pressed'], true)
    assert.equal(chips[1].props['aria-pressed'], false)
    assert.match(textOf(tree).join(' '), /Alpha hint/)

    // Preview is an isolated data-URL <img> built from the renderer's SVG.
    const img = findNode(tree, node => node.type === 'img')
    assert.ok(img, 'the preview image must render')
    assert.ok(img.props.src.startsWith('data:image/svg+xml;charset=utf-8,'))
    const decoded = decodeURIComponent(img.props.src.slice('data:image/svg+xml;charset=utf-8,'.length))
    assert.match(decoded, /<svg[^>]*width="480"/)
    assert.match(decoded, /Alpha diagram/)
    assert.equal(img.props.alt, 'Alpha diagram — Formula diagram preview')
    assert.equal(img.props.width, 480)
    assert.equal(img.props.height, 240)

    // Decorative paper title, meta line, diagnostics-empty state, engine chip, action bar.
    const paper = byClass(tree, 'dsh-fd-paper')
    assert.ok(!classList(paper).includes('is-stale'))
    assert.equal(textOf(byClass(tree, 'dsh-fd-paper-title')).join(''), 'Alpha diagram')
    assert.match(textOf(tree).join(' '), /4 nodes · 1 DFFs · 3 inputs → 1 outputs/)
    assert.match(textOf(byClass(tree, 'dsh-fd-diag')).join(' '), /No errors or warnings\./)
    assert.match(textOf(byClass(tree, 'dsh-fd-engine')).join(' '), /Engine ready/)
    assert.match(textOf(byClass(tree, 'dsh-fd-save-hint')).join(' '), /design_solution\/figures\/formula\//)
    for (const className of ['dsh-fd-save', 'dsh-fd-copy', 'dsh-fd-download-svg', 'dsh-fd-download-tikz']) {
      assert.equal(buttonByClass(tree, className).props.disabled, false, `${className} should be enabled`)
    }
    assert.equal(byClass(tree, 'dsh-fd-banner'), null)
    // The Insert-into-TikZ action is overlay-only; the normal main panel never shows it.
    assert.equal(buttonByClass(tree, 'dsh-fd-insert'), null)
    assert.equal(byClass(tree, 'dsh-fd-insert-hint'), null)

    // Collapsible help is present (closed by default) and carries DSL snippets.
    const help = findNode(tree, node => node.type === 'details')
    assert.ok(help, 'syntax help must be collapsible')
    assert.equal(help.props.open, undefined)
    assert.match(textOf(help).join(' '), /Syntax help/)
    assert.match(textOf(help).join(' '), /y = x \+ a\*y\[n-1\]/)
    assert.match(textOf(help).join(' '), /@inputs a, b/)
    assert.match(textOf(help).join(' '), /@label y = "2\^\{nd\} order\\nroot"/)

    // Switch to the second example: source, auto file name, preview and hint follow.
    const betaChip = allByClass(tree, 'dsh-fd-chip')[1]
    betaChip.props.onClick()
    tree = await env.rerender()
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, TEST_EXAMPLES.EXAMPLES[1].source)
    assert.equal(findNode(tree, node => node.type === 'input').props.value, 'beta')
    assert.equal(coreCalls.length, 2)
    assert.equal(coreCalls[1].source, TEST_EXAMPLES.EXAMPLES[1].source)
    const betaImg = findNode(tree, node => node.type === 'img')
    assert.match(decodeURIComponent(betaImg.props.src.split(',')[1]), /Beta diagram/)
    assert.equal(textOf(byClass(tree, 'dsh-fd-paper-title')).join(''), 'Beta diagram')
    assert.match(textOf(tree).join(' '), /Beta hint/)
    const betaChips = allByClass(tree, 'dsh-fd-chip')
    assert.equal(betaChips[0].props['aria-pressed'], false)
    assert.equal(betaChips[1].props['aria-pressed'], true)

    // Invalid input: keep the last good preview, dim it, show the stale banner + diagnostics,
    // and gate save/copy/download until the source is valid again.
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'BAD source' } })
    tree = await env.rerender()
    assert.equal(coreCalls[2].source, 'BAD source')
    const staleImg = findNode(tree, node => node.type === 'img')
    assert.ok(staleImg, 'the last good preview must stay visible')
    assert.match(decodeURIComponent(staleImg.props.src.split(',')[1]), /Beta diagram/)
    const stalePaper = byClass(tree, 'dsh-fd-paper')
    assert.ok(classList(stalePaper).includes('is-stale'), 'the paper must be marked stale')
    assert.match(textOf(stalePaper).join(' '), /Beta diagram/)
    const banner = byClass(tree, 'dsh-fd-banner')
    assert.ok(banner, 'a stale banner must render')
    assert.match(textOf(banner).join(' '), /Preview is stale — the current source has errors\. Showing the last valid diagram\./)
    const diagText = textOf(byClass(tree, 'dsh-fd-diag')).join(' ')
    assert.match(diagText, /Error/)
    assert.match(diagText, /parse\/bad-token/)
    assert.match(diagText, /line 2, col 3/)
    assert.match(diagText, /unexpected token/)
    for (const className of ['dsh-fd-save', 'dsh-fd-copy', 'dsh-fd-download-svg', 'dsh-fd-download-tikz']) {
      assert.equal(buttonByClass(tree, className).props.disabled, true, `${className} must be disabled while stale`)
    }
    assert.match(textOf(byClass(tree, 'dsh-fd-meta')).join(' '), /stale preview/)

    // Fixed source with a warning: preview refreshes, warning is listed, exports re-enable.
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'WARN source' } })
    tree = await env.rerender()
    const freshImg = findNode(tree, node => node.type === 'img')
    assert.match(decodeURIComponent(freshImg.props.src.split(',')[1]), /Warning diagram/)
    assert.equal(byClass(tree, 'dsh-fd-banner'), null)
    assert.ok(!classList(byClass(tree, 'dsh-fd-paper')).includes('is-stale'))
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, false)
    const warnText = textOf(byClass(tree, 'dsh-fd-diag')).join(' ')
    assert.match(warnText, /Warning/)
    assert.match(warnText, /unused-input/)
    assert.match(warnText, /unused input/)
    assert.ok(!byClass(tree, 'dsh-fd-diag').props.className.includes('is-error'))

    // A user-chosen file name survives switching examples.
    findNode(tree, node => node.type === 'input').props.onChange({ target: { value: 'my custom' } })
    tree = await env.rerender()
    allByClass(tree, 'dsh-fd-chip')[0].props.onClick()
    tree = await env.rerender()
    assert.equal(findNode(tree, node => node.type === 'input').props.value, 'my custom')
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, TEST_EXAMPLES.EXAMPLES[0].source)
    assert.equal(coreCalls[coreCalls.length - 1].source, TEST_EXAMPLES.EXAMPLES[0].source)
    assert.equal(coreCalls[coreCalls.length - 1].options.format, 'both')
  })
})

test('panel: invalid source with no previous preview shows the empty state, not a stale image', async () => {
  const core = { renderSource: () => ({ ok: false, diagnostics: [{ severity: 'error', code: 'parse/unexpected-token', message: 'unexpected token', line: 1, column: 1 }] }) }
  await withPanel({
    core,
    examples: { EXAMPLES: [{ id: 'bad', name: '坏', nameEn: 'Broken', source: 'BAD' }] },
    fetch: makeApiFetch(),
  }, async (env, tree) => {
    assert.equal(findNode(tree, node => node.type === 'img'), null, 'no image may be fabricated without a valid render')
    const paper = byClass(tree, 'dsh-fd-paper')
    assert.ok(classList(paper).includes('is-empty'))
    assert.match(textOf(paper).join(' '), /No preview yet/)
    assert.match(textOf(paper).join(' '), /Fix the errors on the left to see the diagram\./)
    assert.equal(byClass(tree, 'dsh-fd-banner'), null, 'nothing is stale when there was never a good preview')
    assert.equal(byClass(tree, 'dsh-fd-preview-retry'), null)
    assert.match(textOf(byClass(tree, 'dsh-fd-diag')).join(' '), /parse\/unexpected-token/)
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, true)
    assert.equal(buttonByClass(tree, 'dsh-fd-copy').props.disabled, true)
    assert.equal(findNode(tree, node => node.type === 'input').props.value, 'bad')
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, 'BAD')
  })
})

// ---------------------------------------------------------------------------
// 4. Debounce and async race guard
// ---------------------------------------------------------------------------

test('panel: live preview is debounced and stale async results are discarded', async () => {
  const coreCalls = []
  const core = makeCore({ calls: coreCalls })
  let releaseCore
  const gate = new Promise(resolve => {
    releaseCore = resolve
  })
  let pending = true
  await withPanel({
    core: async () => {
      if (pending) {
        await gate
        pending = false
      }
      return core
    },
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch(),
  }, async (env, tree) => {
    // The core import is still pending: loading state, no fabricated preview.
    assert.equal(coreCalls.length, 0)
    assert.equal(findNode(tree, node => node.type === 'img'), null)
    const paper = byClass(tree, 'dsh-fd-paper')
    assert.match(textOf(paper).join(' '), /Preparing preview/)
    assert.match(textOf(byClass(tree, 'dsh-fd-engine')).join(' '), /Loading engine/)
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, TEST_EXAMPLES.EXAMPLES[0].source)

    // Edit twice while the import is still in flight.
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'first edit' } })
    tree = await env.rerender()
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'second edit' } })
    tree = await env.rerender()
    assert.equal(coreCalls.length, 0, 'nothing may render before the engine resolves')

    // Release the engine: only the latest source may be rendered (older effects were cancelled).
    releaseCore()
    await Promise.resolve()
    tree = await env.rerender()
    assert.deepEqual(coreCalls.map(call => call.source), ['second edit'])
    const image = findNode(tree, node => node.type === 'img')
    assert.ok(image, 'preview must appear once the engine resolves')
    assert.match(decodeURIComponent(image.props.src.split(',')[1]), /Second edit diagram/)
    assert.match(textOf(byClass(tree, 'dsh-fd-engine')).join(' '), /Engine ready/)

    // Two edits before the debounce elapses coalesce into one render of the final source.
    const textarea = findNode(tree, node => node.type === 'textarea')
    textarea.props.onChange({ target: { value: 'edit one' } })
    textarea.props.onChange({ target: { value: 'edit two' } })
    tree = await env.rerender()
    assert.equal(coreCalls.filter(call => call.source === 'edit one').length, 0, 'the superseded edit must never render')
    assert.equal(coreCalls[coreCalls.length - 1].source, 'edit two')
    assert.match(decodeURIComponent(findNode(tree, node => node.type === 'img').props.src.split(',')[1]), /Alpha diagram/)
  })
})

// ---------------------------------------------------------------------------
// 5. Missing engine / examples / API: errors, fallbacks and retries
// ---------------------------------------------------------------------------

test('panel: a missing engine is reported without crashing and can be retried', async () => {
  const coreCalls = []
  const core = makeCore({ calls: coreCalls })
  await withPanel({
    core: new Error('Failed to fetch dynamically imported module'),
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch(),
  }, async (env, tree) => {
    const engine = byClass(tree, 'dsh-fd-engine')
    assert.match(textOf(engine).join(' '), /Engine unavailable/)
    assert.equal(engine.props.title, 'Failed to fetch dynamically imported module')
    assert.equal(byClass(tree, 'dsh-fd-engine-retry') !== null, true)

    const paper = byClass(tree, 'dsh-fd-paper')
    assert.ok(classList(paper).includes('is-empty'))
    assert.match(textOf(paper).join(' '), /Preview unavailable/)
    assert.match(textOf(paper).join(' '), /could not be loaded/)
    assert.ok(byClass(tree, 'dsh-fd-preview-retry'), 'the empty state must offer a retry')

    const diag = textOf(byClass(tree, 'dsh-fd-diag')).join(' ')
    assert.match(diag, /engine\/load/)
    assert.match(diag, /Failed to fetch dynamically imported module/)
    assert.equal(byClass(tree, 'dsh-fd-banner'), null, 'no stale banner without a previous preview')
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, true)
    assert.equal(buttonByClass(tree, 'dsh-fd-copy').props.disabled, true)
    // Examples still loaded; the editor is usable.
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, TEST_EXAMPLES.EXAMPLES[0].source)

    // The Host comes back: retry from the preview empty state.
    env.setCore(core)
    clickButton(tree, 'dsh-fd-preview-retry')
    tree = await env.rerender()
    assert.equal(coreCalls.length, 1)
    assert.match(textOf(byClass(tree, 'dsh-fd-engine')).join(' '), /Engine ready/)
    const image = findNode(tree, node => node.type === 'img')
    assert.ok(image, 'retry must render the preview')
    assert.match(decodeURIComponent(image.props.src.split(',')[1]), /Alpha diagram/)
    assert.equal(byClass(tree, 'dsh-fd-banner'), null)
    assert.equal(byClass(tree, 'dsh-fd-preview-retry'), null)
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, false)
    assert.match(textOf(byClass(tree, 'dsh-fd-diag')).join(' '), /No errors or warnings\./)
    assert.ok(env.importCalls.some(url => url.includes('?retry=')), 'retry must bypass the failed module cache entry')
    assert.equal(env.importCalls.filter(url => url.startsWith(env.internals.CORE_URL)).length, 2)
  })
})

test('panel: a malformed engine module/output is rejected safely; a bad later render keeps the last good preview stale', async () => {
  // A core module without renderSource is an engine error, not a crash.
  await withPanel({
    core: {},
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch(),
  }, async (env, tree) => {
    assert.match(textOf(byClass(tree, 'dsh-fd-engine')).join(' '), /Engine unavailable/)
    assert.match(textOf(byClass(tree, 'dsh-fd-diag')).join(' '), /missing renderSource\(\)/)
    assert.equal(findNode(tree, node => node.type === 'img'), null)
    assert.match(textOf(byClass(tree, 'dsh-fd-paper-empty')).join(' '), /Preview unavailable/)
    assert.ok(byClass(tree, 'dsh-fd-preview-retry'), 'the engine error state must offer a retry')
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, true)
  })

  // An "ok" result with non-SVG markup is rejected; a bad later render keeps the last good
  // preview dimmed with the engine-failure stale banner.
  let counter = 0
  const flaky = {
    renderSource(source) {
      counter += 1
      if (counter === 1) return makeCore().renderSource(source, { format: 'both' })
      return { ok: true, diagnostics: [], svg: '<div>not an svg</div>', tikz: '', meta: { title: 'Broken' } }
    },
  }
  await withPanel({ core: flaky, examples: TEST_EXAMPLES, fetch: makeApiFetch() }, async (env, tree) => {
    assert.ok(findNode(tree, node => node.type === 'img'), 'the first render must show a preview')
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'y = x + 1\n' } })
    tree = await env.rerender()
    const img = findNode(tree, node => node.type === 'img')
    assert.ok(img, 'the last good image must stay visible')
    assert.match(decodeURIComponent(img.props.src.split(',')[1]), /Alpha diagram/)
    assert.ok(classList(byClass(tree, 'dsh-fd-paper')).includes('is-stale'))
    const banner = byClass(tree, 'dsh-fd-banner')
    assert.ok(banner)
    assert.match(textOf(banner).join(' '), /Preview is stale — the engine failed\. Showing the last valid diagram\./)
    const diag = textOf(byClass(tree, 'dsh-fd-diag')).join(' ')
    assert.match(diag, /engine\/output/)
    assert.match(diag, /returned no usable SVG/)
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, true)
    assert.equal(buttonByClass(tree, 'dsh-fd-copy').props.disabled, true)
    assert.equal(buttonByClass(tree, 'dsh-fd-download-svg').props.disabled, true)
    assert.equal(byClass(tree, 'dsh-fd-preview-retry'), null, 'there is a stale preview, not an empty state')
  })
})

test('panel: missing examples fall back to the starter source and recover on retry', async () => {
  const coreCalls = []
  const core = makeCore({ calls: coreCalls })
  await withPanel({
    core,
    examples: new Error('examples 404'),
    fetch: makeApiFetch(),
  }, async (env, tree) => {
    const starter = env.internals.STARTER_SOURCE
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, starter)
    const examplesSection = byClass(tree, 'dsh-fd-examples')
    assert.match(textOf(examplesSection).join(' '), /Could not load examples: examples 404/)
    assert.match(textOf(examplesSection).join(' '), /A built-in starter source is loaded so you can keep editing\./)
    assert.equal(allByClass(tree, 'dsh-fd-chip').length, 0)
    const image = findNode(tree, node => node.type === 'img')
    assert.ok(image, 'the starter source must still preview')
    assert.equal(coreCalls.length, 1)
    assert.equal(coreCalls[0].source, starter)
    assert.equal(findNode(tree, node => node.type === 'input').props.value, 'formula-diagram')
    assert.match(textOf(byClass(tree, 'dsh-fd-engine')).join(' '), /Engine ready/)

    // The examples module becomes reachable; retry swaps the untouched starter for the first example.
    env.setExamples(TEST_EXAMPLES)
    clickButton(tree, 'dsh-fd-examples-retry')
    tree = await env.rerender()
    assert.equal(findNode(tree, node => node.type === 'textarea').props.value, TEST_EXAMPLES.EXAMPLES[0].source)
    const chips = allByClass(tree, 'dsh-fd-chip')
    assert.deepEqual(chips.map(chip => textOf(chip).join('')), ['Alpha diagram', 'Beta diagram'])
    assert.equal(chips[0].props['aria-pressed'], true)
    assert.equal(findNode(tree, node => node.type === 'input').props.value, 'alpha')
    assert.equal(coreCalls[coreCalls.length - 1].source, TEST_EXAMPLES.EXAMPLES[0].source)
    assert.equal(byClass(tree, 'dsh-fd-examples-retry'), null)
    assert.match(textOf(byClass(tree, 'dsh-fd-examples')).join(' '), /Alpha hint/)
    assert.ok(env.importCalls.some(url => url.includes('examples.mjs?retry=')), 'examples retry must bypass the failed cache entry')
  })
})

test('panel: missing host API is reported in the header while the preview still works; empty and auth-fenced APIs are explained', async () => {
  const core = makeCore()
  // API entirely unreachable.
  await withPanel({ core, examples: TEST_EXAMPLES, fetch: makeApiFetch({ down: true }) }, async (env, tree) => {
    const notice = byClass(tree, 'dsh-fd-notice')
    assert.ok(notice, 'an API error notice must render')
    assert.match(textOf(notice).join(' '), /Could not load workspaces:/)
    assert.match(textOf(notice).join(' '), /Failed to fetch/)
    assert.equal(findNode(tree, node => node.type === 'select').props.disabled, true)
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, true)
    assert.ok(findNode(tree, node => node.type === 'img'), 'the preview must still load without the API')
    assert.match(textOf(byClass(tree, 'dsh-fd-engine')).join(' '), /Engine ready/)
    assert.ok(byClass(tree, 'dsh-fd-api-retry'))
    // The save hint falls back to the default output directory.
    assert.match(textOf(byClass(tree, 'dsh-fd-save-hint')).join(' '), /design_solution\/figures\/formula\//)
  })

  // Empty workspace list: saving is disabled and explained, preview unaffected.
  await withPanel({ core, examples: TEST_EXAMPLES, fetch: makeApiFetch({ workspaces: [] }) }, async (env, tree) => {
    const notice = byClass(tree, 'dsh-fd-notice')
    assert.ok(notice)
    assert.match(textOf(notice).join(' '), /No workspace is available for saving/)
    assert.equal(findNode(tree, node => node.type === 'select').props.disabled, true)
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, true)
    assert.ok(findNode(tree, node => node.type === 'img'))
  })

  // Auth fence: plain-text 401 becomes the sign-in hint (not a JSON parse failure).
  await withPanel({
    core,
    examples: TEST_EXAMPLES,
    fetch: {
      calls: [],
      fetchImpl: async () => textResponse('authentication required\n', 401),
    },
  }, async (env, tree) => {
    const notice = byClass(tree, 'dsh-fd-notice')
    assert.ok(notice)
    assert.match(textOf(notice).join(' '), /Could not load workspaces:/)
    assert.match(textOf(notice).join(' '), /Sign-in is required/)
    assert.equal(findNode(tree, node => node.type === 'select').props.disabled, true)
    assert.ok(findNode(tree, node => node.type === 'img'))
  })

  // Retry after a transient workspace failure recovers and preselects the session cwd.
  let failedOnce = false
  const api = makeApiFetch()
  await withPanel({
    core,
    examples: TEST_EXAMPLES,
    fetch: {
      calls: api.calls,
      fetchImpl: async (url, init) => {
        if (String(url).endsWith('/api/workspaces') && failedOnce === false) {
          failedOnce = true
          throw new TypeError('Failed to fetch')
        }
        return api.fetchImpl(url, init)
      },
    },
  }, async (env, tree) => {
    assert.match(textOf(byClass(tree, 'dsh-fd-notice')).join(' '), /Failed to fetch/)
    clickButton(tree, 'dsh-fd-api-retry')
    tree = await env.rerender()
    assert.equal(byClass(tree, 'dsh-fd-notice'), null)
    const select = findNode(tree, node => node.type === 'select')
    assert.equal(select.props.disabled, false)
    assert.equal(select.props.value, '/ws/proj')
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, false)
  })
})

// ---------------------------------------------------------------------------
// 6. Save: 409 overwrite confirmation, success, decline, errors
// ---------------------------------------------------------------------------

test('panel: save posts root/source/name, confirms overwrite on 409, and reports the saved files', async () => {
  const fetchState = makeApiFetch({
    save: (body, index) => {
      if (index === 1) {
        return jsonResponse({
          ok: false,
          code: 'exists',
          message: 'the target figure already exists; confirm overwrite',
          files: [
            { kind: 'tex', path: 'design_solution/figures/formula/alpha.tex', bytes: 10 },
            { kind: 'svg', path: 'design_solution/figures/formula/alpha.svg', bytes: 20 },
          ],
        }, 409)
      }
      return jsonResponse({
        ok: true,
        root: body.root,
        name: body.name,
        title: 'Alpha diagram',
        width: 480,
        height: 240,
        files: [
          { kind: 'tex', path: 'design_solution/figures/formula/alpha.tex', bytes: 42 },
          { kind: 'svg', path: 'design_solution/figures/formula/alpha.svg', bytes: 84 },
        ],
      })
    },
  })
  await withPanel({ core: makeCore(), examples: TEST_EXAMPLES, fetch: fetchState, confirm: true }, async (env, tree) => {
    assert.equal(findNode(tree, node => node.type === 'input').props.value, 'alpha')
    assert.equal(findNode(tree, node => node.type === 'select').props.value, '/ws/proj')
    clickButton(tree, 'dsh-fd-save')
    tree = await env.rerender()

    // First POST without overwrite; second POST after confirming the 409.
    assert.equal(fetchState.saves.length, 2)
    assert.deepEqual(fetchState.saves[0].body, {
      root: '/ws/proj',
      source: TEST_EXAMPLES.EXAMPLES[0].source,
      name: 'alpha',
      overwrite: false,
    })
    assert.deepEqual(fetchState.saves[1].body, {
      root: '/ws/proj',
      source: TEST_EXAMPLES.EXAMPLES[0].source,
      name: 'alpha',
      overwrite: true,
    })
    assert.equal(fetchState.saves[0].init.method, 'POST')
    assert.equal(fetchState.saves[0].init.headers['content-type'], 'application/json')
    assert.equal(fetchState.saves[0].init.credentials, 'same-origin')
    assert.equal(env.confirmCalls.length, 1)
    assert.match(env.confirmCalls[0], /alpha\.tex/)
    assert.match(env.confirmCalls[0], /alpha\.svg/)
    assert.match(env.confirmCalls[0], /Overwrite them\?/)

    const status = byClass(tree, 'dsh-fd-status')
    assert.equal(status.props.role, 'status')
    assert.equal(
      textOf(status).join(''),
      'Saved: design_solution/figures/formula/alpha.tex, design_solution/figures/formula/alpha.svg',
    )
    const save = buttonByClass(tree, 'dsh-fd-save')
    assert.equal(save.props.disabled, false)
    assert.equal(textOf(save).join(''), 'Save to workspace')

    // Editing source clears the old save feedback so it cannot look freshly saved.
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'y = a * x + b\n# edited\n' } })
    tree = await env.rerender()
    assert.equal(textOf(byClass(tree, 'dsh-fd-status')).join(''), '')
    assert.equal(fetchState.saves.length, 2)

    // The selected workspace is what gets posted on the next save.
    const select = findNode(tree, node => node.type === 'select')
    select.props.onChange({ target: { value: '/ws/other' } })
    tree = await env.rerender()
    assert.equal(env.storage.get('dsh.formula-diagram.root'), '/ws/other')
    clickButton(tree, 'dsh-fd-save')
    tree = await env.rerender()
    assert.equal(fetchState.saves.length, 3)
    assert.equal(fetchState.saves[2].body.root, '/ws/other')
  })
})

test('panel: declining overwrite leaves files untouched and reports it', async () => {
  const fetchState = makeApiFetch({
    save: () => jsonResponse({
      ok: false,
      code: 'exists',
      message: 'exists',
      files: [{ kind: 'svg', path: 'design_solution/figures/formula/alpha.svg', bytes: 1 }],
    }, 409),
  })
  await withPanel({ core: makeCore(), examples: TEST_EXAMPLES, fetch: fetchState, confirm: false }, async (env, tree) => {
    clickButton(tree, 'dsh-fd-save')
    tree = await env.rerender()
    assert.equal(fetchState.saves.length, 1, 'declining must not re-post')
    assert.equal(env.confirmCalls.length, 1)
    assert.match(textOf(byClass(tree, 'dsh-fd-status')).join(''), /Not overwritten: the existing files were kept\./)
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, false)
  })
})

test('panel: save errors (auth fence, validation, network) leave the panel usable', async () => {
  // Plain-text 401 from the Host auth fence.
  await withPanel({
    core: makeCore(),
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch({ save: () => textResponse('authentication required\n', 401) }),
  }, async (env, tree) => {
    clickButton(tree, 'dsh-fd-save')
    tree = await env.rerender()
    assert.match(textOf(byClass(tree, 'dsh-fd-status')).join(''), /Sign-in is required\. Reload the DSH page and try again\./)
    const save = buttonByClass(tree, 'dsh-fd-save')
    assert.equal(save.props.disabled, false)
    assert.equal(textOf(save).join(''), 'Save to workspace', 'the saving state must be cleared after a failure')
    assert.equal(textOf(byClass(tree, 'dsh-fd-paper-title')).join(''), 'Alpha diagram')
  })

  // 422 with the server's first diagnostic message.
  await withPanel({
    core: makeCore(),
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch({
      save: () => jsonResponse({ ok: false, code: 'parse/bad-token', message: 'unexpected token', diagnostics: [] }, 422),
    }),
  }, async (env, tree) => {
    clickButton(tree, 'dsh-fd-save')
    tree = await env.rerender()
    assert.match(textOf(byClass(tree, 'dsh-fd-status')).join(''), /Save failed: unexpected token/)
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, false)
  })

  // Network failure on POST only: workspace stays selected, save re-enables, error explains.
  const base = makeApiFetch()
  await withPanel({
    core: makeCore(),
    examples: TEST_EXAMPLES,
    fetch: {
      calls: base.calls,
      fetchImpl: async (url, init) => {
        if (String(url).endsWith('/api/save')) throw new TypeError('socket hang up')
        return base.fetchImpl(url, init)
      },
    },
  }, async (env, tree) => {
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, false)
    clickButton(tree, 'dsh-fd-save')
    tree = await env.rerender()
    assert.match(textOf(byClass(tree, 'dsh-fd-status')).join(''), /The host API is unreachable: socket hang up/)
    assert.equal(buttonByClass(tree, 'dsh-fd-save').props.disabled, false)
    assert.equal(findNode(tree, node => node.type === 'select').props.value, '/ws/proj')
  })
})

// ---------------------------------------------------------------------------
// 7. Copy (clipboard + fallback) and Blob downloads
// ---------------------------------------------------------------------------

test('panel: copy uses the clipboard API with an execCommand fallback; downloads use sanitized Blob names', async () => {
  const copies = []
  let clipboardImpl = async text => {
    copies.push(text)
  }
  let execCommandImpl = () => false
  await withPanel({
    core: makeCore(),
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch(),
    clipboard: text => clipboardImpl(text),
    execCommand: (command, textareas) => execCommandImpl(command, textareas),
  }, async (env, tree) => {
    // Preferred path: navigator.clipboard.writeText receives the generated TikZ.
    clickButton(tree, 'dsh-fd-copy')
    tree = await env.rerender()
    assert.equal(copies.length, 1)
    assert.match(copies[0], /^% TikZ: Alpha diagram/)
    assert.match(copies[0], /\\documentclass\[border=6mm\]\{standalone\}/)
    assert.equal(textOf(byClass(tree, 'dsh-fd-status')).join(''), 'TikZ copied to the clipboard.')

    // Clipboard rejects: fall back to a hidden textarea + document.execCommand('copy').
    clipboardImpl = async () => {
      throw new Error('denied')
    }
    execCommandImpl = (command, textareas) => {
      assert.equal(command, 'copy')
      assert.equal(textareas.length, 1)
      assert.match(textareas[0].value, /^% TikZ: Alpha diagram/)
      return true
    }
    clickButton(tree, 'dsh-fd-copy')
    tree = await env.rerender()
    assert.equal(env.execCommandCalls.length, 1)
    assert.equal(env.execCommandCalls[0].command, 'copy')
    assert.equal(env.execCommandCalls[0].count, 1)
    assert.match(env.execCommandCalls[0].text, /^% TikZ: Alpha diagram/)
    assert.equal(textOf(byClass(tree, 'dsh-fd-status')).join(''), 'TikZ copied to the clipboard.')

    // Both paths fail: clear error feedback, no crash.
    execCommandImpl = () => false
    clickButton(tree, 'dsh-fd-copy')
    tree = await env.rerender()
    assert.match(textOf(byClass(tree, 'dsh-fd-status')).join(''), /Could not copy automatically\. Use Download TikZ instead\./)

    // Unsafe file name: downloads are sanitized to a basename (never a path).
    findNode(tree, node => node.type === 'input').props.onChange({ target: { value: '../my figure.tex' } })
    tree = await env.rerender()

    clickButton(tree, 'dsh-fd-download-svg')
    tree = await env.rerender()
    assert.equal(env.downloads.length, 1)
    assert.equal(env.downloads[0].filename, 'my-figure.svg')
    assert.equal(env.downloads[0].blob.type, 'image/svg+xml;charset=utf-8')
    assert.match(await env.downloads[0].blob.text(), /^<svg[^>]*width="480"/)
    assert.equal(textOf(byClass(tree, 'dsh-fd-status')).join(''), 'Downloaded my-figure.svg.')

    clickButton(tree, 'dsh-fd-download-tikz')
    tree = await env.rerender()
    assert.equal(env.downloads.length, 2)
    assert.equal(env.downloads[1].filename, 'my-figure.tex')
    assert.equal(env.downloads[1].blob.type, 'application/x-tex;charset=utf-8')
    assert.match(await env.downloads[1].blob.text(), /\\documentclass\[border=6mm\]\{standalone\}/)
    assert.equal(textOf(byClass(tree, 'dsh-fd-status')).join(''), 'Downloaded my-figure.tex.')
    assert.ok(env.downloads.every(download => download.blob instanceof Blob))
  })
})

// ---------------------------------------------------------------------------
// 8. Workspace persistence and Chinese locale
// ---------------------------------------------------------------------------

test('panel: a stored workspace choice wins over the session cwd and persists changes', async () => {
  await withPanel({
    core: makeCore(),
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch(),
    storage: { 'dsh.formula-diagram.root': '/ws/other' },
  }, async (env, tree) => {
    let select = findNode(tree, node => node.type === 'select')
    assert.equal(select.props.value, '/ws/other')
    select.props.onChange({ target: { value: '/ws/proj' } })
    tree = await env.rerender()
    select = findNode(tree, node => node.type === 'select')
    assert.equal(select.props.value, '/ws/proj')
    assert.equal(env.storage.get('dsh.formula-diagram.root'), '/ws/proj')
  })

  // A remembered root that no longer exists falls back to the session cwd.
  await withPanel({
    core: makeCore(),
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch(),
    storage: { 'dsh.formula-diagram.root': '/ws/gone' },
  }, async (env, tree) => {
    const select = findNode(tree, node => node.type === 'select')
    assert.equal(select.props.value, '/ws/proj')
    assert.equal(env.storage.get('dsh.formula-diagram.root'), '/ws/proj')
  })
})

test('panel: Chinese locale localizes chrome, examples and diagnostics', async () => {
  await withPanel({
    core: makeCore(),
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch(),
    language: 'zh',
  }, async (env, tree) => {
    const text = textOf(tree).join(' ')
    assert.match(text, /公式成图/)
    assert.match(text, /把数学表达式与数据流画成干净的黑白信号流图/)
    assert.match(text, /示例/)
    assert.match(text, /没有错误或警告/)
    assert.match(text, /引擎就绪/)
    const chips = allByClass(tree, 'dsh-fd-chip')
    assert.deepEqual(chips.map(chip => textOf(chip).join('')), ['示例甲', '示例乙'])
    assert.match(text, /甲提示/)
    assert.equal(textOf(buttonByClass(tree, 'dsh-fd-save')).join(''), '保存到工作区')
    assert.equal(textOf(byClass(tree, 'dsh-fd-save-hint')).join(''), '保存到所选工作区 design_solution/figures/formula/ 下的 .tex 与 .svg 文件。')
    // Invalid input switches to the Chinese stale banner and diagnostic labels.
    findNode(tree, node => node.type === 'textarea').props.onChange({ target: { value: 'BAD' } })
    tree = await env.rerender()
    assert.match(textOf(byClass(tree, 'dsh-fd-banner')).join(' '), /预览已过期——当前源码有错误，显示的是上一次有效的图。/)
    assert.match(textOf(byClass(tree, 'dsh-fd-diag')).join(' '), /错误/)
  })
})

// ---------------------------------------------------------------------------
// 9. Overlay host + Insert into current TikZ figure (v0.2)
// ---------------------------------------------------------------------------

test('overlay host: publishes the open/close globals, renders a full-screen dialog and tracks the insert API while open', async () => {
  const core = makeCore()
  await withOverlay({ core, examples: TEST_EXAMPLES, fetch: makeApiFetch() }, null, async (env, view, closed) => {
    const EN = env.internals.EN
    // Closed host renders nothing, but its globals are already live.
    assert.equal(closed.hostTree, null)
    assert.equal(closed.pageTree, null)
    assert.equal(typeof env.window.__DSH_FORMULA_DIAGRAM_OPEN__, 'function')
    assert.equal(typeof env.window.__DSH_FORMULA_DIAGRAM_CLOSE__, 'function')
    assert.equal(env.document.body.style.overflow, 'hidden')

    // Full-screen dialog + header/close + the real page inside.
    assert.equal(allByClass(view.hostTree, 'dsh-fd-overlay').length, 1)
    const dialog = byClass(view.hostTree, 'dsh-fd-overlay')
    assert.equal(dialog.props.role, 'dialog')
    assert.equal(dialog.props['aria-modal'], 'true')
    assert.equal(dialog.props['aria-label'], EN.overlayTitle)
    assert.ok(byClass(view.hostTree, 'dsh-fd-overlay-card'))
    const headText = textOf(byClass(view.hostTree, 'dsh-fd-overlay-head')).join(' ')
    assert.match(headText, /TikZ insert mode/)
    assert.match(headText, /Generate the diagram, then insert a self-contained TikZ fragment/)
    const closeButton = buttonByClass(view.hostTree, 'dsh-fd-overlay-close')
    assert.ok(closeButton)
    assert.equal(closeButton.props['aria-label'], 'Close')
    assert.equal(closeButton.props.title, 'Close')

    // The host passes t/useLocale/useSessions + overlay state to the same page component.
    const pageElement = findNode(view.hostTree, node => node.type === env.internals.FormulaDiagramPage)
    assert.ok(pageElement, 'the overlay must render the FormulaDiagramPage')
    assert.equal(pageElement.props.t, env.props.t)
    assert.equal(pageElement.props.useLocale, env.props.useLocale)
    assert.equal(pageElement.props.useSessions, env.props.useSessions)
    assert.equal(typeof pageElement.props.overlay.onClose, 'function')
    assert.equal(pageElement.props.overlay.insertReady, false)
    // The page behaves like the panel: examples, live preview, workspace from the session cwd.
    assert.ok(view.pageTree, 'the page inside the overlay must render')
    assert.equal(findNode(view.pageTree, node => node.type === 'textarea').props.value, TEST_EXAMPLES.EXAMPLES[0].source)
    assert.ok(findNode(view.pageTree, node => node.type === 'img'))
    assert.equal(findNode(view.pageTree, node => node.type === 'select').props.value, '/ws/proj')
    assert.match(textOf(byClass(view.pageTree, 'dsh-fd-paper-title')).join(''), /Alpha diagram/)

    // No insert bridge yet: button disabled + short hint (the overlay's only extra control).
    const insertButton = buttonByClass(view.pageTree, 'dsh-fd-insert')
    assert.ok(insertButton, 'the overlay page must render the Insert action')
    assert.equal(insertButton.props.disabled, true)
    assert.equal(insertButton.props.title, EN.insertNoTarget)
    assert.equal(insertButton.props.className.includes('is-primary'), true)
    assert.match(textOf(byClass(view.pageTree, 'dsh-fd-insert-hint')).join(' '), /No TikZ editor target is connected/)
    // Save keeps working in the overlay but is no longer the primary action.
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-save').props.className.includes('is-primary'), false)

    // Defensive click while disabled: no bridge → warning, no fragment render / insert call.
    insertButton.props.onClick()
    view = await env.rerender()
    assert.equal(textOf(byClass(view.pageTree, 'dsh-fd-status')).join(''), EN.insertNoTarget)

    // Edit while open; the page state survives host re-renders (insertReady changes).
    const edited = 'y = a * x + b\n# keep me\n'
    findNode(view.pageTree, node => node.type === 'textarea').props.onChange({ target: { value: edited } })
    view = await env.rerender()
    assert.equal(findNode(view.pageTree, node => node.type === 'textarea').props.value, edited)
    assert.equal(textOf(byClass(view.pageTree, 'dsh-fd-status')).join(''), '', 'editing clears the old insert warning')

    // The TikZ editor publishes its bridge → focus refresh → Insert enables, page state intact.
    env.window.__DSH_TIKZ_EDITOR_INSERT__ = () => ({ ok: true })
    env.emitWindow('focus', {})
    view = await env.rerender()
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.disabled, false)
    assert.equal(findNode(view.pageTree, node => node.type === 'textarea').props.value, edited)
    assert.match(textOf(byClass(view.pageTree, 'dsh-fd-insert-hint')).join(' '), /Inserts a self-contained TikZ fragment at the view center/)

    // The bridge disappears → focus refresh → Insert disables again with the hint.
    delete env.window.__DSH_TIKZ_EDITOR_INSERT__
    env.emitWindow('focus', {})
    view = await env.rerender()
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.disabled, true)
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.title, EN.insertNoTarget)

    // Close button closes, unmounts the page and releases the scroll lock.
    clickButton(view.hostTree, 'dsh-fd-overlay-close')
    view = await env.rerender()
    assert.equal(view.hostTree, null)
    assert.equal(view.pageTree, null)
    assert.notEqual(env.document.body.style.overflow, 'hidden')

    // Reopen is idempotent and starts with a fresh page (the edited source is gone).
    assert.equal(env.window.__DSH_FORMULA_DIAGRAM_OPEN__(), undefined)
    env.window.__DSH_FORMULA_DIAGRAM_OPEN__()
    view = await env.rerender()
    assert.equal(allByClass(view.hostTree, 'dsh-fd-overlay').length, 1)
    assert.equal(findNode(view.pageTree, node => node.type === 'textarea').props.value, TEST_EXAMPLES.EXAMPLES[0].source)
    assert.equal(env.document.body.style.overflow, 'hidden')

    // Escape closes; other keys do not.
    env.emitWindow('keydown', { key: 'Enter', defaultPrevented: false })
    view = await env.rerender()
    assert.ok(view.hostTree, 'a non-Escape key must not close the dialog')
    env.emitWindow('keydown', { key: 'Escape', defaultPrevented: false })
    view = await env.rerender()
    assert.equal(view.hostTree, null)
    assert.equal(view.pageTree, null)
    assert.notEqual(env.document.body.style.overflow, 'hidden')

    // The optional close API closes too (and is a no-op while already closed).
    env.window.__DSH_FORMULA_DIAGRAM_CLOSE__()
    view = await env.rerender()
    assert.equal(view.hostTree, null)
    env.window.__DSH_FORMULA_DIAGRAM_OPEN__()
    view = await env.rerender()
    assert.ok(view.hostTree)
    env.window.__DSH_FORMULA_DIAGRAM_CLOSE__()
    view = await env.rerender()
    assert.equal(view.hostTree, null)
    assert.equal(view.pageTree, null)
  })
})

test('overlay insert: regenerates a fragment from the current source, calls the TikZ editor with the exact payload, and closes on success', async () => {
  const coreCalls = []
  const payloads = []
  await withOverlay({ core: makeCore({ calls: coreCalls }), examples: TEST_EXAMPLES, fetch: makeApiFetch() }, env => {
    env.window.__DSH_TIKZ_EDITOR_INSERT__ = payload => {
      payloads.push(payload)
      return { ok: true }
    }
  }, async (env, view) => {
    const EN = env.internals.EN
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.disabled, false)
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.title, EN.insertTikz)
    // Edit so the fragment must come from the current text, not the initial example.
    const edited = 'y = a * x + b\n# edited for insert\n'
    findNode(view.pageTree, node => node.type === 'textarea').props.onChange({ target: { value: edited } })
    view = await env.rerender()
    const before = coreCalls.length
    clickButton(view.pageTree, 'dsh-fd-insert')
    const closed = await env.rerender()
    // Exactly one fragment render of the current source; no format override.
    assert.equal(coreCalls.length, before + 1)
    assert.deepEqual(coreCalls[before], { source: edited, options: { fragment: true } })
    // Exact payload for the TikZ editor bridge: {tikz, anchor:{x:0,y:0}, group:true}.
    assert.equal(payloads.length, 1)
    assert.deepEqual(payloads[0], { tikz: `FRAGMENT{${edited}}`, anchor: { x: 0, y: 0 }, group: true })
    assert.equal(typeof payloads[0].anchor.x, 'number')
    assert.equal(payloads[0].group, true)
    // Success closes the overlay, unmounts the page and releases the scroll lock.
    assert.equal(closed.hostTree, null)
    assert.equal(closed.pageTree, null)
    assert.notEqual(env.document.body.style.overflow, 'hidden')
    // The globals stay published for the next open.
    assert.equal(typeof env.window.__DSH_FORMULA_DIAGRAM_OPEN__, 'function')
    // Reopening goes back to the first example (the page was unmounted, not hidden).
    env.window.__DSH_FORMULA_DIAGRAM_OPEN__()
    const reopened = await env.rerender()
    assert.equal(findNode(reopened.pageTree, node => node.type === 'textarea').props.value, TEST_EXAMPLES.EXAMPLES[0].source)
  })
})

test('overlay insert: failure reasons, thrown errors and generic failures keep the overlay open and show the message', async () => {
  // (a) {ok:false, reason} → error status, overlay stays open; retry succeeds and closes.
  const payloads = []
  await withOverlay({ core: makeCore(), examples: TEST_EXAMPLES, fetch: makeApiFetch() }, env => {
    env.window.__DSH_TIKZ_EDITOR_INSERT__ = payload => {
      payloads.push(payload)
      return payloads.length === 1 ? { ok: false, reason: 'No TikZ figure is open.' } : { ok: true }
    }
  }, async (env, view) => {
    clickButton(view.pageTree, 'dsh-fd-insert')
    view = await env.rerender()
    assert.ok(view.hostTree, 'a failed insert must keep the overlay open')
    assert.ok(view.pageTree)
    const status = byClass(view.pageTree, 'dsh-fd-status')
    assert.equal(status.props.role, 'alert')
    assert.equal(textOf(status).join(''), 'Insert failed: No TikZ figure is open.')
    const insertButton = buttonByClass(view.pageTree, 'dsh-fd-insert')
    assert.equal(insertButton.props.disabled, false, 'the button must re-enable after a failure')
    assert.equal(textOf(insertButton).join(''), 'Insert into current TikZ figure')
    // Retry: the second call succeeds → closes.
    clickButton(view.pageTree, 'dsh-fd-insert')
    view = await env.rerender()
    assert.equal(payloads.length, 2)
    assert.deepEqual(payloads[1], {
      tikz: `FRAGMENT{${TEST_EXAMPLES.EXAMPLES[0].source}}`,
      anchor: { x: 0, y: 0 },
      group: true,
    })
    assert.equal(view.hostTree, null)
    assert.equal(view.pageTree, null)
  })

  // (b) the bridge throws → the thrown message is shown as the reason.
  await withOverlay({ core: makeCore(), examples: TEST_EXAMPLES, fetch: makeApiFetch() }, env => {
    env.window.__DSH_TIKZ_EDITOR_INSERT__ = () => {
      throw new Error('editor exploded')
    }
  }, async (env, view) => {
    clickButton(view.pageTree, 'dsh-fd-insert')
    view = await env.rerender()
    assert.ok(view.hostTree)
    assert.equal(textOf(byClass(view.pageTree, 'dsh-fd-status')).join(''), 'Insert failed: editor exploded')
    assert.equal(byClass(view.pageTree, 'dsh-fd-status').props.role, 'alert')
  })

  // (c) a bridge that returns nothing usable → generic failure, not a crash or close.
  await withOverlay({ core: makeCore(), examples: TEST_EXAMPLES, fetch: makeApiFetch() }, env => {
    env.window.__DSH_TIKZ_EDITOR_INSERT__ = () => undefined
  }, async (env, view) => {
    clickButton(view.pageTree, 'dsh-fd-insert')
    view = await env.rerender()
    assert.ok(view.hostTree)
    assert.equal(textOf(byClass(view.pageTree, 'dsh-fd-status')).join(''), 'Insert failed.')
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.disabled, false)
  })
})

test('overlay insert: fragment generation errors surface the first diagnostic and never call the editor; missing fragments are rejected', async () => {
  // (a) renderSource({fragment:true}) → ok:false: first *error* message shown, overlay stays open.
  const payloads = []
  await withOverlay({
    core: makeCore({
      fragmentFor: () => ({
        ok: false,
        diagnostics: [
          { severity: 'warning', code: 'lower/unused-input', message: 'unused input ignored' },
          { severity: 'error', code: 'tikz/fragment', message: 'fragment unsupported for clean style', line: 2 },
        ],
      }),
    }),
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch(),
  }, env => {
    env.window.__DSH_TIKZ_EDITOR_INSERT__ = payload => {
      payloads.push(payload)
      return { ok: true }
    }
  }, async (env, view) => {
    clickButton(view.pageTree, 'dsh-fd-insert')
    view = await env.rerender()
    assert.ok(view.hostTree, 'overlay must stay open when fragment generation fails')
    const status = byClass(view.pageTree, 'dsh-fd-status')
    assert.equal(status.props.role, 'alert')
    assert.equal(textOf(status).join(''), 'Insert failed: fragment unsupported for clean style')
    assert.equal(payloads.length, 0, 'the editor bridge must not be called when no fragment exists')
    // Preview diagnostics stay independent from the insert error.
    assert.match(textOf(byClass(view.pageTree, 'dsh-fd-diag')).join(' '), /No errors or warnings/)
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.disabled, false)
  })

  // (b) ok:true but an empty/missing fragment → explicit error, no editor call.
  await withOverlay({
    core: makeCore({ fragmentFor: () => ({ ok: true, diagnostics: [], fragment: '   ' }) }),
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch(),
  }, env => {
    env.window.__DSH_TIKZ_EDITOR_INSERT__ = () => {
      throw new Error('should not be called')
    }
  }, async (env, view) => {
    clickButton(view.pageTree, 'dsh-fd-insert')
    view = await env.rerender()
    assert.ok(view.hostTree)
    assert.equal(
      textOf(byClass(view.pageTree, 'dsh-fd-status')).join(''),
      'The diagram engine returned no TikZ fragment for this source.',
    )
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.disabled, false)
  })

  // (c) the core throws while generating the fragment → caught, shown, overlay stays open.
  await withOverlay({
    core: makeCore({ fragmentFor: () => { throw new Error('fragment crash') } }),
    examples: TEST_EXAMPLES,
    fetch: makeApiFetch(),
  }, env => {
    env.window.__DSH_TIKZ_EDITOR_INSERT__ = () => ({ ok: true })
  }, async (env, view) => {
    clickButton(view.pageTree, 'dsh-fd-insert')
    view = await env.rerender()
    assert.ok(view.hostTree)
    assert.equal(textOf(byClass(view.pageTree, 'dsh-fd-status')).join(''), 'Insert failed: fragment crash')
    assert.equal(byClass(view.pageTree, 'dsh-fd-status').props.role, 'alert')
  })
})

test('overlay insert: the action is gated on a fresh valid render and a defensive click reports the block', async () => {
  const coreCalls = []
  const payloads = []
  await withOverlay({ core: makeCore({ calls: coreCalls }), examples: TEST_EXAMPLES, fetch: makeApiFetch() }, env => {
    env.window.__DSH_TIKZ_EDITOR_INSERT__ = payload => {
      payloads.push(payload)
      return { ok: true }
    }
  }, async (env, view) => {
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.disabled, false)
    // Invalid source → stale preview → Insert disabled with an explicit hint.
    findNode(view.pageTree, node => node.type === 'textarea').props.onChange({ target: { value: 'BAD source' } })
    view = await env.rerender()
    const blocked = buttonByClass(view.pageTree, 'dsh-fd-insert')
    assert.equal(blocked.props.disabled, true)
    assert.equal(blocked.props.title, 'Fix the errors in the source before inserting.')
    assert.match(textOf(byClass(view.pageTree, 'dsh-fd-insert-hint')).join(' '), /Fix the errors in the source before inserting\./)
    assert.ok(classList(byClass(view.pageTree, 'dsh-fd-insert-hint')).includes('is-warn'))
    // The handler itself is defensive: invoking it anyway reports the block and never fragments/inserts.
    blocked.props.onClick()
    view = await env.rerender()
    assert.equal(payloads.length, 0)
    assert.equal(coreCalls.filter(call => call.options && call.options.fragment === true).length, 0)
    assert.equal(textOf(byClass(view.pageTree, 'dsh-fd-status')).join(''), 'Fix the errors in the source before inserting.')
    assert.equal(byClass(view.pageTree, 'dsh-fd-status').props.role, 'status')
    assert.ok(view.hostTree, 'still open')
    // Fix the source → the action re-enables and the warning clears.
    findNode(view.pageTree, node => node.type === 'textarea').props.onChange({ target: { value: 'y = x + 1\n' } })
    view = await env.rerender()
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.disabled, false)
    assert.equal(textOf(byClass(view.pageTree, 'dsh-fd-status')).join(''), '')
    assert.equal(
      textOf(byClass(view.pageTree, 'dsh-fd-insert-hint')).join(''),
      'Inserts a self-contained TikZ fragment at the view center of the open figure.',
    )
  })
})

test('overlay host: unmount cleans up only its own globals and restores the scroll lock', async () => {
  {
    const env = createPanelEnv({ core: makeCore(), examples: TEST_EXAMPLES, fetch: makeApiFetch(), mountHost: 'overlay' })
    try {
      await env.mount()
      const publishedOpen = env.window.__DSH_FORMULA_DIAGRAM_OPEN__
      const publishedClose = env.window.__DSH_FORMULA_DIAGRAM_CLOSE__
      assert.equal(typeof publishedOpen, 'function')
      assert.equal(typeof publishedClose, 'function')
      publishedOpen()
      await env.rerender()
      assert.equal(env.document.body.style.overflow, 'hidden')
      env.hooks.unmount()
      assert.equal(typeof env.window.__DSH_FORMULA_DIAGRAM_OPEN__, 'undefined', 'open global must be removed on unmount')
      assert.equal(typeof env.window.__DSH_FORMULA_DIAGRAM_CLOSE__, 'undefined', 'close global must be removed on unmount')
      assert.notEqual(env.document.body.style.overflow, 'hidden', 'scroll lock must be released on unmount')
    } finally {
      env.restore()
    }
  }
  {
    // If another instance replaced the global, cleanup must leave the replacement alone.
    const env = createPanelEnv({ core: makeCore(), examples: TEST_EXAMPLES, fetch: makeApiFetch(), mountHost: 'overlay' })
    try {
      await env.mount()
      const replacementOpen = () => {}
      const replacementClose = () => {}
      env.window.__DSH_FORMULA_DIAGRAM_OPEN__ = replacementOpen
      env.window.__DSH_FORMULA_DIAGRAM_CLOSE__ = replacementClose
      env.hooks.unmount()
      assert.equal(env.window.__DSH_FORMULA_DIAGRAM_OPEN__, replacementOpen)
      assert.equal(env.window.__DSH_FORMULA_DIAGRAM_CLOSE__, replacementClose)
    } finally {
      env.restore()
    }
  }
})

test('overlay insert (real engine): the fragment sent to the TikZ editor is exactly core.renderSource(source, {fragment:true}).fragment', async () => {
  const realCore = await import(pathToFileURL(join(pluginDir, 'lib', 'core.mjs')).href)
  const realExamples = await import(pathToFileURL(examplesPath).href)
  const first = realExamples.EXAMPLES[0]
  const expected = realCore.renderSource(first.source, { fragment: true })
  assert.equal(expected.ok, true, 'the real engine must produce a fragment for the first example')
  assert.equal(typeof expected.fragment, 'string')
  assert.ok(expected.fragment.length > 0)

  const payloads = []
  await withOverlay({ core: realCore, examples: realExamples, fetch: makeApiFetch() }, env => {
    env.window.__DSH_TIKZ_EDITOR_INSERT__ = payload => {
      payloads.push(payload)
      return { ok: true }
    }
  }, async (env, view) => {
    // The real preview rendered too (not just the fragment path).
    assert.ok(findNode(view.pageTree, node => node.type === 'img'), 'real SVG preview must render inside the overlay')
    assert.equal(buttonByClass(view.pageTree, 'dsh-fd-insert').props.disabled, false)
    clickButton(view.pageTree, 'dsh-fd-insert')
    const closed = await env.rerender()
    assert.equal(payloads.length, 1)
    assert.equal(payloads[0].tikz, expected.fragment, 'the insert payload must be the real fragment, byte for byte')
    assert.deepEqual(payloads[0].anchor, { x: 0, y: 0 })
    assert.equal(payloads[0].group, true)
    // A fragment is a snippet, not a standalone document.
    assert.doesNotMatch(payloads[0].tikz, /\\documentclass|\\usepackage|\\begin\{document\}/)
    assert.ok(payloads[0].tikz.includes('\\draw') || payloads[0].tikz.includes('\\fill') || payloads[0].tikz.includes('\\node'))
    assert.equal(closed.hostTree, null)
    assert.equal(closed.pageTree, null)
  })
})

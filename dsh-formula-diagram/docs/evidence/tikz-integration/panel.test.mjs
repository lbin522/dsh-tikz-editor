/**
 * Runtime harness for the Formula Diagram v0.2 TikZ-editor integration.
 *
 * Loads the real tools/dsh-tikz-editor/client.js browser artifact with a small
 * stateful hooks implementation (useState/useRef/useEffect with deps + cleanup,
 * useMemo/useCallback), stubs the Host API and the embedded editor's
 * __TIKZ_EDITOR_APP_TEST_API__, then drives the panel through:
 *   - pre-bridge gating (no formula button, no global insert API)
 *   - selecting a figure and attaching the bridge -> button + insert API appear
 *   - header button: missing plugin -> localized panel error; present plugin ->
 *     called; synchronous throw / async rejection -> localized error; success clears
 *   - window.__DSH_TIKZ_EDITOR_INSERT__: sync {ok:true}, argument forwarding
 *     (anchor/group defaults + explicit), dirty + transient note, editor failures,
 *     malformed payloads, no note on failure
 *   - cleanup on bridge loss (reload) and re-exposure on reattach
 *   - cleanup on unmount only when the global is still ours
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const CLIENT = process.env.TIKZ_CLIENT || '/root/prj/bch15_5-1215/tools/dsh-tikz-editor/client.js'
const WORKSPACE = '/root/prj/bch15_5-1215'
const ORIGINAL_SOURCE = '\\begin{tikzpicture}\\node at (0,0) {x};\\end{tikzpicture}'
const FIGURE = 'figures/arch.tex'

const timers = []
const intervals = []
const allEffectErrors = []
const win = {
  location: { origin: 'http://test.local' },
  __ModuleLoader__: { load(definition) { win.definition = definition } },
  addEventListener() {},
  removeEventListener() {},
  setInterval(fn, ms) { intervals.push({ fn, ms }); return intervals.length },
  clearInterval() {},
  setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length },
  clearTimeout() {},
  confirm() { return true },
  localStorage: { getItem() { return null }, setItem() {}, removeItem() {} },
  document: { addEventListener() {}, removeEventListener() {}, querySelector() { return null } },
  open() { return null },
}
globalThis.window = win
globalThis.document = win.document

const editorState = { source: '', calls: [], failReason: null, throwError: null }
const editorApi = {
  getSource: () => editorState.source,
  setSource(source) { editorState.source = source },
  insertSnippetsAtViewCenter(snippets, options) {
    editorState.calls.push({ snippets, options })
    if (editorState.throwError !== null) throw editorState.throwError
    if (editorState.failReason !== null) return { ok: false, reason: editorState.failReason }
    editorState.source += '\n' + snippets.map(snippet => `\\begin{scope}\n${snippet.trim()}\n\\end{scope}`).join('\n')
    return { ok: true, selectedSourceIds: ['formula-1'], grouped: options?.group !== false, delta: null }
  },
}
const frame = {
  contentWindow: {
    document: { querySelector: () => null },
    __TIKZ_EDITOR_APP_TEST_API__: editorApi,
  },
}

globalThis.fetch = async url => {
  const path = String(url)
  let payload = { ok: true }
  if (path.includes('/health')) {
    payload = { ok: true, editorPath: '/editor/web/', apiPrefix: '/x-tikz-editor/api', buildScript: 'figures/build_fig.sh' }
  } else if (path.includes('/workspaces')) {
    payload = { ok: true, workspaces: [{ path: WORKSPACE, title: 'fixture', source: 'workspace' }] }
  } else if (path.includes('/files')) {
    payload = { ok: true, files: [{ path: FIGURE, name: 'arch.tex', dir: 'figures' }] }
  } else if (path.includes('/visual')) {
    payload = { ok: true, visual: true, source: ORIGINAL_SOURCE, originalMtimeMs: 1 }
  }
  const body = JSON.stringify(payload)
  return { ok: true, status: 200, json: async () => JSON.parse(body), text: async () => body }
}

await import(`${pathToFileURL(CLIENT).href}?t=${Date.now()}-${Math.random()}`)
assert.ok(win.definition, 'client.js must call window.__ModuleLoader__.load')
const definition = win.definition

// ---------------------------------------------------------------------------
// Minimal stateful hooks runtime (effects run after render, with cleanup)
// ---------------------------------------------------------------------------

function depsChanged(prev, next) {
  if (prev === undefined || next === undefined) return true
  if (prev === null || next === null) return prev !== next
  if (prev.length !== next.length) return true
  for (let i = 0; i < prev.length; i += 1) if (!Object.is(prev[i], next[i])) return true
  return false
}

function createHooks() {
  const hooks = []
  let cursor = 0
  let dirty = false
  let unmounted = false
  let effectsScheduled = false
  const pending = []
  const effectErrors = allEffectErrors

  function scheduleEffect(i, fn, deps, firstRun) {
    const slot = hooks[i]
    if (firstRun) {
      hooks[i] = { deps, cleanup: undefined, pending: fn }
    } else {
      slot.deps = deps
      slot.pending = fn
    }
    pending.push(i)
    effectsScheduled = true
  }

  function flushEffects() {
    let guard = 0
    while (pending.length > 0 && guard < 200) {
      guard += 1
      const i = pending.shift()
      const slot = hooks[i]
      const fn = slot.pending
      slot.pending = undefined
      if (typeof slot.cleanup === 'function') {
        const cleanup = slot.cleanup
        slot.cleanup = undefined
        try { cleanup() } catch (error) { effectErrors.push(error) }
      }
      if (typeof fn === 'function' && !unmounted) {
        try {
          const cleanup = fn()
          if (typeof cleanup === 'function') slot.cleanup = cleanup
        } catch (error) {
          effectErrors.push(error)
        }
      }
    }
    effectsScheduled = false
  }

  const React = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) { return { type, props: props ?? {}, children } },
    useState(initial) {
      const i = cursor++
      if (!(i in hooks)) hooks[i] = { value: typeof initial === 'function' ? initial() : initial }
      const slot = hooks[i]
      return [slot.value, next => {
        if (unmounted) return
        const value = typeof next === 'function' ? next(slot.value) : next
        if (Object.is(value, slot.value)) return
        slot.value = value
        dirty = true
      }]
    },
    useRef(initial) {
      const i = cursor++
      if (!(i in hooks)) hooks[i] = { current: initial }
      return hooks[i]
    },
    useMemo(factory, deps) {
      const i = cursor++
      const slot = hooks[i]
      if (!slot || depsChanged(slot.deps, deps)) hooks[i] = { value: factory(), deps }
      return hooks[i].value
    },
    useCallback(fn, deps) {
      const i = cursor++
      const slot = hooks[i]
      if (!slot || depsChanged(slot.deps, deps)) hooks[i] = { value: fn, deps }
      return hooks[i].value
    },
    useEffect(fn, deps) {
      const i = cursor++
      const slot = hooks[i]
      if (!slot) {
        scheduleEffect(i, fn, deps, true)
      } else if (deps === undefined || depsChanged(slot.deps, deps)) {
        scheduleEffect(i, fn, deps, false)
      }
    },
  }

  async function render(component, props, settleMs = 0) {
    const started = Date.now()
    let tree = null
    let iterations = 0
    for (;;) {
      iterations += 1
      if (iterations > 3000) throw new Error('component did not settle (possible state-update loop)')
      cursor = 0
      dirty = false
      tree = component(props)
      flushEffects()
      await new Promise(resolve => setTimeout(resolve, 8))
      if (dirty || pending.length > 0 || effectsScheduled) continue
      if (Date.now() - started < settleMs) continue
      if (iterations >= 2) return tree
    }
  }

  function unmount() {
    unmounted = true
    for (let i = hooks.length - 1; i >= 0; i -= 1) {
      const slot = hooks[i]
      if (slot && typeof slot.cleanup === 'function') {
        const cleanup = slot.cleanup
        slot.cleanup = undefined
        try { cleanup() } catch (error) { effectErrors.push(error) }
      }
    }
    pending.length = 0
  }

  return { React, render, unmount, effectErrors }
}

// ---------------------------------------------------------------------------
// Tree helpers + mount
// ---------------------------------------------------------------------------

function findNode(node, predicate, seen = new Set()) {
  if (node === null || typeof node !== 'object') return null
  if (seen.has(node)) return null
  seen.add(node)
  if (Array.isArray(node)) {
    for (const child of node) { const hit = findNode(child, predicate, seen); if (hit) return hit }
    return null
  }
  if (predicate(node)) return node
  return findNode(node.children ?? [], predicate, seen)
}

function textOf(node, out = [], seen = new Set()) {
  if (node === null || node === undefined || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (typeof node !== 'object' || seen.has(node)) return out
  seen.add(node)
  if (Array.isArray(node)) { for (const child of node) textOf(child, out, seen); return out }
  textOf(node.children, out, seen)
  return out
}

const text = tree => textOf(tree).join('|')
const findButton = (tree, label) => findNode(tree, node => node.type === 'button' && textOf(node).includes(label))
const findAlert = tree => findNode(tree, node => node.props?.role === 'alert')
const findIframe = tree => findNode(tree, node => node.type === 'iframe')

const t = key => `L:${key}`

async function mount({ attach = true } = {}) {
  const hooks = createHooks()
  const client = definition.factory(name => {
    if (name === 'react') return hooks.React
    throw new Error(`unexpected require: ${name}`)
  })
  const Page = client.__internals.TikzEditorPage
  const props = { t }
  let tree = await hooks.render(Page, props)
  const fileButton = findNode(tree, node => node.type === 'button' && String(node.props?.className ?? '').includes('dsh-tikz-file'))
  assert.ok(fileButton, 'figure row must render')
  fileButton.props.onClick()
  tree = await hooks.render(Page, props)
  const ctx = {
    hooks,
    Page,
    props,
    tree,
    async rerender(settleMs = 0) {
      ctx.tree = await hooks.render(Page, props, settleMs)
      return ctx.tree
    },
    async attach() {
      const iframe = findIframe(ctx.tree)
      assert.ok(iframe, 'iframe must render after selecting a figure')
      iframe.props.ref.current = frame
      iframe.props.onLoad()
      ctx.tree = await hooks.render(Page, props, 1000)
      return ctx.tree
    },
  }
  if (attach) await ctx.attach()
  return ctx
}

/** Wait briefly, then return the current tree (lets promise catch handlers run). */
async function quiet(ctx) {
  await new Promise(resolve => setTimeout(resolve, 20))
  return ctx.rerender()
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('panel: gating before the bridge is ready', async () => {
  timers.length = 0
  editorState.calls.length = 0
  editorState.failReason = null
  editorState.throwError = null
  delete win.__DSH_FORMULA_DIAGRAM_OPEN__
  delete win.__DSH_TIKZ_EDITOR_INSERT__

  const ctx = await mount({ attach: false })
  const joined = text(ctx.tree)
  assert.ok(joined.includes('L:filesTab'), 'panel renders the figure list')
  assert.equal(findButton(ctx.tree, 'L:formulaDiagram'), null, 'no formula button before the bridge is ready')
  assert.equal(typeof win.__DSH_TIKZ_EDITOR_INSERT__, 'undefined', 'no insert API before the bridge is ready')

  // The iframe is present but not attached: still no button/API.
  assert.ok(findIframe(ctx.tree), 'iframe exists for the selected figure')
  assert.equal(typeof win.__DSH_TIKZ_EDITOR_INSERT__, 'undefined')

  // Attach the mock editor bridge -> both appear.
  await ctx.attach()
  assert.equal(typeof win.__DSH_TIKZ_EDITOR_INSERT__, 'function', 'insert API is exposed once the bridge is ready')
  const button = findButton(ctx.tree, 'L:formulaDiagram')
  assert.ok(button, 'formula button appears once the bridge is ready and a figure is selected')
  assert.equal(button.props.title, 'L:formulaDiagramHint')
  assert.equal(button.props['aria-haspopup'], 'dialog')
  assert.equal(button.props.disabled, undefined)
  assert.ok(text(ctx.tree).includes('L:visualWarning'), 'ready panel still shows the visual warning note')

  ctx.hooks.unmount()
  assert.equal(Object.hasOwn(win, '__DSH_TIKZ_EDITOR_INSERT__'), false, 'unmount removes the insert API when it is still ours')
})

test('panel: formula button opens the overlay or reports a localized error', async () => {
  timers.length = 0
  delete win.__DSH_FORMULA_DIAGRAM_OPEN__
  delete win.__DSH_TIKZ_EDITOR_INSERT__
  const ctx = await mount()

  // Missing plugin -> localized error via the existing error strip.
  let button = findButton(ctx.tree, 'L:formulaDiagram')
  assert.ok(button)
  button.props.onClick()
  await ctx.rerender()
  assert.ok(text(ctx.tree).includes('L:formulaUnavailable'), 'missing overlay entry point sets the localized error')
  assert.ok(findAlert(ctx.tree), 'the error uses the existing alert strip')
  assert.equal(findNode(ctx.tree, node => node.props?.className === 'dsh-tikz-error-text' && textOf(node).includes('L:formulaUnavailable')) !== null, true)
  assert.equal('opened' in win, false)

  // Plugin present (synchronous, returns undefined) -> called, error cleared.
  let opens = 0
  win.__DSH_FORMULA_DIAGRAM_OPEN__ = () => { opens += 1 }
  button = findButton(ctx.tree, 'L:formulaDiagram')
  button.props.onClick()
  await ctx.rerender()
  assert.equal(opens, 1, 'the overlay entry point is called exactly once')
  assert.equal(findAlert(ctx.tree), null, 'a successful open clears the formula error')
  assert.ok(!text(ctx.tree).includes('L:formulaUnavailable'))

  // Calling open() with no arguments (contract: callable with no args, idempotent).
  button = findButton(ctx.tree, 'L:formulaDiagram')
  button.props.onClick()
  await ctx.rerender()
  assert.equal(opens, 2)
  assert.equal(findAlert(ctx.tree), null)

  // Synchronous throw -> localized error with the failure message.
  win.__DSH_FORMULA_DIAGRAM_OPEN__ = () => { throw new Error('sync boom') }
  button = findButton(ctx.tree, 'L:formulaDiagram')
  button.props.onClick()
  await ctx.rerender()
  const syncText = text(ctx.tree)
  assert.ok(syncText.includes('L:formulaOpenFailed'), 'open failure uses the localized prefix')
  assert.ok(syncText.includes('sync boom'), 'open failure includes the thrown message')
  assert.ok(findAlert(ctx.tree), 'open failure is shown in the error strip')

  // Async rejection (future host) -> localized error, no unhandled rejection.
  win.__DSH_FORMULA_DIAGRAM_OPEN__ = async () => { throw new Error('async boom') }
  button = findButton(ctx.tree, 'L:formulaDiagram')
  button.props.onClick()
  await quiet(ctx)
  const asyncText = text(ctx.tree)
  assert.ok(asyncText.includes('L:formulaOpenFailed'), 'async open failure uses the localized prefix')
  assert.ok(asyncText.includes('async boom'), 'async open failure includes the rejection message')

  // Success afterwards clears the error again.
  win.__DSH_FORMULA_DIAGRAM_OPEN__ = () => {}
  button = findButton(ctx.tree, 'L:formulaDiagram')
  button.props.onClick()
  await ctx.rerender()
  assert.equal(findAlert(ctx.tree), null)

  ctx.hooks.unmount()
  delete win.__DSH_FORMULA_DIAGRAM_OPEN__
})

test('panel: window.__DSH_TIKZ_EDITOR_INSERT__ inserts, marks dirty, and shows a transient note', async () => {
  timers.length = 0
  editorState.calls.length = 0
  editorState.failReason = null
  editorState.throwError = null
  delete win.__DSH_FORMULA_DIAGRAM_OPEN__
  delete win.__DSH_TIKZ_EDITOR_INSERT__
  const ctx = await mount()
  const insert = win.__DSH_TIKZ_EDITOR_INSERT__
  assert.equal(typeof insert, 'function')

  // Before the insert the figure is clean (no dirty marker).
  assert.ok(!text(ctx.tree).includes('L:dirty'), 'newly loaded figure is clean')

  // Default payload: anchor (0,0), group true, exactly {ok:true}, synchronous.
  const payload = { tikz: '\\draw (0,0) -- (1,0);' }
  const out = insert(payload)
  assert.deepEqual(out, { ok: true })
  assert.equal(Object.keys(out).join(','), 'ok')
  assert.equal(typeof out.then, 'undefined', 'insert API is synchronous')
  assert.equal(editorState.calls.length, 1)
  assert.deepEqual(editorState.calls[0], {
    snippets: ['\\draw (0,0) -- (1,0);'],
    options: { anchor: { x: 0, y: 0 }, group: true },
  })
  assert.equal(Object.hasOwn(payload, 'anchor'), false, 'payload not mutated')
  assert.equal(Object.hasOwn(payload, 'group'), false, 'payload not mutated')

  // Dirty indicator + positive note appear immediately on the next render.
  await ctx.rerender()
  const insertedText = text(ctx.tree)
  assert.ok(insertedText.includes('L:dirty'), 'insert marks the panel dirty when the source differs from the baseline')
  assert.ok(insertedText.includes('L:formulaInserted'), 'a positive note is shown after insertion')
  const noteNode = findNode(ctx.tree, node => node.props?.role === 'status' && textOf(node).includes('L:formulaInserted'))
  assert.ok(noteNode, 'the note is exposed as a status region')
  assert.ok(String(noteNode.props.className).includes('dsh-tikz-note'), 'the note reuses the panel note style')

  // The note clears after its 6000 ms timer; dirty state remains.
  const noteTimers = timers.filter(timer => timer.ms === 6000)
  assert.equal(noteTimers.length, 1, 'one 6000 ms note timer is scheduled')
  noteTimers[0].fn()
  await ctx.rerender()
  assert.ok(!text(ctx.tree).includes('L:formulaInserted'), 'the note clears after its timer')
  assert.ok(text(ctx.tree).includes('L:dirty'), 'dirty remains after the note clears')

  // Explicit anchor/group are forwarded verbatim; group is true unless exactly false.
  const out2 = insert({ tikz: '\\node at (0,0) {B};', anchor: { x: 2.5, y: -1 }, group: false })
  assert.deepEqual(out2, { ok: true })
  assert.deepEqual(editorState.calls[1], {
    snippets: ['\\node at (0,0) {B};'],
    options: { anchor: { x: 2.5, y: -1 }, group: false },
  })
  assert.deepEqual(insert({ tikz: 'x', group: 0 }), { ok: true })
  assert.deepEqual(editorState.calls[2].options, { anchor: { x: 0, y: 0 }, group: true })
  assert.deepEqual(insert({ tikz: 'x', anchor: { x: 0, y: 0 }, group: true }), { ok: true })
  assert.deepEqual(editorState.calls[3].options, { anchor: { x: 0, y: 0 }, group: true })

  ctx.hooks.unmount()
})

test('panel: insert failures are returned as {ok:false, reason} and do not set dirty/note', async () => {
  timers.length = 0
  editorState.calls.length = 0
  editorState.failReason = null
  editorState.throwError = null
  delete win.__DSH_TIKZ_EDITOR_INSERT__
  const ctx = await mount()
  const insert = win.__DSH_TIKZ_EDITOR_INSERT__
  assert.ok(!text(ctx.tree).includes('L:dirty'), 'figure starts clean')

  // Editor rejects the snippet (e.g. empty fragment): its reason is passed through.
  editorState.failReason = 'No TikZ snippets were provided.'
  let out = insert({ tikz: '' })
  assert.deepEqual(out, { ok: false, reason: 'No TikZ snippets were provided.' })
  assert.equal(typeof out.then, 'undefined', 'failure result is synchronous too')
  assert.equal(editorState.calls.length, 1, 'the empty string is still handed to the editor')

  // Editor throws: the message becomes the reason.
  editorState.failReason = null
  editorState.throwError = new Error('insert exploded')
  out = insert({ tikz: '\\draw (0,0)--(1,0);' })
  assert.deepEqual(out, { ok: false, reason: 'insert exploded' })
  editorState.throwError = null

  // Malformed payloads never reach the editor.
  const callsBefore = editorState.calls.length
  for (const payload of [null, undefined, 'text', 42, [], {}, { tikz: 5 }, { tikz: null }]) {
    out = insert(payload)
    assert.deepEqual(out, { ok: false, reason: 'The insert request must contain a TikZ string.' }, JSON.stringify(payload))
  }
  assert.equal(editorState.calls.length, callsBefore, 'invalid payloads do not reach insertSnippetsAtViewCenter')

  // Editor bridge capability temporarily missing (older editor build).
  const savedInsert = editorApi.insertSnippetsAtViewCenter
  editorApi.insertSnippetsAtViewCenter = undefined
  out = insert({ tikz: 'x' })
  assert.deepEqual(out, { ok: false, reason: 'The embedded editor does not support view-centre insertion.' })
  editorApi.insertSnippetsAtViewCenter = savedInsert

  // None of the failures marked the panel dirty or produced a note.
  await ctx.rerender()
  assert.ok(!text(ctx.tree).includes('L:dirty'), 'failed inserts must not mark dirty')
  assert.ok(!text(ctx.tree).includes('L:formulaInserted'), 'failed inserts must not show the success note')
  assert.equal(findAlert(ctx.tree), null, 'insert failures are reported to the overlay, not the panel error strip')

  ctx.hooks.unmount()
})

test('panel: cleanup on bridge loss, re-exposure on reattach, and only-if-ours on unmount', async () => {
  timers.length = 0
  editorState.calls.length = 0
  editorState.failReason = null
  editorState.throwError = null
  delete win.__DSH_TIKZ_EDITOR_INSERT__
  const ctx = await mount()
  assert.equal(typeof win.__DSH_TIKZ_EDITOR_INSERT__, 'function')

  // Reload the editor: bridge resets -> API removed and button hidden.
  const reload = findButton(ctx.tree, 'L:reload')
  assert.ok(reload, 'reload button present')
  reload.props.onClick()
  await ctx.rerender()
  assert.equal(typeof win.__DSH_TIKZ_EDITOR_INSERT__, 'undefined', 'bridge loss removes the global insert API')
  assert.equal(findButton(ctx.tree, 'L:formulaDiagram'), null, 'bridge loss hides the formula button')
  assert.equal(findAlert(ctx.tree), null, 'reload does not report an error')

  // Reattach the mock bridge: API and button come back.
  await ctx.attach()
  assert.equal(typeof win.__DSH_TIKZ_EDITOR_INSERT__, 'function', 'API is published again after reattachment')
  assert.ok(findButton(ctx.tree, 'L:formulaDiagram'), 'formula button returns after reattachment')
  await ctx.rerender()
  assert.equal(findIframe(ctx.tree).props.ref.current, frame)

  // If another owner replaced the global, unmounting must not delete theirs.
  const sentinel = () => 'sentinel'
  win.__DSH_TIKZ_EDITOR_INSERT__ = sentinel
  ctx.hooks.unmount()
  assert.equal(win.__DSH_TIKZ_EDITOR_INSERT__, sentinel, 'cleanup must leave a foreign handler in place')
  delete win.__DSH_TIKZ_EDITOR_INSERT__

  // Fresh mount: unmounting while ours removes the API.
  const ctx2 = await mount()
  assert.equal(typeof win.__DSH_TIKZ_EDITOR_INSERT__, 'function')
  ctx2.hooks.unmount()
  assert.equal(Object.hasOwn(win, '__DSH_TIKZ_EDITOR_INSERT__'), false, 'unmount removes the API when it is still ours')
})

test('panel: no effect errors were swallowed while exercising the panel', async () => {
  // The hooks runtime records exceptions thrown by effects; a clean run has none.
  const ctx = await mount()
  ctx.hooks.unmount()
  assert.deepEqual(allEffectErrors, [], 'no effect may throw while exercising the panel')
  assert.equal(timers.some(timer => timer.ms === 6000), false, 'no success note timer is pending at the end')
})

/**
 * Unit tests for the Formula Diagram v0.2 TikZ-editor integration helpers.
 *
 * Loads tools/dsh-tikz-editor/client.js through a fake __ModuleLoader__ and
 * exercises the pure functions that back window.__DSH_TIKZ_EDITOR_INSERT__
 * and the "Formula diagram" header action. No React rendering here; the
 * full panel harness lives in panel.test.mjs.
 */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'

const CLIENT = process.env.TIKZ_CLIENT || '/root/prj/bch15_5-1215/tools/dsh-tikz-editor/client.js'

const win = { __ModuleLoader__: { load(definition) { win.definition = definition } } }
globalThis.window = win
await import(`${pathToFileURL(CLIENT).href}?t=${Date.now()}-${Math.random()}`)
assert.ok(win.definition, 'client.js must call window.__ModuleLoader__.load')
const module = win.definition.factory(name => {
  if (name === 'react') {
    return { Fragment: Symbol.for('react.fragment'), createElement() { throw new Error('render not used in helper tests') } }
  }
  throw new Error(`unexpected require: ${name}`)
})
const I = module.__internals
const { insertFragmentViaBridge, createInsertHandler, exposeInsertApi } = I

function mockEditor(overrides = {}) {
  const state = { source: 'BASE', calls: [] }
  const editor = {
    getSource: () => state.source,
    setSource: source => { state.source = source },
    insertSnippetsAtViewCenter(snippets, options) {
      state.calls.push({ snippets, options })
      state.source += `|${snippets.join(',')}`
      return { ok: true, selectedSourceIds: ['s1'], grouped: options?.group !== false, delta: null }
    },
    ...overrides,
  }
  return { editor, state }
}

test('global API names match the shared contract', () => {
  assert.equal(I.FORMULA_OPEN_API, '__DSH_FORMULA_DIAGRAM_OPEN__')
  assert.equal(I.INSERT_API, '__DSH_TIKZ_EDITOR_INSERT__')
})

test('EN and ZH dictionaries stay in sync and carry the v0.2 keys', () => {
  const en = Object.keys(I.EN).sort()
  const zh = Object.keys(I.ZH).sort()
  assert.deepEqual(en, zh, 'EN and ZH must have identical key sets')
  for (const key of ['formulaDiagram', 'formulaDiagramHint', 'formulaUnavailable', 'formulaOpenFailed', 'formulaInserted']) {
    assert.equal(typeof I.EN[key], 'string', `EN.${key}`)
    assert.equal(typeof I.ZH[key], 'string', `ZH.${key}`)
    assert.ok(I.EN[key].length > 0, `EN.${key} must not be empty`)
    assert.ok(I.ZH[key].length > 0, `ZH.${key} must not be empty`)
  }
  assert.equal(I.EN.formulaDiagram, 'Formula diagram')
  assert.equal(I.ZH.formulaDiagram, '公式成图')
  assert.match(I.EN.formulaUnavailable, /Formula Diagram plugin is not enabled/)
  assert.match(I.ZH.formulaUnavailable, /公式成图插件未启用/)
  assert.match(I.EN.formulaDiagramHint, /insert/i)
  assert.match(I.ZH.formulaDiagramHint, /插入/)
})

test('insertFragmentViaBridge: defaults anchor to the origin, groups by default, returns exactly {ok:true}', () => {
  const { editor, state } = mockEditor()
  const payload = { tikz: '\\draw (0,0) -- (1,0);' }
  const result = insertFragmentViaBridge(editor, payload)
  assert.deepEqual(result, { ok: true })
  assert.deepEqual(state.calls, [{
    snippets: ['\\draw (0,0) -- (1,0);'],
    options: { anchor: { x: 0, y: 0 }, group: true },
  }])
  assert.equal(Object.hasOwn(payload, 'anchor'), false, 'the payload must not be mutated')
  assert.equal(Object.hasOwn(payload, 'group'), false, 'the payload must not be mutated')
  assert.equal(Object.keys(result).join(','), 'ok', 'success must not leak editor-only fields')
})

test('insertFragmentViaBridge: forwards anchor and group verbatim', () => {
  const { editor, state } = mockEditor()
  const payload = { tikz: '\\node at (0,0) {A};', anchor: { x: 12.5, y: -3 }, group: false }
  assert.deepEqual(insertFragmentViaBridge(editor, payload), { ok: true })
  assert.deepEqual(state.calls[0].options, { anchor: { x: 12.5, y: -3 }, group: false })
  assert.deepEqual(payload.anchor, { x: 12.5, y: -3 }, 'anchor object is passed through unchanged')
  // group is included unless it is exactly false
  insertFragmentViaBridge(editor, { tikz: 'x', group: true })
  insertFragmentViaBridge(editor, { tikz: 'x', group: 0 })
  insertFragmentViaBridge(editor, { tikz: 'x', group: null })
  assert.deepEqual(state.calls.slice(1).map(call => call.options.group), [true, true, true])
  // anchor defaults only on null/undefined, an explicit object is not replaced
  insertFragmentViaBridge(editor, { tikz: 'x', anchor: null })
  assert.deepEqual(state.calls.at(-1).options.anchor, { x: 0, y: 0 })
  insertFragmentViaBridge(editor, { tikz: 'x' })
  assert.deepEqual(state.calls.at(-1).options.anchor, { x: 0, y: 0 })
})

test('insertFragmentViaBridge: rejects malformed payloads without touching the editor', () => {
  const { editor, state } = mockEditor()
  const bad = [null, undefined, 'text', 42, true, [], {}, { tikz: 3 }, { tikz: null }, { tikz: undefined }, { tikz: ['a'] }, { tikz: { raw: 'x' } }]
  for (const payload of bad) {
    const result = insertFragmentViaBridge(editor, payload)
    assert.deepEqual(result, { ok: false, reason: 'The insert request must contain a TikZ string.' }, JSON.stringify(payload))
  }
  assert.equal(state.calls.length, 0, 'invalid payloads must not reach insertSnippetsAtViewCenter')
  assert.equal(state.source, 'BASE', 'invalid payloads must not change the source')
})

test('insertFragmentViaBridge: a valid but empty string reaches the editor (which rejects it)', () => {
  const { editor, state } = mockEditor({
    insertSnippetsAtViewCenter(snippets, options) {
      state.calls.push({ snippets, options })
      return { ok: false, reason: 'No TikZ snippets were provided.' }
    },
  })
  assert.deepEqual(insertFragmentViaBridge(editor, { tikz: '' }), { ok: false, reason: 'No TikZ snippets were provided.' })
  assert.equal(state.calls.length, 1)
})

test('insertFragmentViaBridge: missing editor / missing bridge capability', () => {
  const expected = { ok: false, reason: 'The embedded editor does not support view-centre insertion.' }
  assert.deepEqual(insertFragmentViaBridge(null, { tikz: 'x' }), expected)
  assert.deepEqual(insertFragmentViaBridge(undefined, { tikz: 'x' }), expected)
  assert.deepEqual(insertFragmentViaBridge({}, { tikz: 'x' }), expected)
  assert.deepEqual(insertFragmentViaBridge({ insertSnippetsAtViewCenter: 'nope' }, { tikz: 'x' }), expected)
})

test('insertFragmentViaBridge: propagates editor failures and exceptions as human-readable reasons', () => {
  const failing = reason => mockEditor({
    insertSnippetsAtViewCenter(snippets, options) {
      return reason === undefined ? { ok: false } : { ok: false, reason }
    },
  }).editor
  assert.deepEqual(
    insertFragmentViaBridge(failing('No TikZ snippets were provided.'), { tikz: 'x' }),
    { ok: false, reason: 'No TikZ snippets were provided.' })
  // non-string / empty reasons fall back to a readable sentence
  for (const reason of [undefined, '', null, 7, { message: 'x' }]) {
    assert.deepEqual(
      insertFragmentViaBridge(failing(reason), { tikz: 'x' }),
      { ok: false, reason: 'The editor could not insert the snippet.' })
  }
  // `ok` must be strictly true, not just truthy
  for (const result of [{ ok: 1 }, { ok: 'true' }, null, undefined]) {
    const editor = { insertSnippetsAtViewCenter: () => result }
    assert.deepEqual(insertFragmentViaBridge(editor, { tikz: 'x' }),
      { ok: false, reason: 'The editor could not insert the snippet.' })
  }
  const throwing = mockEditor({
    insertSnippetsAtViewCenter() { throw new Error('insert exploded') },
  }).editor
  assert.deepEqual(insertFragmentViaBridge(throwing, { tikz: 'x' }), { ok: false, reason: 'insert exploded' })
  const throwingString = mockEditor({
    insertSnippetsAtViewCenter() { throw 'plain failure' },
  }).editor
  assert.deepEqual(insertFragmentViaBridge(throwingString, { tikz: 'x' }), { ok: false, reason: 'plain failure' })
})

test('insertFragmentViaBridge: hostile payload/result accessors are normalised, never thrown', () => {
  const { editor, state } = mockEditor()
  const hostileTikz = {}
  Object.defineProperty(hostileTikz, 'tikz', { get() { throw new Error('tikz getter exploded') } })
  assert.deepEqual(insertFragmentViaBridge(editor, hostileTikz), { ok: false, reason: 'tikz getter exploded' })
  assert.equal(state.calls.length, 0, 'a payload whose tikz cannot be read never reaches the editor')

  const hostileAnchor = { tikz: 'x' }
  Object.defineProperty(hostileAnchor, 'anchor', { get() { throw new Error('anchor getter exploded') } })
  assert.deepEqual(insertFragmentViaBridge(editor, hostileAnchor), { ok: false, reason: 'anchor getter exploded' })

  const hostileResult = { insertSnippetsAtViewCenter: () => ({ get ok() { throw new Error('ok getter exploded') } }) }
  assert.deepEqual(insertFragmentViaBridge(hostileResult, { tikz: 'x' }), { ok: false, reason: 'ok getter exploded' })
  const hostileReason = { insertSnippetsAtViewCenter: () => ({ ok: false, get reason() { throw new Error('reason getter exploded') } }) }
  assert.deepEqual(insertFragmentViaBridge(hostileReason, { tikz: 'x' }), { ok: false, reason: 'reason getter exploded' })

  // Through the handler the same hostile payload yields {ok:false, reason} and no side effects.
  let dirty = 0
  let inserted = 0
  const handler = createInsertHandler({
    getEditor: () => editor,
    getBaseline: () => 'BASE',
    onDirty: () => { dirty += 1 },
    onInserted: () => { inserted += 1 },
  })
  assert.deepEqual(handler(hostileTikz), { ok: false, reason: 'tikz getter exploded' })
  assert.equal(dirty, 0)
  assert.equal(inserted, 0)
})

test('createInsertHandler: bridge-unavailable and invalid-payload paths never throw', () => {
  const events = { dirty: [], inserted: 0 }
  const hooks = (getEditor) => ({
    getEditor,
    getBaseline: () => 'BASE',
    onDirty: value => { events.dirty.push(value) },
    onInserted: () => { events.inserted += 1 },
  })
  const unready = createInsertHandler(hooks(() => null))
  assert.deepEqual(unready({ tikz: 'x' }), { ok: false, reason: 'The TikZ editor bridge is not ready.' })
  const throwing = createInsertHandler(hooks(() => { throw new Error('bridge read failed') }))
  assert.deepEqual(throwing({ tikz: 'x' }), { ok: false, reason: 'bridge read failed' })
  const { editor, state } = mockEditor()
  const invalid = createInsertHandler(hooks(() => editor))
  assert.deepEqual(invalid(null), { ok: false, reason: 'The insert request must contain a TikZ string.' })
  assert.deepEqual(invalid({ tikz: 1 }), { ok: false, reason: 'The insert request must contain a TikZ string.' })
  assert.equal(state.calls.length, 0)
  assert.deepEqual(events, { dirty: [], inserted: 0 })

  const noCapability = createInsertHandler(hooks(() => ({ getSource: () => 'BASE' })))
  assert.deepEqual(noCapability({ tikz: 'x' }), { ok: false, reason: 'The embedded editor does not support view-centre insertion.' })
  assert.deepEqual(events, { dirty: [], inserted: 0 })
})

test('createInsertHandler: failed insertion does not mark dirty or emit the note', () => {
  const events = { dirty: [], inserted: 0 }
  const { editor } = mockEditor({
    insertSnippetsAtViewCenter: () => ({ ok: false, reason: 'rejected by parser' }),
  })
  const handler = createInsertHandler({
    getEditor: () => editor,
    getBaseline: () => 'BASE',
    onDirty: value => { events.dirty.push(value) },
    onInserted: () => { events.inserted += 1 },
  })
  assert.deepEqual(handler({ tikz: 'x' }), { ok: false, reason: 'rejected by parser' })
  assert.deepEqual(events, { dirty: [], inserted: 0 })
})

test('createInsertHandler: success marks dirty only when the live source differs from the baseline', () => {
  // Source changes: dirty once, then onInserted, returns exactly {ok:true}.
  {
    const events = { dirty: [], inserted: 0 }
    const { editor, state } = mockEditor()
    const handler = createInsertHandler({
      getEditor: () => editor,
      getBaseline: () => 'BASE',
      onDirty: value => { events.dirty.push(value) },
      onInserted: () => { events.inserted += 1 },
    })
    const result = handler({ tikz: 'T' })
    assert.deepEqual(result, { ok: true })
    assert.equal(Object.keys(result).join(','), 'ok')
    assert.equal(typeof result.then, 'undefined', 'the insert API must be synchronous')
    assert.deepEqual(events, { dirty: [true], inserted: 1 })
    assert.deepEqual(state.calls[0], { snippets: ['T'], options: { anchor: { x: 0, y: 0 }, group: true } })
  }
  // Editor reports an unchanged source (no-op insert): not dirty, still inserted/noted.
  {
    const events = { dirty: [], inserted: 0 }
    const { editor } = mockEditor({ getSource: () => 'BASE' })
    const handler = createInsertHandler({
      getEditor: () => editor,
      getBaseline: () => 'BASE',
      onDirty: value => { events.dirty.push(value) },
      onInserted: () => { events.inserted += 1 },
    })
    assert.deepEqual(handler({ tikz: 'T' }), { ok: true })
    assert.deepEqual(events, { dirty: [], inserted: 1 })
  }
  // Baseline changes after installation (e.g. a save) are read live, not captured.
  {
    let baseline = 'BASE'
    const events = { dirty: [], inserted: 0 }
    const { editor } = mockEditor()
    const handler = createInsertHandler({
      getEditor: () => editor,
      getBaseline: () => baseline,
      onDirty: value => { events.dirty.push(value) },
      onInserted: () => { events.inserted += 1 },
    })
    baseline = 'BASE|T' // pretend the save happened and matches what the insert will produce
    assert.deepEqual(handler({ tikz: 'T' }), { ok: true })
    assert.deepEqual(events, { dirty: [], inserted: 1 })
  }
})

test('createInsertHandler: dirty/note UI failures never turn success into failure', () => {
  {
    const { editor } = mockEditor({ getSource: () => { throw new Error('source unreadable') } })
    let inserted = 0
    const handler = createInsertHandler({
      getEditor: () => editor,
      getBaseline: () => 'BASE',
      onDirty: () => { throw new Error('should not run') },
      onInserted: () => { inserted += 1 },
    })
    assert.deepEqual(handler({ tikz: 'T' }), { ok: true })
    assert.equal(inserted, 1)
  }
  {
    const { editor } = mockEditor()
    const dirty = []
    const handler = createInsertHandler({
      getEditor: () => editor,
      getBaseline: () => 'BASE',
      onDirty: value => { dirty.push(value); throw new Error('setState failed') },
      onInserted: () => { throw new Error('setState failed') },
    })
    assert.deepEqual(handler({ tikz: 'T' }), { ok: true })
    assert.deepEqual(dirty, [true])
  }
})

test('createInsertHandler: repeated and re-entrant calls are independent', () => {
  const { editor, state } = mockEditor()
  const inserted = []
  let baseline = 'BASE'
  const handler = createInsertHandler({
    getEditor: () => editor,
    getBaseline: () => baseline,
    onDirty: () => {},
    onInserted: () => { inserted.push(editor.getSource()) },
  })
  assert.deepEqual(handler({ tikz: 'one' }), { ok: true })
  assert.deepEqual(handler({ tikz: 'two', anchor: { x: 1, y: 2 }, group: false }), { ok: true })
  assert.equal(state.calls.length, 2)
  assert.deepEqual(state.calls[1], { snippets: ['two'], options: { anchor: { x: 1, y: 2 }, group: false } })
  assert.equal(inserted.length, 2)
  assert.equal(state.source, 'BASE|one|two')
})

test('exposeInsertApi: publishes under the contract name and cleanup removes only its own function', () => {
  const target = {}
  const first = () => 'first'
  const cleanupFirst = exposeInsertApi(target, first)
  assert.equal(target[I.INSERT_API], first)
  assert.equal(target.__DSH_TIKZ_EDITOR_INSERT__, first)
  cleanupFirst()
  assert.equal(Object.hasOwn(target, I.INSERT_API), false, 'cleanup deletes the property so typeof is undefined')
  cleanupFirst()
  assert.equal(Object.hasOwn(target, I.INSERT_API), false, 'cleanup is idempotent')

  // A newer owner replaced us: our cleanup must not touch it.
  const second = () => 'second'
  const cleanupSecond = exposeInsertApi(target, second)
  const sentinel = () => 'sentinel'
  target[I.INSERT_API] = sentinel
  cleanupSecond()
  assert.equal(target[I.INSERT_API], sentinel, 'cleanup must leave a foreign handler in place')
  // ...and a stale cleanup after a new owner appears must not remove the new handler.
  const third = () => 'third'
  target[I.INSERT_API] = third
  cleanupFirst()
  assert.equal(target[I.INSERT_API], third)
})

test('exposeInsertApi: falls back to undefined when delete is not allowed', () => {
  const target = {}
  Object.defineProperty(target, I.INSERT_API, { value: 'old', writable: true, configurable: false })
  const handler = () => {}
  const cleanup = exposeInsertApi(target, handler)
  assert.equal(target[I.INSERT_API], handler)
  cleanup()
  assert.equal(target[I.INSERT_API], undefined)
})

test('popout page is untouched: it does not load client.js or know the formula globals', async () => {
  const root = '/root/prj/bch15_5-1215/tools/dsh-tikz-editor'
  const html = await readFile(`${root}/editor-dist/popout.html`, 'utf8')
  assert.match(html, /<script src="\.\/popout\.js"><\/script>/)
  assert.doesNotMatch(html, /client\.js/)
  assert.doesNotMatch(html, /formula/i)
  const popoutJs = await readFile(`${root}/editor-dist/popout.js`, 'utf8')
  assert.doesNotMatch(popoutJs, /__DSH_FORMULA_DIAGRAM_OPEN__/)
  assert.doesNotMatch(popoutJs, /__DSH_TIKZ_EDITOR_INSERT__/)
  assert.doesNotMatch(popoutJs, /formulaDiagram/)
})

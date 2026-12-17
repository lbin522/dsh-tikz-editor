/**
 * Stub editor page for the TikZ editor plumbing.
 *
 * This is intentionally NOT a visual TikZ editor: it is a small source editor
 * plus build preview used to prove the DSH panel → Host API → workspace file →
 * build script → preview loop before the real TikZ Editor build is dropped
 * into this directory. It uses only the shared `/x-tikz-editor/api/*` routes,
 * so it runs identically inside the DSH main panel, inside the standalone
 * server, and directly from the editor iframe.
 *
 * Replace this directory's contents with the wrapper build (Vite base
 * `/x-tikz-editor/editor/`) to get the real visual editor; the API does not
 * change.
 */
const API = '/x-tikz-editor/api'

const params = new URLSearchParams(window.location.search)
const embedded = params.get('embed') === '1' || window.parent !== window

const state = {
  root: params.get('root') || '',
  path: params.get('path') || '',
  mtimeMs: null,
  dirty: false,
  busy: false,
  workspaces: [],
  files: [],
}

const els = {
  title: document.getElementById('title'),
  dirty: document.getElementById('dirty'),
  workspace: document.getElementById('workspace'),
  file: document.getElementById('file'),
  workspaceField: document.getElementById('workspace-field'),
  fileField: document.getElementById('file-field'),
  save: document.getElementById('save'),
  build: document.getElementById('build'),
  status: document.getElementById('status'),
  source: document.getElementById('source'),
  preview: document.getElementById('preview'),
  previewEmpty: document.getElementById('preview-empty'),
  previewNote: document.getElementById('preview-note'),
  log: document.getElementById('log'),
  stubBadge: document.getElementById('stub-badge'),
}

if (embedded) {
  document.body.classList.add('embed')
  els.workspaceField.hidden = true
  els.fileField.hidden = true
}

/**
 * Show one status line.
 * @param {string} text - message.
 * @param {'ok'|'warn'|'err'|''} [tone] - colour class.
 */
function setStatus(text, tone = '') {
  els.status.textContent = text
  els.status.className = tone
}

/**
 * Tell the embedding DSH panel about dirty/saved/build transitions.
 * @param {string} type - message type.
 * @param {Record<string, unknown>} [detail] - extra fields.
 */
function notify(type, detail = {}) {
  if (!embedded) return
  try {
    window.parent.postMessage({ source: 'tikz-editor', type, ...detail }, window.location.origin)
  } catch {
    // A detached parent has nothing to hear.
  }
}

/**
 * Track the unsaved marker and inform the panel.
 * @param {boolean} dirty - whether the textarea differs from disk.
 */
function setDirty(dirty) {
  state.dirty = dirty
  els.dirty.hidden = !dirty
  notify('dirty', { dirty })
}

/**
 * Call one Host API route and unwrap its JSON envelope.
 * @param {string} path - route below `/api`.
 * @param {RequestInit} [init] - fetch options.
 * @returns {Promise<any>} the `ok: true` payload.
 */
async function api(path, init) {
  const headers = { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}) }
  let response
  try {
    response = await fetch(API + path, { ...init, headers: { ...headers, ...(init?.headers || {}) } })
  } catch (error) {
    throw new Error(`无法连接宿主服务：${error?.message ?? error}`)
  }
  let data = null
  try {
    data = await response.json()
  } catch {
    data = null
  }
  if (!response.ok || data === null || data.ok !== true) {
    const failure = new Error(data?.message || `请求失败 (HTTP ${response.status})`)
    failure.status = response.status
    failure.code = data?.code
    throw failure
  }
  return data
}

/** Rewrite the address bar so a reload keeps the current workspace and file. */
function updateUrl() {
  const next = new URLSearchParams()
  if (state.root) next.set('root', state.root)
  if (state.path) next.set('path', state.path)
  if (embedded) next.set('embed', '1')
  const query = next.toString()
  history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`)
}

/**
 * Replace a select's options.
 * @param {HTMLSelectElement} select - target.
 * @param {Array<{value: string, label: string}>} options - rows.
 * @param {string} [placeholder] - first disabled option when rows are empty.
 */
function fillSelect(select, options, placeholder = '（无）') {
  select.textContent = ''
  if (options.length === 0) {
    const option = document.createElement('option')
    option.value = ''
    option.textContent = placeholder
    option.disabled = true
    option.selected = true
    select.append(option)
    return
  }
  for (const row of options) {
    const option = document.createElement('option')
    option.value = row.value
    option.textContent = row.label
    select.append(option)
  }
}

/** Refresh the file select from the current workspace list. */
function fillFileSelect() {
  fillSelect(els.file, state.files.map(file => ({ value: file.path, label: file.path })), '（该工作区没有 .tex 图件）')
  if (state.path && state.files.some(file => file.path === state.path)) els.file.value = state.path
}

/** Show the empty-preview placeholder. */
function showPreviewEmpty(text) {
  els.preview.hidden = true
  els.preview.removeAttribute('src')
  els.previewEmpty.hidden = false
  els.previewEmpty.textContent = text
}

/**
 * Point the preview image at one built artifact.
 * @param {string|null} rel - workspace-relative artifact path.
 * @param {number|string} [stamp] - cache-busting timestamp.
 */
function updatePreview(rel, stamp) {
  if (!rel) {
    showPreviewEmpty('尚未构建。点击“构建”后这里显示 SVG/PNG 预览。')
    els.previewNote.textContent = ''
    return
  }
  const lower = rel.toLowerCase()
  if (lower.endsWith('.pdf')) {
    showPreviewEmpty(`输出为 PDF：${rel}`)
    els.previewNote.textContent = rel
    return
  }
  els.previewNote.textContent = rel
  els.preview.onload = () => {
    els.preview.hidden = false
    els.previewEmpty.hidden = true
  }
  els.preview.onerror = () => {
    showPreviewEmpty('预览不可用（尚未构建，或该输出不在预览范围内）。')
  }
  els.preview.src = `${API}/raw?root=${encodeURIComponent(state.root)}&path=${encodeURIComponent(rel)}&t=${encodeURIComponent(String(stamp ?? Date.now()))}`
}

/** Ask before discarding unsaved edits. */
function confirmDiscard() {
  return !state.dirty || window.confirm('当前文件有未保存修改，确定放弃这些修改吗？')
}

/** Load the workspace list and pick a root. */
async function loadWorkspaces() {
  const data = await api('/workspaces')
  state.workspaces = Array.isArray(data.workspaces) ? data.workspaces : []
  fillSelect(els.workspace, state.workspaces.map(workspace => ({
    value: workspace.path,
    label: `${workspace.title} — ${workspace.path}`,
  })), '（没有已注册的工作区）')
  if (state.workspaces.length === 0) {
    setStatus('没有可用的工作区：请把项目注册为 DSH Workspace，或在插件配置里设置 extraRoots。', 'err')
    return false
  }
  if (!state.workspaces.some(workspace => workspace.path === state.root)) {
    state.root = state.workspaces[0].path
  }
  els.workspace.value = state.root
  return true
}

/** Load the `.tex` file list of the current workspace. */
async function loadFiles() {
  const data = await api(`/files?root=${encodeURIComponent(state.root)}`)
  state.files = Array.isArray(data.files) ? data.files : []
  fillFileSelect()
  if (data.truncated) setStatus(`图件数量超过上限，仅显示前 ${state.files.length} 个。`, 'warn')
}

/**
 * Open one workspace file into the textarea.
 * @param {string} path - workspace-relative path.
 * @returns {Promise<boolean>} whether the file was loaded.
 */
async function loadFile(path) {
  setStatus('读取中…')
  try {
    const data = await api(`/file?root=${encodeURIComponent(state.root)}&path=${encodeURIComponent(path)}`)
    state.path = data.path
    state.mtimeMs = data.mtimeMs
    els.source.value = data.content
    els.title.textContent = `${data.path} — TikZ Editor`
    document.title = `${data.path} — TikZ Editor`
    setDirty(false)
    updateUrl()
    if (state.files.some(file => file.path === data.path)) els.file.value = data.path
    const base = data.path.replace(/\.(tex|tikz)$/i, '')
    updatePreview(`${base}.svg`, data.mtimeMs)
    setStatus(`已打开 ${data.path}（${data.bytes} bytes）`, 'ok')
    notify('opened', { root: state.root, path: data.path, mtimeMs: data.mtimeMs })
    return true
  } catch (error) {
    setStatus(`打开失败：${error.message}`, 'err')
    notify('error', { message: error.message })
    return false
  }
}

/** Save the textarea back to the selected workspace file. */
async function save() {
  if (!state.path) {
    setStatus('没有已打开的文件', 'warn')
    return false
  }
  if (state.busy) return false
  state.busy = true
  els.save.disabled = true
  setStatus('保存中…')
  try {
    const content = els.source.value
    let data
    try {
      data = await api('/file', {
        method: 'POST',
        body: JSON.stringify({ root: state.root, path: state.path, content, expectedMtimeMs: state.mtimeMs }),
      })
    } catch (error) {
      if (error.status === 409) {
        if (!window.confirm('磁盘上的文件已被其他程序修改。仍要覆盖它吗？')) {
          setStatus('保存已取消：文件已在磁盘上变化，请重新打开以载入最新内容。', 'warn')
          return false
        }
        data = await api('/file', { method: 'POST', body: JSON.stringify({ root: state.root, path: state.path, content }) })
      } else {
        throw error
      }
    }
    state.mtimeMs = data.mtimeMs
    setDirty(false)
    setStatus(`已保存 ${data.path}（${data.bytes} bytes）`, 'ok')
    notify('saved', { root: state.root, path: data.path, mtimeMs: data.mtimeMs })
    return true
  } catch (error) {
    setStatus(`保存失败：${error.message}`, 'err')
    notify('error', { message: error.message })
    return false
  } finally {
    state.busy = false
    els.save.disabled = false
  }
}

/** Save if needed, then run the project's figure build script. */
async function build() {
  if (!state.path) {
    setStatus('没有已打开的文件', 'warn')
    return
  }
  if (state.busy) return
  if (state.dirty) {
    const saved = await save()
    if (!saved) return
  }
  state.busy = true
  els.build.disabled = true
  els.log.hidden = false
  els.log.textContent = ''
  setStatus('构建中…')
  try {
    const data = await api('/build', { method: 'POST', body: JSON.stringify({ root: state.root, path: state.path }) })
    const result = data.build || {}
    const pieces = []
    if (result.stdout) pieces.push(String(result.stdout).trimEnd())
    if (result.stderr) pieces.push(String(result.stderr).trimEnd())
    els.log.textContent = pieces.join('\n') || '（构建脚本没有输出）'
    if (result.timedOut) setStatus(`构建超时（${result.durationMs ?? '?'} ms）`, 'err')
    else if (result.exitCode !== 0) setStatus(`构建失败（exit ${result.exitCode ?? '?'}）`, 'err')
    else setStatus(`构建成功（${result.durationMs ?? '?'} ms）`, 'ok')
    const outputs = data.outputs || {}
    const chosen = outputs.svg?.exists ? outputs.svg : (outputs.png?.exists ? outputs.png : null)
    if (chosen) {
      updatePreview(chosen.path, chosen.mtimeMs)
      if (Array.isArray(state.files) && state.files.some(file => file.path === state.path)) {
        const entry = state.files.find(file => file.path === state.path)
        if (entry) entry.mtimeMs = outputs.svg?.mtimeMs ?? entry.mtimeMs
      }
    } else {
      showPreviewEmpty('构建没有生成预期的 SVG/PNG 输出，请查看日志。')
    }
    notify('build', {
      root: state.root,
      path: data.path,
      exitCode: result.exitCode ?? null,
      ok: result.exitCode === 0 && !result.timedOut,
      timedOut: result.timedOut === true,
    })
  } catch (error) {
    els.log.textContent = error.message
    setStatus(`构建失败：${error.message}`, 'err')
    notify('error', { message: error.message })
  } finally {
    state.busy = false
    els.build.disabled = false
  }
}

/* ------------------------------------------------------------------------- */
/* Wiring                                                                     */
/* ------------------------------------------------------------------------- */

els.source.addEventListener('input', () => {
  if (!state.dirty) setDirty(true)
})

els.workspace.addEventListener('change', async () => {
  if (!confirmDiscard()) {
    els.workspace.value = state.root
    return
  }
  state.root = els.workspace.value
  setDirty(false)
  state.path = ''
  state.mtimeMs = null
  els.source.value = ''
  showPreviewEmpty('尚未构建。点击“构建”后这里显示 SVG/PNG 预览。')
  try {
    await loadFiles()
    if (state.files.length > 0) {
      els.file.value = state.files[0].path
      await loadFile(state.files[0].path)
    } else {
      els.title.textContent = 'TikZ Editor'
      document.title = 'TikZ Editor'
      updateUrl()
      setStatus('该工作区没有 .tex 图件', 'warn')
    }
  } catch (error) {
    setStatus(`切换工作区失败：${error.message}`, 'err')
  }
})

els.file.addEventListener('change', async () => {
  const next = els.file.value
  if (!next || next === state.path) return
  if (!confirmDiscard()) {
    els.file.value = state.path
    return
  }
  setDirty(false)
  await loadFile(next)
})

els.save.addEventListener('click', () => {
  void save()
})
els.build.addEventListener('click', () => {
  void build()
})
window.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void save()
  }
})
window.addEventListener('beforeunload', event => {
  if (!state.dirty) return
  event.preventDefault()
  event.returnValue = ''
})

/** Boot the stub page. */
async function boot() {
  if (els.stubBadge) els.stubBadge.hidden = false
  try {
    const ready = await loadWorkspaces()
    if (!ready) return
    await loadFiles()
    if (state.path) {
      await loadFile(state.path)
    } else if (!embedded && state.files.length > 0) {
      els.file.value = state.files[0].path
      await loadFile(state.files[0].path)
    } else {
      updateUrl()
      setStatus(embedded ? '在左侧文件列表中选择一个 .tex 图件。' : '选择工作区与图件开始编辑。')
      showPreviewEmpty('尚未构建。点击“构建”后这里显示 SVG/PNG 预览。')
    }
  } catch (error) {
    setStatus(`初始化失败：${error.message}`, 'err')
  }
}

void boot()

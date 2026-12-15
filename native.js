// Matilda on the web: a browser stand-in for the Android app's native layer
// (CloudActivity / CloudApi / CloudFiles), so the very same Matilda screens run
// at matilda.tightspace.xyz. Same protocol as the app: the page posts
// {id, action, data} to window.CloudNative and gets window.__nativeReply(...).
//
// Data lives in your Supabase account; this browser keeps an offline copy in
// IndexedDB. The session stays in this browser until you sign out.

const CLOUD = 'https://noirsyacwsemzltocwrj.supabase.co'
const KEY = 'sb_publishable_BoMGjwjaRx9wMEVM9xyJow_8Lt3qK5o'
const SESSION = 'matilda.web.session'
const FILE_LIMIT = 100 * 1024 * 1024
const IMAGE_LIMIT = 12 * 1024 * 1024
const FILE_TYPES = ['application/pdf', 'text/plain', 'text/csv', 'application/json', 'application/rtf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/heic']

class HttpFailure extends Error {
  constructor(status, message) { super(`${message} (HTTP ${status})`); this.status = status }
}

/* ── storage ── */

const store = (() => {
  let opening
  const open = () => opening ||= new Promise((resolve, reject) => {
    const request = indexedDB.open('matilda-web', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('kv')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const run = async (mode, work) => {
    const db = await open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', mode)
      const request = work(tx.objectStore('kv'))
      tx.oncomplete = () => resolve(request?.result)
      tx.onerror = () => reject(tx.error || new Error('Browser storage is unavailable.'))
    })
  }
  return {
    get: (key) => run('readonly', (s) => s.get(key)),
    set: (key, value) => run('readwrite', (s) => s.put(value, key)),
    del: (key) => run('readwrite', (s) => s.delete(key)),
  }
})()

let session = JSON.parse(localStorage.getItem(SESSION) || 'null')
function setSession(value) {
  if (!value?.access_token || !value?.user?.id) throw new Error('The sign-in reply was incomplete.')
  if (!value.expires_at) value.expires_at = Math.floor(Date.now() / 1000) + value.expires_in
  session = value
  localStorage.setItem(SESSION, JSON.stringify(value))
}
function clearSession() {
  session = null
  localStorage.removeItem(SESSION)
}
function owner() {
  if (!session) throw new HttpFailure(401, 'Sign in to Matilda.')
  return session.user.id
}

/* ── network ── */

async function call(method, path, body, { token = null, timeout = 60000, binary = false, contentType = 'application/json' } = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const headers = { apikey: KEY }
    if (contentType && body != null) headers['Content-Type'] = contentType
    if (token) headers.Authorization = 'Bearer ' + token
    const response = await fetch(CLOUD + '/' + path, {
      method, headers, redirect: 'error', signal: controller.signal,
      body: body == null ? undefined : (body instanceof Blob ? body : JSON.stringify(body)),
    })
    if (binary && response.ok) return await response.blob()
    const text = await response.text()
    let value = null
    try { value = text ? JSON.parse(text) : null } catch { value = null }
    if (!response.ok) {
      const detail = value?.message || value?.msg || value?.error_description || value?.error || 'Cloud request failed.'
      throw new HttpFailure(response.status, typeof detail === 'string' ? detail : 'Cloud request failed.')
    }
    return value
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The request timed out. Check your connection.')
    if (error instanceof TypeError) throw new Error('You appear to be offline. Changes are saved in this browser.')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

// One renewal at a time, even across tabs, so a refresh token is never reused.
async function token() {
  if (!session) throw new HttpFailure(401, 'Sign in to Matilda.')
  const fresh = () => session && session.expires_at > Date.now() / 1000 + 60
  if (fresh()) return session.access_token
  const renew = async () => {
    session = JSON.parse(localStorage.getItem(SESSION) || 'null')
    if (fresh()) return
    if (!session?.refresh_token) { clearSession(); throw new HttpFailure(401, 'Sign in again.') }
    try {
      const renewed = await call('POST', 'auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh_token }, { timeout: 20000 })
      if (renewed.user.id !== session.user.id) throw new Error('The account changed. Sign in again.')
      setSession(renewed)
    } catch (error) {
      if ([400, 401, 403].includes(error.status)) { clearSession(); throw new HttpFailure(401, 'Sign in again. Your offline edits are preserved.') }
      throw error
    }
  }
  if (navigator.locks) await navigator.locks.request('matilda-session', renew)
  else await renew()
  if (!session) throw new HttpFailure(401, 'Sign in again.')
  return session.access_token
}

const api = async (path, body, options = {}) => call('POST', path, body, { ...options, token: await token() })
const files = (body) => api('functions/v1/matilda-files', body)

function info() {
  if (!session) return { authenticated: false }
  return {
    authenticated: true, owner: session.user.id, email: session.user.email,
    realtime: CLOUD.replace('https://', 'wss://') + '/realtime/v1/websocket?apikey=' + KEY + '&vsn=1.0.0',
  }
}

/* ── hashing ── */

async function sha256(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// Google Drive verifies uploads with MD5, which Web Crypto lacks.
function md5(buffer) {
  const s = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21]
  const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0)
  const bytes = new Uint8Array(buffer)
  const length = bytes.length
  const padded = new Uint8Array((((length + 8) >> 6) + 1) << 6)
  padded.set(bytes)
  padded[length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, (length * 8) >>> 0, true)
  view.setUint32(padded.length - 4, Math.floor(length / 2 ** 29), true)
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476
  const M = new Uint32Array(16)
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let j = 0; j < 16; j++) M[j] = view.getUint32(offset + j * 4, true)
    let A = a0, B = b0, C = c0, D = d0
    for (let i = 0; i < 64; i++) {
      let F, g
      if (i < 16) { F = (B & C) | (~B & D); g = i }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16 }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16 }
      else { F = C ^ (B | ~D); g = (7 * i) % 16 }
      F = (F + A + K[i] + M[g]) >>> 0
      A = D; D = C; C = B
      B = (B + ((F << s[i]) | (F >>> (32 - s[i])))) >>> 0
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0
  }
  return [a0, b0, c0, d0].map((w) => [0, 8, 16, 24].map((shift) => ((w >>> shift) & 255).toString(16).padStart(2, '0')).join('')).join('')
}

/* ── pickers & saving ── */

function choose(accept) {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = accept
    input.style.display = 'none'
    input.addEventListener('change', () => { const file = input.files?.[0]; input.remove(); file ? resolve(file) : reject(new Error('File selection cancelled.')) })
    input.addEventListener('cancel', () => { input.remove(); reject(new Error('File selection cancelled.')) })
    document.body.append(input)
    input.click()
  })
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

/* ── images (notes and task attachments) ── */

const imagePath = (id) => `/images/${owner()}/${id}`
async function cacheImage(id, blob, type, sha) {
  const cache = await caches.open('matilda-images')
  await cache.put(imagePath(id), new Response(blob, { headers: { 'Content-Type': type, 'X-Sha256': sha } }))
}

async function images({ records }) {
  const cache = await caches.open('matilda-images')
  let verified = 0
  for (const record of records) {
    const body = record.body || {}
    if (!/^[0-9a-f]{64}$/.test(body.sha256 || '')) continue
    const cached = await cache.match(imagePath(record.id))
    if (cached && cached.headers.get('X-Sha256') === body.sha256) { verified++; continue }
    if (!body.ready) continue
    try {
      const blob = await call('GET', `storage/v1/object/authenticated/matilda-images/${owner()}/${record.id}/${body.sha256}`, null, { token: await token(), binary: true })
      if (blob.size > IMAGE_LIMIT || (await sha256(blob)) !== body.sha256) continue
      await cacheImage(record.id, blob, body.content_type || blob.type, body.sha256)
      verified++
    } catch { /* retried on the next sync */ }
  }
  return { verified }
}

async function imageUpload({ record }) {
  const blob = await store.get('image_' + record.id)
  if (!blob) return { ready: false }
  const sha = record.body.sha256
  if (!/^[0-9a-f]{64}$/.test(sha) || blob.size !== record.body.bytes || (await sha256(blob)) !== sha) throw new Error('The saved image original needs attention.')
  try {
    await call('POST', `storage/v1/object/matilda-images/${owner()}/${record.id}/${sha}`, blob, { token: await token(), contentType: record.body.content_type })
  } catch (error) {
    if (![400, 409].includes(error.status)) throw new Error('The image upload will retry when connected.')
  }
  return { ready: true }
}

async function pickImage() {
  const file = await choose('image/png,image/jpeg,image/gif,image/webp,image/bmp')
  if (file.size > IMAGE_LIMIT || !['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp'].includes(file.type)) throw new Error('Choose a valid PNG, JPEG, GIF, WebP or BMP image up to 12 MB.')
  try {
    const bitmap = await createImageBitmap(file)
    const bad = bitmap.width < 1 || bitmap.height < 1 || bitmap.width > 20000 || bitmap.height > 20000 || bitmap.width * bitmap.height > 80_000_000
    bitmap.close?.()
    if (bad) throw new Error()
  } catch { throw new Error('Choose a valid PNG, JPEG, GIF, WebP or BMP image up to 12 MB.') }
  const id = crypto.randomUUID()
  const sha = await sha256(file)
  await store.set('image_' + id, file)
  await cacheImage(id, file, file.type, sha)
  return { id, body: { sha256: sha, bytes: file.size, content_type: file.type, ready: false } }
}

/* ── shared files (Google Drive through Matilda) ── */

const fileIndexKey = () => 'files_' + owner()
async function fileIndex() { return (await store.get(fileIndexKey())) || { files: [], pending: [] } }

async function upload(row) {
  const blob = await store.get('file_' + row.id)
  if (!blob) throw new Error('The original is no longer in this browser.')
  const initial = await files({ action: 'init', file: row })
  if (!initial.complete) {
    const target = new URL(initial.upload_url)
    if (target.protocol !== 'https:' || target.host !== 'www.googleapis.com' || !target.pathname.startsWith('/upload/')) throw new Error('Invalid Google upload session.')
    const google = (headers, body) => fetch(initial.upload_url, { method: 'PUT', headers: { Authorization: 'Bearer ' + initial.access_token, ...headers }, body })
    const probe = await google({ 'Content-Range': `bytes */${blob.size}` }, new Blob([]))
    let offset = 0
    if (probe.status === 308) { const range = probe.headers.get('Range'); if (range) offset = Number(range.slice(range.lastIndexOf('-') + 1)) + 1 }
    else if (probe.status === 200 || probe.status === 201) offset = blob.size
    else if (probe.status === 404 || probe.status === 410) { await files({ action: 'restart_upload', id: row.id }); throw new Error('The upload was reset. Refresh Files to resume.') }
    else throw new Error('Google interrupted the upload. The original is saved for retry.')
    while (offset < blob.size) {
      const end = Math.min(blob.size, offset + 8 * 1024 * 1024)
      const reply = await google({ 'Content-Type': row.mime_type, 'Content-Range': `bytes ${offset}-${end - 1}/${blob.size}` }, blob.slice(offset, end))
      if (![200, 201, 308].includes(reply.status)) throw new Error('Upload interrupted. Refresh Files to retry.')
      offset = end
    }
  }
  const ready = (await files({ action: 'complete', id: row.id })).file
  const index = await fileIndex()
  index.pending = index.pending.filter((id) => id !== row.id)
  index.files = index.files.map((item) => (item.id === row.id ? ready : item))
  await store.set(fileIndexKey(), index)
  return ready
}

async function listFiles({ online = true }) {
  let index = await fileIndex()
  let error = ''
  if (online) {
    try {
      for (const id of index.pending) {
        const row = index.files.find((item) => item.id === id)
        if (row) await upload(row)
      }
      index = await fileIndex()
      const rows = index.files.filter((row) => row.state === 'uploading')
      for (let offset = 0; ;) {
        const page = await files({ action: 'list', offset })
        rows.push(...page.files)
        if (!page.more) break
        offset = page.next_offset
      }
      index.files = rows
      await store.set(fileIndexKey(), index)
    } catch (err) { error = err.message }
  }
  const shown = []
  for (const row of index.files) shown.push({ ...row, local: !!(await store.get('file_' + row.id)) })
  return { files: shown, pending: index.pending, error }
}

async function download({ id }) {
  const local = await store.get('file_' + id)
  const index = await fileIndex()
  const known = index.files.find((row) => row.id === id)
  if (local && known) return { row: known, blob: local }
  const result = await files({ action: 'download', id })
  const target = new URL(result.url)
  if (target.protocol !== 'https:' || target.host !== 'www.googleapis.com' || !target.pathname.startsWith('/drive/v3/files/')) throw new Error('Invalid Google download address.')
  const response = await fetch(result.url, { headers: { Authorization: 'Bearer ' + result.access_token } })
  if (!response.ok) throw new Error('Google Drive could not download this file.')
  const blob = await response.blob()
  const row = result.file
  if (blob.size !== row.bytes || (await sha256(blob)) !== row.sha256) throw new Error('File checksum mismatch.')
  await store.set('file_' + id, blob)
  if (!known) { index.files.push(row); await store.set(fileIndexKey(), index) }
  return { row, blob }
}

async function pickFile() {
  const file = await choose(FILE_TYPES.join(','))
  const name = file.name
  if (!name || new TextEncoder().encode(name).length > 240 || /[\u0000-\u001f/\\]/.test(name)) throw new Error('Choose a document with a valid filename.')
  if (!FILE_TYPES.includes(file.type)) throw new Error('Choose a document, PDF or image.')
  if (!file.size) throw new Error('Choose a nonempty file.')
  if (file.size > FILE_LIMIT) throw new Error('Choose a file up to 100 MB.')
  const buffer = await file.arrayBuffer()
  const row = { id: crypto.randomUUID(), name, mime_type: file.type, bytes: file.size, sha256: await sha256(file), md5: md5(buffer), state: 'uploading' }
  await store.set('file_' + row.id, file)
  const index = await fileIndex()
  index.files.push(row)
  index.pending.push(row.id)
  await store.set(fileIndexKey(), index)
  try { return await upload(row) } catch { return { ...row, upload_error: 'Saved in this browser. Open Files and refresh to resume uploading.' } }
}

/* ── the bridge ── */

const actions = {
  status: async () => info(),
  async login({ email, password }) {
    let reply
    try { reply = await call('POST', 'auth/v1/token?grant_type=password', { email, password }, { timeout: 20000 }) }
    catch (error) { if ([400, 403, 422].includes(error.status)) throw new Error('The email or password is incorrect.'); throw error }
    setSession(reply)
    return info()
  },
  async logout() {
    try { await call('POST', 'auth/v1/logout?scope=local', null, { token: await token(), timeout: 15000 }) } catch { /* sign out here anyway */ }
    clearSession()
    return { signed_out: true }
  },
  load: async () => (await store.get('planner_' + owner())) || { owner: owner() },
  async save({ state }) {
    if (state?.owner !== owner()) throw new Error('Sign in to the original account before opening this cache.')
    await store.set('planner_' + owner(), state)
    return { saved: true }
  },
  async rpc({ name, body }) {
    if (!/^planner_[a-z_]+$/.test(name || '')) throw new Error('Invalid cloud operation.')
    return api('rest/v1/rpc/' + name, body || {})
  },
  chat: (body) => api('functions/v1/matilda-chat', body, { timeout: 140000 }),
  files: listFiles,
  fileStatus: () => files({ action: 'status' }),
  download: async (data) => (await download(data)).row,
  fileJobs: async () => ({ checked: true }),
  async openFile(data) {
    const { row, blob } = await download(data)
    const url = URL.createObjectURL(new Blob([blob], { type: row.mime_type || 'application/octet-stream' }))
    window.open(url, '_blank', 'noopener')
    setTimeout(() => URL.revokeObjectURL(url), 60000)
    return row
  },
  async saveFile(data) {
    const { row, blob } = await download(data)
    saveBlob(blob, row.name)
    return { saved: true }
  },
  pickFile,
  pickImage,
  images,
  imageUpload,
  async exportText({ name, text }) { saveBlob(new Blob([text], { type: 'text/plain' }), name); return { saved: true } },
  async exportBackup() { throw new Error('Encrypted backups are made from the Android or Mac app.') },
  async restoreBackup() { throw new Error('Encrypted backups are restored in the Android or Mac app.') },
  async external({ url }) {
    const target = new URL(url)
    if (target.protocol !== 'https:') throw new Error('Only secure links can open.')
    window.open(target.href, '_blank', 'noopener,noreferrer')
    return {}
  },
  exit: async () => ({}),
}

window.CloudNative = {
  postMessage(raw) {
    let message
    try { message = JSON.parse(raw) } catch { return }
    const { id, action, data } = message
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(id || '')) return
    const run = actions[action]
    Promise.resolve()
      .then(() => { if (!run) throw new Error('Unsupported Matilda action.'); return run(data || {}) })
      .then((value) => window.__nativeReply({ id, ok: true, value: value ?? null, error: null }))
      .catch((error) => window.__nativeReply({ id, ok: false, value: null, error: error?.message || 'The request could not finish.' }))
  },
}

// Note and task images live in this browser's cache at /images/…. A service
// worker serves them; where service workers are unavailable, a failed image is
// swapped for a copy read straight from the cache.
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
const imageCopies = new Map()
document.addEventListener('error', async (event) => {
  const img = event.target
  if (!(img instanceof HTMLImageElement) || img.dataset.cacheTried) return
  const path = new URL(img.src, location.href).pathname
  if (!path.startsWith('/images/')) return
  img.dataset.cacheTried = '1'
  let copy = imageCopies.get(path)
  if (!copy) {
    const hit = await (await caches.open('matilda-images')).match(path)
    if (!hit) { delete img.dataset.cacheTried; return }
    copy = URL.createObjectURL(await hit.blob())
    imageCopies.set(path, copy)
  }
  img.src = copy
}, true)

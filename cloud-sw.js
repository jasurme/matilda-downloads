// Web build only (matilda.tightspace.xyz and the Android app). Two jobs:
// 1. Keep Matilda's own files so it opens without internet. web/build.py
//    fills in VERSION and SHELL for each release; the page itself is fetched
//    fresh when online, so the app always matches the website.
// 2. Serve note and task images (/api/images/cloud-<id>.image) from the
//    cache the app fills from your Supabase storage.
const VERSION = "d8a9a0da88af"
const SHELL = ["/", "/assets/index-BJj9IDI-.css", "/assets/index-BornAfJJ.js", "/favicon.svg", "/icons.svg", "/sandbox.html", "/wallpapers/clover.jpg", "/wallpapers/star.png"]
const SHELL_CACHE = 'matilda-shell-' + VERSION
const PAGE_WAIT = 4000

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    if (SHELL.length) {
      const cache = await caches.open(SHELL_CACHE)
      await cache.addAll(SHELL.map((path) => new Request(path, { cache: 'reload' })))
    }
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('matilda-shell-') && name !== SHELL_CACHE) await caches.delete(name)
    }
    await self.clients.claim()
  })())
})

/** The page: fresh from the network, or the kept copy when offline or slow. */
async function page(request) {
  const cache = await caches.open(SHELL_CACHE)
  const kept = await cache.match('/')
  const network = fetch(request).then((response) => {
    if (response.ok && response.type === 'basic') void cache.put('/', response.clone())
    return response
  })
  if (!kept) return network
  try {
    return await Promise.race([
      network,
      new Promise((resolve, reject) => setTimeout(() => reject(new Error('slow')), PAGE_WAIT)),
    ])
  } catch {
    network.catch(() => {})
    return kept
  }
}

/** Built files have content hashes in their names, so a kept copy never goes stale. */
async function file(request) {
  const cache = await caches.open(SHELL_CACHE)
  const kept = await cache.match(request)
  if (kept) return kept
  const response = await fetch(request)
  if (response.ok && response.type === 'basic') void cache.put(request, response.clone())
  return response
}

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (/^\/api\/images\/cloud-[0-9a-f-]{36}\.image$/i.test(url.pathname)) {
    event.respondWith(
      caches.open('matilda-images').then((cache) => cache.match(url.pathname)).then((hit) => hit || new Response('', { status: 404 })),
    )
    return
  }
  if (request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
    event.respondWith(page(request))
    return
  }
  if (url.pathname.startsWith('/assets/') || SHELL.includes(url.pathname)) event.respondWith(file(request))
})

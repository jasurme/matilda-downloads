// Web build only: serves note and task images (/api/images/cloud-<id>.image)
// from this browser's cache, which the app fills from your Supabase storage.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || !/^\/api\/images\/cloud-[0-9a-f-]{36}\.image$/i.test(url.pathname)) return
  event.respondWith(
    caches.open('matilda-images').then((cache) => cache.match(url.pathname)).then((hit) => hit || new Response('', { status: 404 })),
  )
})

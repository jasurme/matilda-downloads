// Serves Matilda note/task images from this browser's cache (filled by native.js).
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/images/')) return
  event.respondWith(
    caches.open('matilda-images')
      .then((cache) => cache.match(url.pathname))
      .then((hit) => hit || new Response('', { status: 404 })),
  )
})

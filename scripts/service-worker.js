/* Build placeholders are filled by build-pwa.mjs after Vite finishes. */
const cachePrefix = 'snap-reality-pwa-'
const buildId = '__BUILD_ID__'
const core = __CORE_FILES__
const runtime = new Set(__RUNTIME_FILES__)
const coreName = cachePrefix + buildId + '-core'
const runtimeName = cachePrefix + buildId + '-vision'

self.addEventListener('install', event => {
  event.waitUntil(caches.open(coreName).then(cache => cache.addAll(core)))
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(cachePrefix) && name !== coreName && name !== runtimeName) await caches.delete(name)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return
  if (request.mode === 'navigate') {
    if (url.pathname !== '/' && url.pathname !== '/index.html') return
    event.respondWith(caches.open(coreName).then(async cache => (await cache.match('/index.html')) || fetch(request)))
  } else if (core.includes(url.pathname)) {
    event.respondWith(caches.open(coreName).then(async cache => (await cache.match(url.pathname)) || fetch(request)))
  } else if (runtime.has(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(runtimeName)
      const cached = await cache.match(url.pathname)
      if (cached) return cached
      const response = await fetch(request)
      // Store only the finite, versioned vision asset set after successful use.
      if (response.ok && response.type === 'basic') {
        event.waitUntil(cache.put(url.pathname, response.clone()).catch(() => {}))
      }
      return response
    })())
  }
})

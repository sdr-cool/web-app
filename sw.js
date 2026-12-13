const name = 'waveband-VERSION'
self.addEventListener('install', (e) =>
  e.waitUntil(
    caches
      .open(name)
      .then((c) => c.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  ),
)
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith('waveband-') && k !== name).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
)
self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return
  e.respondWith(
    caches.open(name).then(async (cache) => {
      const saved = await cache.match(req.mode === 'navigate' ? './' : req)
      if (saved) return saved
      const res = await fetch(req)
      if (res.ok && /\.(js|css|wasm)$/.test(req.url)) await cache.put(req, res.clone())
      return res
    }),
  )
})

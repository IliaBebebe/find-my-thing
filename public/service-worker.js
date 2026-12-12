const CACHE_NAME = 'find-my-thing-shell-__BUILD_ID__'
const DATA_CACHE = 'find-my-thing-data-v1'
const APP_SHELL = __PRECACHE__

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)))
  // Existing clients decide when to update, so drafts remain intact.
})
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ includeUncontrolled: true })
      if (!clients.length) {
        const keys = await caches.keys()
        await Promise.all(keys.filter((key) => key.startsWith('find-my-thing-') && key !== CACHE_NAME && key !== DATA_CACHE).map((key) => caches.delete(key)))
      }
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)

  if (url.origin !== self.location.origin) return
  if (['PUT', 'POST', 'DELETE'].includes(request.method) && /^\/api\/boxes(?:\/\d+)?$/.test(url.pathname)) {
    event.respondWith((async () => {
      const response = await fetch(request) // Writes always require a real server response.
      if (response.ok) {
        try {
          const cache = await caches.open(DATA_CACHE)
          const box = request.method === 'DELETE' ? null : (await response.clone().json()).box
          const id = box?.box_id || Number(url.pathname.split('/').pop())
          const detailUrl = `${url.origin}/api/boxes/${id}`
          const headers = { 'Content-Type': 'application/json', 'X-Storage-Cached-At': new Date().toISOString() }
          if (box) await cache.put(detailUrl, new Response(JSON.stringify({ box }), { headers }))
          else await cache.delete(detailUrl)
          const listUrl = `${url.origin}/api/boxes`
          const previous = await cache.match(listUrl)
          if (previous) {
            const data = await previous.json()
            data.boxes = data.boxes.filter((entry) => entry.box_id !== id)
            if (box) data.boxes.push(box)
            data.boxes.sort((a, b) => a.box_id - b.box_id)
            await cache.put(listUrl, new Response(JSON.stringify(data), { headers }))
          }
        } catch { /* A cache quota failure must not turn a successful save into an error. */ }
      }
      return response
    })())
    return
  }
  if (request.method !== 'GET') return
  if (/^\/api\/boxes(?:\/\d+)?$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(DATA_CACHE)
      try {
        const response = await fetch(request)
        if (response.ok) {
          const headers = new Headers(response.headers)
          headers.set('X-Storage-Cached-At', new Date().toISOString())
          await cache.put(request, new Response(await response.clone().blob(), { status: response.status, headers })).catch(() => {})
          if (url.pathname === '/api/boxes') {
            const data = await response.clone().json()
            await Promise.all((data.boxes || []).map((box) => cache.put(`${url.origin}/api/boxes/${box.box_id}`, new Response(JSON.stringify({ box }), { headers })).catch(() => {})))
          }
        } else if (response.status === 404) await cache.delete(request)
        return response
      } catch {
        const cached = await cache.match(request)
        if (!cached) return Response.json({ error: 'Этот ящик ещё не загружен. Подключитесь к интернету.' }, { status: 503 })
        const headers = new Headers(cached.headers)
        headers.set('X-Storage-Offline', 'true')
        return new Response(cached.body, { headers })
      }
    })())
    return
  }
  if (url.pathname.startsWith('/api/')) return

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME)
      if (request.mode === 'navigate') return (await cache.match('/')) || fetch(request)
      const cached = await cache.match(request)
      if (cached) return cached
      for (const key of await caches.keys()) {
        if (key.startsWith('find-my-thing-shell-')) {
          const previous = await (await caches.open(key)).match(request)
          if (previous) return previous
        }
      }
      return fetch(request)
    })(),
  )
})

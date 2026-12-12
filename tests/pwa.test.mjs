import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'

test('offline worker preserves inventory and serves only HTML for navigation', async () => {
  const handlers = {}
  const cacheData = new Map()
  const cache = {
    async put(request, response) { cacheData.set(typeof request === 'string' ? request : request.url, response.clone()) },
    async match(request) { return cacheData.get(typeof request === 'string' ? request : request.url)?.clone() },
    async delete(request) { cacheData.delete(typeof request === 'string' ? request : request.url) },
    async addAll() {},
  }
  let online = true
  let skipped = false
  const self = { location: { origin: 'https://storage.local' }, addEventListener: (name, handler) => { handlers[name] = handler }, clients: { matchAll: async () => [{}], claim: async () => {} }, skipWaiting: () => { skipped = true } }
  const caches = { open: async () => cache, match: cache.match, keys: async () => ['unrelated-app'], delete: () => { throw new Error('must not delete unrelated caches') } }
  const fetch = async () => { if (!online) throw new Error('offline'); return Response.json({ boxes: [{ box_id: 25, items: [] }] }) }
  const template = await readFile('public/service-worker.js', 'utf8')
  vm.runInNewContext(template.replace('__PRECACHE__', '[]'), { self, caches, fetch, URL, Headers, Response })
  const intercept = async (url, mode = 'cors', method = 'GET') => {
    let response
    handlers.fetch({ request: { url: 'https://storage.local' + url, mode, method }, respondWith: (pending) => { response = pending } })
    return response
  }
  await cache.put('/', new Response('<html>Offline shell</html>', { headers: { 'Content-Type': 'text/html' } }))
  await intercept('/api/boxes')
  online = false
  const cached = await intercept('/api/boxes')
  assert.equal(cached.headers.get('X-Storage-Offline'), 'true')
  assert.equal((await cached.json()).boxes[0].box_id, 25)
  assert.equal((await (await intercept('/api/boxes/25')).json()).box.box_id, 25, 'inventory browsing warms deep links too')
  assert.equal((await intercept('/api/boxes/999')).status, 503)
  assert.match(await (await intercept('/box/25', 'navigate')).text(), /Offline shell/)
  await assert.rejects(intercept('/missing.js'), /offline/)
  await assert.rejects(intercept('/api/boxes', 'cors', 'PUT'), /offline/)
  assert.equal(await intercept('/api/ai/description', 'cors', 'POST'), undefined)
  handlers.message({ data: { type: 'SKIP_WAITING' } })
  assert.equal(skipped, true)
})

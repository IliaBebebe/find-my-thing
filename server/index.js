import 'dotenv/config'
import express from 'express'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createStore } from './storage.js'
import { registerAiRoutes } from './ai.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')
const distDir = path.join(rootDir, 'dist')
const app = express()
const port = Number(process.env.PORT || 3616)
const host = process.env.HOST || '127.0.0.1'

app.disable('x-powered-by')
app.use(express.json({ limit: '8mb' }))

const store = await createStore()
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })
app.use('/api', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH'].includes(req.method) && (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))) return res.status(400).json({ error: 'Передайте JSON-объект запроса.', code: 'invalid_body' })
  next()
})
registerAiRoutes(app)

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, storage: store.type, map: Boolean(store.map) })
})

const mapStore = () => {
  if (!store.map) throw Object.assign(new Error('Карта доступна для хранилища SQLite.'), { status: 501, code: 'map_unavailable' })
  return store.map
}

app.get('/api/map', (_req, res) => res.json({ map: mapStore().snapshot() }))
app.post('/api/map/changes', (req, res) => res.json(mapStore().saveGeometry(req.body, req.get('Idempotency-Key'))))
app.get('/api/search', (req, res) => res.json(mapStore().search(req.query.q)))
app.get('/api/locations/resolve/:number', (req, res) => res.json(mapStore().resolve(req.params.number)))
app.get('/api/items/:id', (req, res) => res.json({ item: mapStore().getItem(req.params.id) }))
app.post('/api/items', (req, res) => res.status(201).json(mapStore().createItem(req.body, req.get('Idempotency-Key'))))
app.patch('/api/items/:id', (req, res) => res.json(mapStore().patchItem(req.params.id, req.body)))
app.post('/api/placements/move', (req, res) => res.json(mapStore().move(req.body, req.get('Idempotency-Key'))))
app.post('/api/labels/resolve', (req, res) => res.json(mapStore().labels(req.body)))
app.post('/api/labels/reservations', (req, res) => res.status(201).json(mapStore().reserveLabels(req.body, req.get('Idempotency-Key'))))

app.get('/api/boxes', async (req, res, next) => {
  try {
    const boxes = await store.list(String(req.query.q || '').trim())
    res.json({ boxes })
  } catch (error) {
    next(error)
  }
})

app.get('/api/boxes/:boxId', async (req, res, next) => {
  try {
    const box = await store.get(req.params.boxId)
    if (!box) {
      res.status(404).json({ error: 'Box not found' })
      return
    }
    res.json({ box })
  } catch (error) {
    next(error)
  }
})

app.put('/api/boxes/:boxId', async (req, res, next) => {
  try {
    const existing = await store.get(req.params.boxId)
    if (!store.map && req.get('If-None-Match') === '*' && existing) {
      return res.status(409).json({ error: 'Этот номер уже занят. Укажите другой номер ящика.' })
    }
    if (!store.map && req.get('If-Match') && (!existing || existing.last_updated !== req.get('If-Match'))) {
      return res.status(409).json({ error: 'Ящик уже изменён в другой вкладке. Скопируйте свои правки и откройте его заново.' })
    }
    const box = await store.save({ ...req.body, box_id: req.params.boxId }, { key: req.get('Idempotency-Key'), version: req.get('If-Match'), createOnly: req.get('If-None-Match') === '*' })
    res.json({ box })
  } catch (error) {
    next(error)
  }
})

app.post('/api/boxes', async (req, res, next) => {
  try {
    const box = await store.save(req.body, { key: req.get('Idempotency-Key'), createOnly: true })
    res.status(201).json({ box })
  } catch (error) {
    next(error)
  }
})

app.delete('/api/boxes/:boxId', async (req, res, next) => {
  try {
    const removed = await store.remove(req.params.boxId, req.get('If-Match'))
    res.status(removed ? 204 : 404).end()
  } catch (error) {
    next(error)
  }
})

app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found' }))

app.use(express.static(distDir, {
  setHeaders(res, filePath) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cache-Control', 'no-cache')
    if (filePath.includes(`${path.sep}assets${path.sep}`)) {
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
    }
  },
}))

app.use((req, res) => {
  if (path.extname(req.path)) return res.status(404).end()
  res.set('Cache-Control', 'no-cache')
  res.sendFile(path.join(distDir, 'index.html'))
})

app.use((error, _req, res, _next) => {
  const status = error.status || 500
  res.status(status).json({ error: status === 500 ? 'Internal server error' : error.message, code: error.code, details: error.details })
})

app.listen(port, host, () => {
  console.log(`Find My Thing listening on http://${host}:${port}`)
})

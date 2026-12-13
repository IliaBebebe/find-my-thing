import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { emptyMap, addRoom, createFurniture } from '../shared/room-map.js'
import { demoBoxes } from '../server/demo-boxes.js'

async function startServer(directory, reservations = '', demo = false) {
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(), env: { ...process.env, DATA_DIR: directory, HOST: '127.0.0.1', PORT: String(port), MONGODB_URI: '', DEMO_MODE: String(demo), BOX_LABEL_RESERVATIONS: reservations, OPENAI_API_KEY: '', GROQ_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let logs = ''
  child.stderr.on('data', (data) => { logs += data })
  child.stdout.on('data', (data) => { logs += data })
  const base = `http://127.0.0.1:${port}`
  let ready = false
  for (let attempt = 0; attempt < 160; attempt++) {
    if (await fetch(base + '/api/health').then((response) => response.ok).catch(() => false)) { ready = true; break }
    if (child.exitCode !== null) break
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.ok(ready, logs)
  return {
    async request(url, method = 'GET', body, headers = {}) {
      const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) })
      return { status: response.status, body: response.status === 204 ? null : await response.json() }
    },
    async close() {
      if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited }
    },
  }
}

function fixture() {
  let model = emptyMap()
  model.floors.push({ id: 'new-floor-1', name: '1-й этаж', order: 0, elevation: 0, ceilingHeight: 270 }, { id: 'new-floor-2', name: '2-й этаж', order: 1, elevation: 300, ceilingHeight: 270 })
  model = addRoom(model, model.floors[0].id, [{ x: 0, z: 0 }, { x: 600, z: 0 }, { x: 600, z: 400 }, { x: 0, z: 400 }], 'Гостиная')
  model = addRoom(model, model.floors[1].id, [{ x: 0, z: 0 }, { x: 600, z: 0 }, { x: 600, z: 400 }, { x: 0, z: 400 }], 'Кладовая')
  const cabinet = createFurniture('cabinet-double', model.rooms[1].id, 200, 200)
  model.furniture.push(cabinet.furniture)
  model.places.push(...cabinet.places)
  return model
}

test('legacy migration makes a verified copy, preserves photos and IDs across restarts, and rejects ambiguous clients', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'find-map-migration-'))
  const filename = path.join(directory, 'find-my-thing.sqlite')
  const database = new DatabaseSync(filename)
  const photo = 'data:image/jpeg;base64,/9j/2Q=='
  const originals = [{ title: 'Рулетка', category: 'Инструменты', owner: 'Пример', size: '5 м', details: 'Пример', photo }, { title: 'Рулетка', category: '', owner: '', size: '', details: '', photo: '' }]
  database.exec('CREATE TABLE boxes (box_id INTEGER PRIMARY KEY, items_json TEXT NOT NULL, last_updated TEXT NOT NULL)')
  database.prepare('INSERT INTO boxes VALUES (?, ?, ?)').run(2, JSON.stringify(originals), '2020-01-01T00:00:00.000Z')
  database.prepare('INSERT INTO boxes VALUES (?, ?, ?)').run(7, '[]', '2020-01-02T00:00:00.000Z')
  database.close()
  let server = await startServer(directory, '50,51')
  try {
    const first = (await server.request('/api/boxes/2')).body.box
    assert.equal(first.last_updated, '2020-01-01T00:00:00.000Z')
    assert.equal(first.items.length, 2)
    assert.ok(first.items.every((item) => item.number > 51 && item.id && item.version === 1))
    assert.notEqual(first.items[0].id, first.items[1].id)
    for (let index = 0; index < originals.length; index++) for (const [field, value] of Object.entries(originals[index])) assert.equal(first.items[index][field], value)
    const copies = (await readdir(directory)).filter((name) => name.startsWith('find-my-thing-before-map-'))
    assert.equal(copies.length, 1)
    const backup = new DatabaseSync(path.join(directory, copies[0]), { readOnly: true })
    assert.equal(backup.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.deepEqual(JSON.parse(backup.prepare('SELECT items_json FROM boxes WHERE box_id = 2').get().items_json), originals)
    backup.close()
    assert.equal((await server.request('/api/boxes/2', 'PUT', { items: originals })).status, 200)
    const unsafe = await server.request('/api/boxes/2', 'PUT', { items: [{ ...originals[0], title: 'Изменено' }] })
    assert.equal(unsafe.status, 409)
    assert.equal(unsafe.body.code, 'client_update_required')
    await server.close()
    server = await startServer(directory)
    const again = (await server.request('/api/boxes/2')).body.box
    assert.deepEqual(again.items, first.items)
    assert.equal((await readdir(directory)).filter((name) => name.startsWith('find-my-thing-before-map-')).length, 1)
    const updated = await server.request('/api/boxes/2', 'PUT', { ...again, items: [again.items[1], { ...again.items[0], title: 'Рулетка обновлённая' }] }, { 'If-Match': String(again.version) })
    assert.equal(updated.status, 200)
    assert.equal(updated.body.box.items[1].id, first.items[0].id)
    assert.equal(updated.body.box.items[1].number, first.items[0].number)
    assert.equal(updated.body.box.items[1].photo, photo)
    assert.equal((await server.request('/api/boxes/2', 'PUT', again, { 'If-Match': String(again.version) })).status, 409)
  } finally { await server.close(); await rm(directory, { recursive: true, force: true }) }
})

test('a fresh public demo demonstrates the numbered tape scenario', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'find-map-demo-'))
  let server = await startServer(directory, '', true)
  try {
    const map = (await server.request('/api/map')).body.map
    assert.equal(map.floors.length, 2)
    assert.equal(map.rooms.length, 3)
    assert.equal(map.walls.filter((wall) => wall.floorId === map.floors[0].id).length, 7)
    const tape = (await server.request('/api/locations/resolve/24')).body
    assert.equal(tape.name, 'Рулетка')
    assert.equal(tape.floorId, map.floors[1].id)
    assert.deepEqual(tape.address.filter((entry) => entry.number).map((entry) => entry.number), [5, 6, 7])
    assert.equal((await server.request('/api/locations/resolve/2')).body.address.at(-1).number, 7)
    assert.equal((await server.request('/api/boxes/60')).status, 200)
    const numbers = map.searchIndex.map((entry) => entry.number)
    assert.equal(new Set(numbers).size, numbers.length)
    await server.close()
    server = await startServer(directory, '', true)
    assert.deepEqual((await server.request('/api/locations/resolve/24')).body, tape)
  } finally { await server.close(); await rm(directory, { recursive: true, force: true }) }
})

test('an original demo catalog gets a sample map while changes and printed box reservations take priority', async () => {
  for (const edited of [false, true]) {
    const directory = await mkdtemp(path.join(tmpdir(), 'find-map-old-demo-'))
    const database = new DatabaseSync(path.join(directory, 'find-my-thing.sqlite'))
    database.exec('CREATE TABLE boxes (box_id INTEGER PRIMARY KEY, items_json TEXT NOT NULL, last_updated TEXT NOT NULL)')
    for (const box of demoBoxes) {
      const items = box.items.map((item) => ({ ...item, photo: '' }))
      if (edited && box.box_id === 2) items[0].details = 'Посетитель уточнил описание'
      database.prepare('INSERT INTO boxes VALUES (?, ?, ?)').run(box.box_id, JSON.stringify(items), '2020-01-01T00:00:00.000Z')
    }
    database.close()
    const server = await startServer(directory, '5,24,60', true)
    try {
      const map = (await server.request('/api/map')).body.map
      assert.equal(map.floors.length, edited ? 0 : 2)
      const box = (await server.request('/api/boxes/2')).body.box
      assert.equal(box.items[0].details, edited ? 'Посетитель уточнил описание' : demoBoxes[1].items[0].details)
      for (const number of [5, 24, 60]) assert.equal((await server.request(`/api/locations/resolve/${number}`)).body.status, 'reserved')
      if (!edited) assert.equal((await server.request('/api/search?q=' + encodeURIComponent('Рулетка'))).body.results[0].placementStatus, 'placed')
    } finally { await server.close(); await rm(directory, { recursive: true, force: true }) }
  }
})

test('map, inventory and registry saves are atomic, versioned and idempotent through public API', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'find-map-api-'))
  const server = await startServer(directory)
  const request = server.request
  try {
    const draft = fixture()
    const saveBody = { baseGeometryVersion: 0, model: draft }
    const saved = await request('/api/map/changes', 'POST', saveBody, { 'Idempotency-Key': 'first-map' })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    assert.equal(saved.body.map.geometryVersion, 1)
    assert.ok(saved.body.idMap[draft.furniture[0].id])
    assert.equal(saved.body.map.furniture[0].roomId, saved.body.map.rooms[1].id)
    assert.ok(saved.body.map.places.every((place) => !place.parentId.startsWith('new-')))
    assert.deepEqual((await request('/api/map/changes', 'POST', saveBody, { 'Idempotency-Key': 'first-map' })).body, saved.body)
    assert.equal((await request('/api/map/changes', 'POST', { ...saveBody, baseGeometryVersion: 1 }, { 'Idempotency-Key': 'first-map' })).status, 409)
    assert.equal((await request('/api/map/changes', 'POST', saveBody)).status, 409)
    let map = saved.body.map
    const shelf = map.places.find((place) => place.type === 'shelf')
    const tapeBody = { title: 'Рулетка', photo: `data:image/png;base64,${'A'.repeat(40_000)}`, target: { type: 'place', id: shelf.id } }
    const created = await request('/api/items', 'POST', tapeBody, { 'Idempotency-Key': 'tape' })
    assert.equal(created.status, 201)
    assert.deepEqual((await request('/api/items', 'POST', tapeBody, { 'Idempotency-Key': 'tape' })).body, created.body)
    const item = created.body.item
    const found = (await request('/api/search?q=' + encodeURIComponent(` №${item.number} `))).body.results
    assert.equal(found.length, 1)
    assert.equal(found[0].floorId, map.floors[1].id)
    assert.equal(found[0].target.id, shelf.id)
    assert.equal((await request('/api/search?q=' + encodeURIComponent(`# ${item.number}`))).body.results[0].id, item.id)
    assert.deepEqual(found[0].address.map((part) => part.type), ['floor', 'room', 'cabinet', 'section', 'shelf'])
    const reserved = await request('/api/labels/reservations', 'POST', { numbers: [100, 101] }, { 'Idempotency-Key': 'labels' })
    assert.equal(reserved.status, 201)
    assert.equal((await request('/api/locations/resolve/100')).body.status, 'reserved')
    assert.equal((await request('/api/locations/resolve/999')).status, 404)
    const boxCreated = await request('/api/boxes', 'POST', { box_id: 100, items: [] }, { 'Idempotency-Key': 'box' })
    assert.equal(boxCreated.status, 201)
    assert.deepEqual((await request('/api/boxes', 'POST', { box_id: 100, items: [] }, { 'Idempotency-Key': 'box' })).body, boxCreated.body)
    const box = boxCreated.body.box
    assert.equal((await request('/api/placements/move', 'POST', { type: 'box', id: box.id, version: box.version, target: { type: 'place', id: shelf.id } })).status, 200)
    const moved = await request('/api/placements/move', 'POST', { type: 'item', id: item.id, version: item.version, target: { type: 'box', id: box.id } })
    assert.equal(moved.status, 200)
    assert.equal(moved.body.location.target.id, box.id)
    assert.equal(moved.body.location.address.at(-1).number, 100)
    const movedItem = (await request('/api/items/' + item.id)).body.item
    assert.equal(movedItem.number, item.number)
    assert.equal(movedItem.photo, item.photo)
    assert.equal((await request('/api/placements/move', 'POST', { type: 'item', id: item.id, version: item.version, target: null })).status, 409)
    map = (await request('/api/map')).body.map
    const deletion = structuredClone(map)
    deletion.places = deletion.places.filter((place) => place.id !== shelf.id)
    const occupied = await request('/api/map/changes', 'POST', { baseGeometryVersion: map.geometryVersion, model: deletion })
    assert.equal(occupied.status, 409)
    assert.equal(occupied.body.code, 'occupied_place')
    assert.equal((await request('/api/map')).body.map.geometryVersion, map.geometryVersion)
    const invalid = structuredClone(map)
    invalid.furniture[0].height = 10
    assert.equal((await request('/api/map/changes', 'POST', { baseGeometryVersion: map.geometryVersion, model: invalid })).status, 422)
    const before = (await request('/api/map')).body.map
    assert.deepEqual(before.furniture, map.furniture)
    assert.equal(before.snapshotRevision, map.snapshotRevision)
    const labels = (await request('/api/labels/resolve', 'POST', { numbers: [shelf.number, 100, 101, 102] })).body.labels
    assert.deepEqual(labels.map((label) => label.status), ['active', 'active', 'reserved', 'free'])
    assert.equal(labels[0].uri, `/loc/${shelf.number}`)
    assert.equal(labels[1].uri, '/box/100')
    assert.deepEqual(labels[1].marker, { face: 'front' })
    const anchorDraft = (await request('/api/map')).body.map
    const boxForAnchor = (await request('/api/boxes/100')).body.box
    const anchor = createFurniture('portable-box', anchorDraft.rooms[0].id, 100, 100).furniture
    anchor.boxId = boxForAnchor.id
    anchor.boxVersion = boxForAnchor.version
    anchorDraft.furniture.push(anchor)
    const anchorSave = await request('/api/map/changes', 'POST', { baseGeometryVersion: anchorDraft.geometryVersion, model: anchorDraft })
    assert.equal(anchorSave.status, 200, JSON.stringify(anchorSave.body))
    assert.equal(anchorSave.body.map.furniture.find((entity) => entity.boxId === box.id).number, 100)
    assert.equal(anchorSave.body.map.searchIndex.filter((entry) => entry.number === 100).length, 1)
    assert.equal((await request('/api/locations/resolve/100')).body.floorId, anchorDraft.floors[0].id)
    const anchoredBox = (await request('/api/boxes/100')).body.box
    const unbind = await request('/api/placements/move', 'POST', { type: 'box', id: anchoredBox.id, version: anchoredBox.version, target: { type: 'place', id: shelf.id } })
    assert.equal(unbind.status, 200)
    assert.equal(unbind.body.map.furniture.some((entity) => entity.boxId === box.id), false)
    assert.equal(unbind.body.map.geometryVersion, anchorSave.body.map.geometryVersion + 1)
    const currentBox = (await request('/api/boxes/100')).body.box
    assert.equal((await request('/api/boxes/100', 'DELETE')).body.code, 'client_update_required')
    assert.equal((await request('/api/boxes/100', 'DELETE', undefined, { 'If-Match': String(currentBox.version) })).status, 204)
    assert.equal((await request(`/api/locations/resolve/${item.number}`)).body.status, 'archived')
    assert.equal((await request('/api/boxes', 'POST', { box_id: 100, items: [] })).status, 409)
    const collisions = await Promise.all([request('/api/boxes', 'POST', { box_id: 200, items: [] }), request('/api/boxes', 'POST', { box_id: 200, items: [] })])
    assert.deepEqual(collisions.map((response) => response.status).sort(), [201, 409])
    assert.equal((await request('/api/placements/move', 'POST', { type: 'item', id: item.id, version: 1, target: { type: 'invalid', id: shelf.id } })).status, 422)
  } finally { await server.close(); await rm(directory, { recursive: true, force: true }) }
})

test('malformed geometry is rejected atomically and prototype-like IDs remap safely', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'find-map-input-'))
  const server = await startServer(directory)
  try {
    const invalidModels = [
      (model) => { model.name = { title: 'Карта' } },
      (model) => { model.floors[0].name = 'a'.repeat(201) },
      (model) => { model.floors[0].id = 'a'.repeat(161) },
      (model) => { model.floors[0].order = [] },
      (model) => { model.rooms[0].wallIds = [null, null, null] },
      (model) => { model.rooms[0].wallIds[0].reversed = [] },
      (model) => { model.rooms[0].wallIds[0].photo = 'data:image/png;base64,abc' },
      (model) => { model.furniture[0].photo = 'data:image/png;base64,abc' },
      (model) => { model.furniture[0].metadata = { items: [{ photo: 'data:image/png;base64,abc' }] } },
      (model) => { model.furniture[0].labelMarker = { x: 0, y: 1, z: 2, face: 'front', photo: 'data:image/png;base64,abc' } },
      (model) => { model.furniture[0].labelMarker = { x: {}, y: 1, z: 2, face: 'front' } },
      (model) => { model.openings.push(null) },
    ]
    for (const change of invalidModels) {
      const model = fixture()
      change(model)
      const response = await server.request('/api/map/changes', 'POST', { baseGeometryVersion: 0, model })
      assert.equal(response.status, 422, JSON.stringify(response.body))
      assert.equal(response.body.code, 'invalid_model')
    }
    const before = (await server.request('/api/map')).body.map
    assert.equal(before.geometryVersion, 0)
    assert.deepEqual(before.searchIndex, [])
    const model = fixture()
    const oldFloor = model.floors[0].id
    model.floors[0].id = '__proto__'
    for (const entry of [...model.vertices, ...model.walls, ...model.rooms]) if (entry.floorId === oldFloor) entry.floorId = '__proto__'
    const oldFurniture = model.furniture[0].id
    model.furniture[0].id = 'constructor'
    for (const place of model.places) if (place.parentId === oldFurniture) place.parentId = 'constructor'
    model.furniture[0].labelMarker = { x: 0, y: 80.5, z: 30, face: 'left' }
    const saved = await server.request('/api/map/changes', 'POST', { baseGeometryVersion: 0, model })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    assert.equal(typeof saved.body.idMap.__proto__, 'string')
    assert.equal(typeof saved.body.idMap.constructor, 'string')
    assert.ok(Object.hasOwn(saved.body.idMap, '__proto__'))
    assert.equal(saved.body.map.rooms[0].floorId, saved.body.idMap.__proto__)
    assert.equal(saved.body.map.places[0].parentId, saved.body.idMap.constructor)
    assert.deepEqual(saved.body.map.furniture[0].labelMarker, model.furniture[0].labelMarker)
    const markerLabel = (await server.request('/api/labels/resolve', 'POST', { numbers: [saved.body.map.furniture[0].number] })).body.labels[0]
    assert.deepEqual(markerLabel.marker, model.furniture[0].labelMarker)
    assert.match(markerLabel.stickerHint, /^Левая грань объекта/)
    assert.equal(markerLabel.uri, `/loc/${saved.body.map.furniture[0].number}`)
    assert.equal(JSON.stringify(saved.body.map).includes('data:image/'), false)
  } finally { await server.close(); await rm(directory, { recursive: true, force: true }) }
})

test('legacy empty and identical items keep identity, and unchanged items retain their versions', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'find-map-empty-items-'))
  const database = new DatabaseSync(path.join(directory, 'find-my-thing.sqlite'))
  database.exec('CREATE TABLE boxes (box_id INTEGER PRIMARY KEY, items_json TEXT NOT NULL, last_updated TEXT NOT NULL)')
  const duplicate = { title: 'Одинаковая вещь', details: 'Пример', photo: 'data:image/png;base64,abc' }
  const originals = [{}, { ...duplicate }, { ...duplicate }]
  database.prepare('INSERT INTO boxes VALUES (?, ?, ?)').run(1, JSON.stringify(originals), '2020-01-01T00:00:00.000Z')
  database.prepare('INSERT INTO boxes VALUES (?, ?, ?)').run(2, '[]', '2020-01-01T00:00:00.000Z')
  database.close()
  const server = await startServer(directory)
  try {
    const box = (await server.request('/api/boxes/1')).body.box
    assert.equal(box.items.length, 3)
    assert.equal(new Set(box.items.map((item) => item.id)).size, 3)
    assert.equal(new Set(box.items.map((item) => item.number)).size, 3)
    assert.equal((await server.request('/api/boxes/2')).body.box.items.length, 0)
    const legacy = await server.request('/api/boxes/1', 'PUT', { items: originals })
    assert.equal(legacy.status, 200)
    assert.deepEqual(legacy.body.box, box)
    const saved = await server.request('/api/boxes/1', 'PUT', { ...box, items: [box.items[0], { ...box.items[1], title: 'Изменённая вещь' }, box.items[2]] })
    assert.equal(saved.status, 200)
    assert.deepEqual(saved.body.box.items.map((item) => item.version), [1, 2, 1])
    assert.equal(saved.body.box.items[0].id, box.items[0].id)
    assert.equal(saved.body.box.items[2].photo, duplicate.photo)
    const unchanged = await server.request('/api/boxes/1', 'PUT', saved.body.box)
    assert.equal(unchanged.status, 200)
    assert.deepEqual(unchanged.body.box, saved.body.box)
    assert.equal((await server.request('/api/boxes/1', 'PUT', { ...unchanged.body.box, items: null })).status, 400)
  } finally { await server.close(); await rm(directory, { recursive: true, force: true }) }
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { parseBoxId, parseInventoryQr, parseLocationId } from '../src/box-links.js'

test('printed and legacy QR payloads resolve to the same stable box ID', () => {
  for (const payload of ['25', '/box/25', '/box/025/', 'https://mystorage.rexcorp.dynv6.net/box/25', 'https://mystorage.rexcorp.space/box/25?from=qr', 'https://old.example/#/box/25', '/?box_id=25']) assert.equal(parseBoxId(payload), 25)
  for (const payload of ['0', '-1', 'javascript:alert(25)', '/box/2/extra', '/box/1.5', '9007199254740992', 'hello']) assert.equal(parseBoxId(payload), null)
})

test('scanner distinguishes locations, boxes, numeric labels and external links', () => {
  const origin = 'https://find-my-thing.rexcorp.space'
  assert.equal(parseLocationId('/loc/24'), 24)
  assert.deepEqual(parseInventoryQr('/loc/24', origin), { type: 'location', number: 24 })
  assert.deepEqual(parseInventoryQr('№ 24', origin), { type: 'number', number: 24 })
  assert.deepEqual(parseInventoryQr('https://mystorage.rexcorp.space/box/2', origin), { type: 'box', number: 2 })
  assert.equal(parseInventoryQr('https://other.example/box/2', origin), null)
  assert.equal(parseInventoryQr('/loc/0', origin), null)
})

test('existing SQLite data, old API clients, photos, search and safe conflicts', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'find-my-thing-test-'))
  const database = new DatabaseSync(path.join(directory, 'find-my-thing.sqlite'))
  database.exec('CREATE TABLE boxes (box_id INTEGER PRIMARY KEY, items_json TEXT NOT NULL, last_updated TEXT NOT NULL)')
  const items = [{ title: 'Сапоги', category: 'Обувь', owner: 'Склад', size: '39', details: 'Чёрные', photo: 'data:image/jpeg;base64,/9j/2Q==' }]
  database.prepare('INSERT INTO boxes VALUES (?, ?, ?)').run(25, JSON.stringify(items), '2020-01-01T00:00:00.000Z')
  database.close()
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  await new Promise((resolve) => socket.close(resolve))
  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: process.cwd(), env: { ...process.env, DATA_DIR: directory, HOST: '127.0.0.1', PORT: String(port), MONGODB_URI: '', OPENAI_API_KEY: '', GROQ_API_KEY: '' }, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let logs = ''
  server.stderr.on('data', (chunk) => { logs += chunk })
  server.stdout.on('data', (chunk) => { logs += chunk })
  const base = `http://127.0.0.1:${port}`
  const json = async (url, options) => { const response = await fetch(base + url, options); return { status: response.status, body: response.status === 204 ? null : await response.json() } }
  try {
    let ready = false
    const startupDeadline = Date.now() + 15_000
    while (Date.now() < startupDeadline) {
      if (await fetch(base + '/api/health').then((r) => r.ok).catch(() => false)) { ready = true; break }
      if (server.exitCode !== null) break
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    assert.ok(ready, logs)
    const original = await json('/api/boxes/25')
    assert.equal(original.status, 200, logs)
    const [tracked] = original.body.box.items
    assert.deepEqual(Object.fromEntries(Object.keys(items[0]).map((key) => [key, tracked[key]])), items[0])
    assert.ok(tracked.id)
    assert.ok(tracked.number > 25)
    assert.equal(original.body.box.last_updated, '2020-01-01T00:00:00.000Z')
    assert.equal((await json('/api/boxes')).body.boxes.length, 1, 'startup must not replace real inventory with seeds')
    for (const term of ['Сапоги', 'Обувь', 'Склад', '39', 'Чёрные']) assert.equal((await json('/api/boxes?q=' + encodeURIComponent(term))).body.boxes.length, 1)
    const put = (box, headers = {}) => json('/api/boxes/25', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(box) })
    assert.equal((await put({ items }, { 'If-None-Match': '*' })).status, 409)
    assert.equal((await put({ items }, { 'If-Match': 'outdated' })).status, 409)
    const saved = await put({ items }) // Original clients send no version headers.
    assert.equal(saved.status, 200)
    assert.equal(saved.body.box.items[0].photo, items[0].photo)
    assert.equal(saved.body.box.items[0].id, tracked.id)
    assert.equal(saved.body.box.items[0].number, tracked.number)
    const ambiguous = await put({ items: [{ ...items[0], title: 'Другая запись' }] })
    assert.equal(ambiguous.status, 409)
    assert.equal(ambiguous.body.code, 'client_update_required')
    assert.equal((await json('/api/ai/status')).body.enabled, false)
    assert.equal((await json('/api/unknown')).status, 404)
    assert.equal((await fetch(base + '/box/25')).status, 200)
    assert.equal((await fetch(base + '/assets/does-not-exist.js')).status, 404)
    assert.equal((await json('/api/boxes/25', { method: 'DELETE', headers: { 'If-Match': String(saved.body.box.version) } })).status, 204)
  } finally {
    if (server.exitCode === null) { const exit = once(server, 'exit'); server.kill(); await exit }
    await rm(directory, { recursive: true, force: true })
  }
})

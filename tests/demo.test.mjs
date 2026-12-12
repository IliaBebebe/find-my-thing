import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createStore } from '../server/storage.js'

test('demo inventory is isolated, seeded once and capped without replacing existing data', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'find-my-thing-demo-'))
  const previous = { DATA_DIR: process.env.DATA_DIR, MONGODB_URI: process.env.MONGODB_URI, DEMO_MODE: process.env.DEMO_MODE }
  let store
  try {
    process.env.DATA_DIR = directory
    process.env.MONGODB_URI = ''
    process.env.DEMO_MODE = 'true'
    await writeFile(path.join(directory, 'dev-boxes.json'), JSON.stringify([{ box_id: 999, items: [{ title: 'Private legacy inventory' }] }]))
    const privateDatabase = new DatabaseSync(path.join(directory, 'smart-storage.sqlite'))
    privateDatabase.exec('CREATE TABLE private_data (value TEXT)')
    privateDatabase.prepare('INSERT INTO private_data VALUES (?)').run('untouched')
    privateDatabase.close()

    store = await createStore()
    const boxes = await store.list()
    assert.equal(boxes.length, 5)
    assert.equal(boxes.flatMap((box) => box.items).length, 8)
    assert.equal(await store.get(999), null, 'demo startup must ignore legacy data')
    assert.equal((await store.list('Рабочее место')).length, 1)
    const pageSize = store.db.prepare('PRAGMA page_size').get().page_size
    const maxPages = store.db.prepare('PRAGMA max_page_count').get().max_page_count
    assert.ok(pageSize * maxPages <= 64 * 1024 * 1024)

    const first = await store.get(1)
    await store.save({ ...first, items: first.items.map((item, index) => index ? item : { ...item, title: 'Изменённый пример' }) })
    store.db.close()
    store = await createStore()
    assert.equal((await store.get(1)).items[0].title, 'Изменённый пример')
    for (const box of await store.list()) await store.remove(box.box_id, box.version)
    store.db.close()
    store = await createStore()
    assert.deepEqual(await store.list(), [], 'deleting all examples must survive a restart')
    store.db.close()
    store = undefined

    const original = new DatabaseSync(path.join(directory, 'smart-storage.sqlite'))
    assert.equal(original.prepare('SELECT value FROM private_data').get().value, 'untouched')
    original.close()
  } finally {
    store?.db.close()
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(directory, { recursive: true, force: true })
  }
})

test('demo seeding requires an explicit opt-in', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'find-my-thing-empty-'))
  const previous = { DATA_DIR: process.env.DATA_DIR, MONGODB_URI: process.env.MONGODB_URI, DEMO_MODE: process.env.DEMO_MODE }
  let store
  try {
    process.env.DATA_DIR = directory
    process.env.MONGODB_URI = ''
    delete process.env.DEMO_MODE
    store = await createStore()
    assert.deepEqual(await store.list(), [])
  } finally {
    store?.db.close()
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    await rm(directory, { recursive: true, force: true })
  }
})

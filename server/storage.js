import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MongoClient } from 'mongodb'
import { demoBoxes } from './demo-boxes.js'
import { RoomMapStore } from './room-map-store.js'

function normalizeBox(input) {
  const boxId = Number(input.box_id)
  if (!Number.isInteger(boxId) || boxId < 1) {
    const error = new Error('box_id must be a positive integer')
    error.status = 400
    throw error
  }

  const items = Array.isArray(input.items) ? input.items : []

  return {
    box_id: boxId,
    items: items
      .map((item) => ({
        title: String(item.title || '').trim(),
        category: String(item.category || '').trim(),
        owner: String(item.owner || '').trim(),
        size: String(item.size || '').trim(),
        details: String(item.details || '').trim(),
        photo: normalizePhoto(item.photo),
      }))
      .filter((item) => item.title || item.category || item.owner || item.size || item.details || item.photo),
    last_updated: new Date().toISOString(),
  }
}

function normalizePhoto(value) {
  const photo = String(value || '').trim()
  if (!photo) return ''
  if (!photo.startsWith('data:image/')) return ''
  return photo.length <= 2_500_000 ? photo : ''
}

function summarizeBox(box) {
  return {
    ...box,
    items: box.items.map((item) => ({
      ...item,
      has_photo: Boolean(item.photo),
    })),
  }
}

function matchesQuery(box, query) {
  const haystack = [
    String(box.box_id),
    ...box.items.flatMap((item) => [item.title, item.category, item.owner, item.size, item.details]),
  ].join(' ').toLocaleLowerCase('ru-RU')

  return haystack.includes(query.toLocaleLowerCase('ru-RU'))
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

async function readLegacyBoxes(filePath) {
  try {
    const raw = await readFile(filePath, 'utf8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.map(normalizeBox) : []
  } catch {
    return []
  }
}

class SqliteStore {
  constructor(db) {
    this.type = 'sqlite'
    this.db = db
  }

  async initialize(seedBoxes) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS boxes (
        box_id INTEGER PRIMARY KEY,
        items_json TEXT NOT NULL,
        last_updated TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_boxes_last_updated ON boxes(last_updated);
      CREATE TABLE IF NOT EXISTS app_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `)

    // Seed once, atomically. An intentionally emptied catalog stays empty on restart.
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const initialized = this.db.prepare('SELECT value FROM app_metadata WHERE key = ?').get('initialized')
      const count = this.db.prepare('SELECT COUNT(*) AS count FROM boxes').get().count
      if (!initialized && count === 0) {
        for (const box of seedBoxes) await this.save(box)
      }
      this.db.prepare('INSERT OR IGNORE INTO app_metadata (key, value) VALUES (?, ?)').run('initialized', new Date().toISOString())
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  rowToBox(row) {
    return {
      box_id: row.box_id,
      items: JSON.parse(row.items_json),
      last_updated: row.last_updated,
    }
  }

  hasOriginalDemoCatalog() {
    const rows = this.db.prepare('SELECT box_id, items_json FROM boxes ORDER BY box_id').all()
    return rows.length === demoBoxes.length && rows.every((row, index) => {
      const expected = normalizeBox(demoBoxes[index])
      return row.box_id === expected.box_id && JSON.stringify(JSON.parse(row.items_json)) === JSON.stringify(expected.items)
    })
  }

  async list(query = '') {
    if (this.map) {
      const boxes = this.map.boxes().map((box) => this.map.getBox(box.number))
      return (query ? boxes.filter((box) => matchesQuery(box, query)) : boxes).map(summarizeBox)
    }
    const rows = this.db.prepare('SELECT box_id, items_json, last_updated FROM boxes ORDER BY box_id ASC').all()
    const boxes = rows.map((row) => this.rowToBox(row))
    const filtered = query ? boxes.filter((box) => matchesQuery(box, query)) : boxes
    return filtered.map(summarizeBox)
  }

  async get(boxId) {
    if (this.map) return this.map.getBox(boxId)
    const row = this.db.prepare('SELECT box_id, items_json, last_updated FROM boxes WHERE box_id = ?').get(Number(boxId))
    return row ? this.rowToBox(row) : null
  }

  async save(input, options) {
    if (this.map) return this.map.saveBox(input, options)
    const box = normalizeBox(input)
    this.db.prepare(`
      INSERT INTO boxes (box_id, items_json, last_updated)
      VALUES (?, ?, ?)
      ON CONFLICT(box_id) DO UPDATE SET
        items_json = excluded.items_json,
        last_updated = excluded.last_updated
    `).run(box.box_id, JSON.stringify(box.items), box.last_updated)
    return box
  }

  async remove(boxId, version) {
    if (this.map) return this.map.removeBox(boxId, version)
    const result = this.db.prepare('DELETE FROM boxes WHERE box_id = ?').run(Number(boxId))
    return result.changes > 0
  }
}

class MongoStore {
  constructor(collection, metadata) {
    this.type = 'mongodb'
    this.collection = collection
    this.metadata = metadata
  }

  async ensureIndexes(seedBoxes) {
    await this.collection.createIndex({ box_id: 1 }, { unique: true })
    await this.collection.createIndex({
      'items.title': 'text',
      'items.category': 'text',
      'items.owner': 'text',
      'items.size': 'text',
      'items.details': 'text',
    })

    const initialized = await this.metadata.findOne({ _id: 'initialized' })
    if (!initialized && seedBoxes.length && await this.collection.countDocuments() === 0) {
      await this.collection.insertMany(seedBoxes.map(normalizeBox))
    }
    await this.metadata.updateOne({ _id: 'initialized' }, { $set: { value: true } }, { upsert: true })
  }

  async list(query = '') {
    const safeQuery = escapeRegExp(query)
    const filter = query
      ? {
          $or: [
            { box_id: Number(query) || -1 },
            {
              items: {
                $elemMatch: {
                  $or: [
                    { title: new RegExp(safeQuery, 'i') },
                    { category: new RegExp(safeQuery, 'i') },
                    { owner: new RegExp(safeQuery, 'i') },
                    { size: new RegExp(safeQuery, 'i') },
                    { details: new RegExp(safeQuery, 'i') },
                  ],
                },
              },
            },
          ],
        }
      : {}

    const boxes = await this.collection.find(filter, { projection: { _id: 0 } }).sort({ box_id: 1 }).toArray()
    return boxes.map(summarizeBox)
  }

  async get(boxId) {
    return this.collection.findOne({ box_id: Number(boxId) }, { projection: { _id: 0 } })
  }

  async save(input) {
    const box = normalizeBox(input)
    await this.collection.updateOne({ box_id: box.box_id }, { $set: box }, { upsert: true })
    return box
  }

  async remove(boxId) {
    const result = await this.collection.deleteOne({ box_id: Number(boxId) })
    return result.deletedCount > 0
  }
}

export async function createStore() {
  const demoMode = process.env.DEMO_MODE === 'true'
  if (process.env.MONGODB_URI) {
    const client = new MongoClient(process.env.MONGODB_URI)
    await client.connect()
    const db = client.db(process.env.MONGODB_DB || 'find_my_thing')
    const store = new MongoStore(db.collection('boxes'), db.collection('app_metadata'))
    await store.ensureIndexes(demoMode ? demoBoxes : [])
    return store
  }

  const dataDir = path.resolve(process.env.DATA_DIR || 'data')
  await mkdir(dataDir, { recursive: true })
  const seedBoxes = demoMode ? demoBoxes : await readLegacyBoxes(path.join(dataDir, 'dev-boxes.json'))
  const filename = path.join(dataDir, 'find-my-thing.sqlite')
  const db = new DatabaseSync(filename)
  db.exec('PRAGMA busy_timeout = 5000')
  if (demoMode) {
    const pageSize = db.prepare('PRAGMA page_size').get().page_size
    db.exec(`PRAGMA max_page_count = ${Math.floor(64 * 1024 * 1024 / pageSize)}`)
  }
  const store = new SqliteStore(db)
  await store.initialize(seedBoxes)
  store.map = new RoomMapStore(db, filename)
  store.map.initialize({ seedDemoMap: demoMode && store.hasOriginalDemoCatalog() })
  return store
}

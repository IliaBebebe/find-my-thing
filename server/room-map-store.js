import { randomUUID, createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { gzipSync, gunzipSync } from 'node:zlib'
import path from 'node:path'
import { validateMap, PRESETS, MATERIALS, normalizeRotation, addRoom, createFurniture } from '../shared/room-map.js'

const collections = ['floors', 'vertices', 'walls', 'rooms', 'openings', 'stairs', 'furniture', 'places']
const fields = ['title', 'category', 'owner', 'size', 'details', 'photo']
const referenceKeys = new Set(['id', 'floorId', 'roomId', 'parentId', 'wallId', 'wallIds', 'startVertexId', 'endVertexId', 'fromFloorId', 'toFloorId'])
const entityFields = {
  floors: ['id', 'name', 'order', 'elevation', 'ceilingHeight'],
  vertices: ['id', 'floorId', 'x', 'z'],
  walls: ['id', 'floorId', 'startVertexId', 'endVertexId', 'thickness'],
  rooms: ['id', 'floorId', 'name', 'wallIds'],
  openings: ['id', 'wallId', 'type', 'offset', 'width', 'height', 'sill', 'hinge', 'swing'],
  stairs: ['id', 'fromFloorId', 'toFloorId', 'fromX', 'fromZ', 'toX', 'toZ', 'width', 'rotation', 'presetId'],
  furniture: ['id', 'roomId', 'name', 'type', 'presetId', 'presetVersion', 'x', 'y', 'z', 'width', 'height', 'depth', 'rotation', 'material', 'hinge', 'number', 'boxId', 'boxVersion', 'labelMarker'],
  places: ['id', 'parentId', 'name', 'type', 'x', 'y', 'z', 'width', 'height', 'depth', 'number', 'labelMarker'],
}
const optionalEntityFields = new Set(['hinge', 'swing', 'number', 'boxId', 'boxVersion', 'labelMarker'])
const integerFields = new Set(['order', 'elevation', 'ceilingHeight', 'x', 'y', 'z', 'width', 'height', 'depth', 'thickness', 'offset', 'sill', 'fromX', 'fromZ', 'toX', 'toZ', 'presetVersion', 'number', 'boxVersion'])

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 160 && !/[\s\u0000-\u001f\u007f]/u.test(value)
}

function displayText(value, objectId, field = 'name') {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /[\u0000-\u001f\u007f]/u.test(value)) fail(422, 'invalid_model', 'Укажите название от 1 до 200 символов без управляющих символов.', { objectId, field })
  return value.trim()
}

function serializeEntity(collection, input) {
  if (!plainObject(input)) fail(422, 'invalid_model', 'Объект геометрии должен быть JSON-объектом.', { field: collection })
  const objectId = validId(input.id) ? input.id : 'map'
  const allowed = entityFields[collection]
  for (const field of Object.keys(input)) if (!allowed.includes(field)) fail(422, 'invalid_model', 'В геометрии можно сохранять только параметры карты.', { objectId, field: field.slice(0, 160) })
  const result = {}
  for (const field of allowed) {
    if (!Object.hasOwn(input, field)) {
      if (!optionalEntityFields.has(field) && !(collection === 'furniture' && field === 'type')) fail(422, 'invalid_model', 'Заполните обязательное поле объекта карты.', { objectId, field })
      continue
    }
    const value = input[field]
    const error = () => fail(422, 'invalid_model', 'Исправьте значение поля объекта карты.', { objectId, field })
    if ((referenceKeys.has(field) && field !== 'wallIds') || field === 'boxId') {
      if (!(field === 'boxId' && value === null) && !validId(value)) error()
    } else if (field === 'name') {
      result[field] = displayText(value, objectId)
      continue
    } else if (integerFields.has(field)) {
      if (!(field === 'boxVersion' && value === null) && !Number.isSafeInteger(value)) error()
      if (['presetVersion', 'number', 'boxVersion'].includes(field) && value !== null && value < 1) error()
      if (field === 'order' && value < 0) error()
    } else if (field === 'rotation') {
      if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) error()
    } else if (field === 'wallIds') {
      if (!Array.isArray(value) || value.length < 3 || value.length > 10000) error()
      result.wallIds = value.map((edge) => {
        if (typeof edge === 'string' && validId(edge)) return { wallId: edge, reversed: false }
        if (!plainObject(edge) || !validId(edge.wallId) || Object.keys(edge).some((key) => !['wallId', 'reversed'].includes(key)) || (Object.hasOwn(edge, 'reversed') && typeof edge.reversed !== 'boolean')) error()
        return { wallId: edge.wallId, reversed: edge.reversed || false }
      })
      continue
    } else if (field === 'labelMarker') {
      if (!plainObject(value) || Object.keys(value).some((key) => !['x', 'y', 'z', 'face'].includes(key)) || !['x', 'y', 'z'].every((key) => typeof value[key] === 'number' && Number.isFinite(value[key]) && Math.abs(value[key]) <= Number.MAX_SAFE_INTEGER) || !['front', 'back', 'left', 'right', 'top', 'bottom'].includes(value.face)) error()
      result.labelMarker = { x: value.x, y: value.y, z: value.z, face: value.face }
      continue
    } else if (typeof value !== 'string' || value.length > 80) error()
    result[field] = value
  }
  if (Object.hasOwn(result, 'hinge') && !['left', 'right'].includes(result.hinge)) fail(422, 'invalid_model', 'Выберите левую или правую сторону петель.', { objectId: input.id, field: 'hinge' })
  if (Object.hasOwn(result, 'swing') && !['inward', 'outward', 'sliding'].includes(result.swing)) fail(422, 'invalid_model', 'Выберите направление открывания двери.', { objectId: input.id, field: 'swing' })
  if (collection === 'stairs' && !['straight', 'marker'].includes(result.presetId)) fail(422, 'invalid_model', 'Выберите форму лестницы из каталога.', { objectId: input.id, field: 'presetId' })
  return result
}

function fail(status, code, message, details) {
  throw Object.assign(new Error(message), { status, code, details })
}

function positiveNumber(value) {
  if (!['number', 'string'].includes(typeof value)) fail(400, 'invalid_number', 'Укажите номер целым числом.')
  const number = Number(value)
  if (!Number.isSafeInteger(number) || number < 1) fail(400, 'invalid_number', 'Номер должен быть положительным целым числом в допустимом диапазоне.')
  return number
}

function itemFields(input) {
  if (!plainObject(input) || fields.some((key) => input[key] !== null && typeof input[key] === 'object')) fail(400, 'invalid_item', 'Поля вещи должны содержать текст.')
  const result = Object.fromEntries(fields.map((key) => [key, String(input[key] || '').trim()]))
  if (!result.photo.startsWith('data:image/') || result.photo.length > 2_500_000) result.photo = ''
  return result
}

function remapReferences(value, idMap, key = '') {
  if (Array.isArray(value)) return value.map((entry) => remapReferences(entry, idMap, key))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([field, entry]) => [field, remapReferences(entry, idMap, field)]))
  return referenceKeys.has(key) && typeof value === 'string' && Object.hasOwn(idMap, value) ? idMap[value] : value
}

function sameFields(left, right) {
  return fields.every((key) => String(left[key] || '') === String(right[key] || ''))
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson)
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalJson(value[key])]))
  return value
}

function numberType(entity, collection) {
  if (collection === 'places') return entity.type || 'shelf'
  return entity.presetId === 'portable-box' ? 'furniture' : entity.type || 'cabinet'
}

function emptyModel() {
  return { id: 'inventory-map', name: 'Карта хранения', ...Object.fromEntries(collections.map((key) => [key, []])) }
}

export class RoomMapStore {
  constructor(db, filename) {
    this.db = db
    this.filename = filename
  }

  initialize({ seedDemoMap = false } = {}) {
    const migrated = this.db.prepare('SELECT value FROM app_metadata WHERE key = ?').get('room_map_schema')
    if (migrated) return
    const existing = this.db.prepare('SELECT * FROM boxes ORDER BY box_id').all()
    // VACUUM INTO creates a consistent copy through SQLite, including committed WAL data.
    if (existing.length) {
      const backup = path.join(path.dirname(this.filename), `find-my-thing-before-map-${new Date().toISOString().replaceAll(':', '-')}-${randomUUID().slice(0, 8)}.sqlite`)
      this.db.exec(`VACUUM INTO '${backup.replaceAll("'", "''")}'`)
      const copy = new DatabaseSync(backup, { readOnly: true })
      try {
        if (copy.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw new Error('Migration backup failed integrity check')
        const rows = copy.prepare('SELECT * FROM boxes ORDER BY box_id').all()
        if (JSON.stringify(rows) !== JSON.stringify(existing)) throw new Error('Migration backup inventory differs from source')
      } finally { copy.close() }
    }
    this.transaction(() => {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS number_registry (
          number INTEGER PRIMARY KEY CHECK(number > 0), type TEXT NOT NULL,
          object_id TEXT UNIQUE, status TEXT NOT NULL CHECK(status IN ('active', 'reserved', 'archived'))
        );
        CREATE TABLE IF NOT EXISTS map_state (
          id INTEGER PRIMARY KEY CHECK(id = 1), name TEXT NOT NULL,
          geometry_version INTEGER NOT NULL, snapshot_revision INTEGER NOT NULL
        );
        INSERT OR IGNORE INTO map_state VALUES (1, 'Карта хранения', 0, 0);
        CREATE TABLE IF NOT EXISTS map_entities (
          id TEXT PRIMARY KEY, collection TEXT NOT NULL, parent_id TEXT, data_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS map_entities_parent ON map_entities(parent_id);
        CREATE TABLE IF NOT EXISTS catalog_boxes (
          id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE,
          version INTEGER NOT NULL, place_id TEXT
        );
        CREATE TABLE IF NOT EXISTS inventory_items (
          id TEXT PRIMARY KEY, number INTEGER NOT NULL UNIQUE, version INTEGER NOT NULL,
          parent_type TEXT, parent_id TEXT, item_order INTEGER NOT NULL, data_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS inventory_items_parent ON inventory_items(parent_id, item_order);
        CREATE TABLE IF NOT EXISTS operation_results (
          operation_key TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result_json TEXT NOT NULL
        );
      `)
      // Existing printed box numbers take priority over every new item number.
      for (const box of existing) {
        const id = `box-${box.box_id}`
        this.claimNumber(box.box_id, 'box', id)
        this.db.prepare('INSERT INTO catalog_boxes VALUES (?, ?, 1, NULL)').run(id, box.box_id)
      }
      const reserves = String(process.env.BOX_LABEL_RESERVATIONS || '').split(',').map((entry) => entry.trim()).filter(Boolean)
      for (const entry of reserves) {
        const number = positiveNumber(entry)
        if (!this.registry(number)) this.db.prepare('INSERT INTO number_registry VALUES (?, ?, NULL, ?)').run(number, 'box', 'reserved')
      }
      if (seedDemoMap) for (const [number, type] of [[5, 'cabinet'], [6, 'section'], [7, 'shelf'], [24, 'item']]) {
        if (!this.registry(number)) this.db.prepare('INSERT INTO number_registry VALUES (?, ?, NULL, ?)').run(number, type, 'reserved')
      }
      for (const box of existing) {
        const original = JSON.parse(box.items_json)
        const before = original.map(itemFields)
        original.forEach((item, index) => this.insertItem(item, { type: 'box', id: `box-${box.box_id}` }, index, true))
        const after = this.boxItems(`box-${box.box_id}`).map(itemFields)
        if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error(`Migration changed item fields in box ${box.box_id}`)
      }
      if (seedDemoMap) this.initializeDemo()
      this.db.prepare('INSERT INTO app_metadata VALUES (?, ?)').run('room_map_schema', '1')
    })
  }

  transaction(work, write = true) {
    if (this.transactionActive) return work()
    this.db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    this.transactionActive = true
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    } finally { this.transactionActive = false }
  }

  operation(scope, key, body, work) {
    return this.transaction(() => {
      const operationKey = key ? `${scope}:${String(key)}` : null
      if (operationKey && operationKey.length > 250) fail(400, 'invalid_key', 'Ключ операции слишком длинный.')
      const fingerprint = createHash('sha256').update(JSON.stringify(canonicalJson(body))).digest('hex')
      if (operationKey) {
        const existing = this.db.prepare('SELECT * FROM operation_results WHERE operation_key = ?').get(operationKey)
        if (existing) {
          if (existing.fingerprint !== fingerprint) fail(409, 'idempotency_conflict', 'Этот ключ операции уже использован для других изменений.')
          const stored = existing.result_json
          return JSON.parse(typeof stored === 'string' ? stored : gunzipSync(stored).toString('utf8'))
        }
      }
      const result = work()
      if (operationKey) {
        const json = JSON.stringify(result)
        // A map save or a photo can be several megabytes. Retain the exact reply for retries.
        const stored = Buffer.byteLength(json) >= 32 * 1024 ? gzipSync(json, { level: 1 }) : json
        this.db.prepare('INSERT INTO operation_results VALUES (?, ?, ?)').run(operationKey, fingerprint, stored)
      }
      return result
    })
  }

  registry(number) { return this.db.prepare('SELECT * FROM number_registry WHERE number = ?').get(number) }

  claimNumber(requested, type, id, allowTypedReservation = false) {
    const number = requested == null ? positiveNumber(this.db.prepare('SELECT COALESCE(MAX(number), 0) + 1 AS next FROM number_registry').get().next) : positiveNumber(requested)
    const existing = this.registry(number)
    if (existing) {
      if (existing.type !== type || existing.status !== 'reserved' || (type !== 'box' && !allowTypedReservation)) fail(409, 'number_conflict', `Номер №${number} уже занят. Выберите свободный номер.`)
      this.db.prepare("UPDATE number_registry SET object_id = ?, status = 'active' WHERE number = ?").run(id, number)
    } else this.db.prepare("INSERT INTO number_registry VALUES (?, ?, ?, 'active')").run(number, type, id)
    return number
  }

  bumpSnapshot() { this.db.prepare('UPDATE map_state SET snapshot_revision = snapshot_revision + 1 WHERE id = 1').run() }

  state() { return this.db.prepare('SELECT * FROM map_state WHERE id = 1').get() }

  geometry() {
    const model = emptyModel()
    model.name = this.state().name
    for (const row of this.db.prepare('SELECT * FROM map_entities ORDER BY rowid').all()) model[row.collection].push(JSON.parse(row.data_json))
    return model
  }

  boxes() { return this.db.prepare('SELECT * FROM catalog_boxes ORDER BY number').all().map((row) => ({ id: row.id, number: row.number, box_id: row.number, type: 'box', name: 'Ящик', version: row.version, placeId: row.place_id })) }

  item(row, photos = true) {
    if (!row) return null
    const data = JSON.parse(row.data_json)
    const result = { ...data, id: row.id, number: row.number, version: row.version, type: 'item', name: data.title || 'Предмет', target: row.parent_id ? { type: row.parent_type, id: row.parent_id } : null }
    if (!photos) { result.has_photo = Boolean(result.photo); delete result.photo }
    return result
  }

  items(photos = true) { return this.db.prepare('SELECT * FROM inventory_items ORDER BY item_order, rowid').all().map((row) => this.item(row, photos)) }

  boxItems(id) { return this.db.prepare("SELECT * FROM inventory_items WHERE parent_type = 'box' AND parent_id = ? ORDER BY item_order, rowid").all(id).map((row) => this.item(row)) }

  getBox(number) {
    if (!this.transactionActive) return this.transaction(() => this.getBox(number), false)
    const box = this.db.prepare('SELECT * FROM catalog_boxes WHERE number = ?').get(Number(number))
    if (!box) return null
    const legacy = this.db.prepare('SELECT last_updated FROM boxes WHERE box_id = ?').get(box.number)
    return { box_id: box.number, id: box.id, number: box.number, version: box.version, placeId: box.place_id, items: this.boxItems(box.id), last_updated: legacy.last_updated }
  }

  getItem(id) {
    const item = this.item(this.db.prepare('SELECT * FROM inventory_items WHERE id = ?').get(String(id)))
    if (!item) fail(404, 'not_found', 'Предмет не найден.')
    return item
  }

  checkVersion(actual, supplied) {
    if (!['number', 'string'].includes(typeof supplied) || Number(supplied) !== actual) fail(409, 'version_conflict', 'Запись уже изменена. Загрузите последнюю версию и перенесите свои правки.', { currentVersion: actual })
  }

  validateTarget(target, forBox = false) {
    if (target == null) return null
    if (!target || typeof target !== 'object' || typeof target.id !== 'string') fail(422, 'invalid_placement', 'Выберите существующее место хранения.')
    if (!['box', 'place', 'cabinet', 'section', 'shelf', 'drawer', 'rack', 'nightstand', 'dresser', 'wall-shelf', 'box-model', 'furniture'].includes(target.type)) fail(422, 'invalid_placement', 'Укажите тип существующего места хранения.')
    if (target.type === 'box' && forBox) fail(422, 'invalid_placement', 'Выберите место хранения для ящика.')
    if (target.type === 'box' && !forBox) {
      if (!this.db.prepare('SELECT id FROM catalog_boxes WHERE id = ?').get(target.id)) fail(422, 'invalid_placement', 'Ящик удалён. Выберите другой ящик.')
      return { type: 'box', id: target.id }
    }
    const place = this.db.prepare("SELECT id, data_json FROM map_entities WHERE id = ? AND collection IN ('furniture', 'places')").get(target.id)
    if (!place) fail(422, 'invalid_placement', 'Место удалено. Выберите другое место хранения.')
    if (JSON.parse(place.data_json).presetId === 'portable-box') fail(422, 'invalid_placement', 'Для вещи выберите запись ящика, для ящика — полку или мебель.')
    return { type: 'place', id: target.id }
  }

  insertItem(input, target, order = 0, preserveFields = false, requestedNumber = null) {
    const id = randomUUID()
    const number = this.claimNumber(requestedNumber, 'item', id, requestedNumber != null)
    this.db.prepare('INSERT INTO inventory_items VALUES (?, ?, 1, ?, ?, ?, ?)').run(id, number, target?.type || null, target?.id || null, order, JSON.stringify(preserveFields ? { ...input } : itemFields(input)))
    return this.getItem(id)
  }

  syncBox(id, touch = true) {
    const box = this.db.prepare('SELECT * FROM catalog_boxes WHERE id = ?').get(id)
    if (!box) return
    const items = this.boxItems(id)
    if (touch) this.db.prepare('UPDATE catalog_boxes SET version = version + 1 WHERE id = ?').run(id)
    this.db.prepare(`INSERT INTO boxes (box_id, items_json, last_updated) VALUES (?, ?, ?)
      ON CONFLICT(box_id) DO UPDATE SET items_json = excluded.items_json, last_updated = excluded.last_updated`).run(box.number, JSON.stringify(items), new Date().toISOString())
  }

  saveBox(input, options = {}) {
    return this.operation('box-save', options.key, { input, version: options.version, createOnly: options.createOnly }, () => {
      const requested = input.box_id == null ? null : positiveNumber(input.box_id)
      const current = requested == null ? null : this.getBox(requested)
      if (options.createOnly && current) fail(409, 'number_conflict', 'Этот номер уже занят. Укажите другой номер ящика.')
      if (options.version != null && (!current || (String(current.version) !== String(options.version) && current.last_updated !== options.version))) fail(409, 'version_conflict', 'Ящик уже изменён. Откройте свежую версию ящика.')
      if (current && input.version != null) this.checkVersion(current.version, input.version)
      if (input.items !== undefined && !Array.isArray(input.items)) fail(400, 'invalid_items', 'Вещи ящика должны быть списком.')
      const submitted = input.items || []
      submitted.forEach(itemFields)
      if (current && submitted.every((item) => !item.id && !item.isNew && !item.new) && submitted.length === current.items.length && submitted.every((item, index) => sameFields(item, current.items[index]))) return current
      const incoming = submitted.filter((item) => item.id || fields.some((field) => item[field]))
      if (current) {
        const oldClient = incoming.some((item) => !item.id && !item.isNew && !item.new)
        if (oldClient) {
          if (incoming.length !== current.items.length || !incoming.every((item, index) => sameFields(itemFields(item), current.items[index]))) fail(409, 'client_update_required', 'Обновите приложение и откройте свежую версию ящика. Черновик сохраните до обновления.')
          return current
        }
        if (input.version == null && options.version == null && (incoming.length !== current.items.length || incoming.some((item, index) => item.id !== current.items[index]?.id || !sameFields(itemFields(item), current.items[index])))) fail(409, 'client_update_required', 'Обновите приложение для безопасного редактирования вещей.')
      }
      let box = current
      if (!box) {
        const id = randomUUID()
        const number = this.claimNumber(requested, 'box', id)
        this.db.prepare('INSERT INTO catalog_boxes VALUES (?, ?, 1, NULL)').run(id, number)
        box = { id, number, box_id: number, version: 1, items: [] }
      }
      const seen = new Set()
      let changed = !current
      incoming.forEach((inputItem, index) => {
        if (inputItem.id) {
          if (seen.has(inputItem.id)) fail(422, 'duplicate_item', 'Одна вещь указана дважды. Удалите повтор.')
          seen.add(inputItem.id)
          const item = box.items.find((entry) => entry.id === inputItem.id)
          if (!item) fail(409, 'item_ownership_conflict', 'Эта вещь находится в другом месте. Обновите ящик.')
          const fieldsChanged = !sameFields(inputItem, item)
          if (fieldsChanged || box.items.indexOf(item) !== index) {
            this.db.prepare('UPDATE inventory_items SET data_json = CASE WHEN ? THEN ? ELSE data_json END, item_order = ?, version = version + 1 WHERE id = ?').run(Number(fieldsChanged), JSON.stringify(itemFields(inputItem)), index, item.id)
            changed = true
          }
        } else {
          const item = this.insertItem(inputItem, { type: 'box', id: box.id }, index)
          seen.add(item.id)
          changed = true
        }
      })
      for (const item of box.items) if (!seen.has(item.id)) {
        this.db.prepare('DELETE FROM inventory_items WHERE id = ?').run(item.id)
        this.db.prepare("UPDATE number_registry SET status = 'archived' WHERE object_id = ?").run(item.id)
        changed = true
      }
      if (!changed) return current
      this.syncBox(box.id, Boolean(current))
      this.bumpSnapshot()
      return this.getBox(box.number)
    })
  }

  removeBox(number, version) {
    return this.operation('box-delete', null, { number, version }, () => {
      const box = this.getBox(number)
      if (!box) return false
      if (version == null) fail(409, 'client_update_required', 'Обновите приложение и откройте свежую версию ящика перед удалением.')
      if (version != null && String(box.version) !== String(version) && box.last_updated !== version) fail(409, 'version_conflict', 'Ящик уже изменён. Обновите его перед удалением.')
      this.removeBoxAnchor(box.id)
      for (const item of box.items) {
        this.db.prepare('DELETE FROM inventory_items WHERE id = ?').run(item.id)
        this.db.prepare("UPDATE number_registry SET status = 'archived' WHERE object_id = ?").run(item.id)
      }
      this.db.prepare('DELETE FROM catalog_boxes WHERE id = ?').run(box.id)
      this.db.prepare('DELETE FROM boxes WHERE box_id = ?').run(box.number)
      this.db.prepare("UPDATE number_registry SET status = 'archived' WHERE object_id = ?").run(box.id)
      this.bumpSnapshot()
      return true
    })
  }

  createItem(input, key) {
    return this.operation('item-create', key, input, () => {
      const target = this.validateTarget(input.target)
      const item = this.insertItem(input, target, this.db.prepare('SELECT COALESCE(MAX(item_order), -1) + 1 AS next FROM inventory_items WHERE parent_id = ?').get(target?.id || '').next)
      if (target?.type === 'box') this.syncBox(target.id)
      this.bumpSnapshot()
      return { item: this.getItem(item.id), location: this.resolve(item.number) }
    })
  }

  patchItem(id, input) {
    return this.operation('item-patch', null, { id, input }, () => {
      const item = this.getItem(id)
      this.checkVersion(item.version, input.version)
      const data = itemFields({ ...item, ...input })
      if (sameFields(data, item)) return { item, location: this.resolve(item.number) }
      this.db.prepare('UPDATE inventory_items SET data_json = ?, version = version + 1 WHERE id = ?').run(JSON.stringify(data), item.id)
      if (item.target?.type === 'box') this.syncBox(item.target.id)
      this.bumpSnapshot()
      return { item: this.getItem(id), location: this.resolve(item.number) }
    })
  }

  move(input, key) {
    return this.operation('move', key, input, () => {
      const target = this.validateTarget(input.target, input.type === 'box')
      let number
      if (input.type === 'item') {
        const item = this.getItem(input.id)
        this.checkVersion(item.version, input.version)
        number = item.number
        const order = this.db.prepare('SELECT COALESCE(MAX(item_order), -1) + 1 AS next FROM inventory_items WHERE parent_id = ?').get(target?.id || '').next
        this.db.prepare('UPDATE inventory_items SET parent_type = ?, parent_id = ?, item_order = ?, version = version + 1 WHERE id = ?').run(target?.type || null, target?.id || null, order, item.id)
        if (item.target?.type === 'box') this.syncBox(item.target.id)
        if (target?.type === 'box' && target.id !== item.target?.id) this.syncBox(target.id)
      } else if (input.type === 'box') {
        const box = this.db.prepare('SELECT * FROM catalog_boxes WHERE id = ?').get(String(input.id))
        if (!box) fail(404, 'not_found', 'Ящик не найден.')
        this.checkVersion(box.version, input.version)
        number = box.number
        this.removeBoxAnchor(box.id)
        this.db.prepare('UPDATE catalog_boxes SET place_id = ?, version = version + 1 WHERE id = ?').run(target?.id || null, box.id)
      } else fail(400, 'invalid_type', 'Переместить можно ящик или предмет.')
      this.bumpSnapshot()
      return { location: this.resolve(number), map: this.snapshot() }
    })
  }

  removeBoxAnchor(boxId) {
    let removed = false
    for (const row of this.db.prepare("SELECT id, data_json FROM map_entities WHERE collection = 'furniture'").all()) {
      const entity = JSON.parse(row.data_json)
      if (entity.presetId === 'portable-box' && entity.boxId === boxId) {
        this.db.prepare('DELETE FROM map_entities WHERE id = ?').run(row.id)
        removed = true
      }
    }
    if (removed) this.db.prepare('UPDATE map_state SET geometry_version = geometry_version + 1 WHERE id = 1').run()
  }

  saveGeometry(input, key, initialNumbers = {}) {
    return this.operation('map-save', key, input, () => {
      const state = this.state()
      const base = input.baseGeometryVersion ?? input.baseVersion
      if (!Number.isSafeInteger(base) || base < 0) fail(400, 'invalid_version', 'Укажите целую базовую версию геометрии.')
      if (base !== state.geometry_version) fail(409, 'geometry_conflict', 'Карта уже изменена другим пользователем. Загрузите последнюю версию и перенесите правки.', { geometryVersion: state.geometry_version })
      const draft = input.model || input.map
      if (!plainObject(draft)) fail(400, 'invalid_model', 'Передайте модель карты.')
      const old = this.geometry()
      const oldById = new Map(collections.flatMap((collection) => old[collection].map((entity) => [entity.id, { entity, collection }])))
      const idMap = Object.create(null)
      const seen = new Set()
      const model = emptyModel()
      model.name = draft.name === undefined ? model.name : displayText(draft.name, 'map')
      for (const collection of collections) {
        if (!Array.isArray(draft[collection])) fail(400, 'invalid_model', `Поле ${collection} должно быть списком.`)
        if (draft[collection].length > 10000) fail(400, 'model_limit', 'В модели слишком много объектов.')
        for (const submitted of draft[collection]) {
          const entity = serializeEntity(collection, submitted)
          if (seen.has(entity.id)) fail(422, 'invalid_id', 'Каждому объекту нужен отдельный идентификатор.')
          seen.add(entity.id)
          const saved = oldById.get(entity.id)
          if (saved && saved.collection !== collection) fail(422, 'invalid_type', 'Тип существующего объекта менять нельзя.')
          if (!saved) idMap[entity.id] = randomUUID()
          model[collection].push(entity)
        }
      }
      const remapped = remapReferences(model, idMap)
      const requestedNumbers = new Map(Object.entries(initialNumbers).map(([id, number]) => [Object.hasOwn(idMap, id) ? idMap[id] : id, number]))
      const boundBoxes = new Set()
      for (const furniture of remapped.furniture) {
        furniture.rotation = normalizeRotation(furniture.rotation)
        const preset = PRESETS.find((entry) => entry.id === furniture.presetId)
        if (!preset || !MATERIALS.some((entry) => entry.id === furniture.material)) fail(422, 'invalid_preset', 'Выберите мебель и материал из каталога.', { objectId: furniture.id })
        if (!oldById.has(furniture.id)) furniture.type = preset.type
        const previousPreset = oldById.get(furniture.id)?.entity.presetId
        if (previousPreset && previousPreset !== furniture.presetId) fail(422, 'invalid_preset', 'Для другого пресета создайте новый экземпляр мебели.', { objectId: furniture.id })
        if (furniture.presetId === 'portable-box') {
          const box = this.db.prepare('SELECT * FROM catalog_boxes WHERE id = ?').get(String(furniture.boxId || ''))
          if (!box || boundBoxes.has(box.id)) fail(422, 'invalid_box_binding', 'Выберите существующий ящик, который ещё не размещён на плане.', { objectId: furniture.id })
          const previous = oldById.get(furniture.id)?.entity
          if (previous?.boxId !== box.id || box.place_id !== furniture.id) this.checkVersion(box.version, furniture.boxVersion)
          if (remapped.places.some((place) => place.parentId === furniture.id)) fail(422, 'invalid_box_binding', 'Внутренние места добавляются к мебели. Выберите шкаф или стеллаж.', { objectId: furniture.id })
          boundBoxes.add(box.id)
          furniture.number = box.number
        }
      }
      const validation = validateMap(remapped)
      const errors = validation.filter((entry) => entry.severity !== 'warning')
      if (errors.length) fail(422, 'invalid_geometry', errors[0].message, errors)
      const newIds = new Set(collections.flatMap((collection) => remapped[collection].map((entity) => entity.id)))
      const removed = [...oldById.keys()].filter((id) => !newIds.has(id))
      for (const id of removed) {
        const boxes = this.db.prepare('SELECT COUNT(*) AS count FROM catalog_boxes WHERE place_id = ?').get(id).count
        const items = this.db.prepare("SELECT COUNT(*) AS count FROM inventory_items WHERE parent_type = 'place' AND parent_id = ?").get(id).count
        const oldEntity = oldById.get(id)?.entity
        const ownBox = oldEntity?.presetId === 'portable-box' ? this.db.prepare('SELECT COUNT(*) AS count FROM catalog_boxes WHERE id = ? AND place_id = ?').get(oldEntity.boxId || '', id).count : 0
        if (boxes > ownBox || items) fail(409, 'occupied_place', 'Место занято. Переместите вещи и ящики или снимите назначение перед удалением.', { objectId: id, boxes, items })
      }
      for (const collection of ['furniture', 'places']) for (const entity of remapped[collection]) {
        if (collection === 'furniture' && entity.presetId === 'portable-box') continue
        const previous = oldById.get(entity.id)
        if (previous) {
          entity.number = previous.entity.number
          entity.type = previous.entity.type
        } else {
          entity.type = numberType(entity, collection)
          entity.number = this.claimNumber(requestedNumbers.get(entity.id) ?? null, entity.type, entity.id, requestedNumbers.has(entity.id))
        }
      }
      for (const oldFurniture of old.furniture.filter((entity) => entity.presetId === 'portable-box')) {
        const stillBound = remapped.furniture.some((entity) => entity.id === oldFurniture.id && entity.boxId === oldFurniture.boxId && entity.presetId === 'portable-box')
        if (!stillBound) this.db.prepare('UPDATE catalog_boxes SET place_id = NULL, version = version + 1 WHERE id = ? AND place_id = ?').run(oldFurniture.boxId || '', oldFurniture.id)
      }
      for (const entity of remapped.furniture.filter((furniture) => furniture.presetId === 'portable-box')) {
        this.db.prepare('UPDATE catalog_boxes SET version = version + CASE WHEN place_id = ? THEN 0 ELSE 1 END, place_id = ? WHERE id = ?').run(entity.id, entity.id, entity.boxId)
        entity.boxVersion = this.db.prepare('SELECT version FROM catalog_boxes WHERE id = ?').get(entity.boxId).version
      }
      this.db.prepare('DELETE FROM map_entities').run()
      const insert = this.db.prepare('INSERT INTO map_entities VALUES (?, ?, ?, ?)')
      for (const collection of collections) for (const entity of remapped[collection]) insert.run(entity.id, collection, entity.parentId || entity.roomId || entity.floorId || entity.wallId || null, JSON.stringify(entity))
      for (const id of removed) this.db.prepare("UPDATE number_registry SET status = 'archived' WHERE object_id = ?").run(id)
      this.db.prepare('UPDATE map_state SET name = ?, geometry_version = geometry_version + 1, snapshot_revision = snapshot_revision + 1 WHERE id = 1').run(remapped.name)
      return { map: this.snapshot(), idMap, warnings: validation.filter((entry) => entry.severity === 'warning') }
    })
  }

  records() {
    const model = this.geometry()
    const records = new Map()
    for (const collection of ['floors', 'rooms', 'furniture', 'places']) for (const entity of model[collection]) records.set(entity.id, { ...entity, number: entity.presetId === 'portable-box' ? null : entity.number, type: entity.presetId === 'portable-box' ? 'anchor' : entity.type || (collection === 'floors' ? 'floor' : collection === 'rooms' ? 'room' : 'cabinet'), parentId: entity.parentId || entity.roomId || entity.floorId || null })
    for (const box of this.boxes()) records.set(box.id, { ...box, parentId: box.placeId })
    for (const item of this.items(false)) records.set(item.id, { ...item, parentId: item.target?.id || null })
    return records
  }

  location(record, records) {
    const chain = []
    const seen = new Set([record.id])
    let current = record
    while (current.parentId) {
      const parent = records.get(current.parentId)
      if (!parent || seen.has(parent.id)) break
      seen.add(parent.id)
      chain.unshift(parent)
      current = parent
    }
    const placed = record.type === 'floor' || record.type === 'room' || chain.some((entry) => entry.type === 'floor')
    const floor = chain.find((entry) => entry.type === 'floor')
    const room = chain.find((entry) => entry.type === 'room')
    let target = record
    if (record.type === 'item') target = records.get(record.parentId) || record
    const address = chain.filter((entry) => !['item', 'anchor'].includes(entry.type)).map((entry) => ({ id: entry.id, type: entry.type, number: entry.number, name: entry.name }))
    return { id: record.id, number: record.number, type: record.type, name: record.name || record.title || 'Предмет', version: record.version || 1, revision: this.state().snapshot_revision, snapshotRevision: this.state().snapshot_revision, status: 'active', placementStatus: placed ? 'placed' : 'unassigned', floorId: floor?.id || (record.type === 'floor' ? record.id : null), roomId: room?.id || (record.type === 'room' ? record.id : null), target: placed ? { id: target.id, type: target.type, number: target.number } : null, address, addressText: address.map((entry) => `${entry.name}${entry.number ? ` №${entry.number}` : ''}`).join(' → '), searchText: [record.name, record.title, record.category, record.owner, record.size, record.details].filter(Boolean).join(' ') }
  }

  searchIndex() {
    const records = this.records()
    const entries = [...records.values()].filter((record) => record.number).map((record) => this.location(record, records))
    for (const row of this.db.prepare("SELECT * FROM number_registry WHERE status != 'active' ORDER BY number").all()) entries.push({ id: row.object_id, number: row.number, type: row.type, status: row.status, name: row.status === 'reserved' ? 'Ящик по этой наклейке ещё не зарегистрирован' : 'Запись удалена', placementStatus: 'unassigned', address: [], addressText: '', target: null, snapshotRevision: this.state().snapshot_revision })
    return entries.sort((a, b) => a.number - b.number)
  }

  snapshot() {
    if (!this.transactionActive) return this.transaction(() => this.snapshot(), false)
    const state = this.state()
    return { ...this.geometry(), geometryVersion: state.geometry_version, snapshotRevision: state.snapshot_revision, savedAt: new Date().toISOString(), boxes: this.boxes(), items: this.items(false), searchIndex: this.searchIndex() }
  }

  resolve(value, includeItem = true) {
    if (!this.transactionActive) return this.transaction(() => this.resolve(value, includeItem), false)
    const number = positiveNumber(value)
    const entry = this.registry(number)
    if (!entry) fail(404, 'not_found', 'Совпадений нет.')
    if (entry.status !== 'active') return { number, type: entry.type, status: entry.status, name: entry.status === 'reserved' ? 'Ящик по этой наклейке ещё не зарегистрирован' : 'Запись удалена', placementStatus: 'unassigned', address: [], target: null }
    const records = this.records()
    const record = records.get(entry.object_id)
    if (!record) fail(404, 'not_found', 'Запись не найдена.')
    const result = this.location(record, records)
    if (includeItem && entry.type === 'item') result.item = this.getItem(entry.object_id)
    return result
  }

  search(query) {
    if (!this.transactionActive) return this.transaction(() => this.search(query), false)
    const term = String(query || '').trim()
    const numeric = term.replace(/^[№#]\s*/, '')
    let results
    if (/^\d+$/.test(numeric)) {
      const number = positiveNumber(numeric)
      results = this.registry(number) ? [this.resolve(number, false)] : []
    } else results = this.searchIndex().filter((entry) => entry.status === 'active' && (!term || `${entry.name} ${entry.searchText} ${entry.addressText}`.toLocaleLowerCase('ru').includes(term.toLocaleLowerCase('ru'))))
    return { results, snapshotRevision: this.state().snapshot_revision }
  }

  labelNumbers(input) {
    let numbers
    if (Array.isArray(input.numbers)) numbers = input.numbers.map(positiveNumber)
    else {
      const from = positiveNumber(input.from)
      const to = positiveNumber(input.to)
      if (to < from || to - from > 500) fail(400, 'invalid_range', 'Выберите диапазон до 501 номера по возрастанию.')
      numbers = Array.from({ length: to - from + 1 }, (_, index) => from + index)
    }
    if (numbers.length > 501) fail(400, 'invalid_range', 'Выберите не более 501 номера.')
    return [...new Set(numbers)]
  }

  labels(input) {
    if (!this.transactionActive) return this.transaction(() => this.labels(input), false)
    const hints = { cabinet: 'Передняя дверца или внешний передний край', section: 'Видимая стойка выбранного отделения', shelf: 'Передняя кромка полки', drawer: 'Верхняя часть фасада ящика', box: 'Передняя сторона коробки', item: 'Ровная доступная часть предмета' }
    const labels = this.labelNumbers(input).map((number) => {
      const entry = this.registry(number)
      if (!entry) return { number, status: 'free', type: null, printable: false, uri: null, name: 'Свободный номер' }
      const location = entry.status === 'active' ? this.resolve(number, false) : { name: entry.status === 'reserved' ? 'Будущий ящик' : 'Запись удалена', address: [] }
      let entity = entry.object_id && this.db.prepare('SELECT data_json FROM map_entities WHERE id = ?').get(entry.object_id)
      if (!entity && entry.type === 'box') {
        const anchor = this.db.prepare('SELECT map_entities.data_json FROM map_entities JOIN catalog_boxes ON catalog_boxes.place_id = map_entities.id WHERE catalog_boxes.id = ?').get(entry.object_id)
        if (anchor && JSON.parse(anchor.data_json).presetId === 'portable-box') entity = anchor
      }
      const data = entity ? JSON.parse(entity.data_json) : null
      const height = data?.height || 100
      const marker = data?.labelMarker || (['item', 'box'].includes(entry.type) ? { face: 'front' } : { x: entry.type === 'section' ? -(data?.width || 40) / 2 + 1 : 0, y: height * (entry.type === 'section' ? 0.65 : entry.type === 'drawer' ? 0.8 : 0.5), z: (data?.depth || 40) / 2, face: 'front' })
      return { ...location, number, type: entry.type, status: entry.status, printable: entry.status !== 'archived', uri: entry.type === 'box' ? `/box/${number}` : `/loc/${number}`, stickerHint: hints[entry.type] || hints.cabinet, marker }
    })
    return { labels, snapshotRevision: this.state().snapshot_revision }
  }

  reserveLabels(input, key) {
    return this.operation('label-reserve', key, input, () => {
      const numbers = this.labelNumbers(input)
      for (const number of numbers) {
        const existing = this.registry(number)
        if (existing && !(existing.type === 'box' && existing.status === 'reserved')) fail(409, 'number_conflict', `Номер №${number} уже занят. Измените диапазон.`, { number })
      }
      for (const number of numbers) this.db.prepare("INSERT OR IGNORE INTO number_registry VALUES (?, 'box', NULL, 'reserved')").run(number)
      this.bumpSnapshot()
      return this.labels({ numbers })
    })
  }

  initializeDemo() {
    if (this.state().geometry_version !== 0 || this.geometry().floors.length) return
    this.operation('demo-map', 'initial-fictional-map', {}, () => {
      let model = emptyModel()
      model.name = 'Вымышленный дом'
      model.floors.push({ id: 'new-demo-floor-1', name: '1-й этаж', order: 0, elevation: 0, ceilingHeight: 270 }, { id: 'new-demo-floor-2', name: '2-й этаж', order: 1, elevation: 300, ceilingHeight: 270 })
      model = addRoom(model, model.floors[0].id, [{ x: 0, z: 0 }, { x: 400, z: 0 }, { x: 400, z: 400 }, { x: 0, z: 400 }], 'Гостиная')
      model = addRoom(model, model.floors[0].id, [{ x: 400, z: 0 }, { x: 700, z: 0 }, { x: 700, z: 400 }, { x: 400, z: 400 }], 'Мастерская')
      model = addRoom(model, model.floors[1].id, [{ x: 0, z: 0 }, { x: 600, z: 0 }, { x: 600, z: 500 }, { x: 0, z: 500 }], 'Кладовая')
      const room = model.rooms[2]
      const cabinet = createFurniture('cabinet-double', room.id, 130, 100)
      const nightstand = createFurniture('nightstand', room.id, 300, 100)
      const rack = createFurniture('rack', room.id, 450, 100)
      model.furniture.push(cabinet.furniture, nightstand.furniture, rack.furniture)
      model.places.push(...cabinet.places, ...nightstand.places, ...rack.places)
      model.stairs.push({ id: 'new-demo-stairs', fromFloorId: model.floors[0].id, toFloorId: model.floors[1].id, fromX: 100, fromZ: 300, toX: 100, toZ: 350, width: 90, rotation: 0, presetId: 'straight' })
      const sharedWall = model.walls.find((wall) => {
        const start = model.vertices.find((vertex) => vertex.id === wall.startVertexId)
        const end = model.vertices.find((vertex) => vertex.id === wall.endVertexId)
        return start?.floorId === model.floors[0].id && start.x === 400 && end?.x === 400
      })
      model.openings.push({ id: 'new-demo-door', wallId: sharedWall.id, type: 'door', offset: 140, width: 90, height: 210, sill: 0, hinge: 'left', swing: 'inward' })
      const rightSection = cabinet.places.find((place) => place.type === 'section' && place.name === 'Правая секция')
      const shelf = cabinet.places.find((place) => place.parentId === rightSection.id && place.type === 'shelf')
      const tapeSlot = this.registry(24)
      const tape = this.insertItem({ title: 'Рулетка', category: 'Инструменты', owner: 'Учебная мастерская', size: '5 м', details: 'Вымышленный пример для поиска на карте.' }, null, 0, false, tapeSlot?.type === 'item' && tapeSlot.status === 'reserved' ? 24 : null)
      const initialNumbers = {}
      for (const [entity, number, type] of [[cabinet.furniture, 5, 'cabinet'], [rightSection, 6, 'section'], [shelf, 7, 'shelf']]) {
        const slot = this.registry(number)
        if (slot?.type === type && slot.status === 'reserved') initialNumbers[entity.id] = number
      }
      const saved = this.saveGeometry({ baseGeometryVersion: 0, model }, undefined, initialNumbers)
      this.db.prepare("UPDATE inventory_items SET parent_type = 'place', parent_id = ? WHERE id = ?").run(saved.idMap[shelf.id], tape.id)
      const box = this.getBox(2)
      if (box) this.db.prepare('UPDATE catalog_boxes SET place_id = ?, version = version + 1 WHERE id = ?').run(saved.idMap[shelf.id], box.id)
      if (!this.registry(60)) {
        this.reserveLabels({ numbers: [60] })
        const newBox = this.saveBox({ box_id: 60, items: [] }, { createOnly: true })
        const newBoxShelf = nightstand.places.find((place) => place.type === 'shelf')
        this.db.prepare('UPDATE catalog_boxes SET place_id = ?, version = version + 1 WHERE id = ?').run(saved.idMap[newBoxShelf.id], newBox.id)
      }
      this.bumpSnapshot()
      return { initialized: true }
    })
  }
}

import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyMap } from '../shared/room-map.js'
import { rebaseGeometry, withInventory } from '../src/map/map-model.js'
import { searchSnapshot } from '../src/inventory.js'

test('draft rebase carries independent edits forward and reports overlapping ones', () => {
  const floor = { id: 'floor', name: 'Этаж', ceilingHeight: 270 }
  const base = { ...emptyMap(), floors: [floor], geometryVersion: 1 }
  const local = { ...base, floors: [{ ...floor, name: 'Кладовая' }] }
  const latest = { ...base, floors: [{ ...floor, ceilingHeight: 300 }], geometryVersion: 2, items: [{ id: 'item' }] }
  const merged = rebaseGeometry(base, local, latest)
  assert.deepEqual(merged.conflicts, [])
  assert.deepEqual(merged.map.floors, [{ ...floor, name: 'Кладовая', ceilingHeight: 300 }])
  assert.equal(merged.map.geometryVersion, 2)
  assert.deepEqual(merged.map.items, latest.items)
  const conflict = rebaseGeometry(base, local, { ...latest, floors: [{ ...floor, name: 'Мастерская' }] })
  assert.deepEqual(conflict.conflicts, ['Кладовая'])
  assert.equal(withInventory(local, latest).geometryVersion, 1)
  assert.deepEqual(withInventory(local, latest).items, latest.items)
})

test('offline search resolves exact numbers including prefixes and shows reserved labels', () => {
  const tape = { number: 24, name: 'Рулетка', type: 'item', status: 'active', searchText: 'Рулетка', address: [{ name: 'Кладовая' }] }
  const reserved = { number: 25, name: 'Будущий ящик', type: 'box', status: 'reserved' }
  const map = { searchIndex: [tape, reserved] }
  for (const term of ['24', ' №24 ', ' # 24 ']) assert.deepEqual(searchSnapshot(map, term), [tape])
  assert.deepEqual(searchSnapshot(map, 'кладовая'), [tape])
  assert.deepEqual(searchSnapshot(map, '25'), [reserved])
  assert.deepEqual(searchSnapshot(map, 'будущий'), [])
})

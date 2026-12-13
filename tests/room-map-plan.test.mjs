import test from 'node:test'
import assert from 'node:assert/strict'
import { addRoom, createFurniture, emptyMap, roomPoints, validateMap } from '../shared/room-map.js'
import { newFloor, patchEntity } from '../src/map/map-model.js'
import { frontElevation, nextPlanName, rectanglePoints, startPlan } from '../src/map/plan-model.js'

test('a new apartment starts on a separate floor and leaves the existing catalog intact', () => {
  const original = startPlan(emptyMap(), { name: '1-й этаж', ceilingHeight: 270, room: { name: 'Кладовая', width: 400, depth: 320 } })
  const cabinet = createFurniture('cabinet-double', original.rooms[0].id)
  original.furniture.push({ ...cabinet.furniture, number: 5 })
  original.places.push(...cabinet.places)
  original.items = [{ number: 24, target: { type: 'place', id: original.places[1].id } }]
  const before = structuredClone(original)
  const next = startPlan(original, { name: nextPlanName(original.floors), ceilingHeight: 285 })
  assert.deepEqual(original, before)
  assert.deepEqual({ ...next, floors: next.floors.slice(0, -1) }, before)
  assert.equal(next.floors.at(-1).elevation, 270)
  assert.equal(next.floors.at(-1).ceilingHeight, 285)
  assert.equal(nextPlanName(next.floors), 'Моя квартира 2')
  assert.throws(() => startPlan(next, { name: ' моя КВАРТИРА ', ceilingHeight: 270 }), /уже есть/)
  assert.throws(() => startPlan(next, { name: '  ', ceilingHeight: 270 }), /название/)
  assert.deepEqual(validateMap(next), [])
})

test('typed dimensions and adjacent rooms use the same floor topology as freehand drawing', () => {
  const first = startPlan(emptyMap(), { name: 'Студия', ceilingHeight: 270, room: { name: 'Кухня', width: 486, depth: 342 } })
  assert.deepEqual(roomPoints(first, first.rooms[0]).map(({ x, z }) => [x, z]), [[0, 0], [486, 0], [486, 342], [0, 342]])
  const second = addRoom(first, first.floors[0].id, rectanglePoints({ x: 486, z: 0 }, { x: 700, z: 342 }))
  assert.equal(second.walls.length, 7)
  assert.deepEqual(validateMap(second), [])
  assert.equal(newFloor({ floors: [{ order: 0, name: '1-й этаж', ceilingHeight: 270 }, { order: 1, name: '2-й этаж', ceilingHeight: 270 }] }).name, '3-й этаж')
})

test('front elevation keeps left and right when rotated and follows resized shelves', () => {
  const { furniture, places } = createFurniture('cabinet-double', 'room')
  const model = { furniture: [{ ...furniture, rotation: 180, y: 30 }], places }
  const resized = patchEntity(model, 'furniture', furniture.id, { height: 160, width: 110 })
  const front = frontElevation(resized.places, resized.furniture[0])
  const [left, right] = front.filter((place) => place.type === 'section')
  const shelf = front.find((place) => place.parentId === right.id)
  assert.equal(left.x + left.width, right.x)
  assert.equal(shelf.x, right.x)
  assert.equal(shelf.y, right.y + resized.places.find((place) => place.id === shelf.id).y)
  assert.equal(front.length, 8)
  assert.ok(front.every((place) => place.y + place.height <= 160))
})

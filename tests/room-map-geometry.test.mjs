import test from 'node:test'
import assert from 'node:assert/strict'
import { addRoom, copyFurniture, createFurniture, emptyMap, furnitureFootprint, polygonsOverlap, PRESETS, roomPoints, snapFurnitureToWall, validateMap } from '../shared/room-map.js'

function modelWithRoom(points = [{ x: 0, z: 0 }, { x: 500, z: 0 }, { x: 500, z: 500 }, { x: 0, z: 500 }]) {
  const model = emptyMap()
  model.floors.push({ id: 'floor-1', name: 'Этаж', ceilingHeight: 270 })
  return addRoom(model, 'floor-1', points)
}

const blocking = (model) => validateMap(model).filter((error) => error.severity === 'error')

test('adjacent rooms reuse one wall and openings follow shared vertices', () => {
  let model = modelWithRoom()
  model = addRoom(model, 'floor-1', [{ x: 500, z: 0 }, { x: 900, z: 0 }, { x: 900, z: 500 }, { x: 500, z: 500 }], 'Соседняя')
  assert.equal(model.walls.length, 7)
  assert.equal(model.vertices.length, 6)
  const shared = model.rooms[0].wallIds.find((edge) => model.rooms[1].wallIds.some((other) => other.wallId === edge.wallId))
  model.openings.push({ id: 'door', wallId: shared.wallId, type: 'door', offset: 100, width: 90, height: 200, sill: 0 })
  assert.deepEqual(blocking(model), [])
  const wall = model.walls.find((w) => w.id === shared.wallId)
  for (const vertex of model.vertices.filter((v) => [wall.startVertexId, wall.endVertexId].includes(v.id))) vertex.x += 20
  assert.deepEqual(blocking(model), [])
  assert.equal(model.openings[0].offset, 100)
})

test('L shaped rooms validate and crossing or overlapping rooms are rejected', () => {
  const l = modelWithRoom([{ x: 0, z: 0 }, { x: 500, z: 0 }, { x: 500, z: 200 }, { x: 200, z: 200 }, { x: 200, z: 500 }, { x: 0, z: 500 }])
  assert.deepEqual(blocking(l), [])
  const crossing = modelWithRoom([{ x: 0, z: 0 }, { x: 500, z: 500 }, { x: 500, z: 0 }, { x: 0, z: 500 }])
  assert.ok(blocking(crossing).some((error) => /пересекаются/.test(error.message)))
  const overlap = addRoom(l, 'floor-1', [{ x: 100, z: 0 }, { x: 600, z: 0 }, { x: 600, z: 200 }, { x: 100, z: 200 }])
  assert.ok(blocking(overlap).some((error) => /перекрываются/.test(error.message)))
  assert.equal(polygonsOverlap(roomPoints(l, l.rooms[0]), roomPoints(l, l.rooms[0])), true)
})

test('partially shared segments split topology and retain openings on their correct wall', () => {
  let model = modelWithRoom()
  const wall = model.walls[1]
  model.openings.push({ id: 'window', wallId: wall.id, type: 'window', offset: 320, width: 100, height: 100, sill: 100 })
  model = addRoom(model, 'floor-1', [{ x: 500, z: 0 }, { x: 800, z: 0 }, { x: 800, z: 250 }, { x: 500, z: 250 }])
  assert.deepEqual(blocking(model), [])
  const opening = model.openings[0]
  assert.notEqual(opening.wallId, wall.id)
  assert.equal(opening.offset, 70)
  assert.equal(model.rooms[0].wallIds.length, 5)
  assert.ok(model.rooms[1].wallIds.some((e) => e.wallId === wall.id))
  assert.throws(() => addRoom(model, 'floor-1', [{ x: 500, z: 350 }, { x: 800, z: 350 }, { x: 800, z: 500 }, { x: 500, z: 500 }]), /проём/)
})

test('every furniture preset has valid geometry and copying preserves places with fresh identity', () => {
  for (const preset of PRESETS) {
    const model = modelWithRoom()
    const { furniture, places } = createFurniture(preset.id, model.rooms[0].id, 200, 200)
    furniture.number = 5
    model.furniture.push(furniture)
    model.places.push(...places.map((place, i) => ({ ...place, number: i + 6 })))
    assert.deepEqual(blocking(model), [], preset.id)
    const copy = copyFurniture(model, furniture.id)
    assert.equal(copy.furniture.length, 2)
    assert.equal(copy.places.length, places.length * 2)
    assert.equal(copy.furniture[1].number, undefined)
    assert.ok(copy.places.slice(places.length).every((p) => p.number === undefined))
    assert.deepEqual(blocking(copy), [])
  }
})

test('opening bounds, crossing openings, ceiling and nested place cycles block saving', () => {
  const model = modelWithRoom()
  const wallId = model.walls[0].id
  model.openings.push({ id: 'a', type: 'window', wallId, offset: 450, width: 100, height: 100, sill: 100 })
  assert.ok(blocking(model).some((e) => e.objectId === 'a'))
  model.openings[0].offset = 100
  model.openings.push({ id: 'b', type: 'door', wallId, offset: 120, width: 90, height: 200, sill: 0 })
  assert.ok(blocking(model).some((e) => /Проёмы пересекаются/.test(e.message)))
  model.openings = []
  const instance = createFurniture('cabinet-double', model.rooms[0].id, 200, 200)
  model.furniture.push(instance.furniture)
  model.places.push(...instance.places)
  model.furniture[0].height = 100
  assert.ok(blocking(model).some((e) => e.objectId === instance.places[0].id))
  model.places[0].parentId = model.places[1].id
  assert.ok(blocking(model).some((e) => /вложить в себя/.test(e.message)))
})

test('rotated footprint follows 3D orientation and furniture cannot bridge concave room boundaries', () => {
  const footprint = furnitureFootprint({ x: 0, z: 0, width: 100, depth: 40, rotation: 90 })
  assert.ok(Math.abs(footprint[0].x + 20) < .001)
  assert.ok(Math.abs(footprint[0].z - 50) < .001)
  const model = modelWithRoom([{ x: 0, z: 0 }, { x: 500, z: 0 }, { x: 500, z: 100 }, { x: 100, z: 100 }, { x: 100, z: 400 }, { x: 500, z: 400 }, { x: 500, z: 500 }, { x: 0, z: 500 }])
  const instance = createFurniture('cabinet-single', model.rooms[0].id, 250, 250)
  instance.furniture.width = 400
  instance.furniture.depth = 450
  model.furniture.push(instance.furniture)
  assert.ok(blocking(model).some((e) => e.field === 'position'))
})

test('wall snapping keeps a cabinet inside the room with its facade facing inward', () => {
  const model = modelWithRoom()
  const { furniture, places } = createFurniture('cabinet-double', model.rooms[0].id, 250, 250)
  model.places.push(...places)
  for (const wall of model.walls) {
    const snapped = snapFurnitureToWall(model, furniture, wall.id)
    model.furniture = [snapped]
    assert.deepEqual(blocking(model), [])
    assert.equal(snapped.id, furniture.id)
  }
  const tooWide = { ...furniture, width: 600 }
  assert.throws(() => snapFurnitureToWall(model, tooWide, model.walls[0].id), /короче/)
})

test('opening enums and terminal storage parents are validated without losing legacy defaults', () => {
  const model = modelWithRoom()
  model.openings.push({ id: 'door', type: 'door', wallId: model.walls[0].id, offset: 100, width: 90, height: 200, sill: 0 })
  assert.deepEqual(blocking(model), [])
  model.openings[0].hinge = 'middle'
  model.openings[0].swing = 'up'
  model.openings[0].sill = 10
  assert.deepEqual(new Set(blocking(model).map((error) => error.field)), new Set(['hinge', 'swing', 'sill']))
  model.openings = []
  const { furniture, places } = createFurniture('cabinet-single', model.rooms[0].id, 200, 200)
  model.furniture.push(furniture)
  model.places.push(...places)
  model.places.push({ id: 'nested', type: 'shelf', parentId: places[1].id, x: 0, y: 0, z: 0, width: 1, height: 1, depth: 1 })
  assert.ok(blocking(model).some((error) => error.objectId === 'nested' && error.field === 'parentId'))
})

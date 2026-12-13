import test from 'node:test'
import assert from 'node:assert/strict'
import { Euler, Vector3 } from 'three'
import { sceneIndex, scenePlacement, floorBounds, focusOccluders, focusView, furnitureParts, labelPoint, labelRotations, wallPieces } from '../src/map/scene-model.js'
import { patchEntity } from '../src/map/map-model.js'

const model = {
  floors: [{ id: 'floor' }], rooms: [{ id: 'room', floorId: 'floor' }],
  furniture: [{ id: 'cabinet', roomId: 'room', x: 300, y: 10, z: 200, rotation: 180, width: 100, height: 200, depth: 60 }],
  places: [
    { id: 'right', parentId: 'cabinet', type: 'section', x: 50, y: 5, z: 0, width: 50, height: 190, depth: 60 },
    { id: 'shelf', parentId: 'right', type: 'shelf', x: 0, y: 80, z: 0, width: 50, height: 3, depth: 60 },
  ], boxes: [{ id: 'box', targetId: 'shelf' }], items: [{ id: 'item', boxId: 'box' }],
}

test('right section and its contents rotate with the cabinet and keep the same floor', () => {
  const shelf = scenePlacement(model, 'shelf')
  assert.equal(shelf.x, 275)
  assert.equal(shelf.z, 200)
  assert.equal(shelf.y, 95)
  assert.equal(shelf.floorId, 'floor')
  assert.equal(shelf.furnitureId, 'cabinet')
  assert.equal(scenePlacement(model, 'item').y, 98)
  const moved = structuredClone(model)
  moved.rooms[0].floorId = 'upstairs'
  moved.furniture[0].x += 100
  assert.equal(scenePlacement(moved, 'item').x, 375)
  assert.equal(scenePlacement(moved, 'item').floorId, 'upstairs')
})

test('scene handles unassigned items and cyclic malformed parents without recursion', () => {
  assert.equal(scenePlacement({ items: [{ id: 'none' }] }, 'none'), null)
  assert.equal(scenePlacement({ places: [{ id: 'one', parentId: 'two' }, { id: 'two', parentId: 'one' }] }, 'one'), null)
})

test('portable box anchor resolves to the actual catalog box and its contents', () => {
  const anchored = structuredClone(model)
  anchored.furniture.push({ id: 'anchor', boxId: 'portable', roomId: 'room', x: 200, y: 0, z: 300, rotation: 90, width: 40, height: 30, depth: 30 })
  anchored.boxes.push({ id: 'portable', number: 44, targetId: null })
  anchored.items.push({ id: 'portable-item', boxId: 'portable' })
  const placement = scenePlacement(anchored, 'portable-item')
  assert.equal(placement.furnitureId, 'anchor')
  assert.equal(placement.floorId, 'floor')
  assert.equal(placement.x, 200)
  assert.equal(placement.rotation, 90)
})

test('real API snapshot placeId and target links place catalog contents', () => {
  const snapshot = structuredClone(model)
  snapshot.boxes = [{ id: 'api-box', number: 2, placeId: 'shelf' }]
  snapshot.items = [{ id: 'direct-item', target: { type: 'place', id: 'shelf' } }, { id: 'boxed-item', target: { type: 'box', id: 'api-box' } }]
  assert.equal(scenePlacement(snapshot, 'api-box').y, 98)
  assert.equal(scenePlacement(snapshot, 'direct-item').y, 95)
  assert.equal(scenePlacement(snapshot, 'boxed-item').y, 98)
  assert.equal(scenePlacement(snapshot, 'boxed-item').furnitureId, 'cabinet')
})

test('wall pieces preserve the complete window and door aperture', () => {
  const pieces = wallPieces(500, 270, [
    { type: 'window', offset: 100, width: 100, sill: 80, height: 120 },
    { type: 'door', offset: 300, width: 90, sill: 0, height: 210 },
  ])
  const solidArea = pieces.reduce((area, piece) => area + piece.width * piece.height, 0)
  assert.equal(solidArea, 500 * 270 - 100 * 120 - 90 * 210)
  assert.ok(pieces.every((piece) => piece.width > 0 && piece.height > 0))
})

test('overview bounds only include the active floor', () => {
  const bounds = floorBounds({ vertices: [{ floorId: 'a', x: 0, z: 0 }, { floorId: 'a', x: 600, z: 400 }, { floorId: 'b', x: 8000, z: 9000 }] }, 'a')
  assert.deepEqual(bounds, { x: 300, z: 200, width: 600, depth: 400 })
})

test('focus clears tall foreground furniture while preserving the target and low furniture', () => {
  const scene = structuredClone(model)
  const target = scene.furniture[0]
  scene.rooms.push({ id: 'upstairs', floorId: 'other-floor' })
  scene.furniture.push(
    { ...target, id: 'foreground', z: 80, rotation: 30, height: 240 },
    { ...target, id: 'low', z: 80, height: 75 },
    { ...target, id: 'behind', z: 350 },
    { ...target, id: 'other-floor', roomId: 'upstairs', z: 80 },
  )
  assert.deepEqual([...focusOccluders(scene, 'floor', target)], ['foreground'])
})

test('label attachment follows object rotation and selected visible face', () => {
  const placement = { x: 200, y: 10, z: 300, rotation: 90, width: 100, height: 200, depth: 60 }
  const marker = labelPoint(placement, { x: 5, y: 120, z: 30, face: 'front' })
  assert.equal(marker.x, 230)
  assert.equal(marker.y, 130)
  assert.equal(marker.z, 295)
  assert.equal(labelPoint(placement, { face: 'right' }).z, 249)
  assert.equal(labelPoint(placement, { face: 'top' }).y, 211)
})

test('instanced furniture retains individual storage selection after opening and rotation', () => {
  const furniture = { ...model.furniture[0], presetId: 'cabinet-double' }
  const children = model.places.map((place) => ({ place, placement: scenePlacement(model, place.id) }))
  const closed = furnitureParts(furniture, children, false)
  assert.ok(closed.every((part) => part.id === furniture.id))
  const open = furnitureParts(furniture, children, true)
  assert.ok(open.some((part) => part.id === 'right'))
  const shelf = open.find((part) => part.id === 'shelf')
  assert.ok(shelf)
  assert.equal(shelf.furnitureId, 'cabinet')
  assert.equal(shelf.position[0], 25)
  assert.equal(shelf.position[1], 86.5)
  assert.deepEqual(shelf.size, [50, 3, 60])
})

test('single-door handle changes side with the hinge setting', () => {
  const furniture = { ...model.furniture[0], presetId: 'cabinet-single' }
  const left = furnitureParts({ ...furniture, hinge: 'left' }, [], false).find((part) => part.tone === 'handle')
  const right = furnitureParts({ ...furniture, hinge: 'right' }, [], false).find((part) => part.tone === 'handle')
  assert.equal(left.position[0], -right.position[0])
  assert.ok(left.position[0] > 0)
})

test('QR attachment stays on the resized object and preserves the side coordinate', () => {
  const placement = { x: 0, y: 10, z: 0, rotation: 0, width: 40, height: 50, depth: 20 }
  assert.deepEqual(labelPoint(placement, { x: 90, y: 180, z: 30 }), { x: 20, y: 60, z: 10 })
  assert.deepEqual(labelPoint(placement, { face: 'right', y: 20, z: -5 }), { x: 21, y: 30, z: -5 })
  assert.deepEqual(labelPoint(placement, { face: 'bottom' }), { x: 0, y: 9, z: 0 })
})

test('portrait focus fits wide furniture using the horizontal field of view', () => {
  const focus = { x: 0, y: 0, z: 0, width: 200, height: 80, depth: 60, rotation: 0 }
  const portrait = focusView(focus, 0.5)
  const landscape = focusView(focus, 2)
  assert.ok(portrait.position.z > landscape.position.z)
  const nearestFaceDistance = portrait.position.z - focus.depth / 2
  assert.ok(nearestFaceDistance * Math.tan(Math.PI / 8) * 0.5 > focus.width / 2)
})

test('height updates keep rendered nested shelves inside the cabinet with positive boards', () => {
  const resized = patchEntity(model, 'furniture', 'cabinet', { height: 80 })
  const furniture = resized.furniture[0]
  const children = resized.places.map((place) => ({ place, placement: scenePlacement(resized, place.id) }))
  const parts = furnitureParts(furniture, children, true)
  assert.ok(parts.every((part) => part.size.every((dimension) => dimension > 0)))
  for (const { placement } of children) {
    assert.ok(placement.y >= furniture.y)
    assert.ok(placement.y + placement.height <= furniture.y + furniture.height)
  }
  assert.deepEqual(resized.places.map((place) => place.id), model.places.map((place) => place.id))
})

test('open drawer QR, selection and stored contents follow the rendered drawer at every rotation', () => {
  for (const rotation of [0, 90, 180, 270]) {
    const scene = {
      rooms: [{ id: 'room', floorId: 'floor' }],
      furniture: [{ id: 'dresser', roomId: 'room', presetId: 'dresser', x: 100, y: 0, z: 100, width: 90, height: 85, depth: 50, rotation }],
      places: [{ id: 'drawer', parentId: 'dresser', type: 'drawer', x: 2, y: 2, z: 2, width: 86, height: 25, depth: 46 }],
      boxes: [{ id: 'box', placeId: 'drawer' }],
    }
    const index = sceneIndex(scene)
    const opened = new Set(['dresser'])
    const closed = scenePlacement(scene, 'drawer', index)
    const shown = scenePlacement(scene, 'drawer', index, opened)
    const rendered = furnitureParts(scene.furniture[0], [{ place: scene.places[0], placement: closed }], true).find((part) => part.id === 'drawer')
    const sticker = labelPoint(shown, { face: 'front' })
    const angle = rotation * Math.PI / 180
    assert.ok(Math.abs(sticker.x - (100 + (rendered.position[2] + rendered.size[2] / 2) * Math.sin(angle))) < 0.00001)
    assert.ok(Math.abs(sticker.z - (100 + (rendered.position[2] + rendered.size[2] / 2) * Math.cos(angle))) < 0.00001)
    const boxBefore = scenePlacement(scene, 'box', index)
    const boxAfter = scenePlacement(scene, 'box', index, opened)
    assert.ok(Math.abs((boxAfter.x - boxBefore.x) - (shown.x - closed.x)) < 0.00001)
    assert.ok(Math.abs((boxAfter.z - boxBefore.z) - (shown.z - closed.z)) < 0.00001)
  }
})

test('portrait occlusion uses the same camera corridor as portrait focus', () => {
  const target = { id: 'target', roomId: 'room', x: 0, y: 0, z: 0, rotation: 0, width: 200, height: 80, depth: 60 }
  const blocker = { id: 'blocker', roomId: 'room', x: 81, y: 0, z: 450, rotation: 0, width: 60, height: 220, depth: 50 }
  const scene = { rooms: [{ id: 'room', floorId: 'floor' }], furniture: [target, blocker] }
  assert.deepEqual([...focusOccluders(scene, 'floor', target, 1)], [])
  assert.deepEqual([...focusOccluders(scene, 'floor', target, 0.5)], ['blocker'])
})

test('top and bottom QR keep the rotated narrow surface orientation', () => {
  const shelf = { rotation: 90, width: 100, depth: 5 }
  for (const face of ['top', 'bottom']) {
    const rotations = labelRotations(shelf, face)
    const corner = new Vector3(8, 2, 0).applyEuler(new Euler(...rotations.face)).applyEuler(new Euler(...rotations.object))
    assert.ok(Math.abs(corner.x) <= shelf.depth / 2)
    assert.ok(Math.abs(corner.z) <= shelf.width / 2)
    assert.ok(Math.abs(corner.y) < 0.00001)
  }
})

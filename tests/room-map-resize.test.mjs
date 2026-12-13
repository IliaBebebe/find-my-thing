import test from 'node:test'
import assert from 'node:assert/strict'
import { addRoom, createFurniture, emptyMap, PRESETS, validateMap } from '../shared/room-map.js'
import { createPlace, geometry, patchEntity } from '../src/map/map-model.js'

function fixture(presetId = 'cabinet-double') {
  const initial = { ...emptyMap(), floors: [{ id: 'floor', ceilingHeight: 600 }] }
  const model = addRoom(initial, 'floor', [{ x: 0, z: 0 }, { x: 800, z: 0 }, { x: 800, z: 800 }, { x: 0, z: 800 }])
  const { furniture, places } = createFurniture(presetId, model.rooms[0].id, 400, 400)
  return { ...model, furniture: [{ ...furniture, number: 5 }], places: places.map((place, i) => ({ ...place, number: i + 6 })) }
}

const blocking = (model) => validateMap(model).filter((issue) => issue.severity === 'error')

test('resizing any furniture preset keeps its nested places valid in integer centimetres', () => {
  for (const preset of PRESETS) for (const dimensions of [
    { width: 83, height: 101, depth: 37 }, { width: 180, height: 300, depth: 85 }, { width: 1, height: 1, depth: 1 },
  ]) {
    const model = fixture(preset.id)
    const original = structuredClone(model)
    const resized = patchEntity(model, 'furniture', model.furniture[0].id, dimensions)
    assert.deepEqual(blocking(resized), [], `${preset.id}: ${JSON.stringify(dimensions)}`)
    assert.deepEqual(model, original, 'the draft and undo history must not be mutated')
    assert.deepEqual(resized.places.map(({ id, number, parentId, name }) => ({ id, number, parentId, name })), model.places.map(({ id, number, parentId, name }) => ({ id, number, parentId, name })))
    for (const shelf of resized.places.filter((place) => place.type === 'shelf')) {
      assert.equal(shelf.height, dimensions.height === 1 ? 1 : 2)
    }
    assert.deepEqual(blocking(JSON.parse(JSON.stringify(geometry(resized)))), [], 'the serialized save payload remains valid')
  }
})

test('resizing a section adjusts only its descendants while a height change keeps horizontal geometry', () => {
  const model = fixture()
  const section = model.places.find((place) => place.type === 'section')
  const resized = patchEntity(model, 'places', section.id, { height: 80, width: 40, depth: 30 })
  assert.deepEqual(blocking(resized), [])
  for (const place of model.places) {
    const result = resized.places.find((value) => value.id === place.id)
    if (place.id !== section.id && place.parentId !== section.id) assert.equal(result, place)
    if (place.parentId === section.id) {
      assert.equal(result.width, 40)
      assert.equal(result.depth, 30)
      assert.equal(result.height, 2)
      assert.ok(result.y < place.y)
    }
  }
  const heightOnly = patchEntity(model, 'furniture', model.furniture[0].id, { height: 100 })
  for (const place of heightOnly.places) {
    const original = model.places.find((value) => value.id === place.id)
    for (const field of ['x', 'width', 'z', 'depth']) assert.equal(place[field], original[field])
  }
})

test('moving and renaming preserve nested geometry and inventory targets', () => {
  const model = fixture()
  model.items = [{ id: 'item', target: { type: 'place', id: model.places[1].id } }]
  const resized = patchEntity(model, 'furniture', model.furniture[0].id, { height: 120 })
  assert.equal(resized.items, model.items)
  const moved = patchEntity(resized, 'furniture', model.furniture[0].id, { x: 450, y: 10, name: 'Шкаф' })
  assert.equal(moved.places, resized.places)
  assert.deepEqual(blocking(moved), [])
})

test('new sections, shelves and drawers fit even inside a one-centimetre parent', () => {
  for (const size of [1, 2, 3, 4, 10, 100]) for (const type of ['section', 'shelf', 'drawer']) {
    let model = fixture()
    model = patchEntity(model, 'furniture', model.furniture[0].id, { width: size, height: size, depth: size })
    const place = createPlace(model, model.furniture[0], type, 'Новое место')
    model.places = [...model.places, place]
    assert.deepEqual(blocking(model), [], `${type} in ${size} cm`)
  }
})

test('resizing keeps label markers on the same relative point of the chosen face', () => {
  const model = fixture()
  model.furniture[0].labelMarker = { x: 35, y: 105, z: 30, face: 'front' }
  const section = model.places.find((place) => place.type === 'section')
  section.labelMarker = { x: section.width / 2, y: section.height / 4, z: section.depth / 3, face: 'right' }
  const original = structuredClone(model)
  const resized = patchEntity(model, 'furniture', model.furniture[0].id, { width: 70, height: 105, depth: 30 })
  assert.deepEqual(resized.furniture[0].labelMarker, { x: 17.5, y: 52.5, z: 15, face: 'front' })
  const resizedSection = resized.places.find((place) => place.id === section.id)
  assert.equal(resizedSection.labelMarker.x, resizedSection.width / 2)
  assert.equal(resizedSection.labelMarker.y, resizedSection.height / 4)
  assert.equal(resizedSection.labelMarker.z, resizedSection.depth / 3)
  assert.equal(resizedSection.labelMarker.face, 'right')
  assert.deepEqual(model, original)
})

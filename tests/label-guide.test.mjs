import test from 'node:test'
import assert from 'node:assert/strict'
import { labelFaceHint, labelPlacementText } from '../src/map/label-guide.js'
import { defaultLabelMarker, labelStickerHint } from '../shared/label-marker.js'

test('label placement respects the chosen face returned by the registry', () => {
  assert.equal(labelPlacementText({ status: 'active', type: 'shelf', stickerHint: 'Правая грань объекта — место отмечено на модели' }), 'Правая грань объекта — место отмечено на модели')
  assert.match(labelPlacementText({ status: 'active', type: 'shelf' }), /именно этой полки/)
  assert.match(labelPlacementText({ status: 'active', type: 'item' }), /самого предмета/)
  assert.equal(labelFaceHint('right'), 'Правая грань объекта — место отмечено на модели')
})

test('markers use full local coordinates for every face and reset old offsets', () => {
  const shelf = { type: 'shelf', width: 80, height: 4, depth: 40 }
  assert.deepEqual(defaultLabelMarker(shelf), { x: 0, y: 2, z: 20, face: 'front' })
  assert.deepEqual(defaultLabelMarker(shelf, 'right'), { x: 40, y: 2, z: 0, face: 'right' })
  assert.deepEqual(defaultLabelMarker(shelf, 'left'), { x: -40, y: 2, z: 0, face: 'left' })
  assert.equal(defaultLabelMarker(shelf, 'back').z, -20)
  assert.deepEqual(defaultLabelMarker(shelf, 'top'), { x: 0, y: 4, z: 0, face: 'top' })
  assert.deepEqual(defaultLabelMarker(shelf, 'bottom'), { x: 0, y: 0, z: 0, face: 'bottom' })
  assert.match(labelStickerHint('shelf'), /именно этой полки/)
  assert.equal(labelStickerHint('shelf', { face: 'right' }), labelFaceHint('right'))
})

test('unregistered and archived numbers give next steps instead of an active placement', () => {
  assert.match(labelPlacementText({ status: 'free' }), /Сначала зарезервируйте/)
  assert.match(labelPlacementText({ status: 'reserved', stickerHint: 'Передняя сторона коробки' }), /При регистрации ящика укажите этот же номер/)
  assert.match(labelPlacementText({ status: 'archived' }), /нельзя использовать для другого объекта/)
})

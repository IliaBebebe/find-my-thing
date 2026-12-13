// Geometry uses centimetres. Furniture faces local +Z, with positive rotation about Y.
export const CM = 0.01

export function rotatePoint(x, z, degrees = 0) {
  const angle = degrees * Math.PI / 180
  return { x: x * Math.cos(angle) + z * Math.sin(angle), z: -x * Math.sin(angle) + z * Math.cos(angle) }
}

export function sceneIndex(model) {
  const records = new Map()
  for (const kind of ['floors', 'rooms', 'furniture', 'places', 'boxes', 'items']) {
    for (const record of model[kind] || []) records.set(record.id, { ...record, kind })
  }
  return records
}

export function scenePlacement(model, id, index = sceneIndex(model), opened = new Set(), visited = new Set()) {
  const object = index.get(id)
  if (!object || visited.has(id)) return null
  visited.add(id)
  if (object.kind === 'furniture') {
    const room = index.get(object.roomId)
    return { ...object, floorId: room?.floorId, furnitureId: id, rotation: object.rotation || 0, x: object.x || 0, y: object.y || 0, z: object.z || 0 }
  }
  if (object.kind === 'boxes') {
    const anchor = (model.furniture || []).find((furniture) => furniture.boxId === id)
    if (anchor) {
      const placement = scenePlacement(model, anchor.id, index, opened, visited)
      return placement ? { ...placement, ...object, x: placement.x, y: placement.y, z: placement.z, floorId: placement.floorId, furnitureId: anchor.id } : null
    }
  }
  const parentId = object.parentId || object.placeId || object.targetId || object.boxId || object.target?.id || object.placement?.targetId
  const parent = scenePlacement(model, parentId, index, opened, visited)
  if (!parent) return null
  if (object.kind === 'items') return { ...parent, objectId: id }
  const isBox = object.kind === 'boxes'
  const width = isBox ? Math.min(36, parent.width * 0.8) : object.width
  const height = isBox ? (parent.type === 'shelf' ? 25 : Math.min(25, parent.height || 25)) : object.height
  const depth = isBox ? Math.min(28, parent.depth * 0.8) : object.depth
  const localX = isBox ? 0 : -parent.width / 2 + (object.x || 0) + width / 2
  const localZ = (isBox ? 0 : -parent.depth / 2 + (object.z || 0) + depth / 2) + (object.type === 'drawer' && opened.has(parent.furnitureId) ? depth * 0.3 : 0)
  const offset = rotatePoint(localX, localZ, parent.rotation)
  return {
    ...object, x: parent.x + offset.x, y: parent.y + (isBox ? (parent.type === 'shelf' ? parent.height : 0) : object.y || 0),
    z: parent.z + offset.z, width, height, depth, rotation: parent.rotation,
    floorId: parent.floorId, furnitureId: parent.furnitureId,
  }
}

export function floorBounds(model, floorId) {
  const vertices = (model.vertices || []).filter((vertex) => vertex.floorId === floorId)
  if (!vertices.length) return { x: 0, z: 0, width: 600, depth: 600 }
  const xs = vertices.map((vertex) => vertex.x)
  const zs = vertices.map((vertex) => vertex.z)
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2, z: (Math.min(...zs) + Math.max(...zs)) / 2,
    width: Math.max(100, Math.max(...xs) - Math.min(...xs)), depth: Math.max(100, Math.max(...zs) - Math.min(...zs)),
  }
}

export function labelPoint(placement, marker) {
  const face = marker?.face || 'front'
  const height = placement.type === 'shelf' ? placement.height / 2 : placement.height * 0.65
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value))
  let x = clamp(marker?.x ?? (placement.type === 'section' ? -placement.width / 2 + 1 : 0), -placement.width / 2, placement.width / 2)
  let y = clamp(marker?.y ?? height, 0, placement.height)
  let z = clamp(marker?.z ?? placement.depth / 2, -placement.depth / 2, placement.depth / 2)
  if (face === 'left' || face === 'right') {
    x = (face === 'left' ? -1 : 1) * (placement.width / 2 + 1)
    z = clamp(marker?.z ?? 0, -placement.depth / 2, placement.depth / 2)
  }
  if (face === 'back') z = -placement.depth / 2 - 1
  if (face === 'top') { y = placement.height + 1; z = clamp(marker?.z ?? 0, -placement.depth / 2, placement.depth / 2) }
  if (face === 'bottom') { y = -1; z = clamp(marker?.z ?? 0, -placement.depth / 2, placement.depth / 2) }
  const offset = rotatePoint(x, z, placement.rotation)
  return { x: placement.x + offset.x, y: placement.y + y, z: placement.z + offset.z }
}

export function labelRotations(placement, face = 'front') {
  return {
    object: [0, (placement.rotation || 0) * Math.PI / 180, 0],
    face: face === 'top' || face === 'bottom' ? [(face === 'top' ? -1 : 1) * Math.PI / 2, 0, 0]
      : [0, ({ left: -Math.PI / 2, right: Math.PI / 2, back: Math.PI }[face] || 0), 0],
  }
}

export function furnitureParts(furniture, children, open) {
  const { width: w, height: h, depth: d } = furniture
  const board = Math.min(2.2, w / 12, h / 12)
  const preset = furniture.presetId || ''
  const isShelf = preset === 'wall-shelf'
  const isBox = preset === 'portable-box'
  const hasDoors = !isShelf && !isBox && !['rack', 'dresser'].includes(preset)
  const parts = []
  const add = (position, size, id = furniture.id, tone = 'body') => parts.push({ position, size, id, furnitureId: furniture.id, tone })
  if (isShelf) add([0, h / 2, 0], [w, h, d])
  else {
    add([0, board / 2, 0], [w, board, d])
    add([0, h - board / 2, 0], [w, board, d])
    add([-w / 2 + board / 2, h / 2, 0], [board, h, d])
    add([w / 2 - board / 2, h / 2, 0], [board, h, d])
    add([0, h / 2, -d / 2 + board / 2], [w, h, board])
    if (hasDoors && !open) {
      add([0, h / 2, d / 2], [w - board, h - board * 2, board])
      if (preset === 'cabinet-double') {
        add([0, h / 2, d / 2 + board / 2], [1.2, h - board * 2, 1], furniture.id, 'handle')
        for (const side of [-1, 1]) add([side * w * 0.06, h / 2, d / 2 + board], [2.5, Math.min(16, h / 4), 3.5], furniture.id, 'handle')
      } else add([(furniture.hinge === 'right' ? -1 : 1) * w * 0.3, h / 2, d / 2 + board], [2.5, Math.min(16, h / 4), 3.5], furniture.id, 'handle')
    }
    if (isBox) add([0, h / 2, d / 2], [w, h, board])
  }
  if (open || !hasDoors) for (const { place, placement } of children) {
    const relative = rotatePoint(placement.x - furniture.x, placement.z - furniture.z, -(furniture.rotation || 0))
    const x = relative.x
    const y = placement.y - (furniture.y || 0)
    const z = relative.z
    if (place.type === 'section') add([x - place.width / 2, y + place.height / 2, z], [board, place.height, place.depth], place.id)
    else if (place.type === 'drawer') {
      const shift = open ? place.depth * 0.3 : 0
      add([x, y + place.height / 2, z + shift], [place.width, place.height, place.depth], place.id)
      add([x, y + place.height / 2, z + place.depth / 2 + shift + 2.5], [Math.min(14, place.width / 3), 2.5, 3.5], place.id, 'handle')
    } else add([x, y + place.height / 2, z], [place.width, place.height, place.depth], place.id)
  }
  add([0, 2.5, d / 2 + 8], [Math.min(20, w / 3), 2.5, 7], furniture.id, 'front')
  return parts
}

export function focusView(focus, aspect = 1, fov = 45) {
  // Fit both axes: portrait screens need more distance to show a wide cabinet.
  const tangent = Math.tan(fov * Math.PI / 360)
  const distance = Math.max(110, (focus.height + 24) / (2 * tangent), (focus.width + 24) / (2 * tangent * Math.max(0.1, aspect))) * 1.25 + focus.depth / 2
  const offset = rotatePoint(distance * 0.18, distance, focus.rotation)
  const target = { x: focus.x, y: focus.y + focus.height / 2, z: focus.z }
  return { target, position: { x: target.x + offset.x, y: target.y + distance * 0.32, z: target.z + offset.z } }
}

export function focusOccluders(model, floorId, focus, aspect = 1, fov = 45) {
  if (!focus) return new Set()
  const { position, target } = focusView(focus, aspect, fov)
  const rooms = new Set((model.rooms || []).filter((room) => room.floorId === floorId).map((room) => room.id))
  const result = new Set()
  for (const furniture of model.furniture || []) {
    if (!rooms.has(furniture.roomId) || furniture.id === focus.furnitureId || furniture.id === focus.id) continue
    const start = rotatePoint(position.x - furniture.x, position.z - furniture.z, -(furniture.rotation || 0))
    const end = rotatePoint(target.x - furniture.x, target.z - furniture.z, -(furniture.rotation || 0))
    // Include the visible width around the target's centre in the camera corridor.
    const margin = Math.min(focus.width / 3, 50)
    const axes = [
      [start.x, end.x, -furniture.width / 2 - margin, furniture.width / 2 + margin],
      [start.z, end.z, -furniture.depth / 2 - margin, furniture.depth / 2 + margin],
      [position.y, target.y, furniture.y || 0, (furniture.y || 0) + furniture.height],
    ]
    let near = 0
    let far = 1
    let intersects = true
    for (const [from, to, min, max] of axes) {
      const direction = to - from
      if (Math.abs(direction) < 0.00001) {
        if (from < min || from > max) { intersects = false; break }
      } else {
        const first = (min - from) / direction
        const second = (max - from) / direction
        near = Math.max(near, Math.min(first, second))
        far = Math.min(far, Math.max(first, second))
        if (near > far) { intersects = false; break }
      }
    }
    if (intersects && far > 0.001 && near < 0.999) result.add(furniture.id)
  }
  return result
}

export function wallPieces(length, height, openings) {
  const sorted = [...openings].sort((a, b) => a.offset - b.offset)
  const pieces = []
  let cursor = 0
  for (const opening of sorted) {
    const offset = Math.max(cursor, Math.min(length, opening.offset))
    const width = Math.max(0, Math.min(opening.width, length - offset))
    const sill = Math.max(0, opening.sill || 0)
    const top = Math.min(height, sill + opening.height)
    if (offset > cursor) pieces.push({ x: (cursor + offset) / 2, y: height / 2, width: offset - cursor, height })
    if (sill > 0) pieces.push({ x: offset + width / 2, y: sill / 2, width, height: sill })
    if (top < height) pieces.push({ x: offset + width / 2, y: (top + height) / 2, width, height: height - top })
    cursor = offset + width
  }
  if (cursor < length) pieces.push({ x: (cursor + length) / 2, y: height / 2, width: length - cursor, height })
  return pieces
}

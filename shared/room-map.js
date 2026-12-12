export const MATERIALS = [
  { id: 'white', name: 'Белый', color: '#edf0f3' },
  { id: 'light-wood', name: 'Светлое дерево', color: '#d8b98d' },
  { id: 'dark-wood', name: 'Тёмное дерево', color: '#76533f' },
  { id: 'metal', name: 'Металл', color: '#9daab3' },
]

export const PRESETS = [
  { id: 'cabinet-single', name: 'Одностворчатый шкаф', type: 'cabinet', width: 80, height: 200, depth: 55, sections: 1, shelves: 3, description: 'Одна секция, три полки' },
  { id: 'cabinet-double', name: 'Двустворчатый шкаф', type: 'cabinet', width: 140, height: 210, depth: 60, sections: 2, shelves: 3, description: 'Две секции, по три полки' },
  { id: 'rack', name: 'Открытый стеллаж', type: 'rack', width: 100, height: 190, depth: 40, sections: 1, shelves: 4, description: 'Одна секция, четыре полки' },
  { id: 'nightstand', name: 'Тумба', type: 'nightstand', width: 55, height: 65, depth: 45, sections: 1, shelves: 1, description: 'Одна секция с полкой' },
  { id: 'dresser', name: 'Комод', type: 'dresser', width: 100, height: 90, depth: 50, drawers: 3, description: 'Три выдвижных ящика' },
  { id: 'wall-shelf', name: 'Навесная полка', type: 'wall-shelf', width: 100, height: 4, depth: 30, y: 150, description: 'Поверхность на высоте 150 см' },
  { id: 'portable-box', name: 'Переносной ящик', type: 'box-model', width: 40, height: 30, depth: 30, description: 'Размещение коробки каталога' },
]

export function newId(prefix = 'new') {
  return `new-${prefix}-${globalThis.crypto.randomUUID()}`
}

export function emptyMap() {
  return { name: 'Моя карта', floors: [], vertices: [], walls: [], rooms: [], openings: [], stairs: [], furniture: [], places: [] }
}

export function normalizeRotation(value) {
  return ((Number(value) % 360) + 360) % 360
}

export function wallPoints(model, wall) {
  return [model.vertices.find((v) => v.id === wall.startVertexId), model.vertices.find((v) => v.id === wall.endVertexId)]
}

export function roomPoints(model, room) {
  return (room.wallIds || []).map((edge) => {
    const wall = model.walls.find((w) => w.id === (typeof edge === 'string' ? edge : edge.wallId))
    if (!wall) return null
    return model.vertices.find((v) => v.id === (edge.reversed ? wall.endVertexId : wall.startVertexId))
  }).filter(Boolean)
}

const cross = (a, b, c) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)
const samePoint = (a, b) => a.x === b.x && a.z === b.z

function onSegment(p, a, b) {
  return Math.abs(cross(a, b, p)) < 0.00001 && p.x >= Math.min(a.x, b.x) && p.x <= Math.max(a.x, b.x) && p.z >= Math.min(a.z, b.z) && p.z <= Math.max(a.z, b.z)
}

export function pointInPolygon(point, polygon, includeBoundary = true) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j]
    if (onSegment(point, a, b)) return includeBoundary
    if ((a.z > point.z) !== (b.z > point.z) && point.x < (b.x - a.x) * (point.z - a.z) / (b.z - a.z) + a.x) inside = !inside
  }
  return inside
}

function segmentsCross(a, b, c, d, includeTouch = false) {
  const abC = cross(a, b, c), abD = cross(a, b, d), cdA = cross(c, d, a), cdB = cross(c, d, b)
  if (abC * abD < 0 && cdA * cdB < 0) return true
  return includeTouch && (onSegment(c, a, b) || onSegment(d, a, b) || onSegment(a, c, d) || onSegment(b, c, d))
}

export function polygonArea(points) {
  return Math.abs(points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length]
    return sum + p.x * q.z - q.x * p.z
  }, 0)) / 2
}

export function polygonsOverlap(a, b) {
  if (a.some((p) => pointInPolygon(p, b, false)) || b.some((p) => pointInPolygon(p, a, false))) return true
  for (let i = 0; i < a.length; i++) {
    for (let j = 0; j < b.length; j++) {
      if (segmentsCross(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true
    }
  }
  // Collinear boundaries can enclose an overlap without an interior vertex.
  return a.some((p, i) => {
    const q = a[(i + 1) % a.length]
    return pointInPolygon({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2 }, b, false)
  }) || (a.length === b.length && a.every((p) => b.some((q) => samePoint(p, q))))
}

export function furnitureFootprint(furniture) {
  const angle = (furniture.rotation || 0) * Math.PI / 180
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => {
    const dx = x * furniture.width / 2, dz = z * furniture.depth / 2
    return { x: furniture.x + dx * Math.cos(angle) + dz * Math.sin(angle), z: furniture.z - dx * Math.sin(angle) + dz * Math.cos(angle) }
  })
}

export function canContainPlaces(entity) {
  return Boolean(entity && (entity.type === 'section' || (entity.presetId !== 'portable-box' && ['cabinet', 'rack', 'nightstand', 'dresser', 'wall-shelf'].includes(entity.type))))
}

export function snapFurnitureToWall(model, furniture, wallId) {
  const room = model.rooms.find((value) => value.id === furniture.roomId)
  const wall = model.walls.find((value) => value.id === wallId)
  if (!room || !wall || !room.wallIds.some((edge) => (edge.wallId || edge) === wallId)) throw new Error('Выберите стену комнаты, в которой находится мебель')
  const [a, b] = wallPoints(model, wall)
  const length = Math.hypot(b.x - a.x, b.z - a.z)
  if (length < furniture.width) throw new Error('Стена короче ширины мебели. Выберите другую стену или уменьшите мебель')
  const tangent = { x: (b.x - a.x) / length, z: (b.z - a.z) / length }
  let normal = { x: -tangent.z, z: tangent.x }
  const midpoint = { x: (a.x + b.x) / 2 + normal.x, z: (a.z + b.z) / 2 + normal.z }
  if (!pointInPolygon(midpoint, roomPoints(model, room))) normal = { x: -normal.x, z: -normal.z }
  const along = Math.max(furniture.width / 2, Math.min(length - furniture.width / 2, (furniture.x - a.x) * tangent.x + (furniture.z - a.z) * tangent.z))
  const clearance = furniture.depth / 2 + wall.thickness / 2
  return { ...furniture, x: Math.round(a.x + tangent.x * along + normal.x * clearance), z: Math.round(a.z + tangent.z * along + normal.z * clearance), rotation: normalizeRotation(Math.atan2(normal.x, normal.z) * 180 / Math.PI) }
}

export function addRoom(model, floorId, points, name = 'Комната') {
  const next = structuredClone(model)
  const requestedVertexIds = points.map((point) => {
    const vertex = next.vertices.find((v) => v.floorId === floorId && samePoint(v, point))
    if (vertex) return vertex.id
    const id = newId('vertex')
    next.vertices.push({ id, floorId, x: Math.round(point.x), z: Math.round(point.z) })
    return id
  })
  // Split existing segments at new corners so adjoining rooms share topology.
  for (const vertexId of requestedVertexIds) {
    const vertex = next.vertices.find((v) => v.id === vertexId)
    for (const wall of [...next.walls].filter((w) => w.floorId === floorId)) {
      const [a, b] = wallPoints(next, wall)
      if (!a || !b || samePoint(vertex, a) || samePoint(vertex, b) || !onSegment(vertex, a, b)) continue
      const splitOffset = Math.hypot(vertex.x - a.x, vertex.z - a.z)
      if (next.openings.some((o) => o.wallId === wall.id && o.offset < splitOffset && o.offset + o.width > splitOffset)) throw new Error('Новый угол проходит через проём. Передвиньте проём или выберите другую точку')
      const second = { ...wall, id: newId('wall'), startVertexId: vertexId }
      wall.endVertexId = vertexId
      next.walls.push(second)
      for (const opening of next.openings.filter((o) => o.wallId === wall.id && o.offset >= splitOffset)) {
        opening.wallId = second.id
        opening.offset = Math.round(opening.offset - splitOffset)
      }
      for (const room of next.rooms) room.wallIds = room.wallIds.flatMap((edge) => {
        if ((edge.wallId || edge) !== wall.id) return [edge]
        return edge.reversed ? [{ wallId: second.id, reversed: true }, { wallId: wall.id, reversed: true }] : [{ wallId: wall.id, reversed: false }, { wallId: second.id, reversed: false }]
      })
    }
  }
  const vertexIds = requestedVertexIds.flatMap((vertexId, i) => {
    const a = next.vertices.find((v) => v.id === vertexId)
    const b = next.vertices.find((v) => v.id === requestedVertexIds[(i + 1) % requestedVertexIds.length])
    return next.vertices.filter((v) => v.floorId === floorId && !samePoint(v, b) && onSegment(v, a, b)).sort((v, w) => Math.hypot(v.x - a.x, v.z - a.z) - Math.hypot(w.x - a.x, w.z - a.z)).map((v) => v.id)
  })
  const wallIds = vertexIds.map((startVertexId, i) => {
    const endVertexId = vertexIds[(i + 1) % vertexIds.length]
    const wall = next.walls.find((w) => w.floorId === floorId && ((w.startVertexId === startVertexId && w.endVertexId === endVertexId) || (w.startVertexId === endVertexId && w.endVertexId === startVertexId)))
    if (wall) return { wallId: wall.id, reversed: wall.startVertexId !== startVertexId }
    const id = newId('wall')
    next.walls.push({ id, floorId, startVertexId, endVertexId, thickness: 12 })
    return { wallId: id, reversed: false }
  })
  next.rooms.push({ id: newId('room'), floorId, name, wallIds })
  return next
}

export function createFurniture(presetId, roomId, x = 150, z = 150) {
  const preset = PRESETS.find((p) => p.id === presetId) || PRESETS[0]
  const furniture = { id: newId('furniture'), roomId, name: preset.name, type: preset.type, presetId: preset.id, presetVersion: 1, x: Math.round(x), y: preset.y || 0, z: Math.round(z), width: preset.width, height: preset.height, depth: preset.depth, rotation: 0, material: 'light-wood' }
  const places = []
  for (let section = 0; section < (preset.sections || 0); section++) {
    const width = (preset.width - 4) / preset.sections
    const parent = { id: newId('section'), parentId: furniture.id, type: 'section', name: preset.sections === 2 ? (section === 0 ? 'Левая секция' : 'Правая секция') : 'Секция', x: 2 + section * width, y: 2, z: 2, width, height: preset.height - 4, depth: preset.depth - 4 }
    places.push(parent)
    for (let shelf = 1; shelf <= (preset.shelves || 0); shelf++) places.push({ id: newId('shelf'), parentId: parent.id, type: 'shelf', name: `Полка ${shelf}`, x: 0, y: Math.round(shelf * (parent.height - 4) / (preset.shelves + 1)), z: 0, width: parent.width, height: 2, depth: parent.depth })
  }
  for (let drawer = 0; drawer < (preset.drawers || 0); drawer++) places.push({ id: newId('drawer'), parentId: furniture.id, type: 'drawer', name: `Выдвижной ящик ${drawer + 1}`, x: 2, y: 2 + Math.floor(drawer * (preset.height - 4) / preset.drawers), z: 2, width: preset.width - 4, height: Math.floor((preset.height - 4) / preset.drawers), depth: preset.depth - 4 })
  return { furniture, places }
}

export function copyFurniture(model, id) {
  const source = model.furniture.find((f) => f.id === id)
  if (!source) return model
  const next = structuredClone(model)
  const copy = { ...source, id: newId('furniture'), name: `${source.name} (копия)`, x: source.x + 30, z: source.z + 30 }
  delete copy.number
  delete copy.boxId
  const replacements = new Map([[id, copy.id]])
  const descendants = new Set([id])
  let changed = true
  while (changed) {
    changed = false
    for (const place of model.places) if (descendants.has(place.parentId) && !descendants.has(place.id)) {
      descendants.add(place.id)
      replacements.set(place.id, newId(place.type))
      changed = true
    }
  }
  next.furniture.push(copy)
  for (const place of model.places.filter((p) => descendants.has(p.id))) {
    const clone = { ...place, id: replacements.get(place.id), parentId: replacements.get(place.parentId) }
    delete clone.number
    next.places.push(clone)
  }
  return next
}

export function validateMap(model) {
  const errors = []
  const report = (objectId, field, message, severity = 'error') => errors.push({ objectId, field, message, severity })
  if (!model || typeof model !== 'object') return [{ objectId: 'map', field: 'model', message: 'Передайте модель карты', severity: 'error' }]
  const arrays = ['floors', 'vertices', 'walls', 'rooms', 'openings', 'stairs', 'furniture', 'places']
  for (const key of arrays) if (!Array.isArray(model[key])) report('map', key, `Отсутствует список ${key}`)
  if (errors.length) return errors
  const all = arrays.flatMap((key) => model[key])
  if (all.some((record) => !record || typeof record !== 'object' || Array.isArray(record))) return [{ objectId: 'map', field: 'records', message: 'Каждая запись карты должна быть объектом', severity: 'error' }]
  const ids = new Set()
  for (const record of all) {
    if (typeof record.id !== 'string' || !record.id || ids.has(record.id)) report(record.id || 'map', 'id', 'Каждая запись должна иметь уникальный ID')
    ids.add(record.id)
  }
  const floorById = new Map(model.floors.map((f) => [f.id, f]))
  const roomById = new Map(model.rooms.map((r) => [r.id, r]))
  for (const floor of model.floors) if (!Number.isInteger(floor.ceilingHeight) || floor.ceilingHeight <= 0) report(floor.id, 'ceilingHeight', 'Укажите положительную высоту потолка в сантиметрах')
  for (const vertex of model.vertices) {
    if (!floorById.has(vertex.floorId)) report(vertex.id, 'floorId', 'Выберите существующий этаж')
    if (!Number.isInteger(vertex.x) || !Number.isInteger(vertex.z)) report(vertex.id, 'position', 'Координаты должны быть целыми сантиметрами')
  }
  for (const wall of model.walls) {
    const [a, b] = wallPoints(model, wall)
    if (!a || !b || a.floorId !== wall.floorId || b.floorId !== wall.floorId || samePoint(a, b)) report(wall.id, 'vertices', 'Стена должна соединять разные точки одного этажа')
    if (!Number.isInteger(wall.thickness) || wall.thickness <= 0) report(wall.id, 'thickness', 'Толщина стены должна быть целым положительным числом')
  }
  for (let i = 0; i < model.walls.length; i++) for (let j = i + 1; j < model.walls.length; j++) {
    const first = model.walls[i], second = model.walls[j]
    if (first.floorId !== second.floorId) continue
    const [a, b] = wallPoints(model, first), [c, d] = wallPoints(model, second)
    if (!a || !b || !c || !d || Math.abs(cross(a, b, c)) > .00001 || Math.abs(cross(a, b, d)) > .00001) continue
    const axis = Math.abs(b.x - a.x) > Math.abs(b.z - a.z) ? 'x' : 'z'
    if (Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])) < Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis]))) report(second.id, 'vertices', 'Совпадающие стены должны использовать один общий сегмент')
  }
  const polygons = new Map()
  for (const room of model.rooms) {
    if (!Array.isArray(room.wallIds) || room.wallIds.some((edge) => !edge || (typeof edge !== 'object' && typeof edge !== 'string'))) { report(room.id, 'wallIds', 'Укажите границы комнаты'); continue }
    const points = roomPoints(model, room)
    polygons.set(room.id, points)
    const edges = room.wallIds || []
    const connected = edges.every((edge, i) => {
      const current = model.walls.find((w) => w.id === (edge.wallId || edge))
      const nextEdge = edges[(i + 1) % edges.length]
      const next = model.walls.find((w) => w.id === (nextEdge.wallId || nextEdge))
      return current && next && current.floorId === room.floorId && (edge.reversed ? current.startVertexId : current.endVertexId) === (nextEdge.reversed ? next.endVertexId : next.startVertexId)
    })
    if (!floorById.has(room.floorId) || points.length < 3 || !connected || polygonArea(points) === 0) report(room.id, 'wallIds', 'Замкните комнату минимум тремя стенами без нулевой площади')
    for (let i = 0; i < points.length; i++) for (let j = i + 1; j < points.length; j++) {
      if (j === i + 1 || (i === 0 && j === points.length - 1)) continue
      if (segmentsCross(points[i], points[(i + 1) % points.length], points[j], points[(j + 1) % points.length], true)) report(room.id, 'wallIds', 'Стены комнаты пересекаются. Передвиньте углы')
    }
  }
  for (let i = 0; i < model.rooms.length; i++) for (let j = i + 1; j < model.rooms.length; j++) {
    const a = model.rooms[i], b = model.rooms[j]
    if (a.floorId === b.floorId && polygons.has(a.id) && polygons.has(b.id) && polygonsOverlap(polygons.get(a.id), polygons.get(b.id))) report(b.id, 'wallIds', `Комнаты «${a.name}» и «${b.name}» перекрываются. Передвиньте стены`)
  }
  for (const opening of model.openings) {
    const wall = model.walls.find((w) => w.id === opening.wallId)
    const [a, b] = wall ? wallPoints(model, wall) : []
    const ceiling = floorById.get(wall?.floorId)?.ceilingHeight
    if (!a || !b || !['door', 'window'].includes(opening.type) || !['offset', 'width', 'height', 'sill'].every((key) => Number.isInteger(opening[key])) || !(opening.width > 0) || !(opening.height > 0) || !(opening.offset >= 0) || opening.offset + opening.width > Math.hypot(b.x - a.x, b.z - a.z) || !(opening.sill >= 0) || opening.sill + opening.height > ceiling) report(opening.id, 'dimensions', 'Проём выходит за стену. Уменьшите размер или отступ')
    if (opening.hinge !== undefined && !['left', 'right'].includes(opening.hinge)) report(opening.id, 'hinge', 'Выберите петли слева или справа')
    if (opening.swing !== undefined && !['inward', 'outward', 'sliding'].includes(opening.swing)) report(opening.id, 'swing', 'Выберите открывание внутрь, наружу или раздвижную дверь')
    if (opening.type === 'door' && opening.sill !== 0) report(opening.id, 'sill', 'Дверь должна начинаться от пола. Установите нижнюю отметку 0 см')
    for (const other of model.openings) if (other.id < opening.id && other.wallId === opening.wallId && Math.max(other.offset, opening.offset) < Math.min(other.offset + other.width, opening.offset + opening.width)) report(opening.id, 'offset', 'Проёмы пересекаются. Измените отступ или ширину')
  }
  const parentById = new Map([...model.furniture, ...model.places].map((p) => [p.id, p]))
  for (const furniture of model.furniture) {
    const room = roomById.get(furniture.roomId)
    if (!room) report(furniture.id, 'roomId', 'Назначьте мебель существующей комнате')
    const validDimensions = ['width', 'height', 'depth'].every((key) => Number.isInteger(furniture[key]) && furniture[key] > 0)
    if (!validDimensions || !['x', 'y', 'z'].every((key) => Number.isInteger(furniture[key])) || !Number.isFinite(furniture.rotation)) report(furniture.id, 'dimensions', 'Укажите размеры и координаты целыми сантиметрами')
    if (!MATERIALS.some((material) => material.id === furniture.material)) report(furniture.id, 'material', 'Выберите материал из каталога')
    if (furniture.y < 0 || furniture.y + furniture.height > floorById.get(room?.floorId)?.ceilingHeight) report(furniture.id, 'height', 'Мебель выходит за пол или потолок. Измените высоту')
    const footprint = furnitureFootprint(furniture), polygon = polygons.get(room?.id)
    if (polygon && (!footprint.every((p) => pointInPolygon(p, polygon)) || footprint.some((p, i) => polygon.some((q, j) => segmentsCross(p, footprint[(i + 1) % 4], q, polygon[(j + 1) % polygon.length]))))) report(furniture.id, 'position', 'Мебель выходит за комнату. Передвиньте её или измените размеры')
    for (const other of model.furniture) if (other.id < furniture.id && roomById.get(other.roomId)?.floorId === room?.floorId && polygonsOverlap(footprint, furnitureFootprint(other))) {
      const volume = Math.max(other.y, furniture.y) < Math.min(other.y + other.height, furniture.y + furniture.height)
      report(furniture.id, 'position', volume ? 'Объёмы мебели пересекаются' : 'Проекции мебели перекрываются на разной высоте', 'warning')
    }
  }
  for (const place of model.places) {
    const parent = parentById.get(place.parentId)
    if (!parent || !canContainPlaces(parent) || !['section', 'shelf', 'drawer'].includes(place.type)) report(place.id, 'parentId', 'Выберите мебель или секцию. Полка и выдвижной ящик не содержат вложенных мест')
    const visited = new Set([place.id])
    let ancestor = parent
    while (ancestor) {
      if (visited.has(ancestor.id)) { report(place.id, 'parentId', 'Место нельзя вложить в себя'); break }
      visited.add(ancestor.id)
      ancestor = parentById.get(ancestor.parentId)
    }
    for (const [axis, dimension] of [['x', 'width'], ['y', 'height'], ['z', 'depth']]) if (!Number.isInteger(place[axis]) || !Number.isInteger(place[dimension]) || place[axis] < 0 || place[dimension] <= 0 || (parent && place[axis] + place[dimension] > parent[dimension])) report(place.id, axis, 'Место выходит за родителя. Уменьшите размер или измените положение')
  }
  for (const stair of model.stairs) {
    if (!floorById.has(stair.fromFloorId) || !floorById.has(stair.toFloorId) || stair.fromFloorId === stair.toFloorId) report(stair.id, 'toFloorId', 'Выберите два разных существующих этажа')
    if (!['fromX', 'fromZ', 'toX', 'toZ'].every((key) => Number.isInteger(stair[key])) || !(stair.width > 0)) report(stair.id, 'position', 'Укажите точки входа и выхода лестницы в сантиметрах')
  }
  return errors
}

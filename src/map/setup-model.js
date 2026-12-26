import { PRESETS, addRoom, createFurniture, furnitureFootprint, pointInPolygon, polygonsOverlap, roomPoints } from '../../shared/room-map.js'
import { createPlace } from './map-model.js'
import { rectanglePoints, startPlan } from './plan-model.js'

export const setupPresets = PRESETS.filter((preset) => preset.id !== 'portable-box')

function placeFurniture(model, room, fields) {
  const { furniture } = createFurniture(fields.preset, room.id)
  const polygon = roomPoints(model, room)
  const neighbours = model.furniture.filter((entry) => entry.roomId === room.id)
  const footprints = neighbours.map(furnitureFootprint)
  const ceiling = model.floors.find((floor) => floor.id === room.floorId).ceilingHeight
  Object.assign(furniture, { name: fields.name, width: +fields.width, height: +fields.height, depth: +fields.depth })
  if (furniture.y + furniture.height > ceiling) throw new Error('Мебель выше потолка. Уменьшите высоту в разделе «Размеры мебели».')

  function positions(axis, size) {
    const walls = polygon.map((point) => point[axis])
    const min = Math.ceil(Math.min(...walls) + size / 2)
    const max = Math.floor(Math.max(...walls) - size / 2)
    if (max < min) return []
    const step = Math.max(10, Math.ceil((max - min) / 30))
    const grid = Array.from({ length: Math.floor((max - min) / step) + 1 }, (_, index) => min + index * step)
    const edges = [...walls, ...footprints.flatMap((points) => points.map((point) => point[axis]))]
      .flatMap((point) => [Math.floor(point - size / 2), Math.ceil(point + size / 2)])
      .filter((point) => point >= min && point <= max)
    return [...new Set([min, max, ...edges, ...grid])].sort((a, b) => a - b)
  }

  for (const z of positions('z', furniture.depth)) {
    for (const x of positions('x', furniture.width)) {
      const candidate = { ...furniture, x, z }
      const footprint = furnitureFootprint(candidate)
      const intersects = footprints.some((points, index) => {
        const other = neighbours[index]
        return Math.max(candidate.y, other.y) < Math.min(candidate.y + candidate.height, other.y + other.height)
          && polygonsOverlap(footprint, points)
      })
      if (!intersects && footprint.every((point) => pointInPolygon(point, polygon))) {
        return { ...model, furniture: [...model.furniture, candidate] }
      }
    }
  }
  throw new Error('Для мебели не нашлось свободного места. Уменьшите размеры или поставьте её через редактор плана.')
}

function addCell(model, parent, fields) {
  const place = createPlace(model, parent, fields.type, fields.name)
  const occupied = model.places.filter((entry) => entry.parentId === parent.id)
  if (fields.type === 'section') {
    if (occupied.length) throw new Error('Для установки ещё одной секции откройте редактор плана.')
  } else {
    const first = Math.min(parent.height, ...occupied.map((entry) => entry.y))
    const below = Math.max(0, Math.floor((first - place.height) * 2 / 3))
    const levels = [...new Set([below, place.y, 0, ...occupied.map((entry) => entry.y + entry.height)])]
    const y = levels.find((level) => level + place.height <= parent.height && occupied.every((entry) =>
      level + place.height <= entry.y || level >= entry.y + entry.height,
    ))
    if (y === undefined) throw new Error('В этом отделении мало свободного места. Выберите другую мебель или секцию.')
    place.y = y
  }
  return { ...model, places: [...model.places, place] }
}

export function createSetupEntry(model, step, path, fields) {
  const name = fields.name.trim()
  if (!name) throw new Error('Введите название.')
  const data = { ...fields, name }
  if (step === 'floors') return startPlan(model, { name, ceilingHeight: 270 })
  if (step === 'rooms') {
    const points = model.rooms.filter((room) => room.floorId === path[0]).flatMap((room) => roomPoints(model, room))
    const x = points.length ? Math.max(...points.map((point) => point.x)) + 20 : 0
    return addRoom(model, path[0], rectanglePoints({ x, z: 0 }, { x: x + Number(fields.width), z: Number(fields.depth) }), name)
  }
  if (step === 'furniture') return placeFurniture(model, model.rooms.find((room) => room.id === path[1]), data)
  const parent = model.places.find((place) => place.id === fields.parentId) || model.furniture.find((entry) => entry.id === path[2])
  return addCell(model, parent, data)
}

import { addRoom } from '../../shared/room-map.js'
import { newFloor } from './map-model.js'

export function nextPlanName(floors) {
  const names = new Set(floors.map((floor) => floor.name.trim().toLocaleLowerCase('ru')))
  let name = 'Моя квартира'
  for (let i = 2; names.has(name.toLocaleLowerCase('ru')); i++) name = `Моя квартира ${i}`
  return name
}

export function rectanglePoints(a, b) {
  return [a, { x: b.x, z: a.z }, b, { x: a.x, z: b.z }]
}

export function startPlan(model, { name, ceilingHeight, room }) {
  const floor = { ...newFloor(model), name: name.trim(), ceilingHeight }
  if (!floor.name) throw new Error('Укажите название плана.')
  if (model.floors.some((other) => other.name.trim().toLocaleLowerCase('ru') === floor.name.toLocaleLowerCase('ru'))) {
    throw new Error('Такое название уже есть в списке этажей. Выберите другое.')
  }
  const next = { ...model, floors: [...model.floors, floor] }
  if (!room) return next
  const corners = rectanglePoints({ x: 0, z: 0 }, { x: room.width, z: room.depth })
  return addRoom(next, floor.id, corners, room.name.trim() || 'Комната 1')
}

// Coordinates in the front elevation are measured from the left edge and the base.
export function frontElevation(places, furniture) {
  const children = new Map()
  for (const place of places) {
    if (!children.has(place.parentId)) children.set(place.parentId, [])
    children.get(place.parentId).push(place)
  }
  const result = []
  const stack = [{ id: furniture.id, x: 0, y: 0 }]
  const seen = new Set()
  while (stack.length) {
    const parent = stack.pop()
    if (seen.has(parent.id)) continue
    seen.add(parent.id)
    for (const place of children.get(parent.id) || []) {
      const entry = { ...place, x: parent.x + place.x, y: parent.y + place.y }
      result.push(entry)
      stack.push(entry)
    }
  }
  return result
}

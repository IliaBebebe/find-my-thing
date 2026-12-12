import { newId } from '../../shared/room-map.js'

export const geometryLists = ['floors', 'vertices', 'walls', 'rooms', 'openings', 'stairs', 'furniture', 'places']
export const geometry = (map) => Object.fromEntries([['name', map.name], ...geometryLists.map((key) => [key, map[key]])])
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

export function withInventory(draft, latest) {
  return draft && {
    ...draft, snapshotRevision: latest.snapshotRevision, searchIndex: latest.searchIndex, boxes: latest.boxes, items: latest.items,
  }
}

export function rebaseGeometry(base, local, latest) {
  const map = { ...latest }
  const conflicts = []
  if (base.name !== local.name && latest.name !== base.name && latest.name !== local.name) conflicts.push('Название карты')
  if (base.name !== local.name) map.name = local.name
  for (const key of geometryLists) {
    const before = new Map(base[key].map((entity) => [entity.id, entity]))
    const after = new Map(local[key].map((entity) => [entity.id, entity]))
    const server = new Map(latest[key].map((entity) => [entity.id, entity]))
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const old = before.get(id), changed = after.get(id), current = server.get(id)
      if (same(old, changed)) continue
      if (old && changed && current) {
        const merged = { ...current }
        for (const field of new Set([...Object.keys(old), ...Object.keys(changed)])) {
          if (same(old[field], changed[field])) continue
          if (!same(old[field], current[field]) && !same(current[field], changed[field])) conflicts.push(changed.name || id)
          if (field in changed) merged[field] = changed[field]
          else delete merged[field]
        }
        server.set(id, merged)
        continue
      }
      if (!same(old, current) && !same(current, changed)) conflicts.push(changed?.name || old?.name || id)
      if (changed) server.set(id, changed)
      else server.delete(id)
    }
    map[key] = [...server.values()]
  }
  return { map, conflicts: [...new Set(conflicts)] }
}

const isFurniture = (model, id) => model.furniture.some((entry) => entry.id === id)

export function rootFurniture(model, id) {
  const places = new Map(model.places.map((place) => [place.id, place.parentId]))
  const seen = new Set()
  while (id && !seen.has(id)) {
    if (isFurniture(model, id)) return id
    seen.add(id)
    id = places.get(id)
  }
  return null
}

export function descendants(list, id) {
  const result = []
  const stack = [id]
  const seen = new Set(stack)
  while (stack.length) {
    const parent = stack.pop()
    for (const entry of list) {
      if (entry.parentId !== parent) continue
      if (seen.has(entry.id)) continue
      result.push(entry)
      seen.add(entry.id)
      stack.push(entry.id)
    }
  }
  return result
}

export function newFloor(model) {
  const existing = model.floors.reduce((top, floor) => Math.max(top, floor.order ?? 0), 0)
  const elevation = model.floors.reduce((top, floor) => Math.max(top, (floor.elevation ?? 0) + floor.ceilingHeight), 0)
  return { id: newId('floor'), name: `${existing + 1}-й этаж`, order: existing + 1, elevation, ceilingHeight: 270 }
}

export function findEntity(model, id) {
  if (!id) return null
  for (const key of [...geometryLists, 'boxes', 'items']) {
    const entity = model[key]?.find((value) => value.id === id)
    if (entity) return { entity, key }
  }
  return null
}

export function patchEntity(model, key, id, fields) {
  return { ...model, [key]: model[key].map((entry) => entry.id === id ? { ...entry, ...fields } : entry) }
}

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
  let number = model.floors.length + 1
  while (model.floors.some((floor) => floor.name === `${number}-й этаж`)) number++
  return { id: newId('floor'), name: `${number}-й этаж`, order: existing + 1, elevation, ceilingHeight: 270 }
}

export function findEntity(model, id) {
  if (!id) return null
  for (const key of [...geometryLists, 'boxes', 'items']) {
    const entity = model[key]?.find((value) => value.id === id)
    if (entity) return { entity, key }
  }
  return null
}

export function createPlace(model, parent, type, name) {
  const inset = (size) => Math.min(2, Math.floor((size - 1) / 2))
  const x = inset(parent.width), z = inset(parent.depth), bottom = inset(parent.height)
  const children = model.places.filter((place) => place.parentId === parent.id && place.type === type)
  const height = type === 'section' ? parent.height - bottom * 2 : Math.min(type === 'drawer' ? 20 : 2, parent.height)
  const level = Math.max(bottom, ...children.map((place) => place.y + place.height + 5))
  return {
    id: newId(type), parentId: parent.id, type, name, x, z,
    width: parent.width - x * 2, depth: parent.depth - z * 2,
    y: type === 'section' ? bottom : Math.max(0, Math.min(parent.height - height, level)), height,
  }
}

function resizedMarker(before, after) {
  if (!before.labelMarker) return before.labelMarker
  const marker = { ...before.labelMarker }
  for (const [axis, dimension] of [['x', 'width'], ['y', 'height'], ['z', 'depth']]) {
    if (before[dimension] > 0 && after[dimension] > 0 && Number.isFinite(marker[axis])) marker[axis] *= after[dimension] / before[dimension]
  }
  return marker
}

export function patchEntity(model, key, id, fields) {
  const before = model[key].find((entry) => entry.id === id)
  const after = before && { ...before, ...fields }
  const next = { ...model, [key]: model[key].map((entry) => entry.id === id ? after : entry) }
  if (!before || !['furniture', 'places'].includes(key)) return next
  const axes = [['x', 'width'], ['y', 'height'], ['z', 'depth']]
  const resized = axes.filter(([, dimension]) => before[dimension] !== after[dimension] && Number.isInteger(after[dimension]) && after[dimension] > 0)
  if (!resized.length) return next
  if (before.labelMarker && !Object.hasOwn(fields, 'labelMarker')) after.labelMarker = resizedMarker(before, after)
  const children = new Map()
  for (const place of next.places) {
    if (!children.has(place.parentId)) children.set(place.parentId, [])
    children.get(place.parentId).push(place)
  }
  const replacements = new Map()
  const seen = new Set([id])
  const resizeChildren = (oldParent, newParent) => {
    for (const child of children.get(oldParent.id) || []) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      const changed = { ...child }
      for (const [axis, dimension] of resized) {
        const oldSize = oldParent[dimension], newSize = newParent[dimension]
        if (oldSize === newSize || !(oldSize > 0)) continue
        if (axis === 'y' && child.type === 'shelf') {
          // A shelf stays a board of the same thickness as its level moves.
          changed.height = Math.min(child.height, newSize)
          const travel = oldSize - child.height
          changed.y = Math.max(0, Math.min(newSize - changed.height, travel > 0 ? Math.round(child.y * (newSize - changed.height) / travel) : 0))
        } else {
          const start = Math.round(child[axis] * newSize / oldSize)
          const end = Math.round((child[axis] + child[dimension]) * newSize / oldSize)
          changed[axis] = Math.max(0, Math.min(newSize - 1, start))
          changed[dimension] = Math.max(1, Math.min(newSize - changed[axis], end - changed[axis]))
        }
      }
      if (child.labelMarker) changed.labelMarker = resizedMarker(child, changed)
      replacements.set(child.id, changed)
      resizeChildren(child, changed)
    }
  }
  resizeChildren(before, after)
  next.places = next.places.map((place) => replacements.get(place.id) || place)
  return next
}

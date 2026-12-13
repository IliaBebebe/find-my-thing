import { useEffect, useMemo, useRef, useState } from 'react'
import { addRoom, createFurniture, furnitureFootprint, MATERIALS, newId, pointInPolygon, PRESETS, roomPoints, snapFurnitureToWall, validateMap, wallPoints } from '../../shared/room-map.js'
import { labelPoint, sceneIndex, scenePlacement } from './scene-model.js'
import { inventoryTitle } from '../inventory.js'
import { rectanglePoints } from './plan-model.js'
import CabinetFront from './CabinetFront.jsx'
import './plan.css'

const TOOLS = [['select', 'Выбрать'], ['rectangle', 'Комната'], ['polygon', 'Контур'], ['door', 'Дверь'], ['window', 'Окно'], ['stairs', 'Лестница']]
const asPoints = (points) => points.map((p) => `${p.x},${p.z}`).join(' ')

export default function Plan({ model, floorId, selectedId, targetId, focusId, focusKey, focusPoint, showAllKey, marker, onSelect, onChange, editing = false, tool, presetId, onToolChange, onPresetChange, onFloorChange }) {
  const svgRef = useRef(null)
  const dragRef = useRef(null)
  const rectangleRef = useRef(null)
  const suppressClick = useRef(false)
  const previousShowAll = useRef(showAllKey)
  const [localTool, setLocalTool] = useState('select')
  const [localPreset, setLocalPreset] = useState(PRESETS[0].id)
  const [snap, setSnap] = useState(true)
  const [draftPoints, setDraftPoints] = useState([])
  const [hoverPoint, setHoverPoint] = useState(null)
  const [preview, setPreview] = useState(null)
  const [message, setMessage] = useState('')
  const [cursor, setCursor] = useState({ x: 150, z: 150 })
  const [zoom, setZoom] = useState(1)
  const [overviewKey, setOverviewKey] = useState(null)
  const [openingWallId, setOpeningWallId] = useState('')
  const [openingOffset, setOpeningOffset] = useState(50)
  const [snapWallId, setSnapWallId] = useState('')
  useEffect(() => { setZoom(1) }, [floorId, focusKey])
  useEffect(() => {
    if (previousShowAll.current === showAllKey) return
    previousShowAll.current = showAllKey
    setZoom(1)
    setOverviewKey(focusKey)
  }, [showAllKey, focusKey])
  const activeTool = editing ? (tool || localTool) : 'select'
  const activePreset = presetId || localPreset
  const visibleModel = preview || model
  const rooms = visibleModel.rooms.filter((r) => r.floorId === floorId)
  const vertices = visibleModel.vertices.filter((v) => v.floorId === floorId)
  const walls = visibleModel.walls.filter((w) => w.floorId === floorId)
  const furniture = visibleModel.furniture.filter((f) => rooms.some((r) => r.id === f.roomId))
  const placementIndex = useMemo(() => sceneIndex(visibleModel), [visibleModel])
  const problems = useMemo(() => validateMap(visibleModel), [visibleModel])
  const issueIds = new Set(problems.map((e) => e.objectId))
  const focused = targetId || selectedId
  const targetPlacement = scenePlacement(visibleModel, focused, placementIndex)
  const focusedFurniture = furniture.find((f) => f.id === targetPlacement?.furnitureId)
  const inside = focusedFurniture && focusedFurniture.id !== focused && !focusedFurniture.boxId
  const sticker = marker?.sticker && marker.type !== 'item'
  const markerPoint = targetPlacement && labelPoint(targetPlacement, marker)
  const targetText = marker?.number ? `${sticker ? 'QR ' : ''}№${marker.number}` : inside ? inventoryTitle(targetPlacement) : ''
  const extent = [...model.vertices.filter((v) => v.floorId === floorId), ...model.furniture.filter((f) => model.rooms.some((r) => r.id === f.roomId && r.floorId === floorId)).flatMap(furnitureFootprint)]
  const minX = Math.min(-50, ...extent.map((p) => p.x - 80))
  const minZ = Math.min(-50, ...extent.map((p) => p.z - 80))
  const width = Math.max(700, ...extent.map((p) => p.x + 80 - minX))
  const depth = Math.max(550, ...extent.map((p) => p.z + 80 - minZ))
  const focusFrame = useMemo(() => {
    const placement = scenePlacement(model, focusId)
    if (placement) return { x: placement.x, z: placement.z, width: Math.max(placement.width + 180, 350), depth: Math.max(placement.depth + 180, 300) }
    return focusPoint ? { ...focusPoint, width: 400, depth: 350 } : null
  }, [focusKey, floorId])
  const showFocus = Boolean(focusKey && focusKey !== overviewKey && focusFrame)
  const viewWidth = (showFocus ? focusFrame.width : width) / zoom
  const viewDepth = (showFocus ? focusFrame.depth : depth) / zoom
  const centerX = showFocus ? focusFrame.x : minX + width / 2
  const centerZ = showFocus ? focusFrame.z : minZ + depth / 2

  function chooseTool(nextTool) {
    setLocalTool(nextTool)
    onToolChange?.(nextTool)
    setDraftPoints([])
    setHoverPoint(null)
    suppressClick.current = false
    setMessage('')
  }

  function pointFromEvent(event) {
    const svg = svgRef.current
    const point = svg.createSVGPoint()
    point.x = event.clientX
    point.y = event.clientY
    const transformed = point.matrixTransform(svg.getScreenCTM().inverse())
    let result = { x: Math.round(transformed.x), z: Math.round(transformed.y) }
    if (snap && !event.altKey) {
      result = { x: Math.round(result.x / 10) * 10, z: Math.round(result.z / 10) * 10 }
      const neighbor = vertices.find((v) => Math.hypot(v.x - result.x, v.z - result.z) < 14)
      if (neighbor) result = { x: neighbor.x, z: neighbor.z }
    }
    return result
  }

  function commitRoom(points) {
    try {
      if (new Set(points.map((point) => `${point.x},${point.z}`)).size !== points.length) {
        setMessage('Углы совпадают. Уберите последнюю точку или выберите другое место.')
        return
      }
      const next = addRoom(model, floorId, points, `Комната ${rooms.length + 1}`)
      onChange(next)
      onSelect(next.rooms.at(-1).id)
      setDraftPoints([])
      chooseTool('select')
    } catch (error) { setMessage(error.message) }
  }

  function placeFurniture(point, preset = activePreset) {
    const room = rooms.find((r) => pointInPolygon(point, roomPoints(visibleModel, r)))
    if (!room) { setMessage('Выберите точку внутри комнаты'); return }
    const instance = createFurniture(preset, room.id, point.x, point.z)
    onChange({ ...model, furniture: [...model.furniture, instance.furniture], places: [...model.places, ...instance.places] })
    onSelect(instance.furniture.id)
    chooseTool('select')
  }

  function actAt(point) {
    setCursor(point)
    if (activeTool === 'rectangle') {
      if (!draftPoints.length) setDraftPoints([point])
      else if (point.x !== draftPoints[0].x && point.z !== draftPoints[0].z) commitRoom(rectanglePoints(draftPoints[0], point))
      else setMessage('Сместитесь по обеим осям, чтобы задать ширину и длину комнаты.')
    } else if (activeTool === 'polygon') {
      if (draftPoints.length >= 3 && Math.hypot(point.x - draftPoints[0].x, point.z - draftPoints[0].z) < 16) commitRoom(draftPoints)
      else if (!draftPoints.some((other) => point.x === other.x && point.z === other.z)) setDraftPoints([...draftPoints, point])
    } else if (activeTool === 'furniture') placeFurniture(point)
    else if (activeTool === 'stairs') {
      const destination = model.floors.find((f) => f.id !== floorId)
      if (!destination) { setMessage('Сначала добавьте второй этаж'); return }
      const stair = { id: newId('stairs'), fromFloorId: floorId, toFloorId: destination.id, fromX: point.x, fromZ: point.z, toX: point.x, toZ: point.z, width: 90, rotation: 0, presetId: 'straight' }
      onChange({ ...model, stairs: [...model.stairs, stair] })
      onSelect(stair.id)
      chooseTool('select')
    }
  }

  function commitOpening(wall, offset) {
    const width = activeTool === 'door' ? 90 : 120
    const opening = { id: newId(activeTool), wallId: wall.id, type: activeTool, offset, width, height: activeTool === 'door' ? 200 : 120, sill: activeTool === 'door' ? 0 : 90, hinge: 'left', swing: 'inward' }
    onChange({ ...model, openings: [...model.openings, opening] })
    onSelect(opening.id)
    chooseTool('select')
  }

  function addOpening(event, wall) {
    const point = pointFromEvent(event)
    const [a, b] = wallPoints(model, wall)
    if (!a || !b) return
    const length = Math.hypot(b.x - a.x, b.z - a.z)
    const width = activeTool === 'door' ? 90 : 120
    const along = ((point.x - a.x) * (b.x - a.x) + (point.z - a.z) * (b.z - a.z)) / length
    if (length < width) { setMessage(`Для этого проёма нужна стена длиной от ${width} см.`); return }
    commitOpening(wall, Math.min(Math.floor(length - width), Math.max(0, Math.round(along - width / 2))))
  }

  function startDrag(event, kind, object) {
    event.stopPropagation()
    onSelect(object.id)
    if (!editing || activeTool !== 'select') return
    const point = pointFromEvent(event)
    dragRef.current = { kind, id: object.id, origin: point, model, changed: false }
    svgRef.current.setPointerCapture(event.pointerId)
  }

  function movePointer(event) {
    const point = pointFromEvent(event)
    setHoverPoint(point)
    const drag = dragRef.current
    if (!drag) return
    const dx = point.x - drag.origin.x, dz = point.z - drag.origin.z
    if (!dx && !dz) { drag.changed = false; setPreview(null); return }
    const next = structuredClone(drag.model)
    if (drag.kind === 'furniture') {
      const object = next.furniture.find((f) => f.id === drag.id)
      object.x += dx
      object.z += dz
      const room = next.rooms.find((r) => r.floorId === floorId && pointInPolygon(object, roomPoints(next, r)))
      if (room) object.roomId = room.id
    } else {
      const wall = next.walls.find((w) => w.id === drag.id)
      const ids = drag.kind === 'vertex' ? [drag.id] : [wall.startVertexId, wall.endVertexId]
      for (const vertex of next.vertices.filter((v) => ids.includes(v.id))) { vertex.x += dx; vertex.z += dz }
    }
    drag.changed = true
    drag.next = next
    setPreview(next)
  }

  function endDrag(event) {
    if (rectangleRef.current) {
      const start = rectangleRef.current
      rectangleRef.current = null
      const end = pointFromEvent(event)
      if (svgRef.current.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId)
      if (end.x !== start.x && end.z !== start.z) commitRoom(rectanglePoints(start, end))
      suppressClick.current = true
      return
    }
    const drag = dragRef.current
    dragRef.current = null
    if (svgRef.current.hasPointerCapture(event.pointerId)) svgRef.current.releasePointerCapture(event.pointerId)
    setPreview(null)
    if (drag?.changed) onChange(drag.next)
  }

  function keyboard(event) {
    if (event.key === 'Escape') { setDraftPoints([]); chooseTool('select'); return }
    const deltas = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }
    if (deltas[event.key]) {
      event.preventDefault()
      const [x, z] = deltas[event.key]
      const next = { x: cursor.x + x, z: cursor.z + z }
      setCursor(next)
      setHoverPoint(next)
    }
    if (event.key === 'Enter' && activeTool !== 'select') { event.preventDefault(); actAt(cursor) }
  }

  const selectedRoom = rooms.find((r) => r.id === selectedId)
  const selectedWall = walls.find((w) => w.id === selectedId)
  const selectedFurniture = furniture.find((f) => f.id === selectedId)
  const furnitureRoom = rooms.find((room) => room.id === selectedFurniture?.roomId)
  const furnitureWalls = walls.filter((wall) => furnitureRoom?.wallIds.some((edge) => (edge.wallId || edge) === wall.id))
  const chosenOpeningWall = walls.find((wall) => wall.id === openingWallId) || selectedWall || walls[0]
  const chosenSnapWall = furnitureWalls.find((wall) => wall.id === snapWallId) || furnitureWalls[0]
  const wallLabel = (wall, index) => {
    const [a, b] = wallPoints(visibleModel, wall)
    return `Стена ${index + 1}, ${a && b ? Math.round(Math.hypot(b.x - a.x, b.z - a.z)) : 0} см`
  }
  const editableVertexIds = new Set(selectedRoom ? selectedRoom.wallIds.flatMap((e) => {
    const wall = walls.find((w) => w.id === (e.wallId || e))
    return wall ? [wall.startVertexId, wall.endVertexId] : []
  }) : selectedWall ? [selectedWall.startVertexId, selectedWall.endVertexId] : [selectedId])
  const temporary = draftPoints.length ? (activeTool === 'rectangle' && hoverPoint ? rectanglePoints(draftPoints[0], hoverPoint) : [...draftPoints, ...(hoverPoint ? [hoverPoint] : [])]) : []
  const instruction = {
    rectangle: 'Отметьте два противоположных угла комнаты или протяните от одного к другому.',
    polygon: 'Отметьте углы по порядку. Чтобы закончить, нажмите на первый угол.',
    door: 'Нажмите на стену, чтобы добавить дверь.', window: 'Нажмите на стену, чтобы добавить окно.',
    furniture: `${PRESETS.find((preset) => preset.id === activePreset)?.name}. Нажмите на место внутри комнаты.`,
    stairs: 'Укажите вход лестницы. Этаж и точку выхода можно изменить в карточке.',
  }[activeTool]

  return <div className="map-plan">
    {editing && <>
      <div className="plan-tools" aria-label="Инструменты плана">
        {TOOLS.map(([id, name]) => <button key={id} type="button" className={`secondary ${activeTool === id ? 'selected' : ''}`} aria-pressed={activeTool === id} onClick={() => chooseTool(id)}>{name}</button>)}
        <label className="plan-snap"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Привязка 10 см</label>
      </div>
      <details className="plan-catalog">
        <summary>Добавить мебель</summary>
        <div className="plan-presets">{PRESETS.map((preset) => <button type="button" key={preset.id} draggable onDragStart={(event) => event.dataTransfer.setData('application/find-my-thing-preset', preset.id)} className={`plan-preset ${activeTool === 'furniture' && activePreset === preset.id ? 'selected' : ''}`} onClick={(event) => { setLocalPreset(preset.id); onPresetChange?.(preset.id); chooseTool('furniture'); event.currentTarget.closest('details').open = false; svgRef.current.focus() }}>
          <svg viewBox="0 0 100 65" aria-hidden="true"><rect x="12" y="8" width="76" height="50" rx="2" /><path d="M12 52h76" />{preset.sections === 2 && <path d="M50 8v44" />}{preset.drawers ? <path d="M12 25h76M12 41h76M46 17h8M46 33h8M46 49h8" /> : <path d="M45 31h10" />}</svg>
          <strong>{preset.name}</strong><span>{preset.width} × {preset.depth} × {preset.height} см</span><span>{preset.description}</span>
        </button>)}</div>
      </details>
      {(activeTool === 'door' || activeTool === 'window') && <form className="plan-placement-fields" onSubmit={(event) => {
        event.preventDefault()
        if (chosenOpeningWall) commitOpening(chosenOpeningWall, openingOffset)
      }}>
        <label>Стена для проёма<select aria-label="Стена для проёма" value={chosenOpeningWall?.id || ''} onChange={(event) => { setOpeningWallId(event.target.value); onSelect(event.target.value) }}>{walls.map((wall, index) => <option key={wall.id} value={wall.id}>{wallLabel(wall, index)}</option>)}</select></label>
        <label>Отступ от начала стены, см<input type="number" min="0" step="1" required value={openingOffset} onChange={(event) => setOpeningOffset(Number(event.target.value))} /></label>
        <button className="secondary" type="submit" disabled={!chosenOpeningWall}>Добавить {activeTool === 'door' ? 'дверь' : 'окно'}</button>
      </form>}
      {instruction && <div className="plan-instruction">
        <p role="status">{instruction}</p>
        <button type="button" className="text-button" onClick={() => chooseTool('select')}>Отмена</button>
      </div>}
    </>}
    <div className="plan-canvas-wrap">
      <svg ref={svgRef} className={`plan-canvas ${editing ? 'is-editing' : ''}`} viewBox={`${centerX - viewWidth / 2} ${centerZ - viewDepth / 2} ${viewWidth} ${viewDepth}`} tabIndex="0" role="group" aria-label="План этажа. Стрелки перемещают курсор на 10 сантиметров, Enter размещает выбранный объект" onKeyDown={keyboard}
        onPointerDown={(event) => {
          suppressClick.current = false
          if (activeTool !== 'rectangle' || draftPoints.length) return
          const point = pointFromEvent(event)
          rectangleRef.current = point
          setDraftPoints([point])
          setHoverPoint(point)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={movePointer} onPointerUp={endDrag} onPointerCancel={() => { dragRef.current = null; rectangleRef.current = null; setPreview(null); setDraftPoints([]) }}
        onClick={(event) => { if (suppressClick.current) { suppressClick.current = false; return } if (event.target === event.currentTarget || event.target.dataset.background) actAt(pointFromEvent(event)) }}
        onDragOver={(event) => { if (editing) event.preventDefault() }} onDrop={(event) => { event.preventDefault(); if (editing) { const preset = event.dataTransfer.getData('application/find-my-thing-preset'); if (PRESETS.some((p) => p.id === preset)) placeFurniture(pointFromEvent(event), preset) } }}>
        <defs>
          <pattern id="map-plan-step" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M10 0H0V10" fill="none" stroke="#ccdbe9" strokeWidth=".75" /></pattern>
          <pattern id="map-plan-grid" width="50" height="50" patternUnits="userSpaceOnUse">
            <rect width="50" height="50" fill="url(#map-plan-step)" />
            <path d="M50 0H0V50" fill="none" stroke="#afc7dc" strokeWidth="1.5" />
          </pattern>
        </defs>
        <rect data-background="true" x={centerX - viewWidth * 4} y={centerZ - viewDepth * 4} width={viewWidth * 8} height={viewDepth * 8} fill="url(#map-plan-grid)" />
        {rooms.map((room) => {
          const points = roomPoints(visibleModel, room)
          const center = points.length ? { x: points.reduce((s, p) => s + p.x, 0) / points.length, z: points.reduce((s, p) => s + p.z, 0) / points.length } : { x: 0, z: 0 }
          return <g key={room.id}><polygon points={asPoints(points)} className={`plan-room ${selectedId === room.id ? 'active' : ''} ${issueIds.has(room.id) ? 'invalid' : ''}`} onClick={(event) => { event.stopPropagation(); if (activeTool === 'select') onSelect(room.id); else actAt(pointFromEvent(event)) }} />{!showFocus && <text x={center.x} y={center.z} className="plan-room-name">{room.name}</text>}</g>
        })}
        {walls.map((wall) => {
          const [a, b] = wallPoints(visibleModel, wall)
          if (!a || !b) return null
          return <line key={wall.id} x1={a.x} y1={a.z} x2={b.x} y2={b.z} strokeWidth={wall.thickness || 12} className={`plan-wall ${selectedId === wall.id ? 'active' : ''} ${issueIds.has(wall.id) ? 'invalid' : ''}`} onPointerDown={(event) => { if (activeTool === 'select') startDrag(event, 'wall', wall) }} onClick={(event) => { event.stopPropagation(); if (activeTool === 'door' || activeTool === 'window') addOpening(event, wall); else if (activeTool !== 'select') actAt(pointFromEvent(event)) }} />
        })}
        {visibleModel.openings.map((opening) => {
          const wall = walls.find((w) => w.id === opening.wallId)
          const [a, b] = wall ? wallPoints(visibleModel, wall) : []
          if (!a || !b) return null
          const length = Math.hypot(b.x - a.x, b.z - a.z)
          const angle = Math.atan2(b.z - a.z, b.x - a.x) * 180 / Math.PI
          const x = a.x + (b.x - a.x) * opening.offset / length, z = a.z + (b.z - a.z) * opening.offset / length
          const width = opening.width
          const hinge = opening.hinge === 'right' ? width : 0
          const sign = opening.swing === 'outward' ? -1 : 1
          return <g key={opening.id} transform={`translate(${x} ${z}) rotate(${angle})`} className={`plan-opening ${selectedId === opening.id ? 'active' : ''} ${issueIds.has(opening.id) ? 'invalid' : ''}`} onClick={(event) => { event.stopPropagation(); onSelect(opening.id) }}>
            <path d={`M0 0H${width}`} stroke="#f8fbff" strokeWidth={(wall.thickness || 12) + 2} />
            {opening.type === 'window' ? <path d={`M0 -4H${width}M0 4H${width}M0 -9V9M${width} -9V9`} /> : opening.swing === 'sliding' ? <path d={`M0 -4H${width}M0 4H${width}M${width * .2} -14H${width * .8}M${width * .65} -21L${width * .8} -14L${width * .65} -7`} /> : <><path d={`M${hinge} 0v${sign * width}`} /><path d={`M${hinge === 0 ? width : 0} 0 A${width} ${width} 0 0 ${hinge === 0 ? (sign > 0 ? 1 : 0) : (sign > 0 ? 0 : 1)} ${hinge} ${sign * width}`} strokeDasharray="5 5" /></>}
          </g>
        })}
        {furniture.map((object) => <g key={object.id} transform={`translate(${object.x} ${object.z}) rotate(${-object.rotation})`} className={`plan-furniture ${selectedId === object.id || focusedFurniture?.id === object.id ? 'active' : ''} ${issueIds.has(object.id) ? 'invalid' : ''}`} onPointerDown={(event) => { if (activeTool === 'select') startDrag(event, 'furniture', object) }} onClick={(event) => { event.stopPropagation(); if (activeTool === 'select') onSelect(object.id); else actAt(pointFromEvent(event)) }}>
          <rect x={-object.width / 2} y={-object.depth / 2} width={object.width} height={object.depth} fill={MATERIALS.find((m) => m.id === object.material)?.color || '#d8b98d'} />
          <path className="plan-facade" d={`M${-object.width / 2 + 5} ${object.depth / 2 - 4}H${object.width / 2 - 5}`} />
          <path className="plan-front" d={`M-7 ${object.depth / 2 + 6}L0 ${object.depth / 2 + 13}L7 ${object.depth / 2 + 6}`} />
          <title>{inventoryTitle(object)}</title>
          {(!inside || focusedFurniture.id !== object.id) && <text transform={`rotate(${object.rotation})`} textAnchor="middle" dominantBaseline="central">{object.boxId ? `№${visibleModel.boxes?.find((box) => box.id === object.boxId)?.number || '…'}` : object.number ? `№${object.number}` : '+'}</text>}
        </g>)}
        {inside && <g className="plan-place-marker" transform={`translate(${targetPlacement.x} ${targetPlacement.z}) rotate(${-targetPlacement.rotation})`}>
          <rect x={-targetPlacement.width / 2} y={-targetPlacement.depth / 2} width={targetPlacement.width} height={targetPlacement.depth} />
        </g>}
        {inside && <text className="plan-cabinet-number" x={focusedFurniture.x} y={focusedFurniture.z} textAnchor="middle" dominantBaseline="central">{focusedFurniture.number ? `№${focusedFurniture.number}` : '+'}</text>}
        {visibleModel.stairs.filter((s) => s.fromFloorId === floorId || s.toFloorId === floorId).map((stair) => {
          const from = stair.fromFloorId === floorId
          const x = from ? stair.fromX : stair.toX, z = from ? stair.fromZ : stair.toZ
          const floor = model.floors.find((f) => f.id === (from ? stair.toFloorId : stair.fromFloorId))
          return <g key={stair.id} className={`plan-stairs ${selectedId === stair.id ? 'active' : ''}`} transform={`translate(${x} ${z}) rotate(${-stair.rotation || 0})`} onClick={(event) => { event.stopPropagation(); if (activeTool === 'select') { onSelect(stair.id); if (!editing) onFloorChange?.(floor?.id, { x: from ? stair.toX : stair.fromX, z: from ? stair.toZ : stair.fromZ }) } else actAt(pointFromEvent(event)) }}>
            <rect x={-stair.width / 2} y="-50" width={stair.width} height="100" />
            {[-30, -10, 10, 30].map((y) => <path key={y} d={`M${-stair.width / 2} ${y}H${stair.width / 2}`} />)}<path d="M0 35V-35M-9 -24L0 -35L9 -24" /><text x="0" y="72" textAnchor="middle">{floor?.name || 'Лестница'}</text>
          </g>
        })}
        {editing && activeTool === 'select' && vertices.filter((v) => editableVertexIds.has(v.id)).map((vertex) => <circle key={vertex.id} cx={vertex.x} cy={vertex.z} r="8" className="plan-vertex" onPointerDown={(event) => startDrag(event, 'vertex', vertex)} onClick={(event) => event.stopPropagation()} />)}
        {temporary.length > 0 && <polygon points={asPoints(temporary)} className="plan-drawing" />}
        {draftPoints.map((point, index) => <circle key={index} cx={point.x} cy={point.z} r="6" fill="#234e78" pointerEvents="none" />)}
        {targetText && targetPlacement?.floorId === floorId && <g className="plan-inventory-marker" transform={`translate(${markerPoint.x} ${markerPoint.z})`}>
          <circle r="5" />
          <path d="M0 5V24" />
          <rect x={-Math.max(28, targetText.length * 5 + 9)} y="23" width={Math.max(56, targetText.length * 10 + 18)} height="28" rx="6" />
          <text x="0" y="37" textAnchor="middle" dominantBaseline="central">{targetText}</text>
        </g>}
        {showFocus && focusPoint && !focusedFurniture && <g className="plan-place-marker"><circle cx={focusPoint.x} cy={focusPoint.z} r="14" /><text x={focusPoint.x} y={focusPoint.z + 32} textAnchor="middle">Выход лестницы</text></g>}
        {editing && activeTool !== 'select' && <g className="plan-cursor"><path d={`M${cursor.x - 9} ${cursor.z}H${cursor.x + 9}M${cursor.x} ${cursor.z - 9}V${cursor.z + 9}`} /></g>}
      </svg>
      {editing && activeTool === 'rectangle' && draftPoints.length > 0 && hoverPoint && <output className="plan-size">{Math.abs(hoverPoint.x - draftPoints[0].x)} × {Math.abs(hoverPoint.z - draftPoints[0].z)} см</output>}
      <div className="plan-zoom"><button type="button" className="secondary" aria-label="Отдалить план" onClick={() => setZoom(Math.max(.5, zoom / 1.4))}>−</button><button type="button" className="secondary" onClick={() => { setZoom(1); setOverviewKey(focusKey) }}>Весь этаж</button><button type="button" className="secondary" aria-label="Приблизить план" onClick={() => setZoom(Math.min(5, zoom * 1.4))}>+</button></div>
    </div>
    {editing && activeTool === 'polygon' && draftPoints.length > 0 && <div className="map-actions">
      <button type="button" className="secondary" onClick={() => { setDraftPoints(draftPoints.slice(0, -1)); setMessage('') }}>Убрать угол</button>
      {draftPoints.length >= 3 && <button type="button" className="primary" onClick={() => commitRoom(draftPoints)}>Замкнуть контур</button>}
    </div>}
    {editing && selectedFurniture && activeTool === 'select' && <form className="plan-placement-fields" onSubmit={(event) => {
        event.preventDefault()
        if (!chosenSnapWall) return
        try {
          const snapped = snapFurnitureToWall(model, selectedFurniture, chosenSnapWall.id)
          onChange({ ...model, furniture: model.furniture.map((object) => object.id === selectedFurniture.id ? snapped : object) })
          setMessage('Мебель развёрнута фасадом в комнату и установлена у стены')
        } catch (error) { setMessage(error.message) }
      }}>
        <label>Стена для мебели<select aria-label="Стена для мебели" value={chosenSnapWall?.id || ''} onChange={(event) => setSnapWallId(event.target.value)}>{furnitureWalls.map((wall, index) => <option key={wall.id} value={wall.id}>{wallLabel(wall, index)}</option>)}</select></label>
        <button className="secondary" type="submit" disabled={!chosenSnapWall}>Привязать к стене</button>
      </form>}
    {focusedFurniture && activeTool === 'select' && <CabinetFront model={visibleModel} furniture={focusedFurniture} target={targetPlacement} onSelect={onSelect} />}
    {message && <p role="status" className="plan-message">{message}</p>}
    {!rooms.length && activeTool === 'select' && <p className="plan-empty">{editing ? 'Выберите «Комната» и отметьте её углы на плане.' : 'На этом этаже пока нет помещений.'}</p>}
  </div>
}

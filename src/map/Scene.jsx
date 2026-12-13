import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { BoxGeometry, CanvasTexture, DoubleSide, EdgesGeometry, LineBasicMaterial, MeshStandardMaterial, Object3D, Shape, ShapeGeometry, SRGBColorSpace, Vector3 } from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { MATERIALS, roomPoints, wallPoints } from '../../shared/room-map.js'
import { CM, floorBounds, focusOccluders, focusView, furnitureParts, labelPoint, labelRotations, rotatePoint, sceneIndex, scenePlacement, wallPieces } from './scene-model.js'
import { patchEntity } from './map-model.js'
import './scene.css'

const cube = new BoxGeometry(1, 1, 1)
const cubeEdges = new EdgesGeometry(cube)
const outlineMaterial = new LineBasicMaterial({ color: '#1558a0', depthTest: false })
const materials = new Map()

function surface(color, transparent = false, metal = false) {
  const key = `${color}-${transparent}-${metal}`
  if (!materials.has(key)) {
    materials.set(key, new MeshStandardMaterial({ color, roughness: metal ? 0.4 : 0.8, metalness: metal ? 0.6 : 0,
      transparent, opacity: transparent ? 0.2 : 1, depthWrite: !transparent, side: DoubleSide }))
  }
  return materials.get(key)
}

function Block({ position, size, color = '#d7e0e9', material, selected = false, transparent = false, ...props }) {
  return <group position={position} {...props}>
    <mesh geometry={cube} material={material || surface(color, transparent)} scale={size} dispose={null} />
    {selected && <lineSegments geometry={cubeEdges} material={outlineMaterial} scale={size.map((value) => value + 0.015)} renderOrder={10} dispose={null} />}
  </group>
}

function TextMarker({ text, position, color = '#234e78', size = 0.45 }) {
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 96
    const context = canvas.getContext('2d')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.strokeStyle = color
    context.lineWidth = 8
    context.strokeRect(4, 4, 248, 88)
    context.fillStyle = color
    context.font = 'bold 48px Manrope, sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(String(text).slice(0, 12), 128, 51, 230)
    const next = new CanvasTexture(canvas)
    next.colorSpace = SRGBColorSpace
    return next
  }, [text, color])
  useEffect(() => () => texture.dispose(), [texture])
  return <sprite position={position} scale={[size * 2.66, size, 1]} renderOrder={20}>
    <spriteMaterial map={texture} depthTest={false} depthWrite={false} />
  </sprite>
}

function RoomSurface({ model, room, selected, onSelect }) {
  const geometry = useMemo(() => {
    const points = roomPoints(model, room)
    const shape = new Shape()
    points.forEach((point, index) => {
      const x = point.x ?? point[0]
      const z = point.z ?? point[1]
      if (index === 0) shape.moveTo(x * CM, -z * CM)
      else shape.lineTo(x * CM, -z * CM)
    })
    shape.closePath()
    return new ShapeGeometry(shape)
  }, [model, room])
  useEffect(() => () => geometry.dispose(), [geometry])
  return <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.015, 0]} material={surface(selected ? '#d9e8f7' : '#e8edf2')}
    onClick={(event) => { if (event.delta > 5) return; event.stopPropagation(); onSelect?.(room.id) }} />
}

function Wall({ model, wall, ceilingHeight, transparent, onSelect }) {
  const points = wallPoints(model, wall)
  if (points.length !== 2 || !points[0] || !points[1]) return null
  const [a, b] = points
  const dx = b.x - a.x
  const dz = b.z - a.z
  const length = Math.hypot(dx, dz)
  const rotation = -Math.atan2(dz, dx)
  const openings = (model.openings || []).filter((opening) => opening.wallId === wall.id)
  const thickness = (wall.thickness || 12) * CM
  return <group position={[a.x * CM, 0, a.z * CM]} rotation={[0, rotation, 0]}>
    {wallPieces(length, ceilingHeight, openings).map((piece, index) => <Block key={index}
      position={[piece.x * CM, piece.y * CM, 0]} size={[piece.width * CM, piece.height * CM, thickness]}
      color="#c9d2dc" transparent={transparent} onClick={(event) => { if (transparent || event.delta > 5) return; event.stopPropagation(); onSelect?.(wall.id) }} />)}
    {openings.map((opening) => <group key={opening.id} position={[(opening.offset + opening.width / 2) * CM, (opening.sill || 0) * CM, 0]}
      onClick={(event) => { if (transparent || event.delta > 5) return; event.stopPropagation(); onSelect?.(opening.id) }}>
      {opening.type === 'window' ? <>
        <Block position={[0, opening.height * CM / 2, 0]} size={[opening.width * CM, opening.height * CM, 0.025]} color="#8ab5ce" transparent />
        {[-1, 1].map((side) => <Block key={side} position={[side * opening.width * CM / 2, opening.height * CM / 2, 0]}
          size={[0.035, opening.height * CM, thickness + 0.03]} color="#f6f9fc" />)}
        {[0, 1].map((top) => <Block key={top} position={[0, top * opening.height * CM, 0]}
          size={[opening.width * CM + 0.04, 0.035, thickness + 0.03]} color="#f6f9fc" />)}
        <Block position={[0, opening.height * CM / 2, 0]} size={[0.025, opening.height * CM, thickness]} color="#f6f9fc" />
      </> : opening.swing === 'sliding' ? <>
        <Block position={[-opening.width * CM / 4, opening.height * CM / 2, -0.035]}
          size={[opening.width * CM / 2, opening.height * CM, 0.035]} color="#b9c9d8" transparent={transparent} />
        <Block position={[opening.width * CM / 4, opening.height * CM / 2, 0.035]}
          size={[opening.width * CM / 2, opening.height * CM, 0.035]} color="#a6b8c9" transparent={transparent} />
        <Block position={[0, opening.height * CM + 0.025, 0]} size={[opening.width * CM + 0.1, 0.035, 0.12]} color="#5b6876" />
      </> : <group position={[(opening.hinge === 'right' ? 1 : -1) * opening.width * CM / 2, 0, 0]}
        rotation={[0, (opening.hinge === 'right' ? -1 : 1) * (opening.swing === 'outward' ? -1 : 1) * Math.PI / 3, 0]}>
        <Block position={[(opening.hinge === 'right' ? -1 : 1) * opening.width * CM / 2, opening.height * CM / 2, 0]}
          size={[opening.width * CM, opening.height * CM, 0.035]} color="#b9c9d8" transparent={transparent} />
      </group>}
    </group>)}
  </group>
}

function InstancedBoards({ parts, material, onSelect }) {
  const mesh = useRef(null)
  const { invalidate } = useThree()
  useLayoutEffect(() => {
    const transform = new Object3D()
    parts.forEach((part, index) => {
      transform.position.set(...part.position)
      transform.scale.set(...part.size)
      transform.rotation.set(0, part.rotation, 0)
      transform.updateMatrix()
      mesh.current.setMatrixAt(index, transform.matrix)
    })
    mesh.current.instanceMatrix.needsUpdate = true
    mesh.current.computeBoundingSphere()
    invalidate()
  }, [parts, invalidate])
  useEffect(() => {
    const instance = mesh.current
    return () => instance.dispose()
  }, [])
  return <instancedMesh ref={mesh} args={[cube, material, parts.length]} dispose={null}
    onClick={(event) => {
      if (event.delta > 5 || event.instanceId == null) return
      const part = parts[event.instanceId]
      if (part.ghost) return
      event.stopPropagation()
      onSelect?.(part.id)
    }} />
}

function FurnitureScene({ model, floorId, index, activeId, opened, occluders, onSelect, focusId }) {
  const { furniture, batches } = useMemo(() => {
    const furniture = (model.furniture || []).filter((entry) => index.get(entry.roomId)?.floorId === floorId)
    const children = new Map()
    for (const place of model.places || []) {
      const placement = scenePlacement(model, place.id, index)
      if (!placement || placement.floorId !== floorId) continue
      if (!children.has(placement.furnitureId)) children.set(placement.furnitureId, [])
      children.get(placement.furnitureId).push({ place, placement })
    }
    const batches = new Map()
    const selected = scenePlacement(model, activeId, index)
    for (const item of furniture) {
      const color = MATERIALS.find((entry) => entry.id === item.material)?.color || '#c5ad8b'
      const ghost = occluders.has(item.id)
      const body = surface(color, ghost, item.material === 'metal')
      for (const part of furnitureParts(item, children.get(item.id) || [], opened.has(item.id))) {
        const highlighted = part.tone === 'body' && (selected?.id === item.id || selected?.id === part.id)
        const material = highlighted ? surface('#64b5ed', ghost) : part.tone === 'body' ? body : surface(part.tone === 'front' ? '#234e78' : '#5b6876', ghost)
        if (!batches.has(material)) batches.set(material, [])
        const offset = rotatePoint(part.position[0], part.position[2], item.rotation)
        batches.get(material).push({ ...part, ghost, position: [(item.x + offset.x) * CM, ((item.y || 0) + part.position[1]) * CM, (item.z + offset.z) * CM],
          size: part.size.map((value) => value * CM), rotation: (item.rotation || 0) * Math.PI / 180 })
      }
    }
    return { furniture, batches: [...batches].map(([material, parts]) => ({ material, parts })) }
  }, [model, floorId, index, opened, occluders, activeId])
  const selected = scenePlacement(model, activeId, index, opened)
  return <>
    {batches.map(({ material, parts }) => <InstancedBoards key={`${material.uuid}-${parts.length}`} parts={parts} material={material} onSelect={onSelect} />)}
    {furniture.filter((item) => (!focusId || focusId === item.id) && !occluders.has(item.id) && item.id !== activeId && !(item.boxId && item.boxId === activeId)).map((item) => <TextMarker key={item.id} text={item.boxId ? `№${index.get(item.boxId)?.number || '…'}` : item.number ? `№${item.number}` : 'Новый'}
      position={[item.x * CM, ((item.y || 0) + item.height + 20) * CM, item.z * CM]} size={0.22} />)}
    {(model.places || []).filter((place) => place.number && place.id !== activeId).map((place) => {
      const location = scenePlacement(model, place.id, index, opened)
      if (!location || location.floorId !== floorId || !opened.has(location.furnitureId) || occluders.has(location.furnitureId) || (focusId && focusId !== location.furnitureId)) return null
      const point = labelPoint(location, place.labelMarker)
      return <TextMarker key={place.id} text={`№${place.number}`} position={[point.x * CM, point.y * CM, point.z * CM + 0.02]} size={0.1} />
    })}
    {selected?.floorId === floorId && (selected.kind !== 'boxes' || furniture.some((item) => item.boxId === activeId)) && <group position={[selected.x * CM, (selected.y + selected.height / 2) * CM, selected.z * CM]}
      rotation={[0, selected.rotation * Math.PI / 180, 0]}>
      <lineSegments geometry={cubeEdges} material={outlineMaterial} scale={[selected.width * CM + 0.025, selected.height * CM + 0.025, selected.depth * CM + 0.025]} renderOrder={10} dispose={null} />
    </group>}
  </>
}

function StoredBoxes({ model, floorId, index, activeId, opened, occluders, onSelect }) {
  return (model.boxes || []).map((box) => {
    if ((model.furniture || []).some((furniture) => furniture.boxId === box.id)) return null
    const placement = scenePlacement(model, box.id, index, opened)
    if (!placement || placement.floorId !== floorId || occluders.has(placement.furnitureId)) return null
    const closed = !opened.has(placement.furnitureId) && ['cabinet-single', 'cabinet-double', 'nightstand'].includes(index.get(placement.furnitureId)?.presetId)
    if (closed) return null
    return <group key={box.id} position={[placement.x * CM, placement.y * CM, placement.z * CM]} rotation={[0, placement.rotation * Math.PI / 180, 0]}
      onClick={(event) => { if (event.delta > 5) return; event.stopPropagation(); onSelect?.(box.id) }}>
      <Block position={[0, placement.height * CM / 2, 0]} size={[placement.width * CM, placement.height * CM, placement.depth * CM]} color="#c2a277" selected={activeId === box.id} />
      <Block position={[0, placement.height * CM + 0.005, 0]} size={[placement.width * CM + 0.015, 0.018, placement.depth * CM + 0.015]} color="#d7b78a" />
      {activeId !== box.id && <TextMarker text={`№${box.number || box.box_id}`} position={[0, placement.height * CM / 2, placement.depth * CM / 2 + 0.025]} size={0.14} />}
    </group>
  })
}

function Staircase({ stair, floorId, editing, onFloorChange, onSelect, showLabel }) {
  const from = stair.fromFloorId === floorId
  const x = from ? stair.fromX : stair.toX
  const z = from ? stair.fromZ : stair.toZ
  const width = (stair.width || 90) * CM
  return <group position={[x * CM, 0, z * CM]} rotation={[0, (stair.rotation || 0) * Math.PI / 180, 0]}
    onClick={(event) => {
      if (event.delta > 5) return
      event.stopPropagation()
      if (editing) onSelect?.(stair.id)
      else onFloorChange?.(from ? stair.toFloorId : stair.fromFloorId, { x: from ? stair.toX : stair.fromX, z: from ? stair.toZ : stair.fromZ })
    }}>
    {stair.presetId === 'marker' ? <Block position={[0, 0.02, 0]} size={[width, 0.04, width]} color="#a6b8c9" />
      : Array.from({ length: 8 }, (_, step) => <Block key={step} position={[0, (step + 1) * 0.045, (step - 3.5) * 0.18]}
        size={[width, (step + 1) * 0.09, 0.18]} color="#a6b8c9" />)}
    {showLabel && <TextMarker text={from ? '↑ Этаж' : '↓ Этаж'} position={[0, 1.15, 0]} size={0.22} />}
  </group>
}

function TargetMarker({ placement, marker }) {
  const point = labelPoint(placement, marker)
  const sticker = marker?.sticker && marker.type !== 'item'
  const face = marker?.face || 'front'
  const width = Math.min(0.16, (face === 'left' || face === 'right' ? placement.depth : placement.width) * CM * 0.8)
  const height = Math.min(0.12, (face === 'top' || face === 'bottom' ? placement.depth : placement.height) * CM * 0.8)
  const rotations = labelRotations(placement, face)
  return <group position={[point.x * CM, point.y * CM, point.z * CM]}>
    {sticker ? <group rotation={rotations.object}><group rotation={rotations.face}>
      <mesh renderOrder={21}><boxGeometry args={[width, height, 0.012]} /><meshBasicMaterial color="#1558a0" depthTest={false} /></mesh>
      <mesh position={[0, 0, 0.008]} renderOrder={22}><boxGeometry args={[width * 0.8, height * 0.75, 0.005]} /><meshBasicMaterial color="#ffffff" depthTest={false} /></mesh>
    </group></group> : <mesh renderOrder={21}><sphereGeometry args={[0.045, 12, 8]} /><meshBasicMaterial color="#1558a0" depthTest={false} /></mesh>}
    <TextMarker text={`${sticker ? 'QR ' : ''}№${marker?.number || placement.number || '…'}`} position={[0, 0.2, 0]} size={0.2} />
    {marker?.type === 'item' && placement.number && <TextMarker text={`№${placement.number}`} position={[0, -0.07, 0]} size={0.12} />}
  </group>
}

function StorageScene({ model, floorId, index, activeId, opened, focus, focusedView, marker, onSelect }) {
  const { camera, size } = useThree()
  // Use exactly the same projection as CameraControls, including portrait canvases.
  const aspect = size.width / size.height
  const fov = camera.getEffectiveFOV()
  const occluders = useMemo(() => focusedView ? focusOccluders(model, floorId, focus, aspect, fov) : new Set(), [model, floorId, focus, focusedView, aspect, fov])
  const placement = scenePlacement(model, activeId, index, opened)
  return <>
    <FurnitureScene model={model} floorId={floorId} index={index} activeId={activeId} opened={opened} occluders={occluders} onSelect={onSelect} focusId={focusedView ? focus?.furnitureId : null} />
    <StoredBoxes model={model} floorId={floorId} index={index} activeId={activeId} opened={opened} occluders={occluders} onSelect={onSelect} />
    {placement?.floorId === floorId && <TargetMarker placement={placement} marker={marker} />}
  </>
}

function HeightHandle({ model, id, index, opened, onChange, onDragging }) {
  const placement = scenePlacement(model, id, index, opened)
  const object = index.get(id)
  const [delta, setDelta] = useState(0)
  const drag = useRef(null)
  const { camera, size } = useThree()
  if (!placement || !['furniture', 'places'].includes(object?.kind)) return null
  const isPlace = object.kind === 'places'
  const isWallShelf = object.presetId === 'wall-shelf'
  const field = (isPlace && object.type !== 'section') || isWallShelf ? 'y' : 'height'
  const parentHeight = isPlace ? index.get(object.parentId)?.height : index.get(placement.floorId)?.ceilingHeight
  const min = field === 'y' ? 0 : 1
  const max = Math.max(min, (parentHeight ?? Infinity) - (field === 'y' ? object.height : object.y))
  const displayedHeight = isWallShelf ? object.y + object.height : object[field] || 0
  const handleOffset = rotatePoint(placement.width / 2 + 12, 0, placement.rotation)
  const finish = (event) => {
    if (!drag.current) return
    event.stopPropagation()
    event.target.releasePointerCapture(event.pointerId)
    const movement = drag.current.movement
    drag.current = null
    setDelta(0)
    onDragging(false)
    if (!movement) return
    const value = object[field] + movement
    const next = patchEntity(model, isPlace ? 'places' : 'furniture', id, { [field]: value })
    onChange?.(next)
  }
  return <group position={[(placement.x + handleOffset.x) * CM, (placement.y + placement.height + delta) * CM + 0.14, (placement.z + handleOffset.z) * CM]}>
    <mesh onClick={(event) => event.stopPropagation()} onPointerDown={(event) => {
      event.stopPropagation()
      event.target.setPointerCapture(event.pointerId)
      const distance = camera.position.distanceTo(new Vector3(placement.x * CM, placement.y * CM, placement.z * CM))
      drag.current = { clientY: event.nativeEvent.clientY, movement: 0, scale: distance * 100 / size.height }
      onDragging(true)
    }} onPointerMove={(event) => {
      if (!drag.current) return
      event.stopPropagation()
      const desired = object[field] + Math.round((drag.current.clientY - event.nativeEvent.clientY) * drag.current.scale)
      const movement = Math.max(min, Math.min(max, desired)) - object[field]
      drag.current.movement = movement
      setDelta(movement)
    }} onPointerUp={finish} onPointerCancel={(event) => {
      if (!drag.current) return
      drag.current.movement = 0
      finish(event)
    }}>
      <coneGeometry args={[0.09, 0.2, 12]} /><meshBasicMaterial color="#1558a0" depthTest={false} />
    </mesh>
    <TextMarker text={`${Math.round(displayedHeight + delta)} см`} position={[0, -0.22, 0]} size={0.15} />
  </group>
}

function CameraControls({ bounds, focus, focusKey, showAllKey, command, dragging }) {
  const { camera, gl, invalidate, size } = useThree()
  const controls = useMemo(() => new OrbitControls(camera, gl.domElement), [camera, gl])
  const desired = useRef(null)
  useEffect(() => {
    controls.maxPolarAngle = Math.PI / 2 - 0.03
    controls.minDistance = 0.4
    controls.maxDistance = 90
    controls.enableDamping = true
    controls.dampingFactor = 0.12
    controls.addEventListener('change', invalidate)
    const cancelFocus = () => { desired.current = null }
    controls.addEventListener('start', cancelFocus)
    return () => { controls.removeEventListener('change', invalidate); controls.removeEventListener('start', cancelFocus); controls.dispose() }
  }, [controls, invalidate])
  useEffect(() => { controls.enabled = !dragging }, [controls, dragging])
  useEffect(() => {
    const target = new Vector3(bounds.x * CM, 0, bounds.z * CM)
    const distance = Math.max(bounds.width, bounds.depth) * CM * 1.05 / Math.min(1, camera.aspect) + 2
    controls.target.copy(target)
    camera.position.copy(target).add(new Vector3(distance * 0.7, distance * 0.85, distance))
    controls.update()
    desired.current = null
    invalidate()
  }, [bounds.x, bounds.z, bounds.width, bounds.depth, showAllKey, controls, camera, invalidate, size.width, size.height])
  useEffect(() => {
    if (!focus) return
    const view = focusView(focus, camera.aspect, camera.getEffectiveFOV())
    const target = new Vector3(view.target.x * CM, view.target.y * CM, view.target.z * CM)
    const position = new Vector3(view.position.x * CM, view.position.y * CM, view.position.z * CM)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      controls.target.copy(target)
      camera.position.copy(position)
      controls.update()
      desired.current = null
    } else desired.current = { target, position }
    invalidate()
    // Reframe a resized cabinet, but leave the camera alone for edits to its contents.
  }, [focusKey, focus?.width, focus?.depth, focus?.height, focus?.y, controls, camera, invalidate, size.width, size.height])
  useEffect(() => {
    if (!command) return
    desired.current = null
    const offset = camera.position.clone().sub(controls.target)
    if (command.type === 'zoomIn') offset.multiplyScalar(0.8)
    if (command.type === 'zoomOut') offset.multiplyScalar(1.25)
    if (command.type === 'left' || command.type === 'right') offset.applyAxisAngle(new Vector3(0, 1, 0), command.type === 'left' ? -Math.PI / 6 : Math.PI / 6)
    if (command.type === 'up' || command.type === 'down') offset.y = Math.max(0.2, offset.y + (command.type === 'up' ? 0.5 : -0.5))
    camera.position.copy(controls.target).add(offset)
    controls.update()
    invalidate()
  }, [command, controls, camera, invalidate])
  useFrame((_, delta) => {
    if (desired.current) {
      const factor = 1 - Math.exp(-delta * 9)
      camera.position.lerp(desired.current.position, factor)
      controls.target.lerp(desired.current.target, factor)
      if (camera.position.distanceTo(desired.current.position) < 0.005) desired.current = null
      invalidate()
    }
    controls.update()
  })
  return null
}

function ContextMonitor({ onUnavailable }) {
  const { gl } = useThree()
  useEffect(() => {
    const lost = (event) => { event.preventDefault(); onUnavailable() }
    gl.domElement.addEventListener('webglcontextlost', lost)
    return () => gl.domElement.removeEventListener('webglcontextlost', lost)
  }, [gl, onUnavailable])
  return null
}

class SceneBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onUnavailable?.() }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

export default function Scene({ model, floorId, selectedId, targetId, focusId, focusKey, focusPoint, onSelect, onFloorChange, onChange,
  editing = false, marker, showAllKey, onUnavailable }) {
  const [unavailable, setUnavailable] = useState(false)
  const [opened, setOpened] = useState(new Set())
  const [transparentWalls, setTransparentWalls] = useState(true)
  const [dragging, setDragging] = useState(false)
  const [overview, setOverview] = useState(0)
  const [focusedView, setFocusedView] = useState(true)
  const [command, setCommand] = useState(null)
  const index = useMemo(() => sceneIndex(model), [model])
  const bounds = useMemo(() => floorBounds(model, floorId), [model, floorId])
  const activeId = targetId || selectedId
  const placement = scenePlacement(model, activeId, index)
  const requestedFocus = placement || scenePlacement(model, focusId, index)
  const frontFocus = focusPoint && Number.isFinite(focusPoint.x) && Number.isFinite(focusPoint.z)
    ? { ...focusPoint, y: 0, width: 140, height: 170, depth: 140, rotation: 0 }
    : requestedFocus?.furnitureId ? scenePlacement(model, requestedFocus.furnitureId, index) : requestedFocus
  const floor = (model.floors || []).find((entry) => entry.id === floorId)
  const activeFurniture = placement?.furnitureId
  const objectQR = marker?.sticker && marker.type !== 'item'
  const sideAngle = objectQR && ({ left: -60, right: 60, back: 180 })[marker.face]
  const focus = sideAngle && frontFocus ? { ...frontFocus, rotation: frontFocus.rotation + sideAngle } : frontFocus
  const exteriorQR = objectQR && activeFurniture === activeId
  const unavailableCallback = useRef(onUnavailable)
  unavailableCallback.current = onUnavailable
  const fail = useMemo(() => () => { setUnavailable(true); unavailableCallback.current?.() }, [])
  useEffect(() => {
    if (!activeFurniture) return
    if (exteriorQR) setOpened((current) => {
      const next = new Set(current)
      next.delete(activeFurniture)
      return next
    })
    else if (activeFurniture !== activeId) setOpened((current) => current.has(activeFurniture) ? current : new Set([...current, activeFurniture]))
  }, [activeFurniture, activeId, focusKey, exteriorQR])
  useEffect(() => { setFocusedView(false) }, [showAllKey])
  useEffect(() => { setFocusedView(Boolean(focus)) }, [focusKey, focusId])
  const selectObject = (id) => {
    const furnitureId = scenePlacement(model, id, index)?.furnitureId
    if (furnitureId && furnitureId !== id) setOpened((current) => current.has(furnitureId) ? current : new Set([...current, furnitureId]))
    onSelect?.(id, true)
  }
  const fallback = <div className="map-scene-fallback" role="status">
    <strong>3D недоступен на этом устройстве</strong>
    <p>Откройте план сверху. Адрес, поиск и список мест доступны в панели карты.</p>
    <button className="secondary" onClick={() => onUnavailable?.()}>Открыть план</button>
  </div>
  return <section className="map-scene" aria-label={`3D · ${floor?.name || 'Этаж'}`}>
    <div className="map-scene-tools">
      <button className="secondary" onClick={() => { setOverview((value) => value + 1); setFocusedView(false) }}>Весь этаж</button>
      <button className="secondary" aria-pressed={transparentWalls} onClick={() => setTransparentWalls((value) => !value)}>Прозрачные стены</button>
      {activeFurniture && <button className="secondary" aria-pressed={opened.has(activeFurniture)} onClick={() => setOpened((current) => {
        const next = new Set(current)
        if (next.has(activeFurniture)) next.delete(activeFurniture)
        else next.add(activeFurniture)
        return next
      })}>{opened.has(activeFurniture) ? 'Закрыть мебель' : 'Открыть мебель'}</button>}
    </div>
    <div className="map-scene-canvas">
      {unavailable ? fallback : <SceneBoundary onUnavailable={fail} fallback={fallback}>
        <Canvas frameloop="demand" dpr={[1, 1.5]} camera={{ fov: 45, near: 0.05, far: 200 }} gl={{ antialias: true, powerPreference: 'low-power' }}
          fallback={<span>Карта хранения. Для выбора объектов используйте список мест.</span>}>
          <color attach="background" args={['#f3f6fa']} />
          <ambientLight intensity={1.4} />
          <hemisphereLight args={['#ffffff', '#b5c3d2', 1]} />
          <directionalLight position={[5, 12, 8]} intensity={2} />
          <CameraControls bounds={bounds} focus={focusedView ? focus : null} focusKey={`${focusKey}-${focusId}-${sideAngle || 0}`} showAllKey={`${overview}-${showAllKey}`} command={command} dragging={dragging} />
          <ContextMonitor onUnavailable={fail} />
          <gridHelper args={[Math.max(20, Math.ceil(Math.max(bounds.width, bounds.depth) * CM / 10) * 10 + 10), 40, '#c6d1de', '#e1e7ee']}
            position={[bounds.x * CM, -0.025, bounds.z * CM]} />
          {(model.rooms || []).filter((room) => room.floorId === floorId).map((room) => <RoomSurface key={room.id} model={model} room={room} selected={selectedId === room.id} onSelect={onSelect} />)}
          {(model.walls || []).filter((wall) => wall.floorId === floorId).map((wall) => <Wall key={wall.id} model={model} wall={wall}
            ceilingHeight={floor?.ceilingHeight || 270} transparent={transparentWalls} onSelect={onSelect} />)}
          <StorageScene model={model} floorId={floorId} index={index} activeId={activeId} opened={opened} focus={focus} focusedView={focusedView} marker={marker} onSelect={selectObject} />
          {(model.stairs || []).filter((stair) => stair.fromFloorId === floorId || stair.toFloorId === floorId).map((stair) => <Staircase key={stair.id}
            stair={stair} floorId={floorId} editing={editing} showLabel={!focusedView || !activeFurniture} onFloorChange={onFloorChange} onSelect={onSelect} />)}
          {focusPoint && <group position={[focusPoint.x * CM, 0.035, focusPoint.z * CM]}>
            <mesh rotation={[-Math.PI / 2, 0, 0]}><ringGeometry args={[0.2, 0.3, 32]} /><meshBasicMaterial color="#1558a0" side={DoubleSide} depthTest={false} /></mesh>
            <TextMarker text="Выход" position={[0, 0.6, 0]} size={0.22} />
          </group>}
          {editing && <HeightHandle model={model} id={selectedId} index={index} opened={opened} onChange={onChange} onDragging={setDragging} />}
        </Canvas>
      </SceneBoundary>}
      {!unavailable && <div className="map-scene-navigation" role="group" aria-label="Управление камерой">
        {[['left', '↶', 'Повернуть камеру влево'], ['right', '↷', 'Повернуть камеру вправо'], ['up', '↑', 'Поднять камеру'], ['down', '↓', 'Опустить камеру'], ['zoomIn', '+', 'Приблизить'], ['zoomOut', '−', 'Отдалить']].map(([type, text, label]) =>
          <button key={type} className="icon-button" aria-label={label} onClick={() => setCommand({ type, key: Date.now() })}>{text}</button>)}
      </div>}
    </div>
    <p className="map-scene-help">Выбор отмечен голубым цветом и синим контуром. Потяните для вращения, двумя пальцами меняйте масштаб и положение.{editing ? ' Синяя стрелка меняет высоту. Для выбора стены отключите прозрачность.' : ''}</p>
    {marker?.sticker && placement?.floorId === floorId && <p className="map-scene-label" role="status">{marker.type === 'item'
      ? `Наклейте QR №${marker.number} на сам предмет. Маркер показывает его место хранения.`
      : <><strong>QR №{marker.number} · {marker.hint}</strong><br />Синяя рамка показывает место на модели.{marker.type === 'shelf' && ' Если кромка узкая, закрепите на ней бирку с QR.'}</>}</p>}
  </section>
}

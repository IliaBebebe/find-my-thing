import { useEffect, useMemo, useState } from 'react'
import DescriptionAssistant from '../DescriptionAssistant.jsx'
import { request } from '../api.js'
import { TYPES, addressText, inventoryTitle } from '../inventory.js'
import { MATERIALS, canContainPlaces, copyFurniture, normalizeRotation, roomPoints, wallPoints } from '../../shared/room-map.js'
import { createPlace, descendants, patchEntity } from './map-model.js'
import LabelPlacementGuide from './LabelPlacementGuide.jsx'
import { defaultLabelMarker, labelFaceHint, labelStickerHint } from '../../shared/label-marker.js'

const fieldLabels = { title: 'Название', category: 'Категория', owner: 'Владелец', size: 'Размер', details: 'Описание' }
const labelFaces = [['front', 'Передняя грань'], ['left', 'Левая грань'], ['right', 'Правая грань'], ['top', 'Верхняя грань']]
const entryPath = (entry) => {
  const path = addressText(entry.address)
  return entry.address?.at(-1)?.number === entry.number ? path : [path, inventoryTitle(entry)].filter(Boolean).join(' → ')
}

function NumberField({ label, value, onChange, min, max, step = 1, normalize = (number) => number }) {
  const [text, setText] = useState(String(value ?? 0))
  useEffect(() => { setText(String(value ?? 0)) }, [value])
  return <label className="map-field"><span>{label}</span>
    <input type="number" step={step} min={min} max={max} value={text} onChange={(event) => setText(event.target.value)} onBlur={() => {
      if (!text.trim() || !Number.isFinite(Number(text))) { setText(String(value ?? 0)); return }
      const rounded = step === 1 ? Math.round(Number(text)) : Number(text)
      const committed = normalize(Math.max(min ?? -Number.MAX_SAFE_INTEGER, Math.min(max ?? Number.MAX_SAFE_INTEGER, rounded)))
      setText(String(committed))
      onChange(committed)
    }} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} />
  </label>
}

function TextField({ label, value, onChange }) {
  const [text, setText] = useState(value || '')
  useEffect(() => { setText(value || '') }, [value])
  return <label className="map-field"><span>{label}</span><input value={text} onChange={(event) => setText(event.target.value)} onBlur={() => onChange(text.trim())}
    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() } }} /></label>
}

function SelectField({ label, value, onChange, options }) {
  return <label className="map-field"><span>{label}</span><select value={value ?? ''} onChange={(event) => onChange(event.target.value)}>
    {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
  </select></label>
}

function PlacementPicker({ model, value, onChange, boxes = false, excludedId }) {
  const [term, setTerm] = useState('')
  const entries = useMemo(() => (model.searchIndex || []).filter((entry) => entry.status === 'active' && entry.id !== excludedId && (
    entry.type === 'box' ? boxes : entry.type !== 'item'
  )), [model.searchIndex, boxes, excludedId])
  const normalized = term.toLocaleLowerCase('ru-RU').replace(/^[№#]\s*/, '').trim()
  const candidates = entries.filter((entry) => entry.id === value?.id || !normalized || `${entry.number} ${entry.name} ${addressText(entry.address)}`.toLocaleLowerCase('ru-RU').includes(normalized))
  return <div className="map-placement">
    <label className="map-field"><span>Поиск места по названию или номеру</span><input value={term} onChange={(event) => setTerm(event.target.value)} placeholder="Полка или №7" /></label>
    <SelectField label="Место хранения" value={value?.id} options={[
      ['', 'Место не назначено'], ...candidates.map((entry) => [entry.id, entryPath(entry)]),
    ]} onChange={(id) => {
      const entry = entries.find((candidate) => candidate.id === id)
      onChange(entry ? { id, type: entry.type === 'box' ? 'box' : 'place' } : null)
    }} />
  </div>
}

function ItemForm({ model, item, onSave, onCancel, onDirty, offline, fileToPhoto, aiEnabled }) {
  const [fields, setFields] = useState(() => Object.fromEntries([...Object.keys(fieldLabels), 'photo'].map((key) => [key, item[key] || ''])))
  const [target, setTarget] = useState(item.target || null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const setField = (key, value) => setFields((data) => ({ ...data, [key]: value }))
  const changed = Object.entries(fields).some(([key, value]) => value !== (item[key] || '')) || target?.id !== item.target?.id
  useEffect(() => { onDirty(changed || busy) }, [changed, busy, onDirty])
  return <form className="map-item-form" onSubmit={async (event) => {
    event.preventDefault()
    if (offline) return
    setBusy(true)
    setError('')
    try { await onSave({ ...fields, ...(item.id ? { version: item.version } : { target }) }) }
    catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }}>
    <h3>{item.id ? 'Редактировать предмет' : 'Новый предмет'}</h3>
    <fieldset disabled={busy}>
      {Object.entries(fieldLabels).map(([field, label]) => <label key={field} className="map-field"><span>{label}</span>
        {field === 'details' ? <textarea rows={3} value={fields[field]} onChange={(event) => setField(field, event.target.value)} /> : <input required={field === 'title'} value={fields[field]} onChange={(event) => setField(field, event.target.value)} />}
      </label>)}
      {!item.id && <PlacementPicker model={model} value={target} onChange={setTarget} boxes />}
      {fields.photo && <><img className="map-item-photo" src={fields.photo} alt={fields.title || 'Фото предмета'} /><button className="text-button" type="button" onClick={() => setField('photo', '')}>Убрать фото</button></>}
      <label className="map-field"><span>Фото</span><input type="file" accept="image/*" capture="environment" onChange={async (event) => {
        const file = event.target.files?.[0]
        if (!file) return
        setBusy(true)
        try { setField('photo', await fileToPhoto(file)); setError('') }
        catch { setError('Не удалось прочитать фото. Попробуйте другой файл.') }
        finally { setBusy(false) }
      }} /></label>
      <DescriptionAssistant photo={fields.photo} details={fields.details} onApply={(value) => setField('details', value)}
        enabled={aiEnabled} offline={offline} locked={busy} />
      <div className="map-actions"><button className="primary" type="submit" disabled={offline}>Сохранить предмет</button><button className="secondary" type="button" onClick={onCancel}>Отмена</button></div>
    </fieldset>
    {error && <p role="alert" className="map-error">{error}</p>}
  </form>
}

function useItemDetail(entry) {
  const [loaded, setLoaded] = useState(null)
  useEffect(() => {
    if (entry?.type !== 'item' || !entry.id) return
    const controller = new AbortController()
    const { id, version } = entry
    request(`/items/${encodeURIComponent(id)}`, { signal: controller.signal }).then(({ item }) => {
      if (!controller.signal.aborted) setLoaded({ id, version, item })
    }).catch(() => {})
    return () => controller.abort()
  }, [entry?.id, entry?.type, entry?.version])
  if (loaded && loaded.id === entry?.id && loaded.version === entry?.version) return loaded.item
  return entry?.item || null
}

function GeometryFields({ selected: { entity, key }, model, update, onChange, onSelect, onFloorChange }) {
  const parent = key === 'places' && [...model.furniture, ...model.places].find((value) => value.id === entity.parentId)
  const floor = key === 'furniture' && model.floors.find((value) => value.id === model.rooms.find((room) => room.id === entity.roomId)?.floorId)
  const number = (field, label, min, max, step = 1) => <NumberField key={field} label={label} value={entity[field]}
    min={min} max={max} step={step} normalize={field === 'rotation' ? normalizeRotation : undefined} onChange={(value) => update({ [field]: value })} />
  const name = entity.name !== undefined && <TextField label="Название" value={entity.name} onChange={(value) => update({ name: value })} />
  const dimensions = <>
    {number('width', 'Ширина, см', 1, parent ? Math.max(1, parent.width - entity.x) : undefined)}
    {number('height', entity.type === 'shelf' ? 'Толщина, см' : 'Высота, см', 1, parent ? Math.max(1, parent.height - entity.y) : floor ? Math.max(1, floor.ceilingHeight - entity.y) : undefined)}
    {number('depth', 'Глубина, см', 1, parent ? Math.max(1, parent.depth - entity.z) : undefined)}
  </>
  if (key === 'floors') return <div className="map-fields">{name}
    {number('order', 'Порядок', 0)}{number('elevation', 'Отметка этажа, см')}{number('ceilingHeight', 'Высота потолка, см', 1)}
  </div>
  if (key === 'vertices') return <div className="map-fields">{number('x', 'X, см')}{number('z', 'Z, см')}</div>
  if (key === 'rooms') return <>
    {name}
    <details className="map-tree-group"><summary>Углы и стены</summary><ul className="map-tree-list">{entity.wallIds.map((edge, index) => {
      const wall = model.walls.find((value) => value.id === edge.wallId)
      if (!wall) return null
      return <li key={wall.id}><button className="text-button" onClick={() => onSelect(wall.id)}>Стена {index + 1}</button><button className="text-button" onClick={() => onSelect(edge.reversed ? wall.endVertexId : wall.startVertexId)}>Угол {index + 1}</button></li>
    })}</ul></details>
  </>
  if (key === 'walls') {
    const [a, b] = wallPoints(model, entity)
    return <>
      {number('thickness', 'Толщина, см', 1)}
      <div className="map-actions">{a && <button className="secondary" onClick={() => onSelect(a.id)}>Начало стены</button>}{b && <button className="secondary" onClick={() => onSelect(b.id)}>Конец стены</button>}</div>
      {!!(a && b) && <p className="muted">Длина стены {Math.round(Math.hypot(b.x - a.x, b.z - a.z))} см</p>}
    </>
  }
  if (key === 'openings') return <div className="map-fields">
    {number('offset', 'От начала стены, см', 0)}{number('width', 'Ширина, см', 1)}{number('height', 'Высота, см', 1)}{number('sill', 'Высота от пола, см', 0)}
    {entity.type === 'door' && <>
      <SelectField label="Петли" value={entity.hinge} options={ [['left', 'Слева'], ['right', 'Справа']] } onChange={(hinge) => update({ hinge })} />
      <SelectField label="Открывание" value={entity.swing} options={ [['inward', 'Внутрь'], ['outward', 'Наружу'], ['sliding', 'Раздвижная']] } onChange={(swing) => update({ swing })} />
    </>}
  </div>
  if (key === 'stairs') return <div className="map-fields">
    <SelectField label="Этаж выхода" value={entity.toFloorId} options={model.floors.filter((floor) => floor.id !== entity.fromFloorId).map((floor) => [floor.id, floor.name])} onChange={(toFloorId) => update({ toFloorId })} />
    <SelectField label="Форма" value={entity.presetId} options={ [['straight', 'Ступени'], ['marker', 'Маркер прохода']] } onChange={(presetId) => update({ presetId })} />
    {number('fromX', 'Вход X, см')}{number('fromZ', 'Вход Z, см')}{number('toX', 'Выход X, см')}{number('toZ', 'Выход Z, см')}{number('width', 'Ширина, см', 1)}{number('rotation', 'Угол, °', undefined, undefined, 'any')}
  </div>
  if (key === 'furniture') {
    const currentRoom = model.rooms.find((room) => room.id === entity.roomId)
    return <>
      <div className="map-fields">
        {name}<SelectField label="Материал" value={entity.material} options={MATERIALS.map(({ id, name }) => [id, name])} onChange={(material) => update({ material })} />
        {dimensions}{number('x', 'X, см')}{number('z', 'Z, см')}
        {entity.presetId === 'wall-shelf' ? <NumberField label="Поверхность от пола, см" value={entity.y + entity.height} min={entity.height} max={floor?.ceilingHeight} onChange={(value) => update({ y: value - entity.height })} /> : number('y', 'Основание от пола, см', 0, floor ? Math.max(0, floor.ceilingHeight - entity.height) : undefined)}
        {number('rotation', 'Угол, °', undefined, undefined, 'any')}
        {entity.presetId?.startsWith('cabinet-') && <SelectField label="Петли дверцы" value={entity.hinge || 'left'} options={ [['left', 'Слева'], ['right', 'Справа']] } onChange={(hinge) => update({ hinge })} />}
        {entity.presetId === 'portable-box' && <SelectField label="Ящик каталога" value={entity.boxId || ''} options={[
          ['', 'Выберите ящик'], ...(model.boxes || []).map((box) => [box.id, inventoryTitle(box)]),
        ]} onChange={(boxId) => update({ boxId: boxId || null, boxVersion: model.boxes.find((box) => box.id === boxId)?.version ?? null })} />}
      </div>
      {floor && <p className="map-size-help">Высота корпуса до {Math.max(0, floor.ceilingHeight - entity.y)} см при этом положении.{model.places.some((place) => place.parentId === entity.id) && ' Секции и полки подстроятся под размер корпуса.'}</p>}
      <div className="map-actions">
        <button className="secondary" onClick={() => update({ rotation: normalizeRotation(entity.rotation - 90) })}>−90°</button>
        <button className="secondary" onClick={() => update({ rotation: normalizeRotation(entity.rotation + 90) })}>+90°</button>
        {entity.presetId !== 'portable-box' && <button className="secondary" onClick={() => {
          const next = copyFurniture(model, entity.id)
          onChange(next)
          onSelect(next.furniture.at(-1).id)
        }}>Копировать</button>}
      </div>
      <SelectField label="Переместить на этаж или в комнату" value={currentRoom?.id} options={model.rooms.map((room) => [room.id, `${model.floors.find((floor) => floor.id === room.floorId)?.name || ''} · ${room.name}`])}
        onChange={(roomId) => {
          const nextRoom = model.rooms.find((room) => room.id === roomId)
          const points = roomPoints(model, nextRoom)
          if (!points.length) return
          const x = Math.round(points.reduce((sum, point) => sum + point.x, 0) / points.length)
          const z = Math.round(points.reduce((sum, point) => sum + point.z, 0) / points.length)
          update({ roomId, x, z })
          onFloorChange(nextRoom.floorId)
        }} />
    </>
  }
  if (key === 'places') return <div className="map-fields">
    {name}{dimensions}
    {number('x', 'X внутри, см', 0, parent ? Math.max(0, parent.width - entity.width) : undefined)}
    {number('y', entity.type === 'shelf' ? 'Уровень от дна, см' : 'Высота от дна, см', 0, parent ? Math.max(0, parent.height - entity.height) : undefined)}
    {number('z', 'Z внутри, см', 0, parent ? Math.max(0, parent.depth - entity.depth) : undefined)}
  </div>
  return null
}

function impact(model, selected) {
  const { entity, key } = selected
  const floor = key === 'floors' ? entity.id : null
  const relatedRooms = floor ? model.rooms.filter((room) => room.floorId === floor) : []
  const furniture = model.furniture.filter((value) => value.roomId === entity.id || relatedRooms.some((room) => room.id === value.roomId))
  const affected = new Set([entity.id, ...furniture.map((value) => value.id)])
  const nested = [...new Map([...affected].flatMap((id) => descendants(model.places, id)).map((place) => [place.id, place])).values()]
  nested.forEach((value) => affected.add(value.id))
  const boxes = (model.boxes || []).filter((box) => affected.has(box.placeId || box.targetId))
  const items = (model.items || []).filter((item) => affected.has(item.target?.id) || boxes.some((box) => box.id === item.target?.id))
  const stairs = floor ? model.stairs.filter((stair) => [stair.fromFloorId, stair.toFloorId].includes(floor)) : []
  const parts = [[relatedRooms.length, 'комнат'], [furniture.length, 'предметов мебели'], [nested.length, 'вложенных мест'], [boxes.length, 'ящиков'], [items.length, 'предметов'], [stairs.length, 'лестниц']].filter(([count]) => count)
  return { parts, blocked: relatedRooms.length + furniture.length + boxes.length + items.length + stairs.length > 0, nested }
}

function removeFrom(model, selected, nested) {
  const { entity, key } = selected
  const next = { ...model, [key]: model[key].filter((value) => value.id !== entity.id) }
  const nestedIds = new Set(nested.map((place) => place.id))
  if (nestedIds.size) next.places = next.places.filter((place) => !nestedIds.has(place.id))
  if (key === 'rooms' || key === 'floors') {
    const usedWalls = new Set(next.rooms.flatMap((room) => room.wallIds.map((edge) => edge.wallId)))
    next.walls = next.walls.filter((wall) => usedWalls.has(wall.id))
    next.openings = next.openings.filter((opening) => usedWalls.has(opening.wallId))
    const usedVertices = new Set(next.walls.flatMap((wall) => [wall.startVertexId, wall.endVertexId]))
    next.vertices = next.vertices.filter((vertex) => usedVertices.has(vertex.id))
  }
  return next
}

function FurnitureTreeBranch({ value, active, selected, onSelect, children }) {
  const [open, setOpen] = useState(false)
  useEffect(() => { if (active) setOpen(true) }, [active, selected])
  return <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>{inventoryTitle(value)}</summary>
    <button className="map-tree-choice" aria-pressed={selected === value.id} onClick={() => onSelect(value.id)}>{inventoryTitle(value)}</button>
    {open && children()}
  </details>
}

export function MapInspector({ model, selected, entry, sticker, setSticker, showSticker, issues,
  editing, offline, itemForm, setItemForm, onItemDirty, discardItemForm, saveItem, move, onChange, onSelect, onClose, onOpenBox,
  onLabels, fileToPhoto, aiEnabled, onFloorChange,
}) {
  const [moving, setMoving] = useState(false)
  const [destination, setDestination] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const entity = selected?.entity
  const key = selected?.key
  const itemDetail = useItemDetail(entry)
  const inventory = key === 'boxes' || key === 'items' ? { ...entity, type: key === 'boxes' ? 'box' : 'item' } : null
  const update = (patch) => onChange(patchEntity(model, key, entity.id, patch))
  useEffect(() => {
    setMoving(false)
    setDeleting(false)
    setError('')
  }, [entity?.id])
  async function perform(action) {
    setBusy(true)
    setError('')
    try { await action() } catch (failure) { setError(failure.message) }
    finally { setBusy(false) }
  }
  const portable = key === 'furniture' && entity.presetId === 'portable-box'
  const linkedBox = portable && model.boxes?.find((box) => box.id === entity.boxId)
  const display = portable ? { ...entity, type: 'box', number: linkedBox?.number } : entry || (entity && { ...entity, type: entity.type || ({ floors: 'floor', rooms: 'room', walls: 'wall', vertices: 'vertex', stairs: 'stair' }[key]) })
  const unsavedPlace = entity && ['furniture', 'places'].includes(key) && !Number.isSafeInteger(entity.number)
  const dependencies = selected && editing && deleting ? impact(model, selected) : null
  const placeBranches = entity && (key === 'furniture' || key === 'places') && canContainPlaces(entity)
  const details = itemDetail || (key === 'items' ? entity : null)
  const numbers = entity && (key === 'furniture' || key === 'places')
    ? [entity, ...descendants(model.places, entity.id)].map(({ number }) => number).filter(Number.isSafeInteger) : []
  return <div className="map-selection">
    {display ? <>
      <div className="map-selection-title"><div aria-live="polite">
        <h2>{inventoryTitle(display)}</h2>
        {entry && <><p className="map-object-type">{TYPES[entry.type] || entry.type}</p><p>{key === 'places' || key === 'furniture'
          ? entryPath(entry) : addressText(entry.address) || 'Место не назначено'}</p></>}
        {unsavedPlace && !portable && <p>Номер и QR появятся после сохранения карты</p>}
        {!entry && entity && editing && entity.id.startsWith('new-') && !unsavedPlace && <p>Новый объект</p>}
      </div><button className="text-button" onClick={onClose}>Закрыть</button></div>
      {details && !itemForm && <>
        <dl className="map-item-details">{Object.entries(fieldLabels).filter(([field]) => field !== 'title' && details[field]).map(([field, label]) => <div key={field}><dt>{label}</dt><dd>{details[field]}</dd></div>)}</dl>
        {details.photo && <img className="map-item-photo" src={details.photo} alt={details.title || 'Фото предмета'} />}
      </>}
      {!itemForm && <div className="map-actions">
        {key === 'boxes' && <button className="secondary" onClick={() => onOpenBox(entity.number)}>Открыть ящик</button>}
        {key === 'items' && !offline && <button className="secondary" onClick={() => perform(async () => {
          const loaded = itemDetail || (await request(`/items/${encodeURIComponent(entity.id)}`)).item
          setItemForm(loaded)
        })}>Редактировать предмет</button>}
        {inventory && !offline && !moving && <button className="secondary" onClick={() => {
          setDestination(key === 'boxes' && entity.placeId ? { type: 'place', id: entity.placeId } : entity.target)
          setMoving(true)
        }}>{entry?.placementStatus === 'placed' ? 'Переместить' : 'Назначить место'}</button>}
      </div>}
      {display.number && !itemForm && <section className="map-object-label" aria-label="QR выбранного объекта">
        <strong>QR {inventoryTitle(display)}</strong>
        <p>Куда клеить: {labelStickerHint(display.type, entity?.labelMarker)}</p>
        <div className="map-actions">
          <button className="secondary" onClick={() => onLabels([display.number])}>Печать наклейки</button>
          {!offline && <button className="text-button" disabled={busy} onClick={() => perform(() => showSticker(display))}>Где наклеить</button>}
        </div>
        {numbers.length > 1 && <details>
          <summary>Наклейки для нескольких мест</summary>
          <button className="text-button" onClick={() => onLabels(numbers)}>Все наклейки внутри {key === 'places' ? 'секции' : 'мебели'}</button>
        </details>}
      </section>}
      {moving && inventory && !itemForm && <form className="map-placement" onSubmit={(event) => {
        event.preventDefault()
        perform(async () => { await move(inventory, destination); setMoving(false) })
      }}>
        <PlacementPicker model={model} value={destination} onChange={setDestination} boxes={inventory.type === 'item'} excludedId={inventory.id} />
        <div className="map-actions"><button className="primary" disabled={busy || offline}>Сохранить место</button><button className="secondary" type="button" onClick={() => setMoving(false)}>Отмена</button></div>
      </form>}
      {sticker && (!portable || sticker.number === display.number) && <>
        <LabelPlacementGuide entry={sticker} />
        {editing && entity && ['furniture', 'places'].includes(key) && sticker.type !== 'item' && (portable || sticker.number === entity.number) && <SelectField label="Грань для наклейки" value={sticker.marker?.face || 'front'} options={labelFaces} onChange={(face) => {
          const marker = defaultLabelMarker(entity, face)
          update({ labelMarker: marker })
          setSticker({ ...sticker, marker, stickerHint: labelFaceHint(face) })
        }} />}
      </>}
    </> : <h2>Места хранения</h2>}
    {itemForm ? <ItemForm key={itemForm.id || 'new'} model={model} item={itemForm} onSave={saveItem} onCancel={discardItemForm} onDirty={onItemDirty} offline={offline} fileToPhoto={fileToPhoto} aiEnabled={aiEnabled} />
      : !offline && (!entity || ['furniture', 'places', 'boxes'].includes(key)) && (!unsavedPlace || portable && linkedBox) && <button className={entity?.number ? 'primary' : 'secondary'} onClick={() => setItemForm({ target: portable && linkedBox
        ? { id: linkedBox.id, type: 'box' } : entity?.number && (key === 'furniture' || key === 'places' || key === 'boxes')
          ? { id: entity.id, type: key === 'boxes' ? 'box' : 'place' } : null })}>Добавить предмет</button>}
    {editing && !entity && <TextField label="Название карты" value={model.name} onChange={(name) => onChange({ ...model, name })} />}
    {editing && selected && !inventory && <>
      <GeometryFields key={entity.id} selected={selected} model={model} update={update} onChange={onChange} onSelect={onSelect} onFloorChange={onFloorChange} />
      {placeBranches && <details className="map-tree-group" open={model.places.every((place) => place.parentId !== entity.id) || undefined}>
        <summary>Добавить секцию или полку</summary>
        <div className="map-actions">{['section', 'shelf', 'drawer'].map((type) => <button key={type} className="secondary" onClick={() => {
          const place = createPlace(model, entity, type, TYPES[type])
          onChange({ ...model, places: [...model.places, place] })
          onSelect(place.id)
        }}>{TYPES[type]}</button>)}</div>
      </details>}
      {!['walls', 'vertices'].includes(key) && <button className="danger" onClick={() => setDeleting(!deleting)}>Удалить</button>}
      {dependencies && <div className="map-notice">
        <strong>Удалить {inventoryTitle(display)}?</strong>
        {dependencies.parts.length > 0 && <p>Связано: {dependencies.parts.map(([count, name]) => `${count} ${name}`).join(', ')}.</p>}
        {dependencies.blocked ? <p>Переместите содержимое или снимите назначение. Уберите связи перед удалением.</p> : <>
          {key === 'rooms' && <p>Проёмы на стенах, принадлежащих только этой комнате, будут удалены.</p>}
          <button className="danger" onClick={() => { onChange(removeFrom(model, selected, dependencies.nested)); onClose() }}>Подтвердить удаление</button>
        </>}
      </div>}
    </>}
    {error && <p className="map-error" role="alert">{error}</p>}
    {editing && issues.length > 0 && <details className="map-tree-group" open>
      <summary>Проверка плана ({issues.length})</summary>
      <ul className="map-issue-list">{issues.slice(0, 40).map((issue, index) => <li key={`${issue.objectId}-${issue.field}-${index}`} className={issue.severity === 'warning' ? '' : 'map-error'}>
        {issue.objectId === 'map' ? issue.message : <button className="text-button" onClick={() => onSelect(issue.objectId)}>{issue.message}</button>}
      </li>)}</ul>
    </details>}
  </div>
}

export function MapTree({ model, floor, selectedId, onSelect }) {
  const [filter, setFilter] = useState('')
  const select = (value) => <button className="map-tree-choice" aria-pressed={selectedId === value.id} onClick={() => onSelect(value.id)}>{inventoryTitle(value)}</button>
  const roomList = model.rooms.filter((room) => room.floorId === floor?.id)
  const { childrenById, parentById } = useMemo(() => {
    const childrenById = new Map(), parentById = new Map()
    const add = (child, parent) => {
      if (!parent) return
      if (!childrenById.has(parent)) childrenById.set(parent, [])
      childrenById.get(parent).push(child)
      parentById.set(child.id, parent)
    }
    for (const place of model.places) add(place, place.parentId)
    for (const box of model.boxes || []) add(box, box.placeId || box.targetId)
    for (const item of model.items || []) add(item, item.target?.id)
    return { childrenById, parentById }
  }, [model.places, model.boxes, model.items])
  const parents = new Set()
  for (let id = selectedId; id && !parents.has(id); id = parentById.get(id)) parents.add(id)
  const contains = (value) => !filter.trim() || inventoryTitle(value).toLocaleLowerCase('ru-RU').includes(filter.toLocaleLowerCase('ru-RU').trim())
  const list = (parent, visited = new Set()) => {
    if (visited.has(parent)) return null
    const seen = new Set([...visited, parent])
    const children = childrenById.get(parent) || []
    return children.length ? <ul className="map-tree-list">{children.map((value) => <li key={value.id}>{select(value)}{value.type !== 'item' && list(value.id, seen)}</li>)}</ul> : null
  }
  const unassigned = (model.searchIndex || []).filter((entry) => ['box', 'item'].includes(entry.type) && entry.status === 'active' && entry.placementStatus === 'unassigned')
  const matching = filter.trim() && (model.searchIndex || []).filter((entry) => entry.status === 'active' && (contains(entry) || addressText(entry.address).toLocaleLowerCase('ru-RU').includes(filter.toLocaleLowerCase('ru-RU').trim())))
  return <div className="map-tree">
    <h3>{floor?.name || 'Инвентарь'}</h3>
    {model.furniture.length + model.places.length > 8 && <label className="map-field"><span>Фильтр мест</span><input placeholder="Название или номер" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>}
    {matching ? <ul className="map-tree-list">{matching.slice(0, 100).map((entry) => <li key={entry.id}>{select(entry)}<small>{addressText(entry.address)}</small></li>)}</ul> : <>
      {floor && <div className="map-actions">{select(floor)}</div>}
      {roomList.map((room) => <details className="map-tree-group" key={room.id} open>
        <summary>{room.name}</summary><ul className="map-tree-list">
          <li>{select(room)}</li>
          {model.furniture.filter((item) => item.roomId === room.id).map((item) => <li key={item.id}>
            <FurnitureTreeBranch value={item} active={parents.has(item.id)} selected={selectedId} onSelect={onSelect}>{() => list(item.id)}</FurnitureTreeBranch>
          </li>)}
        </ul>
      </details>)}
      {model.stairs.filter((stair) => [stair.fromFloorId, stair.toFloorId].includes(floor?.id)).map((stair) => <div key={stair.id}>{select({ ...stair, type: 'stair' })}</div>)}
      {unassigned.length > 0 && <details className="map-tree-group">
        <summary>Без места ({unassigned.length})</summary>
        <ul className="map-tree-list">{unassigned.slice(0, 100).map((entry) => <li key={entry.id}>{select(entry)}</li>)}</ul>
      </details>}
    </>}
  </div>
}

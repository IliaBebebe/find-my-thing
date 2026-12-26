import { useEffect, useRef, useState } from 'react'
import { writeInventory } from '../api.js'
import { inventoryTitle, TYPES } from '../inventory.js'
import { canContainPlaces, validateMap } from '../../shared/room-map.js'
import { descendants, geometry } from './map-model.js'
import { nextPlanName } from './plan-model.js'
import { createSetupEntry, setupPresets } from './setup-model.js'
import './storage-setup.css'

const steps = [
  { key: 'floors', label: 'Квартира', name: 'Название квартиры', choose: 'Выберите квартиру', create: 'Создать квартиру', save: 'Сохранить квартиру' },
  { key: 'rooms', label: 'Комната', name: 'Название комнаты', choose: 'Выберите комнату', create: 'Создать комнату', save: 'Сохранить комнату' },
  { key: 'furniture', label: 'Мебель', name: 'Название мебели', choose: 'Выберите мебель', create: 'Добавить мебель', save: 'Сохранить мебель' },
  { key: 'places', label: 'Ячейка', name: 'Название ячейки', choose: 'Выберите ячейку', create: 'Создать ячейку', save: 'Сохранить ячейку' },
]

function Dimension({ name, label, value }) {
  return <label className="map-field"><span>{label}, см</span>
    <input required name={name} type="number" min="1" max="10000" defaultValue={value} />
  </label>
}

function placeName(place, places) {
  const ancestors = new Set([place.id])
  const parts = [inventoryTitle(place)]
  let parent = places.find(({ id }) => id === place.parentId)
  while (parent && !ancestors.has(parent.id)) {
    ancestors.add(parent.id)
    parts.unshift(inventoryTitle(parent))
    parent = places.find(({ id }) => id === parent.parentId)
  }
  return parts.join(' → ')
}

function SetupForm({ model, depth, path, saved, preferred, busy, offline, onAdvance, onBack, onClose }) {
  const step = steps[depth]
  const furniture = model.furniture.find((entry) => entry.id === path[2])
  const places = furniture ? descendants(model.places, furniture.id) : []
  const options = {
    floors: [...model.floors].sort((a, b) => a.order - b.order),
    rooms: model.rooms.filter((room) => room.floorId === path[0]),
    furniture: model.furniture.filter((entry) => entry.roomId === path[1] && canContainPlaces(entry)),
    places,
  }[step.key]
  const [creating, setCreating] = useState(!options.length || saved?.creating === true)
  const [name, setName] = useState(saved?.fields?.name ?? (depth === 0 ? nextPlanName(model.floors) : ''))
  const [presetId, setPresetId] = useState(saved?.fields?.preset || setupPresets[0].id)
  const [placeType, setPlaceType] = useState(saved?.fields?.type || 'shelf')
  const [parentId, setParentId] = useState(saved?.fields?.parentId || furniture?.id || '')
  const preset = setupPresets.find((entry) => entry.id === presetId)
  const sections = places.filter((entry) => entry.type === 'section')
  const canAddSection = !places.some((entry) => entry.parentId === parentId)
  const label = creating ? step.create : depth === 3 ? 'Открыть ячейку' : 'Далее'

  function submit(event) {
    event.preventDefault()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    onAdvance(creating, data, depth === 3 || event.nativeEvent.submitter?.value === 'save')
  }

  return <form onSubmit={submit} onInvalid={(event) => {
    const sizes = event.target.closest('details')
    if (sizes) sizes.open = true
  }}>
    <fieldset disabled={busy}>
      {!creating ? <label className="map-field"><span>{step.choose}</span>
        <select name="existing" defaultValue={saved?.fields?.existing || options.find((entry) => entry.id === preferred)?.id || options[0]?.id}>
          {options.map((entry) => <option key={entry.id} value={entry.id}>{depth === 3 ? placeName(entry, places) : inventoryTitle(entry)}</option>)}
        </select>
      </label> : <>
        {depth === 2 && <label className="map-field"><span>Тип мебели</span>
          <select name="preset" value={presetId} onChange={(event) => setPresetId(event.target.value)}>
            {setupPresets.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
        </label>}
        {depth === 3 && <>
          {sections.length > 0 && <label className="map-field"><span>Куда добавить</span>
            <select name="parentId" value={parentId} onChange={(event) => {
              const nextParent = event.target.value
              setParentId(nextParent)
              if (placeType === 'section' && places.some((entry) => entry.parentId === nextParent)) setPlaceType('shelf')
            }}>
              <option value={furniture.id}>{inventoryTitle(furniture)}</option>
              {sections.map((entry) => <option key={entry.id} value={entry.id}>{placeName(entry, places)}</option>)}
            </select>
          </label>}
          <label className="map-field"><span>Тип ячейки</span>
            <select name="type" value={placeType} onChange={(event) => setPlaceType(event.target.value)}>
              <option value="shelf">{TYPES.shelf}</option>
              <option value="drawer">{TYPES.drawer}</option>
              {canAddSection && <option value="section">{TYPES.section}</option>}
            </select>
          </label>
        </>}
        <label className="map-field"><span>{step.name}</span>
          <input required name="name" maxLength={200} value={name} onChange={(event) => setName(event.target.value)}
            placeholder={depth === 1 ? 'Например, Спальня' : depth === 2 ? TYPES[preset.type] : { shelf: 'Например, Верхняя полка', drawer: 'Например, Верхний ящик', section: 'Например, Левая секция' }[placeType]} />
        </label>
        {depth === 0 && <p className="map-size-help">Квартиру увидят все посетители. Придумайте название без точного адреса.</p>}
        {depth === 1 && <div className="map-fields">
          <Dimension name="width" label="Ширина" value={saved?.fields?.width ?? 400} />
          <Dimension name="depth" label="Длина" value={saved?.fields?.depth ?? 300} />
        </div>}
        {depth === 2 && <details className="setup-sizes">
          <summary>Размеры мебели</summary>
          <div className="map-fields" key={presetId}>
            <Dimension name="width" label="Ширина" value={saved?.fields?.preset === presetId ? saved.fields.width : preset.width} />
            <Dimension name="depth" label="Глубина" value={saved?.fields?.preset === presetId ? saved.fields.depth : preset.depth} />
            <Dimension name="height" label="Высота" value={saved?.fields?.preset === presetId ? saved.fields.height : preset.height} />
          </div>
        </details>}
      </>}
      {options.length > 0 && <button className="text-button setup-switch" type="button" onClick={() => setCreating(!creating)}>
        {creating ? step.choose : step.create}
      </button>}
      <div className="map-actions setup-actions">
        <button className="primary" type="submit" disabled={offline}>{busy ? 'Сохраняем…' : creating && depth < 3 ? 'Далее' : label}</button>
        {creating && depth < 3 && <button className="secondary" type="submit" value="save" disabled={offline}>{step.save}</button>}
        <button className="text-button" type="button" onClick={depth > 0 ? onBack : onClose}>{depth > 0 ? 'Назад' : 'Отмена'}</button>
      </div>
    </fieldset>
  </form>
}

export default function StorageSetup({ base, preferred, offline, onClose, onFinish, onRefresh }) {
  const dialog = useRef(null)
  const heading = useRef(null)
  const submitLock = useRef(false)
  const attempt = useRef(null)
  const candidate = useRef(null)
  const [trail, setTrail] = useState([])
  const [forms, setForms] = useState({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const depth = trail.length
  const model = trail.at(-1)?.model || base
  const path = trail.map((entry) => entry.id)
  const formKey = `${depth}:${path.at(-1) || ''}`

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])
  useEffect(() => { heading.current.focus() }, [depth])

  function close() {
    if (!submitLock.current) onClose()
  }

  async function advance(creating, fields, finish) {
    if (submitLock.current || stale) return
    setError('')
    setForms((values) => ({ ...values, [formKey]: { creating, fields } }))
    const step = steps[depth]
    try {
      const signature = JSON.stringify([formKey, creating, fields])
      if (candidate.current?.signature !== signature) {
        const next = creating ? createSetupEntry(model, step.key, path, fields) : model
        const entry = creating ? next[step.key].at(-1) : next[step.key].find((value) => value.id === fields.existing)
        const invalid = creating && validateMap(next).find((issue) => issue.severity !== 'warning')
        if (invalid) throw new Error(invalid.message)
        candidate.current = { signature, model: next, id: entry.id, name: entry.name }
      }
      const next = candidate.current
      if (!finish) {
        setTrail([...trail, next])
        return
      }
      if (next.model === base) {
        onFinish(base, next.id, path[0], false)
        return
      }
      submitLock.current = true
      setBusy(true)
      const result = await writeInventory('/map/changes', 'POST', { baseGeometryVersion: base.geometryVersion, model: geometry(next.model) }, attempt)
      const floorId = path[0] || next.id
      onFinish(result.map, result.idMap?.[next.id] || next.id, result.idMap?.[floorId] || floorId, true)
    } catch (failure) {
      if (failure.code === 'geometry_conflict') {
        setStale(true)
        setError('Карта изменилась в другой вкладке. Откройте свежую карту и повторите добавление.')
        await onRefresh()
      } else {
        setError(failure instanceof TypeError ? 'Связь прервалась. Повторите сохранение.' : failure.message)
      }
    } finally {
      submitLock.current = false
      setBusy(false)
    }
  }

  return <dialog ref={dialog} className="map-new-plan storage-setup" aria-labelledby="setup-heading" onCancel={(event) => {
    event.preventDefault()
    close()
  }}>
    <header>
      <ol className="setup-steps" aria-label="Шаги">
        {steps.map(({ label }, index) => <li key={label} aria-current={index === depth ? 'step' : undefined}>
          <span aria-hidden="true">{index + 1}</span> {label}
        </li>)}
      </ol>
      <h2 id="setup-heading" ref={heading} tabIndex={-1}>{steps[depth].label}</h2>
      {trail.length > 0 && <p className="setup-address">{trail.map(({ name }) => name).join(' → ')}</p>}
    </header>
    {offline && <p role="status">Для сохранения нужен интернет.</p>}
    {error && <p className="map-error" role="alert">{error}</p>}
    {stale ? <button className="primary" onClick={close}>Вернуться к карте</button> : <SetupForm key={formKey} model={model}
      depth={depth} path={path} saved={forms[formKey]} preferred={preferred[depth]} busy={busy} offline={offline} onAdvance={advance}
      onBack={() => { setError(''); setTrail(trail.slice(0, -1)) }} onClose={close} />}
  </dialog>
}

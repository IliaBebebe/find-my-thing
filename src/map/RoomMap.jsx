import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { request, writeInventory } from '../api.js'
import { TYPES, addressText, exactNumber, inventoryTitle, isActive, searchSnapshot, statusText } from '../inventory.js'
import { validateMap } from '../../shared/room-map.js'
import { defaultLabelMarker, labelStickerHint } from '../../shared/label-marker.js'
import Plan from './Plan.jsx'
import NewPlan from './NewPlan.jsx'
import StorageSetup from './StorageSetup.jsx'
import { MapInspector, MapTree } from './MapInspector.jsx'
import { findEntity, geometry, newFloor, rebaseGeometry, rootFurniture, withInventory } from './map-model.js'
import { scenePlacement } from './scene-model.js'
import './room-map.css'

const Scene = lazy(() => import('./Scene.jsx'))
const dirtyMessage = 'Есть несохранённые изменения. Выйти без сохранения?'

class SceneBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onUnavailable() }
  render() { return this.state.failed ? null : this.props.children }
}

export default function RoomMap({ jump, onDirty, onOpenBox, onLabels, fileToPhoto, aiEnabled, onInventoryChange }) {
  const [saved, setSaved] = useState(null)
  const [draft, setDraft] = useState(null)
  const [history, setHistory] = useState({ undo: [], redo: [] })
  const [floorId, setFloorId] = useState(() => {
    try { return localStorage.getItem('find-my-thing-floor') || '' } catch { return '' }
  })
  const [selection, setSelection] = useState(null)
  const [focus, setFocus] = useState({ key: 0 })
  const [showAllKey, setShowAllKey] = useState(0)
  const [view, setView] = useState('plan')
  const [sceneUnavailable, setSceneUnavailable] = useState(false)
  const [editing, setEditing] = useState(false)
  const [creating, setCreating] = useState(false)
  const [setup, setSetup] = useState(null)
  const [setupFocus, setSetupFocus] = useState(0)
  const [tool, setTool] = useState('select')
  const [presetId, setPresetId] = useState('')
  const [expanded, setExpanded] = useState(false)
  const [offline, setOffline] = useState(!navigator.onLine)
  const [cachedAt, setCachedAt] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [message, setMessage] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [conflict, setConflict] = useState(null)
  const [previewLatest, setPreviewLatest] = useState(false)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [sticker, setSticker] = useState(null)
  const [itemForm, setItemForm] = useState(null)
  const [itemDirty, setItemDirty] = useState(false)
  const attempt = useRef(null)
  const inventoryAttempt = useRef(null)
  const searchRequest = useRef(null)
  const mapRequest = useRef(0)
  const handledJump = useRef(null)

  const model = previewLatest ? conflict || saved : draft || saved
  const current = useRef(null)
  current.current = { saved, draft, model, editing, search, offline, selection }
  const dirty = Boolean(draft && saved && JSON.stringify(geometry(draft)) !== JSON.stringify(geometry(saved)))
  const floors = useMemo(() => [...(model?.floors || [])].sort((a, b) => a.order - b.order), [model?.floors])
  const activeFloor = floors.find((floor) => floor.id === floorId) || floors[0]
  const issues = useMemo(() => editing && draft ? validateMap(draft) : [], [draft, editing])
  const selected = model ? findEntity(model, selection?.id) : null
  const indexed = selection?.id && model?.searchIndex?.find((value) => value.id === selection.id)
  const savedEntry = indexed && selection.entry?.item && indexed.version === selection.entry.version
    ? { ...indexed, item: selection.entry.item } : indexed || selection?.entry
  const entry = editing && savedEntry && selected && ['furniture', 'places'].includes(selected.key)
    ? { ...savedEntry, name: selected.entity.name } : savedEntry
  const targetId = entry?.target?.id || selected?.entity.id || selection?.id
  const drawing = useRef(null)
  const inspector = useRef(null)
  useEffect(() => {
    if (!activeFloor || editing) return
    try { localStorage.setItem('find-my-thing-floor', activeFloor.id) } catch { /* Storage may be disabled. */ }
  }, [activeFloor?.id, editing])
  useEffect(() => {
    if ((focus.id || focus.drawing) && window.matchMedia('(max-width: 850px)').matches) {
      drawing.current?.scrollIntoView({ block: 'start' })
    }
  }, [focus.key])

  useEffect(() => { onDirty(dirty || itemDirty || Boolean(setup)) }, [dirty, itemDirty, setup, onDirty])
  useEffect(() => () => { searchRequest.current?.abort(); mapRequest.current++; onDirty(false) }, [onDirty])
  useEffect(() => {
    if (setupFocus) inspector.current?.focus()
  }, [setupFocus])

  const install = useCallback((latest) => {
    if (current.current.saved?.snapshotRevision > latest.snapshotRevision) return
    // Keep the draft's geometry base while updating the catalog it references.
    setSaved((base) => current.current.editing && base ? withInventory(base, latest) : latest)
    if (current.current.editing) setDraft((local) => withInventory(local, latest))
    setHistory((state) => ({
      undo: state.undo.map((version) => withInventory(version, latest)),
      redo: state.redo.map((version) => withInventory(version, latest)),
    }))
  }, [])

  const reload = useCallback(async () => {
    const sequence = ++mapRequest.current
    try {
      const data = await request('/map')
      if (sequence !== mapRequest.current) return null
      install(data.map)
      setOffline(Boolean(data.offline) || !navigator.onLine)
      setCachedAt(data.cachedAt || data.map.savedAt)
      setLoadError('')
      return data.map
    } catch (error) {
      if (sequence === mapRequest.current) {
        setLoadError(error.status === 503 || !navigator.onLine || error instanceof TypeError
          ? 'Для первой загрузки карты нужен интернет.'
          : error.message)
      }
      return null
    }
  }, [install])

  useEffect(() => {
    reload()
    const disconnected = () => setOffline(true)
    window.addEventListener('offline', disconnected)
    window.addEventListener('online', reload)
    window.addEventListener('storage-cache-ready', reload)
    return () => {
      window.removeEventListener('offline', disconnected)
      window.removeEventListener('online', reload)
      window.removeEventListener('storage-cache-ready', reload)
    }
  }, [reload])

  function setTarget(result, latest = current.current.model, inScene = true) {
    reflectLocation(result.number)
    setSearch(null)
    setSearchError('')
    setSticker(null)
    setItemForm(null)
    setItemDirty(false)
    setSelection({ id: result.id, number: result.number, entry: result })
    setExpanded(true)
    const target = result.target?.id
    const floor = latest && target && scenePlacement(latest, target)?.floorId
    if (floor || result.floorId) setFloorId(floor || result.floorId)
    const box = latest?.boxes?.find((value) => value.id === target)
    const boxParent = box?.targetId || box?.placeId || box?.parentId || box?.target?.id
    const focusId = latest ? rootFurniture(latest, boxParent || target) || target : target
    setFocus((before) => ({ id: focusId, key: before.key + 1 }))
    if (inScene && target && !sceneUnavailable) setView('3d')
  }

  async function resolve(number, withSticker = false) {
    if (!discardItemForm()) return
    const controller = new AbortController()
    searchRequest.current?.abort()
    searchRequest.current = controller
    setSearching(true)
    setSearchError('')
    let map = current.current.model
    try {
      let next
      if (!current.current.offline) {
        try {
          next = await request(`/locations/resolve/${number}`, { signal: controller.signal })
          if (next.snapshotRevision > (map?.snapshotRevision || 0)) {
            const data = await request('/map', { signal: controller.signal })
            if (controller.signal.aborted) return
            install(data.map)
            map = data.map
            // The refreshed snapshot can include a move committed after resolution.
            if (map.snapshotRevision > next.snapshotRevision) {
              next = map.searchIndex.find((value) => value.number === number) || next
            }
          }
        } catch (error) {
          if (error.status === 404) next = { number, status: 'unknown' }
          else if (!(error instanceof TypeError) || !map) throw error
          else if (!controller.signal.aborted) setOffline(true)
        }
      }
      next ??= searchSnapshot(map, String(number))[0] || { number, status: 'unknown' }
      if (!controller.signal.aborted) {
        setTarget(next, map)
        if (withSticker && isActive(next) && !current.current.offline) {
          await showSticker(next, map, controller.signal).catch(() => {})
        }
      }
    } catch (error) {
      if (!controller.signal.aborted) setSearchError(error.message)
    } finally {
      if (searchRequest.current === controller) setSearching(false)
    }
  }

  useEffect(() => {
    if (saved && jump && handledJump.current !== jump) {
      handledJump.current = jump
      setQuery(String(jump.number))
      resolve(jump.number, jump.sticker)
    }
  }, [saved, jump])

  async function submitSearch(event) {
    event.preventDefault()
    const term = query.trim()
    if (!term) return
    setSearchError('')
    setSearch(null)
    const number = exactNumber(term)
    if (number !== null) {
      if (!Number.isSafeInteger(number) || number < 1) {
        setSearchError('Введите целый номер больше нуля.')
        return
      }
      return resolve(number)
    }
    searchRequest.current?.abort()
    const controller = new AbortController()
    searchRequest.current = controller
    setSearching(true)
    try {
      let entries
      if (!current.current.offline) {
        try {
          const data = await request(`/search?q=${encodeURIComponent(term)}`, { signal: controller.signal })
          entries = data.results
        } catch (error) {
          if (!(error instanceof TypeError) || !current.current.model) throw error
          if (!controller.signal.aborted) setOffline(true)
        }
      }
      entries ??= searchSnapshot(current.current.model, term)
      if (controller.signal.aborted) return
      if (entries.length === 1) resolve(entries[0].number)
      else setSearch(entries)
    } catch (error) {
      if (!controller.signal.aborted) setSearchError(error.message)
    } finally {
      if (searchRequest.current === controller) setSearching(false)
    }
  }

  function reflectLocation(number) {
    // A previous /loc/ link must not reopen an old selection after a reload.
    const path = number ? `/loc/${number}` : '/map'
    if (window.location.pathname !== path) window.history.replaceState({ view: 'map' }, '', path)
  }

  function changeFloor(next, point, drawing = false) {
    if (!discardItemForm()) return false
    reflectLocation()
    searchRequest.current?.abort()
    setSearching(false)
    setSearch(null)
    setSearchError('')
    setQuery('')
    setMessage('')
    setTool('select')
    setFloorId(next)
    setSelection(null)
    setSticker(null)
    setItemForm(null)
    setFocus((before) => ({ point, drawing, key: before.key + 1 }))
    if (!point) setShowAllKey((key) => key + 1)
    return true
  }

  function select(id, focusObject = false) {
    if (!discardItemForm()) return
    searchRequest.current?.abort()
    setSearching(false)
    setSticker(null)
    setItemForm(null)
    const anchor = model?.furniture.find((object) => object.id === id && object.boxId)
    if (anchor && !editing) id = anchor.boxId
    const found = model?.searchIndex?.find((value) => value.id === id)
    if (id !== selection?.id) {
      reflectLocation()
      setSearch(null)
      setSearchError('')
      setQuery('')
    }
    if (focusObject && id) {
      const placement = scenePlacement(model, id)
      const floor = placement?.floorId || findEntity(model, id)?.entity.floorId || found?.floorId
      if (floor) setFloorId(floor)
      setFocus((before) => ({ id: placement?.furnitureId || id, key: before.key + 1 }))
    } else if (!id || (view === '3d' && (focus.id || focus.point))) setFocus((before) => ({ key: before.key + 1 }))
    setSelection(id ? { id, number: found?.number, entry: found } : null)
    setExpanded(Boolean(id))
  }

  function change(next) {
    if (!editing || saving || previewLatest || !next || !model || next === model) return
    if (JSON.stringify(geometry(model)) === JSON.stringify(geometry(next))) return
    setHistory((value) => ({ undo: [...value.undo.slice(-49), model], redo: [] }))
    setDraft(next)
    setSaveError('')
    setMessage('')
  }

  function beginEdit() {
    if (!discardItemForm()) return
    setDraft(saved)
    setEditing(true)
    setTool('select')
    setMessage('')
  }

  function openSetup() {
    if (offline || !discardItemForm()) return
    const furnitureId = rootFurniture(saved, selection?.id)
    const furniture = saved.furniture.find((object) => object.id === furnitureId)
    const roomId = furniture?.roomId || (selected?.key === 'rooms' ? selected.entity.id : null)
    setSetup({ base: saved, preferred: [activeFloor?.id, roomId, furnitureId, selection?.id] })
  }

  function finishSetup(latest, id, floor, created) {
    mapRequest.current++
    searchRequest.current?.abort()
    install(latest)
    setFloorId(floor)
    setView('plan')
    setQuery('')
    setSearching(false)
    const result = latest.searchIndex.find((value) => value.id === id)
    setTarget(result || { id, floorId: floor }, latest, false)
    setExpanded(true)
    setSetup(null)
    setMessage(created ? 'Сохранено.' : '')
    setSetupFocus((value) => value + 1)
  }

  function reset() {
    if (dirty && !window.confirm('Сбросить несохранённые изменения карты?')) return
    const base = conflict || saved
    setSaved(base)
    setDraft(null)
    setEditing(false)
    setConflict(null)
    setPreviewLatest(false)
    setHistory({ undo: [], redo: [] })
    setSaveError('')
    setTool('select')
    setSticker(null)
    if (selection?.id && !findEntity(base, selection.id)) setSelection(null)
    if (!base.floors.some((floor) => floor.id === activeFloor?.id)) changeFloor(base.floors[0]?.id)
  }

  function createPlan(next, withRoom = false) {
    const floor = next.floors.at(-1)
    if (!changeFloor(floor.id, null, true)) return
    setCreating(false)
    if (editing) change(next)
    else {
      setEditing(true)
      setDraft(next)
      setHistory({ undo: [model], redo: [] })
    }
    setSelection({ id: withRoom ? next.rooms.at(-1).id : floor.id })
    setExpanded(true)
    setTool(withRoom ? 'select' : 'rectangle')
    setView('plan')
  }

  function addFloor() {
    createPlan({ ...model, floors: [...model.floors, newFloor(model)] })
  }

  function restoreDraft(next) {
    if (!next.floors.some((floor) => floor.id === activeFloor?.id)) {
      setFloorId(next.floors.at(-1)?.id)
    } else {
      const addedFloor = next.floors.find((floor) => !model.floors.some((current) => current.id === floor.id))
      if (addedFloor) setFloorId(addedFloor.id)
      else if (selection?.id) {
        const placement = scenePlacement(next, selection.id)
        if (placement?.floorId) setFloorId(placement.floorId)
      }
    }
    if (selection?.id && !findEntity(next, selection.id)) setSelection(null)
    setFocus((before) => ({ key: before.key + 1 }))
    setTool('select')
    setDraft(next)
    setSaveError('')
  }

  function goBack() {
    if (!history.undo.length || saving || previewLatest) return
    restoreDraft(history.undo.at(-1))
    setHistory({ undo: history.undo.slice(0, -1), redo: [...history.redo, model] })
  }
  function goForward() {
    if (!history.redo.length || saving || previewLatest) return
    restoreDraft(history.redo.at(-1))
    setHistory({ undo: [...history.undo, model], redo: history.redo.slice(0, -1) })
  }

  async function save() {
    if (!dirty || offline || saving || previewLatest) return
    const invalid = issues.find((issue) => issue.severity !== 'warning')
    if (invalid) {
      setSaveError(invalid.message)
      if (invalid.objectId !== 'map') select(invalid.objectId, true)
      return
    }
    setSaving(true)
    setSaveError('')
    try {
      const result = await writeInventory('/map/changes', 'POST', { baseGeometryVersion: saved.geometryVersion, model: geometry(draft) }, attempt)
      mapRequest.current++
      setSaved(result.map)
      setDraft(null)
      setEditing(false)
      setConflict(null)
      setPreviewLatest(false)
      setTool('select')
      setHistory({ undo: [], redo: [] })
      setFloorId(result.idMap?.[activeFloor?.id] || activeFloor?.id)
      if (selection?.id) {
        const id = result.idMap?.[selection.id] || selection.id
        const found = result.map.searchIndex.find((value) => value.id === id)
        setSelection({ id, number: found?.number, entry: found })
      }
      setMessage('Карта сохранена.')
    } catch (error) {
      setSaveError(error.message)
      if (error.code === 'geometry_conflict' || (error.status === 409 && error.details?.geometryVersion !== undefined)) {
        const data = await request('/map').catch(() => null)
        if (data?.map && !data.offline) setConflict(data.map)
      } else if (error.code === 'occupied_place') {
        const { boxes, items } = error.details || {}
        setSaveError(`${error.message} Ящиков: ${boxes || 0}. Предметов: ${items || 0}.`)
        await reload()
      }
    } finally { setSaving(false) }
  }

  function transferDraft() {
    const rebased = rebaseGeometry(saved, draft, conflict)
    if (rebased.conflicts.length && !window.confirm(`В обеих версиях изменены: ${rebased.conflicts.join(', ')}. Оставить ваши значения в черновике?`)) return
    setSaved(conflict)
    setDraft(rebased.map)
    setConflict(null)
    setPreviewLatest(false)
    setSaveError('')
    setHistory({ undo: [conflict], redo: [] })
    setMessage('Правки перенесены в новый черновик.')
  }

  async function move(inventory, target) {
    const result = await writeInventory('/placements/move', 'POST', {
      type: inventory.type, id: inventory.id, version: inventory.version, target,
    }, inventoryAttempt)
    install(result.map)
    setTarget(result.location, result.map, false)
    setMessage('Место обновлено.')
    onInventoryChange()
  }

  async function saveItem(fields) {
    const id = itemForm?.id
    const result = await writeInventory(id ? `/items/${encodeURIComponent(id)}` : '/items', id ? 'PATCH' : 'POST', fields, inventoryAttempt)
    setItemForm(null)
    setItemDirty(false)
    const fresh = await reload()
    setTarget(result.location, fresh || model, false)
    setMessage('Предмет сохранён.')
    onInventoryChange()
  }

  async function showSticker(value, currentModel = current.current.model, signal) {
    if (!value?.number) return
    const selectionAtRequest = current.current.selection
    const { labels } = await request('/labels/resolve', { method: 'POST', body: JSON.stringify({ numbers: [value.number] }), signal })
    const label = labels[0]
    if (signal?.aborted || (!signal && current.current.selection !== selectionAtRequest)) return
    if (!label?.printable) throw new Error('Для этого номера наклейка недоступна.')
    setSticker(label)
    if (label.target?.id) {
      const box = currentModel.boxes?.find((entry) => entry.id === label.target.id)
      const parent = box?.targetId || box?.placeId || box?.target?.id
      if (!sceneUnavailable) setView('3d')
      setFocus((before) => ({ id: rootFurniture(currentModel, parent || label.target.id) || label.target.id, key: before.key + 1 }))
    }
  }

  function discardItemForm() {
    if (itemDirty && !window.confirm(dirtyMessage)) return false
    setItemForm(null)
    setItemDirty(false)
    return true
  }

  const noScene = useCallback(() => {
    setSceneUnavailable(true)
    setView('plan')
  }, [])

  if (!model) return <section className="panel map-start" aria-live="polite">
    <h1>Карта хранения</h1>
    <p>{loadError || 'Загружаем схему и адреса…'}</p>
    {loadError && <button className="secondary" onClick={reload}>Повторить</button>}
  </section>

  const sceneProps = {
    model, floorId: activeFloor?.id, selectedId: selection?.id, targetId, focusId: focus.id,
    focusKey: focus.key, focusPoint: focus.point, onSelect: select, onFloorChange: changeFloor,
    onChange: change, editing: editing && !saving && !previewLatest, showAllKey,
  }
  const stickerEntity = selected?.entity
  const currentSticker = sticker && (sticker.number === entry?.number ||
    (stickerEntity?.boxId && stickerEntity.boxId === sticker.id)) ? sticker : null
  const displayedSticker = currentSticker && ['furniture', 'places'].includes(selected?.key)
    ? { ...currentSticker, marker: stickerEntity.labelMarker || defaultLabelMarker(stickerEntity),
      stickerHint: labelStickerHint(currentSticker.type, stickerEntity.labelMarker) }
    : currentSticker
  const marker = displayedSticker
    ? { ...displayedSticker.marker, sticker: true, hint: displayedSticker.stickerHint, number: displayedSticker.number, type: displayedSticker.type, targetId: displayedSticker.target?.id }
    : entry?.type === 'item' && entry.target ? { number: entry.number, type: 'item', targetId: entry.target.id } : null

  return <section className="room-map no-print">
    <header className="map-header">
      <div><h1>{activeFloor?.name || 'Карта хранения'}</h1>{(editing || offline && cachedAt) && <p>{editing ? 'Черновик плана' : `Снимок от ${new Date(cachedAt).toLocaleString('ru-RU')}`}</p>}</div>
      <div className="map-actions">
        {editing ? <>
          <button type="button" className="secondary" disabled={!history.undo.length || saving || previewLatest} onClick={goBack}>Отменить действие</button>
          <button type="button" className="secondary" disabled={!history.redo.length || saving || previewLatest} onClick={goForward}>Повторить</button>
          <button type="button" className="secondary" disabled={saving} onClick={reset}>Сбросить черновик</button>
          <button type="button" className="primary" disabled={!dirty || saving || offline || previewLatest} onClick={save}>{saving ? 'Сохраняем…' : 'Сохранить'}</button>
        </> : activeFloor && <>
          <button type="button" className="primary" onClick={openSetup} disabled={offline}>Добавить место</button>
          <button type="button" className="secondary" onClick={beginEdit}>Редактировать план</button>
        </>}
      </div>
    </header>
    {creating && <NewPlan model={model} onCreate={createPlan} onCancel={() => setCreating(false)} />}
    {setup && <StorageSetup {...setup} offline={offline} onClose={() => setSetup(null)} onFinish={finishSetup} onRefresh={reload} />}
    {message && <div className="map-notice" role="status">{message}</div>}
    {offline && <div className="map-notice" role="status">Офлайн-просмотр. Сохранение и перенос станут доступны после подключения.</div>}
    {saveError && <div className="map-notice map-error" role="alert">{saveError}</div>}
    {conflict && <div className="map-notice">
      <strong>Карту обновили в другой вкладке. Ваш черновик доступен.</strong>
      <div className="map-actions">
        <button className="secondary" onClick={() => setPreviewLatest(!previewLatest)}>{previewLatest ? 'Вернуться к черновику' : 'Показать последнюю версию'}</button>
        <button className="secondary" onClick={transferDraft}>Перенести мои правки</button>
      </div>
    </div>}
    {(activeFloor || model.searchIndex.length > 0) && <div className="map-command-bar">
      <div className="map-actions">
        {activeFloor && (floors.length > 1 || editing) && <label className="map-floor">План <select value={activeFloor.id} onChange={(event) => changeFloor(event.target.value)}>{floors.map((floor) => <option key={floor.id} value={floor.id}>{floor.name}</option>)}</select></label>}
        {editing && !previewLatest && <button className="secondary" disabled={saving} onClick={addFloor}>Добавить этаж</button>}
        {activeFloor && <div className="segmented-control" role="group" aria-label="Вид карты">
          <button className={view === 'plan' ? 'active' : ''} aria-pressed={view === 'plan'} onClick={() => setView('plan')}>План</button>
          <button className={view === '3d' ? 'active' : ''} aria-pressed={view === '3d'} disabled={sceneUnavailable} onClick={() => setView('3d')}>3D</button>
        </div>}
      </div>
      <form className="map-search" onSubmit={submitSearch}>
        <input aria-label="Поиск по инвентарю" placeholder="Номер или название" value={query} onChange={(event) => {
          searchRequest.current?.abort()
          setQuery(event.target.value)
          setSearch(null)
          setSearchError('')
          setSearching(false)
        }} />
        <button className="primary" type="submit">Найти</button>
      </form>
    </div>}
    {searching && <p className="map-search-status" role="status">Ищем…</p>}
    {searchError && <p className="map-search-status map-error" role="alert">{searchError}</p>}
    {search && <div className="map-matches">
      {search.length ? <ul aria-label="Результаты поиска">{search.map((result) => <li key={result.number}>
        <button onClick={() => resolve(result.number)}><strong>{inventoryTitle(result)}</strong><span>{TYPES[result.type] || result.type} · {addressText(result.address) || 'Место не назначено'}</span></button>
      </li>)}</ul> : <p role="status">Совпадений нет.</p>}
    </div>}
    <div className="map-workbench">
      <div className="map-drawing" ref={drawing}>
        {sceneUnavailable && <p className="map-notice" role="status">3D недоступно. План и список мест доступны ниже.</p>}
        {!activeFloor ? <div className="map-empty">
          <h2>Создайте первую квартиру</h2>
          <p>Добавьте комнату, мебель и место для вещей.</p>
          <button className="primary" onClick={openSetup} disabled={offline}>Создать квартиру</button>
          <button className="text-button" onClick={() => setCreating(true)}>Нарисовать план вручную</button>
        </div> : view === '3d' ? <SceneBoundary onUnavailable={noScene}>
          <Suspense fallback={<div className="map-empty" role="status">Загружаем 3D…</div>}>
            <Scene {...sceneProps} marker={marker} onUnavailable={noScene} />
          </Suspense>
        </SceneBoundary> : <Plan key={activeFloor.id} {...sceneProps} marker={marker} tool={tool} presetId={presetId} onToolChange={setTool} onPresetChange={setPresetId} />}
      </div>
      {(activeFloor || selection) && <aside className="map-side" aria-label="Выбранный объект и места хранения">
        <button className="secondary map-toggle-inspector" aria-expanded={expanded} aria-controls="map-inspector" onClick={() => setExpanded(!expanded)}>{expanded ? 'Свернуть панель' : 'Места хранения'}</button>
        <div className={`map-inspector${expanded ? ' is-expanded' : ''}`} id="map-inspector" ref={inspector} tabIndex={-1}>
          {selection && !isActive(entry) && !selected && entry ? <div className="map-selection" aria-live="polite">
            <h2>№{entry.number}</h2><p>{statusText[entry.status]}</p>
            {entry.status === 'reserved' && <button className="secondary" onClick={() => onOpenBox(entry.number)}>Открыть ящик</button>}
          </div> : <MapInspector model={model} selected={selected} entry={entry} sticker={displayedSticker} setSticker={setSticker} showSticker={showSticker} issues={issues}
            editing={sceneProps.editing} offline={offline} itemForm={itemForm} setItemForm={setItemForm} onItemDirty={setItemDirty} discardItemForm={discardItemForm} saveItem={saveItem} move={move} onChange={change}
            onSelect={(id) => select(id, true)} onClose={() => select(null)} onOpenBox={onOpenBox} onLabels={onLabels} fileToPhoto={fileToPhoto} aiEnabled={aiEnabled}
            onRequestEdit={beginEdit} onFloorChange={(id) => setFloorId(id)} />}
          <MapTree model={model} floor={activeFloor} selectedId={selection?.id} onSelect={(id) => select(id, true)} />
        </div>
      </aside>}
    </div>
  </section>
}

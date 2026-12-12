import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { request, writeInventory } from '../api.js'
import { TYPES, addressText, exactNumber, inventoryTitle, isActive, searchSnapshot, statusText } from '../inventory.js'
import { validateMap } from '../../shared/room-map.js'
import Plan from './Plan.jsx'
import { MapInspector, MapTree } from './MapInspector.jsx'
import { findEntity, geometry, newFloor, rebaseGeometry, rootFurniture, withInventory } from './map-model.js'
import './room-map.css'

const Scene = lazy(() => import('./Scene.jsx'))
const dirtyMessage = 'Есть несохранённые изменения. Выйти без сохранения?'

class SceneBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onUnavailable() }
  render() { return this.state.failed ? null : this.props.children }
}

export default function RoomMap({ jump, onDirty, onOpenBox, onLabels, fileToPhoto, onInventoryChange }) {
  const [saved, setSaved] = useState(null)
  const [draft, setDraft] = useState(null)
  const [history, setHistory] = useState({ undo: [], redo: [] })
  const [floorId, setFloorId] = useState('')
  const [selection, setSelection] = useState(null)
  const [focus, setFocus] = useState({ key: 0 })
  const [showAllKey, setShowAllKey] = useState(0)
  const [view, setView] = useState('plan')
  const [sceneUnavailable, setSceneUnavailable] = useState(false)
  const [editing, setEditing] = useState(false)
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
  const indexed = selection?.number && model?.searchIndex?.find((value) => value.number === selection.number)
  const entry = indexed && selection.entry?.item && indexed.version === selection.entry.version
    ? { ...indexed, item: selection.entry.item } : indexed || selection?.entry
  const targetId = entry?.target?.id || selected?.entity.id || selection?.id

  useEffect(() => { onDirty(dirty || itemDirty) }, [dirty, itemDirty, onDirty])
  useEffect(() => () => { searchRequest.current?.abort(); mapRequest.current++; onDirty(false) }, [onDirty])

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
    setSearch(null)
    setSearchError('')
    setSticker(null)
    setItemForm(null)
    setItemDirty(false)
    setSelection({ id: result.id, number: result.number, entry: result })
    setExpanded(true)
    if (result.floorId) setFloorId(result.floorId)
    const target = result.target?.id
    const box = latest?.boxes?.find((value) => value.id === target)
    const boxParent = box?.targetId || box?.placeId || box?.parentId || box?.target?.id
    const focusId = latest ? rootFurniture(latest, boxParent || target) || target : target
    setFocus((before) => ({ id: focusId, key: before.key + 1 }))
    if (inScene && target && !sceneUnavailable) setView('3d')
  }

  async function resolve(number) {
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
        if (jump?.sticker && jump.number === number && isActive(next) && !current.current.offline) {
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
      resolve(jump.number)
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

  function changeFloor(next, point) {
    if (!discardItemForm()) return
    setFloorId(next)
    setSelection(null)
    setSticker(null)
    setItemForm(null)
    setFocus((before) => ({ point, key: before.key + 1 }))
    if (!point) setShowAllKey((key) => key + 1)
  }

  function select(id, focusObject = false) {
    if (!discardItemForm()) return
    searchRequest.current?.abort()
    setSearching(false)
    setSticker(null)
    setItemForm(null)
    const anchor = model?.furniture.find((object) => object.id === id && object.boxId)
    if (anchor && !editing) id = anchor.boxId
    const found = model?.searchIndex?.find((value) => value.id === id || (anchor && value.id === anchor.boxId))
    if (focusObject && found?.floorId) setFloorId(found.floorId)
    if (focusObject) setFocus((before) => ({ id: rootFurniture(model, id) || id, key: before.key + 1 }))
    if (!id) setFocus((before) => ({ key: before.key + 1 }))
    setSelection(id ? { id, number: found?.number, entry: found } : null)
    setExpanded(Boolean(id))
  }

  function change(next) {
    if (!editing || saving || previewLatest || !next || !model || next === model) return
    if (JSON.stringify(geometry(model)) === JSON.stringify(geometry(next))) return
    setHistory((value) => ({ undo: [...value.undo.slice(-49), model], redo: [] }))
    setDraft(next)
    setSaveError('')
  }

  function beginEdit() {
    setDraft(saved)
    setEditing(true)
    setTool('select')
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
  }

  function addFloor() {
    if (!discardItemForm()) return
    const floor = newFloor(model)
    const next = { ...model, floors: [...model.floors, floor] }
    if (editing) change(next)
    else {
      setEditing(true)
      setDraft(next)
      setHistory({ undo: [model], redo: [] })
    }
    setFloorId(floor.id)
    setSelection({ id: floor.id })
    setExpanded(true)
    setTool('rectangle')
    setView('plan')
  }

  function goBack() {
    if (!history.undo.length || saving || previewLatest) return
    setDraft(history.undo.at(-1))
    setHistory({ undo: history.undo.slice(0, -1), redo: [...history.redo, model] })
    setSaveError('')
  }
  function goForward() {
    if (!history.redo.length || saving || previewLatest) return
    setDraft(history.redo.at(-1))
    setHistory({ undo: [...history.undo, model], redo: history.redo.slice(0, -1) })
    setSaveError('')
  }

  async function save() {
    if (!dirty || offline || saving || previewLatest) return
    const invalid = issues.find((issue) => issue.severity !== 'warning')
    if (invalid) {
      setSaveError(invalid.message)
      if (invalid.objectId !== 'map') select(invalid.objectId)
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
    const { labels } = await request('/labels/resolve', { method: 'POST', body: JSON.stringify({ numbers: [value.number] }), signal })
    const label = labels[0]
    if (!label?.printable || signal?.aborted || (!signal && current.current.selection?.number !== value.number)) return
    setSticker(label)
    if (label.target?.id && !sceneUnavailable) {
      const box = currentModel.boxes?.find((entry) => entry.id === label.target.id)
      const parent = box?.targetId || box?.placeId || box?.target?.id
      setView('3d')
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
  const marker = sticker
    ? { ...sticker.marker, number: sticker.number, type: sticker.type, targetId: sticker.target?.id }
    : entry?.type === 'item' && entry.target ? { number: entry.number, type: 'item', targetId: entry.target.id } : null

  return <section className="room-map no-print">
    <header className="map-header">
      <div><h1>{model.name || 'Карта хранения'}</h1><p>{activeFloor?.name || 'Карта хранения'}{offline && cachedAt && ` · Снимок от ${new Date(cachedAt).toLocaleString('ru-RU')}, версия ${saved.snapshotRevision}`}</p></div>
      <div className="map-actions">
        {editing ? <>
          <button type="button" className="secondary" disabled={!history.undo.length || saving || previewLatest} onClick={goBack}>Отменить действие</button>
          <button type="button" className="secondary" disabled={!history.redo.length || saving || previewLatest} onClick={goForward}>Повторить</button>
          <button type="button" className="secondary" disabled={saving} onClick={reset}>Сбросить черновик</button>
          <button type="button" className="primary" disabled={!dirty || saving || offline || previewLatest} onClick={save}>{saving ? 'Сохраняем…' : 'Сохранить'}</button>
        </> : activeFloor && <button type="button" className="secondary" onClick={beginEdit}>Редактировать</button>}
      </div>
    </header>
    {offline && <div className="map-notice" role="status">Офлайн-просмотр. Сохранение и перенос станут доступны после подключения.</div>}
    {saveError && <div className="map-notice map-error" role="alert">{saveError}</div>}
    {conflict && <div className="map-notice">
      <strong>Карту обновили в другой вкладке. Ваш черновик доступен.</strong>
      <div className="map-actions">
        <button className="secondary" onClick={() => setPreviewLatest(!previewLatest)}>{previewLatest ? 'Вернуться к черновику' : 'Показать последнюю версию'}</button>
        <button className="secondary" onClick={transferDraft}>Перенести мои правки</button>
      </div>
    </div>}
    <div className="map-command-bar">
      <div className="map-actions">
        {activeFloor && <label className="map-floor">Этаж <select value={activeFloor.id} onChange={(event) => changeFloor(event.target.value)}>{floors.map((floor) => <option key={floor.id} value={floor.id}>{floor.name}</option>)}</select></label>}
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
    </div>
    {searching && <p className="map-search-status" role="status">Ищем…</p>}
    {searchError && <p className="map-search-status map-error" role="alert">{searchError}</p>}
    {search && <div className="map-matches">
      {search.length ? <ul aria-label="Результаты поиска">{search.map((result) => <li key={result.number}>
        <button onClick={() => resolve(result.number)}><strong>{inventoryTitle(result)}</strong><span>{TYPES[result.type] || result.type} · {addressText(result.address) || 'Место не назначено'}</span></button>
      </li>)}</ul> : <p role="status">Совпадений нет.</p>}
    </div>}
    <div className="map-workbench">
      <div className="map-drawing">
        {sceneUnavailable && <p className="map-notice" role="status">3D недоступно. План и список мест доступны ниже.</p>}
        {!activeFloor ? <div className="map-empty">
          <h2>План ещё не создан</h2>
          <p>Добавьте этаж и нарисуйте первую комнату.</p>
          <button className="primary" onClick={addFloor}>Создать план</button>
        </div> : view === '3d' ? <SceneBoundary onUnavailable={noScene}>
          <Suspense fallback={<div className="map-empty" role="status">Загружаем 3D…</div>}>
            <Scene {...sceneProps} marker={marker} onUnavailable={noScene} />
          </Suspense>
        </SceneBoundary> : <Plan {...sceneProps} marker={marker} tool={tool} presetId={presetId} onToolChange={setTool} onPresetChange={setPresetId} />}
      </div>
      <aside className="map-side" aria-label="Выбранный объект и места хранения">
        <button className="secondary map-toggle-inspector" aria-expanded={expanded} aria-controls="map-inspector" onClick={() => setExpanded(!expanded)}>{expanded ? 'Свернуть панель' : 'Объект и места хранения'}</button>
        <div className={`map-inspector${expanded ? ' is-expanded' : ''}`} id="map-inspector">
          {selection && !isActive(entry) && !selected && entry ? <div className="map-selection" aria-live="polite">
            <h2>№{entry.number}</h2><p>{statusText[entry.status]}</p>
            {entry.status === 'reserved' && <button className="secondary" onClick={() => onOpenBox(entry.number)}>Открыть ящик</button>}
          </div> : <MapInspector model={model} selected={selected} entry={entry} sticker={sticker} setSticker={setSticker} showSticker={showSticker} issues={issues}
            editing={sceneProps.editing} offline={offline} itemForm={itemForm} setItemForm={setItemForm} onItemDirty={setItemDirty} discardItemForm={discardItemForm} saveItem={saveItem} move={move} onChange={change}
            onSelect={(id) => select(id, true)} onClose={() => select(null)} onOpenBox={onOpenBox} onLabels={onLabels} fileToPhoto={fileToPhoto}
            onRequestEdit={beginEdit} onFloorChange={(id) => setFloorId(id)} />}
          <MapTree model={model} floor={activeFloor} selectedId={selection?.id} onSelect={(id) => select(id, true)} />
        </div>
      </aside>
    </div>
    <div className="map-announcement" role="status">{message}</div>
  </section>
}

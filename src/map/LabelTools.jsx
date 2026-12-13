import { useEffect, useRef, useState } from 'react'
import { request, writeInventory } from '../api.js'
import { TYPES, inventoryTitle } from '../inventory.js'
import LabelPlacementGuide from './LabelPlacementGuide.jsx'
import './room-map.css'

const labelStates = {
  active: 'Зарегистрирован',
  reserved: 'Резерв для будущего ящика',
  free: 'Свободен',
  archived: 'Запись удалена',
}

function optionsFor(mode, range, list) {
  if (mode === 'list') {
    const numbers = [...new Set(list.split(/[;,\s]+/).filter(Boolean).map(Number))]
    if (!numbers.length || numbers.length > 501 || numbers.some((number) => !Number.isSafeInteger(number) || number < 1)) {
      throw new Error('Введите до 501 целого номера больше нуля. Разделяйте номера пробелами или запятыми.')
    }
    return { numbers }
  }
  const from = Number(range.from), to = Number(range.to)
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from || to - from > 500) {
    throw new Error('Укажите диапазон из 1–501 номеров по возрастанию.')
  }
  return { from, to }
}

export default function LabelTools({ range, setRange, selection, offline, onLabels, includeAddress, onIncludeAddress, onMap }) {
  const [mode, setMode] = useState(selection ? 'list' : 'range')
  const [list, setList] = useState(selection?.join(', ') || '')
  const [rows, setRows] = useState([])
  const [checked, setChecked] = useState(new Set())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const network = useRef(null)
  const reserveAttempt = useRef(null)

  function apply(labels, select = (row) => row.printable) {
    const numbers = new Set(labels.filter(select).map((row) => row.number))
    setRows(labels)
    setChecked(numbers)
    onLabels(labels.filter((row) => row.printable && numbers.has(row.number)))
  }

  async function resolve(input) {
    network.current?.abort()
    const controller = new AbortController()
    network.current = controller
    setBusy(true)
    setMessage('')
    try {
      const { labels } = await request('/labels/resolve', { method: 'POST', body: JSON.stringify(input), signal: controller.signal })
      if (!controller.signal.aborted) apply(labels)
    } catch (error) {
      if (!controller.signal.aborted) {
        apply([])
        setMessage(offline ? 'Для проверки номеров нужен интернет.' : error.message)
      }
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }

  useEffect(() => {
    setMode(selection ? 'list' : 'range')
    setList(selection?.join(', ') || '')
    if (!offline) {
      try { resolve(selection ? { numbers: selection } : optionsFor('range', range)) }
      catch (error) { apply([]); setMessage(error.message) }
    } else setBusy(false)
    return () => network.current?.abort()
  }, [selection, offline])

  function toggle(row) {
    const next = new Set(checked)
    if (next.has(row.number)) next.delete(row.number)
    else next.add(row.number)
    setChecked(next)
    onLabels(rows.filter((value) => value.printable && next.has(value.number)))
  }

  const free = rows.filter((row) => row.status === 'free' && checked.has(row.number))
  async function reserve() {
    if (!free.length || offline || busy) return
    if (!window.confirm(`Зарезервировать под будущие ящики номера ${free.map((row) => `№${row.number}`).join(', ')}?`)) return
    setBusy(true)
    setMessage('')
    try {
      const { labels } = await writeInventory('/labels/reservations', 'POST', { numbers: free.map((row) => row.number) }, reserveAttempt)
      const returned = new Map(labels.map((label) => [label.number, label]))
      apply(rows.map((row) => returned.get(row.number) || row), (row) => checked.has(row.number))
      setMessage('Номера зарезервированы. Наклейки готовы к печати.')
    } catch (error) { setMessage(error.message) }
    finally { setBusy(false) }
  }

  function changeInput(action) {
    action()
    apply([])
    setMessage('')
  }

  return <div className="label-tools no-print">
    <h1>Наклейки</h1>
    <p className="label-registry-note">У мебели, полок, ящиков и вещей единый реестр номеров. Каждый QR открывает один объект: сверяйте номер, название и адрес перед печатью и наклеиванием. Номер сохраняется при переносе.</p>
    <form className="label-query" onSubmit={(event) => {
      event.preventDefault()
      try { resolve(optionsFor(mode, range, list)) } catch (error) { apply([]); setMessage(error.message) }
    }}>
      <label className="map-field"><span>Выбор номеров</span><select value={mode} disabled={busy} onChange={(event) => changeInput(() => setMode(event.target.value))}>
        <option value="range">Диапазон</option><option value="list">Список</option>
      </select></label>
      {mode === 'range' ? <>
        <label className="map-field"><span>С номера</span><input inputMode="numeric" value={range.from} disabled={busy} onChange={(event) => changeInput(() => setRange({ ...range, from: event.target.value }))} /></label>
        <label className="map-field"><span>По номер</span><input inputMode="numeric" value={range.to} disabled={busy} onChange={(event) => changeInput(() => setRange({ ...range, to: event.target.value }))} /></label>
      </> : <label className="map-field label-list-input"><span>Номера</span><input value={list} placeholder="5, 6, 7, 24" disabled={busy} onChange={(event) => changeInput(() => setList(event.target.value))} /></label>}
      <button className="secondary" disabled={busy || offline}>Проверить номера</button>
    </form>
    {offline && <p className="map-notice">Для проверки и резерва номеров нужен интернет.</p>}
    {busy && <p role="status">Проверяем номера…</p>}
    {message && <p className="map-notice" role="status">{message}</p>}
    {rows.length > 0 && <>
      <div className="map-actions label-actions">
        <button className="secondary" disabled={busy || offline || free.length === 0} onClick={reserve}>Зарезервировать под ящики{free.length > 0 && ` (${free.length})`}</button>
        <label className="map-checkbox"><input type="checkbox" checked={includeAddress} onChange={(event) => onIncludeAddress(event.target.checked)} /> Печатать адрес на наклейке</label>
      </div>
      {includeAddress && <p className="label-registry-note">После переноса QR откроет тот же объект по новому адресу. Напечатанный адрес потребуется заменить.</p>}
      <p className="label-print-summary" role="status">К печати: {rows.filter((row) => row.printable && checked.has(row.number)).length}. Свободные номера печатаются после резерва. Архивные номера остаются в истории.</p>
      <ul className="label-choices label-placement-choices" aria-label="Результаты проверки номеров и места наклеивания">
        {rows.map((row) => <li key={row.number}>
          <div className="label-choice-content">
          <label className="map-checkbox"><input type="checkbox" checked={checked.has(row.number)} disabled={busy || row.status === 'archived'} onChange={() => toggle(row)} />
            <span><strong>{inventoryTitle(row)}</strong><small>{[TYPES[row.type], labelStates[row.status]].filter(Boolean).join(' · ')}</small></span>
          </label>
          <LabelPlacementGuide entry={row} showObject={false} />
          </div>
          {row.status === 'active' && <button className="text-button" onClick={() => onMap(row.number)} aria-label={`Показать на карте: ${inventoryTitle(row)}`}>Показать на карте</button>}
        </li>)}
      </ul>
    </>}
  </div>
}

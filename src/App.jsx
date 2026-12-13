import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import jsQR from 'jsqr'
import { QRCodeSVG } from 'qrcode.react'
import { parseBoxId, parseInventoryQr, parseLocationId } from './box-links.js'
import { request, writeInventory } from './api.js'
import { TYPES, addressText, inventoryTitle, isActive, statusText } from './inventory.js'
import PwaControls from './PwaControls.jsx'
import DescriptionAssistant from './DescriptionAssistant.jsx'
import {
  Box,
  BookOpen,
  Camera,
  Edit3,
  Eye,
  FileText,
  Image,
  ImageOff,
  List,
  Map as MapIcon,
  MoreHorizontal,
  Plus,
  Printer,
  QrCode,
  Save,
  Search,
  Trash2,
  X,
  ArrowLeft,
  ArrowUpRight,
  Package,
} from 'lucide-react'

const emptyItem = { title: '', category: '', owner: '', size: '', details: '', photo: '' }
const RoomMap = lazy(() => import('./map/RoomMap.jsx'))
const LabelTools = lazy(() => import('./map/LabelTools.jsx'))
const UserGuide = lazy(() => import('./UserGuide.jsx'))
const emptyBox = { box_id: 1, items: [{ ...emptyItem }] }
const defaultLabelSettings = {
  mode: 'grid',
  columns: 3,
  rows: 4,
  width: 58,
  height: 48,
  gap: 4,
  qrSize: 30,
}
const secondaryTabs = [
  { view: 'box', name: 'Ящик', Icon: Box },
  { view: 'list', name: 'Список', Icon: List },
  { view: 'print', name: 'Таблица', Icon: FileText },
]

function clampNumber(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.min(Math.max(number, min), max)
}

function getInitialBoxId() {
  return parseBoxId(window.location.href)
}

function normalizeClientBox(box) {
  return {
    ...box,
    items: Array.isArray(box.items) ? box.items.map((item) => ({ ...emptyItem, ...item, _key: item._key || crypto.randomUUID() })) : [],
  }
}

function getPhotoItem(box) {
  const items = box.items || []
  return items.find((item) => item.photo) || items[0] || emptyItem
}

function getItemTitles(items = []) {
  return items.map((item) => item.title).filter(Boolean).join(', ')
}

function ItemPhoto({ item, boxId, variant = 'large' }) {
  const photo = item?.photo || ''
  const title = item?.title || `Box ${boxId}`

  return (
    <div className={`item-photo item-photo-${variant}${photo ? '' : ' empty'}`} aria-hidden={!photo}>
      {photo ? (
        <img src={photo} alt={title} loading="lazy" />
      ) : variant === 'large' ? (
        <Box size={34} />
      ) : (
        null
      )}
    </div>
  )
}

function boxLink(boxId) {
  return `${window.location.origin}/box/${boxId}`
}

async function fileToPhoto(file) {
  if (!file) return ''

  const imageUrl = URL.createObjectURL(file)

  try {
    const image = new window.Image()
    image.decoding = 'async'
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = reject
      image.src = imageUrl
    })

    const maxSide = 1280
    const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight))
    const width = Math.max(1, Math.round(image.naturalWidth * scale))
    const height = Math.max(1, Math.round(image.naturalHeight * scale))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0, width, height)
    return canvas.toDataURL('image/jpeg', 0.78)
  } finally {
    URL.revokeObjectURL(imageUrl)
  }
}

function IconButton({ children, label, ...props }) {
  return (
    <button className="icon-button" aria-label={label} title={label} type="button" {...props}>
      {children}
    </button>
  )
}

function QrLabel({ boxId, compact = false, qrSize = 132, showNumber = true }) {
  const size = compact ? qrSize : 220

  return (
    <div className={compact ? 'qr-label compact' : 'qr-label'}>
      <QRCodeSVG className="sticker-qr" value={boxLink(boxId)} size={size} level="H" marginSize={4} boostLevel />
      {showNumber && String(boxId).length <= 3 && <span>{boxId}</span>}
    </div>
  )
}

function ScannerModal({ onClose, onScan }) {
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const streamRef = useRef(null)
  const timerRef = useRef(null)
  const detectorRef = useRef(null)
  const activeRef = useRef(false)
  const [error, setError] = useState('')
  const [active, setActive] = useState(false)
  const [starting, setStarting] = useState(false)
  const [manualId, setManualId] = useState('')
  const scanHandler = useRef(onScan)
  scanHandler.current = onScan
  const attempt = useRef(0)
  const closeRef = useRef(null)

  const handleDecoded = useCallback((decoded) => {
    if (!decoded) return false
    const link = parseInventoryQr(decoded, window.location.origin)
    if (!link) {
      setError('Этот QR не ведёт к записи Find My Thing.')
      return false
    }
    scanHandler.current(link)
    return true
  }, [])

  const decodeFrame = useCallback(async () => {
    if (!activeRef.current) return

    const video = videoRef.current
    const canvas = canvasRef.current
    const width = video?.videoWidth || 0
    const height = video?.videoHeight || 0

    if (video && canvas && width > 0 && height > 0) {
      try {
        const detector = detectorRef.current
        if (detector) {
          const codes = await detector.detect(video)
          if (!activeRef.current) return
          const value = codes.find((code) => code.rawValue)?.rawValue
          if (value && handleDecoded(value)) return
        }
      } catch {
        detectorRef.current = null
      }

      try {
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d', { willReadFrequently: true })
        context.drawImage(video, 0, 0, width, height)
        const image = context.getImageData(0, 0, width, height)
        const code = jsQR(image.data, width, height, { inversionAttempts: 'attemptBoth' })
        if (code?.data && handleDecoded(code.data)) return
      } catch {
        // Transient frame read errors can happen in installed mobile PWAs.
      }
    }

    timerRef.current = window.setTimeout(decodeFrame, 140)
  }, [handleDecoded])

  const stopScanner = useCallback(() => {
    attempt.current++
    if (timerRef.current) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }

    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null

    if (videoRef.current) {
      videoRef.current.pause()
      videoRef.current.srcObject = null
    }

    activeRef.current = false
    setActive(false)
  }, [])

  const startScanner = useCallback(async () => {
    stopScanner()
    const currentAttempt = attempt.current
    setStarting(true)
    setError('')

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('getUserMedia is not supported')
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      })
      if (attempt.current !== currentAttempt) { stream.getTracks().forEach((track) => track.stop()); return }

      streamRef.current = stream

      const video = videoRef.current
      if (!video) { stream.getTracks().forEach((track) => track.stop()); return }
      video.srcObject = stream
      video.muted = true
      video.playsInline = true
      await video.play()
      if (attempt.current !== currentAttempt) return

      if ('BarcodeDetector' in window) {
        try { detectorRef.current = new window.BarcodeDetector({ formats: ['qr_code'] }) }
        catch { detectorRef.current = null }
      }

      activeRef.current = true
      setActive(true)
      timerRef.current = window.setTimeout(decodeFrame, 120)
    } catch (scannerError) {
      if (attempt.current !== currentAttempt) return
      console.warn('Find My Thing scanner failed to start', scannerError)
      stopScanner()
      setStarting(false)
      setError('Камера недоступна. Разрешите доступ в браузере или введите номер с наклейки.')
    } finally {
      if (attempt.current === currentAttempt) setStarting(false)
    }
  }, [decodeFrame, stopScanner])

  useEffect(() => {
    const previousFocus = document.activeElement
    closeRef.current?.focus()
    startScanner()
    const onVisibility = () => { if (document.hidden) stopScanner(); else startScanner() }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      stopScanner()
      document.removeEventListener('visibilitychange', onVisibility)
      previousFocus?.focus()
    }
  }, [startScanner, stopScanner])

  return (
    <div className="scanner" role="dialog" aria-modal="true" aria-label="Сканировать QR" onKeyDown={(event) => {
      if (event.key === 'Escape') onClose()
      if (event.key === 'Tab') {
        const controls = [...event.currentTarget.querySelectorAll('button:not(:disabled), input')]
        const first = controls[0], last = controls.at(-1)
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
      }
    }}>
      <video ref={videoRef} className="scanner-video" playsInline muted autoPlay />
      <canvas ref={canvasRef} className="scanner-canvas" aria-hidden="true" />
      <div className="scan-frame" />
      <p className="scanner-hint">Наведите камеру на наклейку Find My Thing</p>
      {!active && (
        <button className="scanner-start primary" type="button" onClick={startScanner} disabled={starting}>
          <Camera size={20} /> {starting ? 'Запуск камеры' : 'Включить камеру'}
        </button>
      )}
      {error && <div className="scan-error">{error}</div>}
      <form className="scanner-manual" onSubmit={(event) => { event.preventDefault(); if (!handleDecoded(manualId)) setError('Введите номер с наклейки.') }}><label htmlFor="manual-box">Или номер с наклейки</label><div><input id="manual-box" inputMode="numeric" placeholder="Номер" value={manualId} onChange={(event) => setManualId(event.target.value)} /><button className="primary" type="submit">Открыть</button></div></form>
      <button className="icon-button" aria-label="Закрыть сканер" onClick={onClose} ref={closeRef}>
        <X size={22} />
      </button>
    </div>
  )
}

function BoxViewer({ box, missing, missingStatus, onEdit, offline, onMap }) {
  return (
    <section className="panel viewer-panel">
      <div className="panel-title">
        <Eye size={20} />
        <h2>Ящик {box.box_id}</h2><span className="count-badge">{missing ? 'Новый' : `${box.items.length} предм.`}</span>
      </div>

      {missing ? (
        <div className="empty-state">
          <strong>{statusText[missingStatus] || 'Ящик пока не создан'}</strong>
          {missingStatus !== 'archived' && <p>Используйте номер с наклейки, чтобы создать ящик.</p>}
        </div>
      ) : (
        <div className="view-list">
          {box.items.length ? box.items.map((item, index) => (
            <article className="view-item" key={item.id || index}>
              <strong>{inventoryTitle({ ...item, type: 'item', name: item.title || 'Без названия' })}</strong>
              <dl>
                <div><dt>Категория</dt><dd>{item.category || '-'}</dd></div>
                <div><dt>Владелец</dt><dd>{item.owner || '-'}</dd></div>
                <div><dt>Размер</dt><dd>{item.size || '-'}</dd></div>
                <div><dt>Описание</dt><dd>{item.details || '-'}</dd></div>
              </dl>
              {item.photo && <ItemPhoto item={item} boxId={box.box_id} variant="view" />}
              {onMap && item.number && <button className="text-button" type="button" onClick={() => onMap(item.number)}>Показать на карте <ArrowUpRight size={16} /></button>}
            </article>
          )) : <p className="muted">В ящике нет предметов.</p>}
        </div>
      )}

      <div className="actions">
        {missingStatus !== 'archived' && <button className="primary" type="button" onClick={onEdit} disabled={offline}>
          <Edit3 size={18} /> {missing ? 'Создать ящик' : 'Редактировать'}
        </button>}
        {!missing && onMap && <button className="secondary" type="button" onClick={() => onMap(box.box_id)}>Показать на карте</button>}
      </div>
    </section>
  )
}

function BoxEditor({ box, onChange, onSave, onDelete, onCancel, saving, missing, offline, aiEnabled }) {
  const [photoError, setPhotoError] = useState('')
  const latestBox = useRef(box)
  latestBox.current = box
  const setItem = (index, key, value) => {
    const next = box.items.map((item, itemIndex) => (
      itemIndex === index ? { ...item, [key]: value } : item
    ))
    onChange({ ...box, items: next })
  }

  const setItemPhoto = async (index, file) => {
    try {
      setPhotoError('')
      const photo = await fileToPhoto(file)
      const current = latestBox.current
      if (photo && current.items.some((entry) => entry._key === box.items[index]._key)) {
        onChange({ ...current, items: current.items.map((entry) => entry._key === box.items[index]._key ? { ...entry, photo } : entry) })
      }
    } catch {
      setPhotoError('Не удалось прочитать фото. Попробуйте другой файл.')
    }
  }

  return (
    <section className="panel editor-panel">
      <div className="panel-title">
        <Box size={20} />
        <h2>{missing ? 'Новый ящик' : 'Редактирование'}</h2>
      </div>

      <fieldset disabled={saving || offline} className="editor-fields">
      <label className="field number-field">
        <span>Номер</span>
        <input
          inputMode="numeric"
          type="number" min="1" step="1" readOnly={!missing}
          value={box.box_id || ''}
          placeholder="Автоматически"
          onChange={(event) => onChange({ ...box, box_id: event.target.value ? Number(event.target.value) : null })}
        />
      </label>

      <div className="items-list">
        {box.items.map((item, index) => (
          <div className="item-row" key={item._key}>
            <div className="item-heading"><strong>{item.number ? `Предмет №${item.number}` : `Предмет ${index + 1}`}</strong><IconButton label="Удалить предмет" onClick={() => onChange({ ...box, items: box.items.filter((_, itemIndex) => itemIndex !== index) })}><Trash2 size={18} /></IconButton></div>
            <label className="field item-name"><span>Название</span><input placeholder="Например, зимние сапоги" value={item.title} onChange={(event) => setItem(index, 'title', event.target.value)} /></label>
            <label className="field"><span>Категория</span><input placeholder="Обувь, одежда, техника…" value={item.category} onChange={(event) => setItem(index, 'category', event.target.value)} /></label>
            <label className="field"><span>Владелец</span><input placeholder="Чья это вещь" value={item.owner} onChange={(event) => setItem(index, 'owner', event.target.value)} /></label>
            <label className="field"><span>Размер</span><input placeholder="Если есть" value={item.size} onChange={(event) => setItem(index, 'size', event.target.value)} /></label>
            <label className="field item-details"><span>Описание</span><textarea placeholder="Цвет, особенности, состояние" rows={3} value={item.details} onChange={(event) => setItem(index, 'details', event.target.value)} /></label>
            <div className="photo-field">
              {item.photo ? (
                <img src={item.photo} alt={`Фото: ${item.title || 'предмет'}`} />
              ) : (
                <div className="photo-placeholder">
                  <Image size={18} />
                </div>
              )}
              <label className="photo-upload">
                <input
                  accept="image/*"
                  capture="environment"
                  type="file"
                  onChange={(event) => {
                    setItemPhoto(index, event.target.files?.[0])
                    event.target.value = ''
                  }}
                />
                <Image size={16} /> Фото
              </label>
              {item.photo && (
                <IconButton label="Убрать фото" onClick={() => setItem(index, 'photo', '')}>
                  <ImageOff size={18} />
                </IconButton>
              )}
            </div>
            <DescriptionAssistant photo={item.photo} details={item.details} onApply={(value) => setItem(index, 'details', value)} enabled={aiEnabled} offline={offline} locked={saving} />
          </div>
        ))}
      </div>

      {photoError && <p className="inline-error" role="alert">{photoError}</p>}
      <div className="actions editor-actions">
        <button className="secondary" type="button" onClick={() => onChange({ ...box, items: [...box.items, { ...emptyItem }] })}>
          <Plus size={18} /> Предмет
        </button>
        <button className="primary" type="button" onClick={onSave} disabled={saving}>
          <Save size={18} /> {saving ? 'Сохранение' : 'Сохранить'}
        </button>
        <button className="secondary" type="button" onClick={onCancel}>
          <Eye size={18} /> Просмотр
        </button>
        {!missing && (
          <button className="danger" type="button" onClick={onDelete}>
            <Trash2 size={18} /> Ящик
          </button>
        )}
      </div>
      </fieldset>
    </section>
  )
}

function PrintableLabels({ from, to, settings, labels, includeAddress, onProblem }) {
  const pagesRef = useRef(null)
  useEffect(() => {
    const root = pagesRef.current
    if (!root) { onProblem(''); return }
    const check = () => {
      if (pagesRef.current !== root) return
      const { columns, rows, width, height, gap, qrSize } = settings
      if (![columns, rows, width, height, gap, qrSize].every((v) => String(v).trim() && Number.isFinite(Number(v))) ||
        !Number.isInteger(+columns) || !Number.isInteger(+rows) || columns < 1 || columns > 6 || rows < 1 || rows > 10 ||
        width < 30 || width > 95 || height < 24 || height > 80 || gap < 0 || gap > 12 || qrSize < 16 || qrSize > 58) {
        onProblem('Проверьте параметры. Допустимо 1–6 колонок, 1–10 строк, ширина 30–95 мм, высота 24–80 мм, зазор 0–12 мм и QR 16–58 мм.')
      } else if (columns * width + (columns - 1) * gap > 186 || rows * height + (rows - 1) * gap > 273) {
        onProblem('Сетка выходит за поля A4. Уменьшите число колонок или строк, размер этикеток или зазор.')
      } else {
        const overflowing = [...root.querySelectorAll('.sticker')].find((cell) =>
          cell.scrollWidth > cell.clientWidth + 1 || cell.scrollHeight > cell.clientHeight + 1)
        onProblem(overflowing ? `На наклейке №${overflowing.dataset.number} мало места. Увеличьте размер этикетки, уменьшите QR или отключите печать адреса.` : '')
      }
    }
    check()
    document.fonts.ready.then(check)
  }, [from, to, labels, includeAddress, settings, onProblem])
  const start = Number(from), end = Number(to)
  const validRange = Number.isSafeInteger(start) && Number.isSafeInteger(end) && start > 0 && end >= start && end - start < 200
  const entries = labels ?? (validRange ? Array.from({ length: end - start + 1 }, (_, index) => ({
    number: start + index, type: 'box', uri: `/box/${start + index}`,
  })) : [])
  const sticker = (entry, compact = false) => entry.type === 'box'
    ? <QrLabel boxId={entry.number} compact={compact} showNumber={!compact || (settings.qrSize >= 30 && entry.number < 100)} />
    : <div className={compact ? 'sticker-qr' : 'qr-label'}><QRCodeSVG value={new URL(entry.uri, window.location.origin).href} size={132} level="M" marginSize={4} title={inventoryTitle(entry)} /></div>
  const caption = (entry) => <div className="sticker-caption">
    <strong>{entry.type === 'box' ? `Ящик ${entry.number}` : `№${entry.number} ${TYPES[entry.type] || entry.type}`}</strong>
    {entry.type !== 'box' && entry.name && entry.name !== TYPES[entry.type] && <span className="sticker-description">{entry.name}</span>}
    {includeAddress && entry.address?.length > 0 && <span className="sticker-description">{addressText(entry.address)}</span>}
  </div>

  if (settings.mode === 'mini') {
    return (
      <div className="mini-label-pages">
        {entries.map((entry) => (
          <div className="mini-label-page" key={entry.number}>
            {sticker(entry)}
            {caption(entry)}
          </div>
        ))}
      </div>
    )
  }

  const columns = Math.floor(clampNumber(settings.columns, defaultLabelSettings.columns, 1, 6))
  const rows = Math.floor(clampNumber(settings.rows, defaultLabelSettings.rows, 1, 10))
  const labelsPerPage = columns * rows
  const pages = []

  for (let index = 0; index < entries.length; index += labelsPerPage) {
    pages.push(entries.slice(index, index + labelsPerPage))
  }

  const style = {
    '--label-columns': columns,
    '--label-rows': rows,
    '--label-width': `${clampNumber(settings.width, defaultLabelSettings.width, 30, 95)}mm`,
    '--label-height': `${clampNumber(settings.height, defaultLabelSettings.height, 24, 80)}mm`,
    '--label-gap': `${clampNumber(settings.gap, defaultLabelSettings.gap, 0, 12)}mm`,
    '--label-qr-size': `${clampNumber(settings.qrSize, defaultLabelSettings.qrSize, 16, 58)}mm`,
  }

  return (
    <div className="label-pages" style={style} ref={pagesRef}>
      {pages.map((pageIds, pageIndex) => (
        <div className="label-page" key={pageIndex}>
          {pageIds.map((entry) => (
            <div className={`sticker${includeAddress && settings.width - settings.qrSize >= 26 ? ' with-address' : ''}`} data-number={entry.number} key={entry.number}>
              {sticker(entry, true)}
              {caption(entry)}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

export default function App() {
  const [boxes, setBoxes] = useState([])
  const [query, setQuery] = useState('')
  const [currentBox, setCurrentBox] = useState(() => normalizeClientBox(emptyBox))
  const [activeView, setActiveView] = useState('home')
  const [boxMode, setBoxMode] = useState('view')
  const [boxMissing, setBoxMissing] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [labelRange, setLabelRange] = useState({ from: 1, to: 12 })
  const [labelSelection, setLabelSelection] = useState(null)
  const [labelSettings, setLabelSettings] = useState(defaultLabelSettings)
  const [labelEntries, setLabelEntries] = useState([])
  const [labelProblem, setLabelProblem] = useState('')
  const [includeAddress, setIncludeAddress] = useState(false)
  const [message, setMessage] = useState('')
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [boxLoading, setBoxLoading] = useState(false)
  const [boxError, setBoxError] = useState('')
  const [offline, setOffline] = useState(!navigator.onLine)
  const [aiEnabled, setAiEnabled] = useState(false)
  const [original, setOriginal] = useState(JSON.stringify(emptyBox))
  const [mapDirty, setMapDirty] = useState(false)
  const [mapJump, setMapJump] = useState(null)
  const [mapInstance, setMapInstance] = useState(0)
  const [mapSupported, setMapSupported] = useState(true)
  const [inventoryResults, setInventoryResults] = useState(null)
  const [missingStatus, setMissingStatus] = useState('')
  const openSequence = useRef(0)
  const boxSaveAttempt = useRef(null)
  const moreTabs = useRef(null)
  const dirty = (boxMode === 'edit' && JSON.stringify(currentBox) !== original) || mapDirty

  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('ru-RU')
    return boxes.filter((box) => [box.box_id, ...box.items.flatMap((item) => [item.title, item.category, item.owner, item.size, item.details])].join(' ').toLocaleLowerCase('ru-RU').includes(term))
  }, [boxes, query])
  const nextBoxId = boxes.reduce((max, box) => Math.max(max, box.box_id), 0) + 1

  async function loadBoxes() {
    const data = await request('/boxes')
    setBoxes(data.boxes.map(normalizeClientBox))
    setOffline(Boolean(data.offline) || !navigator.onLine)
    setLoading(false)
    return data.boxes.map(normalizeClientBox)
  }

  async function openBox(boxId, mode = 'view', history = true) {
    if (history && dirty && !window.confirm('Есть несохранённые изменения. Выйти без сохранения?')) return
    if (!Number.isSafeInteger(Number(boxId)) || Number(boxId) < 1) return
    const sequence = ++openSequence.current
    boxSaveAttempt.current = null
    setMapDirty(false)
    setActiveView('box')
    setBoxMode(mode)
    setBoxLoading(true)
    setBoxError('')
    setMissingStatus('')
    if (history) window.history.pushState({ view: 'box' }, '', `/box/${boxId}`)

    try {
      const data = await request(`/boxes/${boxId}`)
      if (sequence !== openSequence.current) return
      const box = normalizeClientBox(data.box)
      setCurrentBox(box)
      setOriginal(JSON.stringify(box))
      setBoxMissing(false)
      setOffline(Boolean(data.offline) || !navigator.onLine)
    } catch (error) {
      if (sequence !== openSequence.current) return
      if (error.status === 404) {
        const box = { box_id: Number(boxId), items: [] }
        setCurrentBox(box)
        setOriginal(JSON.stringify(box))
        setBoxMissing(true)
        if (mapSupported) {
          const entry = await request(`/locations/resolve/${boxId}`).catch(() => null)
          if (sequence !== openSequence.current) return
          if (entry?.status === 'archived' || entry?.status === 'reserved') setMissingStatus(entry.status)
          if (entry && isActive(entry) && entry.type !== 'box') {
            setMissingStatus('archived')
            setBoxError(`Номер №${boxId} относится к другой записи. Откройте её через поиск на карте.`)
          }
        }
        return
      }
      // The full inventory was cached even if this deep link wasn't opened before.
      const cachedBoxes = await request('/boxes').catch(() => ({ boxes: [] }))
      if (sequence !== openSequence.current) return
      const fallback = cachedBoxes.boxes.find((box) => box.box_id === Number(boxId))
      if (fallback && (cachedBoxes.offline || !navigator.onLine)) {
        const cached = normalizeClientBox(fallback)
        setCurrentBox(cached); setOriginal(JSON.stringify(cached)); setBoxMissing(false); setOffline(true)
      } else setBoxError(error.message)
    } finally {
      if (sequence === openSequence.current) setBoxLoading(false)
    }
  }

  function readRoute() {
    const number = parseLocationId(window.location.pathname)
    const help = /^\/help\/?$/.test(window.location.pathname)
    const box = number || help ? null : getInitialBoxId()
    if (box) { openBox(box, 'view', false); return }
    openSequence.current++
    setBoxMode('view')
    setMapDirty(false)
    if (number || /^\/map\/?$/.test(window.location.pathname)) {
      setActiveView('map')
      if (mapDirty) setMapInstance((value) => value + 1)
      setMapJump(number ? { number } : null)
    } else if (help) {
      setActiveView('help')
    } else {
      setActiveView(['/', '/index.html'].includes(window.location.pathname) ? window.history.state?.view || 'home' : 'notfound')
    }
  }

  useEffect(() => {
    loadBoxes().catch((error) => { setMessage(error.message); setLoading(false) })
    readRoute()
    request('/health').then((data) => setMapSupported(data.map ?? data.storage === 'sqlite')).catch(() => {})
    request('/ai/status').then((data) => setAiEnabled(data.enabled)).catch(() => {})
    const onOffline = () => setOffline(true)
    const onOnline = () => {
      loadBoxes().catch(() => setOffline(true))
      request('/ai/status').then((data) => setAiEnabled(data.enabled)).catch(() => {})
    }
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    window.addEventListener('storage-cache-ready', onOnline)
    return () => { window.removeEventListener('offline', onOffline); window.removeEventListener('online', onOnline); window.removeEventListener('storage-cache-ready', onOnline) }
  }, [])

  useEffect(() => {
    if (activeView !== 'home' || !query.trim() || !mapSupported || offline) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      request(`/search?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal })
        .then((data) => setInventoryResults({ query, entries: data.results }))
        .catch(() => {})
    }, 140)
    return () => { window.clearTimeout(timer); controller.abort() }
  }, [activeView, query, mapSupported, offline])

  useEffect(() => {
    const currentUrl = window.location.pathname + window.location.search + window.location.hash
    const onPop = () => {
      if (dirty && !window.confirm('Есть несохранённые изменения. Выйти без сохранения?')) {
        window.history.pushState({ view: activeView }, '', currentUrl)
        return
      }
      readRoute()
    }
    const beforeUnload = (event) => { if (dirty) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('popstate', onPop)
    window.addEventListener('beforeunload', beforeUnload)
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('beforeunload', beforeUnload) }
  }, [dirty, activeView, currentBox.box_id, mapJump, mapSupported])

  function navigate(view, { number, labels, sticker } = {}) {
    const guideAnchor = view === 'help' && Boolean(window.location.hash)
    if (view === activeView && !number && !labels && !guideAnchor) {
      if (moreTabs.current) moreTabs.current.open = false
      return
    }
    if (dirty && !window.confirm('Есть несохранённые изменения. Выйти без сохранения?')) return
    if (moreTabs.current) moreTabs.current.open = false
    if (view === 'box') { openBox(currentBox.box_id || 1, 'view', false); window.history.pushState({ view }, '', `/box/${currentBox.box_id || 1}`); return }
    openSequence.current++
    setMapDirty(false)
    setBoxMode('view')
    setActiveView(view)
    if (view === 'map') {
      if (activeView === 'map' && mapDirty) setMapInstance((value) => value + 1)
      setMapJump(number ? { number, sticker } : null)
    }
    if (view === 'labels') {
      setLabelEntries([])
      setLabelSelection(labels || null)
    }
    const path = view === 'map' ? (number ? `/loc/${number}` : '/map') : view === 'help' ? '/help' : '/'
    window.history.pushState({ view }, '', path)
    window.scrollTo(0, 0)
  }

  async function saveBox() {
    if (offline || saving) return
    const number = currentBox.box_id
    if (number !== null && (!Number.isSafeInteger(number) || number < 1)) { setMessage('Укажите целый номер ящика больше нуля.'); return }
    setSaving(true)
    try {
      const { items, ...fields } = currentBox
      const payload = {
        ...fields,
        items: items.map(({ _key, ...item }) => item.id || !mapSupported ? item : { ...item, isNew: true }),
      }
      const version = currentBox.version ?? currentBox.last_updated
      const headers = boxMissing ? { 'If-None-Match': '*' } : version ? { 'If-Match': String(version) } : {}
      const data = number === null
        ? await writeInventory('/boxes', 'POST', payload, boxSaveAttempt)
        : await writeInventory(`/boxes/${number}`, 'PUT', payload, boxSaveAttempt, headers)
      const saved = normalizeClientBox(data.box)
      setCurrentBox(saved)
      setOriginal(JSON.stringify(saved))
      setBoxMissing(false)
      setBoxMode('view')
      await loadBoxes().catch(() => setMessage('Ящик сохранён. Список обновится после восстановления связи.'))
      window.history.pushState(null, '', `/box/${saved.box_id}`)
      setMessage(`Ящик ${saved.box_id} сохранен`)
    } catch (error) {
      setMessage(error.code === 'client_update_required' ? 'Черновик сохранён на экране. Обновите приложение и откройте свежую версию ящика перед переносом правок.' : error.message)
    } finally {
      setSaving(false)
    }
  }

  async function deleteBox() {
    if (offline || saving) return
    if (!window.confirm(`Удалить ящик ${currentBox.box_id}?`)) return
    setSaving(true)
    try {
      const version = currentBox.version ?? currentBox.last_updated
      await request(`/boxes/${currentBox.box_id}`, { method: 'DELETE', headers: version ? { 'If-Match': String(version) } : {} })
      setBoxMode('view'); setActiveView('home')
      window.history.pushState({ view: 'home' }, '', '/')
      await loadBoxes()
      setMessage('Ящик удалён')
    } catch (error) { setMessage(error.message) }
    finally { setSaving(false) }
  }

  function startNewBox() {
    if (offline || loading) return
    if (dirty && !window.confirm('Есть несохранённые изменения. Создать другой ящик?')) return
    openSequence.current++
    boxSaveAttempt.current = null
    setMapDirty(false)
    const box = normalizeClientBox({ box_id: mapSupported ? null : nextBoxId, items: [{ ...emptyItem }] })
    setCurrentBox(box)
    setOriginal(JSON.stringify(box))
    setBoxError(''); setMissingStatus(''); setBoxLoading(false)
    setBoxMissing(true)
    setBoxMode('edit')
    setActiveView('box')
    window.history.pushState({ view: 'home' }, '', box.box_id ? `/box/${box.box_id}` : '/')
    if (activeView === 'help') window.scrollTo(0, 0)
  }

  const navButton = (view, name, Icon, utility = false) => (
    <button key={view} aria-current={activeView === view ? 'page' : undefined}
      className={`${activeView === view ? 'active' : ''}${utility ? ' tab-utility' : ''}`}
      type="button" onClick={() => navigate(view)}>
      <Icon size={18} aria-hidden="true" /> {name}
    </button>
  )

  return (
    <div className="app-shell">
      <a className="skip-link" href="#workspace">К содержимому</a>
      {scannerOpen && (
        <ScannerModal
          onClose={() => setScannerOpen(false)}
          onScan={({ type, number }) => {
            setScannerOpen(false)
            if (type === 'box' || !mapSupported) openBox(number, 'view')
            else navigate('map', { number })
          }}
        />
      )}

      <header className="topbar no-print">
        <button className="brand" type="button" onClick={() => navigate('home')} aria-label="Find My Thing — главная"><span className="brand-mark"><Package size={24} /></span><span>Find My Thing</span></button>
        <div className="top-actions">
          <IconButton label="Сканировать QR" onClick={() => setScannerOpen(true)}>
            <Camera size={21} />
          </IconButton>
          <button className="primary new-box-button" aria-label="Новый ящик" type="button" disabled={offline || loading} onClick={startNewBox}><Plus size={20} /><span>Новый ящик</span></button>
        </div>
      </header>

      <nav className="tabs no-print" aria-label="Основная навигация">
        {navButton('home', 'Мои ящики', Box)}
        {navButton('box', 'Ящик', Box, true)}
        {mapSupported && navButton('map', 'Карта', MapIcon)}
        {navButton('list', 'Список', List, true)}
        {navButton('labels', 'Наклейки', QrCode)}
        {navButton('print', 'Таблица', FileText, true)}
        <a href="/help" aria-label="Инструкция" className={activeView === 'help' ? 'active' : ''} aria-current={activeView === 'help' ? 'page' : undefined}
          target={dirty ? '_blank' : undefined} rel={dirty ? 'noopener' : undefined} title={dirty ? 'Инструкция откроется в новой вкладке, чтобы сохранить черновик' : undefined} onClick={(event) => {
          if (dirty || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.defaultPrevented) return
          event.preventDefault()
          navigate('help')
        }}><BookOpen size={18} aria-hidden="true" /><span>Инструк&shy;ция</span></a>
        <details ref={moreTabs} className="mobile-tabs-more" onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
        }} onKeyDown={(event) => {
          if (event.key === 'Escape' && event.currentTarget.open) {
            event.preventDefault()
            event.currentTarget.open = false
            event.currentTarget.querySelector('summary')?.focus()
          }
        }}>
          <summary className={secondaryTabs.some(({ view }) => view === activeView) ? 'active' : ''}><MoreHorizontal size={18} aria-hidden="true" /> Ещё</summary>
          <div className="mobile-tabs-menu">
            {secondaryTabs.map(({ view, name, Icon }) => navButton(view, name, Icon))}
          </div>
        </details>
      </nav>

      <PwaControls offline={offline} editing={dirty} onReconnect={() => loadBoxes().catch(() => setMessage('Связь пока не восстановлена. Попробуйте позже.'))} />
      {message && <div className="toast no-print" role="status"><span>{message}</span><IconButton label="Закрыть сообщение" onClick={() => setMessage('')}><X size={18} /></IconButton></div>}

      <main id="workspace" tabIndex={-1}>
      {activeView === 'help' && <Suspense fallback={<p role="status">Загружаем инструкцию…</p>}>
        <UserGuide mapSupported={mapSupported} offline={offline || loading} onOpen={navigate} onNewBox={startNewBox} onScan={() => setScannerOpen(true)} />
      </Suspense>}
      {activeView === 'map' && <Suspense fallback={<p role="status">Загружаем карту…</p>}>
        <RoomMap key={mapInstance} jump={mapJump} onDirty={setMapDirty} onOpenBox={(number) => openBox(number)} onLabels={(labels) => navigate('labels', { labels })} fileToPhoto={fileToPhoto} onInventoryChange={() => loadBoxes().catch(() => {})} />
      </Suspense>}
      {activeView === 'notfound' && <section className="empty-state"><Package size={40} /><h1>Здесь пока ничего нет</h1><p>Проверьте адрес или вернитесь к своим ящикам.</p><button className="primary" onClick={() => navigate('home')}>К моим ящикам</button></section>}
      {activeView === 'home' && (
        <section className="home-screen no-print">
          <div className="collection-intro"><div><h1>Всё на своём месте.</h1><p>Найдите нужную вещь, не открывая каждый ящик.</p></div><span className="collection-total"><strong>{boxes.length}</strong> ящиков <span>/</span> <strong>{boxes.reduce((count, box) => count + box.items.length, 0)}</strong> предметов</span></div>
          <div className="find-toolbar"><label className="search-box home-search">
            <Search size={20} />
            <input aria-label="Поиск по вещам" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Название, описание, владелец…" />
            {query && <IconButton label="Очистить поиск" onClick={() => setQuery('')}><X size={16} /></IconButton>}
          </label><button className="scan-cta" type="button" onClick={() => setScannerOpen(true)}><QrCode size={22} /> Сканировать QR</button></div>
          {query.trim() && !offline && inventoryResults?.query === query ? <>
            <div className="section-heading"><h2>Результаты поиска <span className="count-badge">{inventoryResults.entries.length}</span></h2></div>
            {inventoryResults.entries.length ? <ul className="catalog-search-results">
              {inventoryResults.entries.map((entry) => <li key={entry.number}>
                <div><strong>{isActive(entry) ? inventoryTitle(entry) : `№${entry.number}`}</strong><p>{statusText[entry.status] || [TYPES[entry.type], addressText(entry.address) || 'Место не назначено'].filter(Boolean).join(' · ')}</p></div>
                <div className="actions">{entry.type === 'box' && isActive(entry) && <button className="text-button" onClick={() => openBox(entry.number)}>Открыть ящик</button>}<button className="secondary" onClick={() => navigate('map', { number: entry.number })}>Показать на карте</button></div>
              </li>)}
            </ul> : <p className="empty-state">Совпадений нет.</p>}
          </> : <>
          <div className="section-heading"><h2>{query ? 'Результаты поиска' : 'Мои ящики'} <span className="count-badge">{filtered.length}</span></h2><button className="text-button" onClick={() => navigate('list')}>Весь список <ArrowUpRight size={16} /></button></div>
          {loading ? <div className="collection-grid" role="status" aria-label="Загрузка ящиков">{[1, 2, 3].map((id) => <div className="card-skeleton" key={id}><span /><span /><span /></div>)}</div> : filtered.length ? <div className="collection-grid">{filtered.map((box) => <button className="storage-card" key={box.box_id} onClick={() => openBox(box.box_id, 'view')}><div className="card-photo"><ItemPhoto item={getPhotoItem(box)} boxId={box.box_id} variant="large" /><span className="box-number">№ {box.box_id}</span></div><div className="card-body"><div className="card-title"><h3>Ящик {box.box_id}</h3><ArrowUpRight size={18} /></div><p>{getItemTitles(box.items) || 'Пока без вещей'}</p><div className="card-meta"><span>{box.items.length} предм.</span>{box.items.some((item) => item.owner) && <span>{[...new Set(box.items.map((item) => item.owner).filter(Boolean))].join(', ')}</span>}</div></div></button>)}</div> : <div className="empty-state"><Package size={40} /><h2>{query ? 'Ничего не нашлось' : 'У каждой вещи будет своё место'}</h2><p>{query ? 'Попробуйте другое название, описание или имя владельца.' : 'Создайте первый ящик и добавьте вещи. Его можно будет открыть по QR на наклейке.'}</p><button className="secondary" disabled={offline} onClick={query ? () => setQuery('') : startNewBox}>{query ? 'Сбросить поиск' : 'Создать ящик'}</button></div>}
          </>}
          <div className="storage-tip"><QrCode size={22} /><p><strong>Наклейка — короткий путь к вещам.</strong><br />Сканируйте QR, чтобы открыть запись.</p><button className="text-button" onClick={() => navigate('labels')}>Напечатать QR <ArrowUpRight size={16} /></button></div>
        </section>
      )}

      {activeView === 'box' && (
        <div className="workspace box-workspace">
          <div className="box-heading no-print"><button className="text-button" onClick={() => navigate('home')}><ArrowLeft size={18} /> К ящикам</button><span className="muted">{boxMode === 'edit' ? 'Редактирование' : 'Содержимое ящика'}</span></div>
          {boxLoading ? <div className="card-skeleton" role="status" aria-label="Загрузка ящика"><span /><span /></div> : boxError ? <div className="empty-state" role="alert"><h2>Ящик не загрузился</h2><p>{boxError}</p><button className="secondary" onClick={() => openBox(getInitialBoxId() || currentBox.box_id, 'view', false)}>Повторить</button></div> : boxMode === 'edit' ? (
            <BoxEditor
              box={currentBox}
              onChange={(box) => setCurrentBox(normalizeClientBox(box))}
              onSave={saveBox}
              onDelete={deleteBox}
              onCancel={() => { if (!dirty || window.confirm('Отменить несохранённые изменения?')) { if (!currentBox.box_id) { setActiveView('home'); setBoxMode('view') } else { setCurrentBox(JSON.parse(original)); setBoxMode('view') } } }}
              saving={saving}
              missing={boxMissing}
              offline={offline}
              aiEnabled={aiEnabled}
            />
          ) : (
            <BoxViewer box={currentBox} missing={boxMissing} missingStatus={missingStatus} offline={offline} onEdit={() => setBoxMode('edit')} onMap={mapSupported ? (number) => navigate('map', { number }) : null} />
          )}
          {!boxLoading && !boxError && currentBox.box_id && <aside className="panel qr-panel no-print"><div className="panel-title"><QrCode size={20} /><h2>QR ящика {currentBox.box_id}</h2></div><QrLabel boxId={currentBox.box_id} /><a className="box-permalink" href={boxLink(currentBox.box_id)}>{`/box/${currentBox.box_id}`}</a><p className="muted">Ссылка на этот ящик всегда остаётся прежней.</p><button className="secondary" onClick={() => { setLabelRange({ from: currentBox.box_id, to: currentBox.box_id }); navigate('labels', { labels: [currentBox.box_id] }) }}><Printer size={18} /> Печать наклейки</button></aside>}
        </div>
      )}

      {activeView === 'list' && (
        <section className="panel list-panel no-print">
          <label className="search-box">
            <Search size={18} />
            <input aria-label="Поиск по списку" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск вещи, категории, владельца, размера" />
          </label>
          <div className="box-list grid-list">
            {filtered.map((box) => {
              const photoItem = getPhotoItem(box)

              return (
                <button key={box.box_id} type="button" onClick={() => openBox(box.box_id, 'view')} className={`box-list-card${currentBox.box_id === box.box_id ? ' selected' : ''}`}>
                  <ItemPhoto item={photoItem} boxId={box.box_id} variant="large" />
                  <span className="box-list-content">
                    <strong>Ящик {box.box_id}</strong>
                    <span>{getItemTitles(box.items) || 'Пусто'}</span>
                  </span>
                </button>
              )
            })}
          </div>
          {!filtered.length && <p className="empty-state">{loading ? 'Загрузка списка…' : 'Ящиков по этому запросу нет.'}</p>}
        </section>
      )}

      {activeView === 'labels' && (
        <section className="print-surface">
          {mapSupported && <Suspense fallback={<p className="no-print" role="status">Загружаем наклейки…</p>}>
            <LabelTools range={labelRange} setRange={setLabelRange} selection={labelSelection} offline={offline} onLabels={setLabelEntries} includeAddress={includeAddress} onIncludeAddress={setIncludeAddress} onMap={(number) => navigate('map', { number, sticker: true })} />
          </Suspense>}
          <div className="print-toolbar no-print">
            <div className="segmented-control" role="group" aria-label="Режим печати наклеек">
              <button
                className={labelSettings.mode === 'grid' ? 'active' : ''}
                type="button"
                onClick={() => setLabelSettings({ ...labelSettings, mode: 'grid' })}
              >
                Лист A4
              </button>
              <button
                className={labelSettings.mode === 'mini' ? 'active' : ''}
                type="button"
                onClick={() => setLabelSettings({ ...labelSettings, mode: 'mini' })}
              >
                Мини-принтер
              </button>
            </div>
            {!mapSupported && <><label>С <input value={labelRange.from} inputMode="numeric" onChange={(event) => setLabelRange({ ...labelRange, from: event.target.value })} /></label>
            <label>По <input value={labelRange.to} inputMode="numeric" onChange={(event) => setLabelRange({ ...labelRange, to: event.target.value })} /></label></>}
            {labelSettings.mode !== 'mini' && (
              <>
                <label>Колонки <input value={labelSettings.columns} inputMode="numeric" onChange={(event) => setLabelSettings({ ...labelSettings, columns: event.target.value })} /></label>
                <label>Строки <input value={labelSettings.rows} inputMode="numeric" onChange={(event) => setLabelSettings({ ...labelSettings, rows: event.target.value })} /></label>
                <label>Ширина, мм <input value={labelSettings.width} inputMode="numeric" onChange={(event) => setLabelSettings({ ...labelSettings, width: event.target.value })} /></label>
                <label>Высота, мм <input value={labelSettings.height} inputMode="numeric" onChange={(event) => setLabelSettings({ ...labelSettings, height: event.target.value })} /></label>
                <label>Зазор, мм <input value={labelSettings.gap} inputMode="numeric" onChange={(event) => setLabelSettings({ ...labelSettings, gap: event.target.value })} /></label>
                <label>QR, мм <input value={labelSettings.qrSize} inputMode="numeric" onChange={(event) => setLabelSettings({ ...labelSettings, qrSize: event.target.value })} /></label>
              </>
            )}
            <button className="primary" type="button" disabled={Boolean(labelProblem) || (mapSupported && !labelEntries.length)} onClick={() => window.print()}><Printer size={18} /> Печать</button>
          </div>
          {labelProblem && <p className="inline-error no-print" role="alert">{labelProblem}</p>}
          <PrintableLabels from={labelRange.from} to={labelRange.to} settings={labelSettings} labels={mapSupported ? labelEntries : undefined} includeAddress={includeAddress} onProblem={setLabelProblem} />
        </section>
      )}

      {activeView === 'print' && (
        <section className="print-surface">
          <div className="print-toolbar no-print">
            <button className="primary" type="button" onClick={() => window.print()}><Printer size={18} /> Печать A4</button>
          </div>
          <div className="inventory-table-scroll" role="region" aria-label="Таблица вещей" tabIndex={0}><table className="inventory-table">
            <thead>
              <tr>
                <th>Фото</th>
                <th>Ящик</th>
                <th>Предмет</th>
                <th>Категория</th>
                <th>Владелец</th>
                <th>Размер</th>
                <th>Описание</th>
              </tr>
            </thead>
            <tbody>
              {boxes.flatMap((box) => (box.items.length ? box.items : [{ ...emptyItem }]).map((item, index) => (
                <tr key={`${box.box_id}-${index}`}>
                  <td className="inventory-photo-cell"><ItemPhoto item={item} boxId={box.box_id} variant="table" /></td>
                  <td>{box.box_id}</td>
                  <td>{item.title}</td>
                  <td>{item.category}</td>
                  <td>{item.owner}</td>
                  <td>{item.size}</td>
                  <td>{item.details}</td>
                </tr>
              )))}
            </tbody>
          </table></div>
        </section>
      )}
      </main>
      <footer className="app-footer no-print"><span>Find My Thing</span><span>Изменения видны всем посетителям.</span></footer>
    </div>
  )
}

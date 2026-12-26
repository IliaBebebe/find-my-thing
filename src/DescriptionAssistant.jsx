import { useEffect, useRef, useState } from 'react'
import { Sparkles } from 'lucide-react'

export default function DescriptionAssistant({ photo, details, onApply, enabled, offline, locked }) {
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const controller = useRef(null)
  useEffect(() => {
    setDraft(''); setError(''); setBusy(false)
    return () => controller.current?.abort()
  }, [photo])

  async function generate() {
    controller.current?.abort()
    const pending = new AbortController()
    controller.current = pending
    setBusy(true); setError(''); setDraft('')
    try {
      const response = await fetch('/api/ai/description', {
        method: 'POST', signal: pending.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ photo }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data?.description) throw new Error(data?.error || 'Не удалось создать описание. Попробуйте позже.')
      if (!pending.signal.aborted) setDraft(data.description)
    } catch (failure) {
      if (!pending.signal.aborted) setError(failure.message === 'Failed to fetch' ? 'Нет связи с сервисом. Попробуйте позже.' : failure.message)
    } finally { if (!pending.signal.aborted) setBusy(false) }
  }

  return <div className="description-assistant">
    <button className="ai-button" type="button" onClick={generate} disabled={!photo || !enabled || offline || busy || locked}>
      <Sparkles size={18} aria-hidden="true" /> {busy ? 'Составляем описание…' : 'Описать по фото'}
    </button>
    <p className="muted ai-hint">{offline ? 'Для описания нужен интернет.' : !enabled ? 'ИИ ещё не подключён на сервере.' : 'Фото будет отправлено ИИ. Получится только описание, которое можно изменить.'}</p>
    {busy && <div className="text-skeleton" role="status" aria-label="Создаётся описание"><span /><span /><span /></div>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    {draft && <div className="ai-draft"><label className="field"><span>Предложенное описание</span><textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={4} /></label><div className="actions"><button className="primary" type="button" disabled={!draft.trim() || locked} onClick={() => { onApply(draft.trim()); setDraft('') }}>{details ? 'Заменить описание' : 'Использовать описание'}</button>{details && <button className="secondary" type="button" disabled={!draft.trim() || locked} onClick={() => { onApply(`${details}\n${draft.trim()}`); setDraft('') }}>Добавить к описанию</button>}<button className="text-button" type="button" onClick={() => setDraft('')}>Отменить</button></div></div>}
  </div>
}

import { useEffect, useRef, useState } from 'react'
import { nextPlanName, startPlan } from './plan-model.js'

export default function NewPlan({ model, onCreate, onCancel }) {
  const dialog = useRef(null)
  const [withRoom, setWithRoom] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function submit(event) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    try {
      const next = startPlan(model, {
        name: fields.get('planName'),
        ceilingHeight: Number(fields.get('ceiling')),
        room: withRoom && {
          name: fields.get('roomName'),
          width: Number(fields.get('width')), depth: Number(fields.get('depth')),
        },
      })
      onCreate(next, withRoom)
    } catch (failure) { setError(failure.message) }
  }

  return <dialog ref={dialog} className="map-new-plan" aria-labelledby="plan-heading" onCancel={onCancel}>
    <form onSubmit={submit}>
      <h2 id="plan-heading">Новый план квартиры</h2>
      <p>План появится отдельным этажом на общей карте. После сохранения все посетители смогут его видеть и менять. Не указывайте настоящий адрес.</p>
      <div className="map-fields">
        <label className="map-field"><span>Название плана</span><input name="planName" required maxLength={200} defaultValue={nextPlanName(model.floors)} /></label>
        <label className="map-field"><span>Высота потолка, см</span><input name="ceiling" type="number" min="1" defaultValue="270" required /></label>
      </div>
      <fieldset>
        <legend>С чего начать</legend>
        <label className="map-checkbox"><input type="radio" name="start" checked={!withRoom} onChange={() => setWithRoom(false)} />Нарисовать комнаты на сетке</label>
        <label className="map-checkbox"><input type="radio" name="start" checked={withRoom} onChange={() => setWithRoom(true)} />Задать размеры первой комнаты</label>
      </fieldset>
      {withRoom && <>
        <label className="map-field"><span>Название комнаты</span><input name="roomName" defaultValue="Комната 1" maxLength={200} /></label>
        <div className="map-fields">
          <label className="map-field"><span>Ширина, см</span><input name="width" type="number" min="1" defaultValue="400" required /></label>
          <label className="map-field"><span>Длина, см</span><input name="depth" type="number" min="1" defaultValue="300" required /></label>
        </div>
      </>}
      {error && <p className="map-error" role="alert">{error}</p>}
      <div className="map-actions">
        <button className="primary" type="submit">Создать черновик</button>
        <button className="secondary" type="button" onClick={onCancel}>Отмена</button>
      </div>
    </form>
  </dialog>
}

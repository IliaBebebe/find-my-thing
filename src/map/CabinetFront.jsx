import { inventoryTitle } from '../inventory.js'
import { frontElevation } from './plan-model.js'

export default function CabinetFront({ model, furniture, target, onSelect }) {
  const places = frontElevation(model.places, furniture)
  if (!places.length) return null
  const scale = Math.min(180 / furniture.width, 212 / furniture.height)
  const width = furniture.width * scale, height = furniture.height * scale
  const selected = places.find((place) => place.id === target?.id)
  const ids = new Set([furniture.id, ...places.map((place) => place.id)])
  const boxes = (model.boxes || []).filter((box) => ids.has(box.placeId) && !model.furniture.some((f) => f.boxId === box.id))
  const title = inventoryTitle(furniture)
  return <section className="plan-elevation" aria-label={`Вид спереди. ${title}`}>
    <svg viewBox={`-8 -8 ${width + 16} ${height + 16}`} role="img" aria-label={`Вид спереди. ${selected ? inventoryTitle(selected) : title}`}>
      <rect width={width} height={height} rx="2" fill="#faf6f0" stroke={target?.id === furniture.id ? '#07599b' : '#746550'} strokeWidth="4" />
      {places.map((place) => {
        const x = place.x * scale, y = height - (place.y + place.height) * scale
        const w = place.width * scale, h = place.height * scale
        const active = selected?.id === place.id
        const shelf = place.type === 'shelf'
        return <g key={place.id} onClick={() => onSelect(place.id)} className={active ? 'active' : ''}>
          <title>{inventoryTitle(place)}</title>
          <rect x={x} y={y} width={w} height={Math.max(2, h)} fill={active ? '#9ed6fa' : shelf ? '#947b59' : 'transparent'} strokeWidth={active ? 3 : 1.5} stroke={active ? '#07599b' : '#947b59'} />
          {shelf && <rect x={x} y={y - 10} width={w} height={20} fill="transparent" />}
          {place.number && w > 26 && (shelf || h > 16) && <text x={x + w / 2} y={shelf ? y - 5 : y + 13} textAnchor="middle">№{place.number}</text>}
        </g>
      })}
    </svg>
    <div>
      <h3>{title}</h3>
      <p>Вид спереди. Выберите секцию или полку на схеме или в списке мест.</p>
      {selected && <p className="plan-elevation-choice">{inventoryTitle(selected)}{selected.type === 'shelf' && ` · ${furniture.y + selected.y + selected.height} см от пола до поверхности`}</p>}
      {boxes.length > 0 && <div className="map-actions">{boxes.map((box) => <button key={box.id} className="secondary" aria-pressed={target?.id === box.id} onClick={() => onSelect(box.id)}>{inventoryTitle(box)}</button>)}</div>}
    </div>
  </section>
}

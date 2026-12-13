import { addressText, inventoryTitle } from '../inventory.js'
import { labelFaces, labelPlacementText } from './label-guide.js'
import './label-guide.css'

export default function LabelPlacementGuide({ entry, showObject = true }) {
  const active = entry.status === 'active'
  return <dl className="label-placement-guide">
    {showObject && <div><dt>Объект наклейки</dt><dd>{inventoryTitle(entry)}</dd></div>}
    {active && <div><dt>Где найти</dt><dd>{addressText(entry.address) || 'Место на карте не назначено'}</dd></div>}
    <div><dt>Куда клеить</dt><dd>{labelPlacementText(entry)}</dd></div>
    {active && entry.type !== 'item' && entry.marker?.face && <div><dt>Сторона объекта</dt><dd>{labelFaces[entry.marker.face] || entry.marker.face}</dd></div>}
  </dl>
}

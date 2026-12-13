export const labelFaces = {
  front: 'Передняя грань', back: 'Задняя грань', left: 'Левая грань',
  right: 'Правая грань', top: 'Верхняя грань', bottom: 'Нижняя грань',
}

const hints = {
  cabinet: 'Передняя дверца или внешний передний край шкафа',
  section: 'Видимая стойка выбранного отделения',
  shelf: 'Передняя кромка именно этой полки',
  drawer: 'Верхняя часть фасада выдвижного ящика',
  rack: 'Передняя стойка стеллажа на уровне глаз',
  dresser: 'Передний край корпуса комода над ящиками',
  nightstand: 'Верхняя часть фасада тумбы',
  'wall-shelf': 'Передняя кромка навесной полки',
  box: 'Передняя сторона самой коробки',
  item: 'Ровная доступная часть самого предмета',
}

export const labelFaceHint = (face) => labelFaces[face]
  ? `${labelFaces[face]} объекта — место отмечено на модели`
  : ''

export function labelStickerHint(type, marker) {
  return labelFaceHint(marker?.face) || hints[type] || 'Видимая доступная сторона самого объекта'
}

// Local coordinates in centimetres, matching scenePlacement and labelPoint.
export function defaultLabelMarker(entity = {}, face = 'front') {
  const width = entity.width || 40, height = entity.height || 100, depth = entity.depth || 40
  const selectedFace = Object.hasOwn(labelFaces, face) ? face : 'front'
  const marker = {
    x: ['section', 'rack'].includes(entity.type) ? -width / 2 + Math.min(1, width / 2) : entity.presetId === 'cabinet-double' ? -width / 4 : 0,
    y: height * ({ section: 0.65, rack: 0.75, drawer: 0.8, nightstand: 0.8, cabinet: 0.65 }[entity.type] || 0.5),
    z: depth / 2,
    face: selectedFace,
  }
  if (entity.type === 'dresser') marker.y = Math.max(0, height - 1)
  if (selectedFace === 'left' || selectedFace === 'right') { marker.x = (selectedFace === 'left' ? -1 : 1) * width / 2; marker.z = 0 }
  if (selectedFace === 'back') marker.z = -depth / 2
  if (selectedFace === 'top' || selectedFace === 'bottom') { marker.x = 0; marker.y = selectedFace === 'top' ? height : 0; marker.z = 0 }
  return marker
}

import { labelStickerHint } from '../../shared/label-marker.js'
export { labelFaces, labelFaceHint } from '../../shared/label-marker.js'

export function labelPlacementText(entry) {
  if (entry.status === 'free') return 'Сначала зарезервируйте номер под будущий ящик.'
  if (entry.status === 'archived') return 'Запись удалена. Этот номер нельзя использовать для другого объекта.'
  if (entry.status === 'reserved') return 'На будущую коробку. При регистрации ящика укажите этот же номер.'
  return entry.stickerHint || labelStickerHint(entry.type, entry.marker)
}

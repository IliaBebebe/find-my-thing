export const TYPES = {
  floor: 'Этаж', room: 'Комната', vertex: 'Угол', wall: 'Стена',
  opening: 'Проём', door: 'Дверь', window: 'Окно', stair: 'Лестница',
  cabinet: 'Шкаф', furniture: 'Мебель', place: 'Место хранения',
  rack: 'Стеллаж', nightstand: 'Тумба', dresser: 'Комод', 'wall-shelf': 'Навесная полка', 'box-model': 'Ящик',
  section: 'Секция', shelf: 'Полка', drawer: 'Выдвижной ящик',
  box: 'Ящик', item: 'Предмет',
}

export const statusText = {
  reserved: 'Ящик по этой наклейке ещё не зарегистрирован',
  archived: 'Запись удалена',
  unknown: 'Совпадений нет',
}

export const inventoryNumber = (number) => Number.isSafeInteger(number) ? `№${number}` : ''
export const exactNumber = (query) => /^[№#]?\s*\d+$/.test(query) ? Number(query.replace(/^[№#]\s*/, '')) : null
export const addressText = (address = []) => address.map(({ type, name, number }) =>
  [name || TYPES[type], inventoryNumber(number)].filter(Boolean).join(' '),
).join(' → ')
export const inventoryTitle = (entry) =>
  [entry.name || entry.title || TYPES[entry.type] || 'Объект', inventoryNumber(entry.number)].filter(Boolean).join(' ')
export const isActive = (entry) => Boolean(entry && (!entry.status || entry.status === 'active'))

export const searchableText = (entry) => [
  entry.name, entry.title, entry.category, entry.owner, entry.size, entry.details,
  TYPES[entry.type], ...((entry.address || []).map((part) => part.name)),
].filter(Boolean).join(' ').toLocaleLowerCase('ru-RU')

export function searchSnapshot(map, input) {
  const query = input.trim().toLocaleLowerCase('ru-RU')
  const entries = map?.searchIndex || []
  if (!query) return []
  const number = exactNumber(query)
  if (number !== null) return entries.filter((entry) => entry.number === number)
  return entries.filter((entry) => isActive(entry) && `${entry.searchText || ''} ${searchableText(entry)}`.toLocaleLowerCase('ru-RU').includes(query))
}

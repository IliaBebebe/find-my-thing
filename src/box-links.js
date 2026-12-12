// Keep the printed /box/{id} contract; also accept older scanner payloads.
export function parseBoxId(value, base = 'https://storage.local') {
  const raw = String(value || '').trim()
  let id
  if (/^\d+$/.test(raw)) id = Number(raw)
  else {
    try {
      const url = new URL(raw, base)
      if (!['http:', 'https:'].includes(url.protocol)) return null
      const match = url.pathname.match(/^\/box\/(\d+)\/?$/)
        || url.hash.match(/^#\/?box\/(\d+)\/?$/)
      id = Number(match?.[1] || url.searchParams.get('box_id') || url.searchParams.get('box'))
    } catch { return null }
  }
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

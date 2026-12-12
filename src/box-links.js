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

export function parseLocationId(pathname) {
  const match = pathname.match(/^\/loc\/(\d+)\/?$/)
  return match ? parseBoxId(match[1]) : null
}

export function parseInventoryQr(value, origin) {
  const raw = String(value || '').trim()
  if (/^[№#]?\s*\d+$/.test(raw)) {
    const number = parseBoxId(raw.replace(/^[№#]\s*/, ''))
    return number ? { type: 'number', number } : null
  }
  try {
    const url = new URL(raw, origin)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    if (url.origin === origin) {
      const location = parseLocationId(url.pathname)
      if (location) return { type: 'location', number: location }
    } else if (!['mystorage.rexcorp.space', 'mystorage.rexcorp.dynv6.net', 'find-my-thing.rexcorp.space'].includes(url.hostname)) {
      return null
    }
    const number = parseBoxId(url.href, origin)
    return number ? { type: 'box', number } : null
  } catch {
    return null
  }
}

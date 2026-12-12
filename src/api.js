export async function request(path, options = {}) {
  const { headers, ...init } = options
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...headers },
  })

  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw Object.assign(new Error(body.error || 'Ошибка запроса'), body, { status: response.status })
  }
  if (response.status === 204) return null
  const data = await response.json()
  if (response.headers.get('X-Storage-Offline')) {
    data.offline = true
    data.cachedAt = response.headers.get('X-Storage-Cached-At')
  }
  return data
}

// Reuse a key when the server might have committed a request whose response was lost.
export function writeInventory(path, method, data, pending, headers = {}) {
  const body = JSON.stringify(data)
  const fingerprint = JSON.stringify([path, method, body, headers])
  if (pending.current?.fingerprint !== fingerprint) {
    pending.current = { fingerprint, key: crypto.randomUUID() }
  }
  const attempt = pending.current
  return request(path, {
    method,
    body,
    headers: { ...headers, 'Idempotency-Key': attempt.key },
  }).then((result) => {
    if (pending.current === attempt) pending.current = null
    return result
  })
}

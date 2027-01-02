function webUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value)
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    if (url.username || url.password || url.search || url.hash) return null
    if (url.protocol === 'https:' || (local && url.protocol === 'http:')) return url
  } catch {
    // Invalid configuration is handled by the caller.
  }
  return null
}

export function apiBaseUrl(value = process.env.NEXT_PUBLIC_API_BASE_URL) {
  const url = webUrl(value)
  if (!url) return null
  const path = url.pathname.replace(/\/+$/, '').replace(/(?:\/api\/v1)+$/, '')
  return url.origin + path + '/api/v1'
}

export function portalLoginUrl(value = process.env.NEXT_PUBLIC_PORTAL_LOGIN_URL) {
  return webUrl(value)?.href ?? null
}

export function canonicalOrigin(value = process.env.SITE_CANONICAL_ORIGIN) {
  const url = webUrl(value)
  return url && url.protocol === 'https:' && url.origin === value ? url.origin : null
}

export function institutionalMetadata(title, path) {
  const origin = canonicalOrigin()
  return { title, ...(origin && { alternates: { canonical: origin + path } }) }
}

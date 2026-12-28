export function mediaUrl(media) {
  if (typeof media?.url !== 'string') return null
  try {
    const url = new URL(media.url)
    const safe = url.protocol === 'https:' && url.hostname === 'res.cloudinary.com'
      && !url.port && !url.username && !url.password && !url.search && !url.hash
      && /^\/[\w-]+\/image\/upload\/[\w./-]+\.(avif|gif|jpe?g|png|webp)$/i.test(url.pathname)
      && !url.pathname.includes('..')
    return safe ? url.href : null
  } catch {
    return null
  }
}

export function isoDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
}

export function displayDate(value) {
  return new Intl.DateTimeFormat('en', {
    dateStyle: 'long', timeZone: 'UTC',
  }).format(new Date(value))
}

export function excerpt(copy, limit = 340) {
  if (copy.length <= limit) return copy
  const end = copy.lastIndexOf(' ', limit - 1)
  return copy.slice(0, end > limit - 60 ? end : limit - 1).trimEnd() + '…'
}

function creationTime(item) {
  const time = typeof item.createdAt === 'string' ? Date.parse(item.createdAt) : NaN
  return Number.isFinite(time) ? time : Number.MAX_SAFE_INTEGER
}

// Creation order keeps these images stable when captions are edited.
export function editorialPhotos(items = []) {
  const [about, academics, admissions] = items.filter(item => mediaUrl(item.imageId))
    .toSorted((a, b) => creationTime(a) - creationTime(b) || a._id.localeCompare(b._id))
  return { about, academics, admissions }
}

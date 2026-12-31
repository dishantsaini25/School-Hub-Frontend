import { useState } from 'react'

export default function MediaPreview({ media, lazy = false }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <p className="text-sm text-accessible-muted">Preview unavailable</p>
  return <img src={media.url} alt={`Preview of image ${media._id}`} loading={lazy ? 'lazy' : 'eager'}
    referrerPolicy="no-referrer" className="aspect-[4/3] w-28 rounded-control border border-silver-linen bg-ivory-mist object-contain"
    onError={() => setFailed(true)} />
}

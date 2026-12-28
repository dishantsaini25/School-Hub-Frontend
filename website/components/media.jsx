'use client'

import Image from 'next/image'
import { useState } from 'react'

function SchoolImage({ src, alt, priority, sizes }) {
  const [failed, setFailed] = useState(false)
  return failed ? null : <Image src={src} alt={alt} sizes={sizes} fill
    loading={priority ? 'eager' : 'lazy'} fetchPriority={priority ? 'high' : undefined}
    onError={() => setFailed(true)} />
}

export function Media({ src, alt, className = '', priority = false, sizes }) {
  return <div className={`media-frame ${className}`}>
    <div className="media-monogram" aria-hidden="true">S</div>
    {src && <SchoolImage key={src} src={src} alt={alt} priority={priority} sizes={sizes} />}
  </div>
}

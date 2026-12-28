import { mediaUrl } from './content.js'

export default function cloudinaryImage({ src, width }) {
  const safe = mediaUrl({ url: src })
  if (!safe || !Number.isInteger(width) || width <= 0 || width > 3840) {
    throw new TypeError('Unsupported school image')
  }
  return safe.replace('/image/upload/', `/image/upload/f_auto,q_auto,c_limit,w_${width}/`)
}

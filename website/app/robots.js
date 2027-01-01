import { canonicalOrigin } from '../lib/config.js'

export default function robots() {
  const origin = canonicalOrigin()
  return {
    rules: { userAgent: '*', allow: origin ? '/' : undefined, disallow: origin ? undefined : '/' },
    ...(origin && { sitemap: origin + '/sitemap.xml' }),
  }
}

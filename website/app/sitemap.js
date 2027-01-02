import { publishedInformationLinks } from '../lib/cms.js'
import { canonicalOrigin } from '../lib/config.js'
import { campusLinks, contactLink, primaryLinks } from '../lib/navigation.js'

export default async function sitemap() {
  const origin = canonicalOrigin()
  if (!origin) return []
  const links = [...primaryLinks, ...campusLinks, contactLink, ...await publishedInformationLinks()]
  return links.map(({ href }) => ({ url: new URL(href, origin).href }))
}

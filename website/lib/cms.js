import { cache } from 'react'
import { connection } from 'next/server'
import { readPublic } from './api.js'
import { informationLinks } from './navigation.js'

export const getPublicContent = cache(async resource => {
  await connection()
  return readPublic(resource)
})

export async function publishedInformationLinks() {
  const results = await Promise.all(informationLinks.map(async link => ({
    link, result: await getPublicContent(link.href.slice(1)),
  })))
  return results.filter(({ result }) => result.kind === 'ok').map(({ link }) => link)
}

// Each server process retains only availability for these three fixed links.
const footerAvailability = informationLinks.map(link => {
  let cached
  let inFlight
  return async () => {
    if (cached?.expiresAt > Date.now()) return cached.available
    inFlight ??= getPublicContent(link.href.slice(1)).then(({ kind }) => {
      const available = kind === 'ok'
      if (available || kind === 'missing') cached = { available, expiresAt: Date.now() + 15_000 }
      return available
    }).finally(() => { inFlight = undefined })
    return inFlight
  }
})

export async function footerInformationLinks() {
  await connection()
  const available = await Promise.all(footerAvailability.map(read => read()))
  return informationLinks.filter((_, index) => available[index])
}

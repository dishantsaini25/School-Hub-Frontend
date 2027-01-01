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

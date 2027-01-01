import { notFound } from 'next/navigation'
import { getPublicContent } from '../lib/cms.js'
import { PageHeader, Text } from './editorial.jsx'

export default async function PublishedInformation({ slug }) {
  const result = await getPublicContent(slug)
  if (result.kind === 'missing') notFound()
  if (result.kind !== 'ok') throw new Error('School information unavailable')
  return <>
    <PageHeader title={result.data.title} />
    <section className="container section"><Text>{result.data.body}</Text></section>
  </>
}

import { notFound } from 'next/navigation'
import { getPublicContent } from '../lib/cms.js'
import { ContentState, PageHeader, Text } from './editorial.jsx'

export default async function PublishedInformation({ slug, title }) {
  const result = await getPublicContent(slug)
  if (result.kind === 'missing') notFound()
  if (result.kind !== 'ok') return <>
    <PageHeader title={title} />
    <section className="container section">
      <ContentState>This information is temporarily unavailable.</ContentState>
      <a className="action action--secondary" href={'/' + slug}>Reload this page</a>
    </section>
  </>
  return <>
    <PageHeader title={result.data.title} />
    <section className="container section"><Text>{result.data.body}</Text></section>
  </>
}

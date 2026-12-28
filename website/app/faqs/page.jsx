import { Action, ContentState, PageHeader, Text } from '../../components/editorial.jsx'
import { getPublicContent } from '../../lib/cms.js'

export const metadata = { title: 'FAQ', description: 'Find answers to frequently asked questions about the school.' }

export default async function Faq() {
  const result = await getPublicContent('faqs')
  return <>
    <PageHeader title="Frequently asked questions" description="Find answers published by the school." />
    <div className="container section article-grid">
      {result.data?.length ? <ul className="faq-list">{result.data.map(item => <li key={item._id}>
        <details><summary>{item.title}</summary><Text>{item.body}</Text></details>
      </li>)}</ul> : <ContentState>{result.kind === 'ok' ? 'No answers have been published yet.' : 'Answers are temporarily unavailable.'}</ContentState>}
      <aside className="article-aside"><Action href="/contact#enquiry" variant="secondary">Ask a question</Action></aside>
    </div>
  </>
}

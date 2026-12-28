import { ContentState, DateText, PageHeader, Text } from '../../components/editorial.jsx'
import { getPublicContent } from '../../lib/cms.js'

export const metadata = { title: 'Notices', description: 'Read published school notices.' }

export default async function Notices() {
  const result = await getPublicContent('notices')
  return <>
    <PageHeader title="Notices" section="Campus life" description="Read the latest announcements from the school." />
    <div className="container section">
      {result.data?.length ? <ul className="editorial-list">
        {result.data.map(notice => <li key={notice._id}>
          <article><p className="notice-date">Updated <DateText value={notice.updatedAt} /></p>
            <h2>{notice.title}</h2><Text>{notice.body}</Text></article>
        </li>)}
      </ul> : <ContentState>{result.kind === 'ok' ? 'No notices have been published yet.' : 'Notices are temporarily unavailable.'}</ContentState>}
    </div>
  </>
}

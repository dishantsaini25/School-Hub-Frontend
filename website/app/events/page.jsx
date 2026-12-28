import { ContentState, DateText, PageHeader, Text } from '../../components/editorial.jsx'
import { getPublicContent } from '../../lib/cms.js'

export const metadata = { title: 'Events', description: 'Browse published school events.' }

export default async function Events() {
  const result = await getPublicContent('events')
  const events = result.data?.toSorted((a, b) => a.date.localeCompare(b.date))
  return <>
    <PageHeader title="Events" section="Campus life" description="Browse the school’s published event dates and details." />
    <div className="container section">
      {events?.length ? <ol className="editorial-list event-list">{events.map(event => (
        <li key={event._id}>
          <DateText value={event.date} />
          <article><h2>{event.title}</h2><Text>{event.body}</Text></article>
        </li>
      ))}</ol> : <ContentState>{events ? 'No events have been published yet.' : 'Events are temporarily unavailable.'}</ContentState>}
    </div>
  </>
}

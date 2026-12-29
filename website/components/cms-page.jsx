import { getPublicContent } from '../lib/cms.js'
import { editorialPhotos, mediaUrl } from '../lib/content.js'
import { Action, ClosingCall, ContentState, PageHeader, Text } from './editorial.jsx'
import { Media } from './media.jsx'

const pages = {
  about: { title: 'About', action: ['/academics', 'Explore academics'], section: 'Our school' },
  academics: { title: 'Academics', action: ['/admissions', 'Explore admissions'], section: 'Learning at SchoolHub' },
  admissions: { title: 'Admissions', action: ['/contact#enquiry', 'Make an enquiry'], section: 'For prospective families' },
}

export async function CmsPage({ name }) {
  const page = pages[name]
  const [result, gallery] = await Promise.all([getPublicContent(name), getPublicContent('gallery')])
  const photo = editorialPhotos(gallery.data)[name]
  return (
    <>
      <PageHeader title={result.data?.title ?? page.title} section={page.section} />
      {photo && result.kind === 'ok' && <div className="container internal-photo">
        <Media src={mediaUrl(photo.imageId)} alt={photo.title} priority sizes="(max-width: 760px) 92vw, 86vw" />
      </div>}
      <section className="container section article-grid" aria-label={page.title + ' information'}>
        {result.kind === 'ok' ? <Text>{result.data.body}</Text> :
          <ContentState>{result.kind === 'missing' ? 'The school has not published this information yet.' :
            'This information is temporarily unavailable. Please try again later.'}</ContentState>}
        <aside className="article-aside" aria-label="Continue exploring">
          {name === 'admissions' ? <div className="form-actions">
            <Action href="/admissions/apply" variant="gold">Apply Now</Action>
            <Action href="/admissions/track" variant="secondary">Track Application</Action>
            <Action href={page.action[0]} variant="secondary">{page.action[1]}</Action>
          </div> : <Action href={page.action[0]} variant="secondary">{page.action[1]}</Action>}
        </aside>
      </section>
      {name !== 'admissions' && <ClosingCall />}
    </>
  )
}

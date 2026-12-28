import { ContentState, PageHeader, Text } from '../../components/editorial.jsx'
import { Media } from '../../components/media.jsx'
import { getPublicContent } from '../../lib/cms.js'
import { mediaUrl } from '../../lib/content.js'

export const metadata = { title: 'Gallery', description: 'Browse photographs published by the school.' }

export default async function Gallery() {
  const result = await getPublicContent('gallery')
  return <>
    <PageHeader title="Gallery" section="Campus life" />
    <div className="container section">
      {result.data?.length ? <div className="gallery-grid">
        {result.data.map(item => <figure key={item._id}>
          <Media src={mediaUrl(item.imageId)} alt={item.title} className="gallery-media"
            sizes="(max-width: 630px) 92vw, (max-width: 1000px) 46vw, 32vw" />
          <figcaption><h2>{item.title}</h2><Text>{item.body}</Text></figcaption>
        </figure>)}
      </div> : <ContentState>{result.kind === 'ok' ? 'No photographs have been published yet.' : 'The gallery is temporarily unavailable.'}</ContentState>}
    </div>
  </>
}

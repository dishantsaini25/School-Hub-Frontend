import Link from 'next/link'
import { Action, ClosingCall, ContentState, DateText, Text } from '../components/editorial.jsx'
import { Media } from '../components/media.jsx'
import { getPublicContent } from '../lib/cms.js'
import { editorialPhotos, excerpt, mediaUrl } from '../lib/content.js'

const journeys = [
  { href: '/admissions', title: 'Admissions', description: 'Start planning your next chapter.' },
  { href: '/academics', title: 'Academics', description: 'Explore how students learn.' },
  { href: '/events', title: 'Campus life', description: 'See what’s happening at school.' },
  { href: '/gallery', title: 'Gallery', description: 'A closer look at school life.' },
]

function Updates({ events, notices }) {
  return (
    <section className="updates section" aria-labelledby="campus-updates">
      <div className="container">
        <p className="eyebrow">Around the school</p>
        <h2 id="campus-updates">Events and notices</h2>
        <div className="updates-grid">
          {[
            { label: 'Events', items: events, href: '/events', cta: 'View events', date: item => item.date },
            { label: 'Notices', items: notices, href: '/notices', cta: 'View notices', date: item => item.updatedAt },
          ].map(({ label, items, href, cta, date }) => (
            <section key={href} className="update-column">
              <h3>{label}</h3>
              {items.length ? <ul>{items.slice(0, 3).map(item => (
                <li key={item._id}><DateText value={date(item)} /><p>{item.title}</p></li>
              ))}</ul> : <p>No published {label.toLowerCase()} yet.</p>}
              <Action href={href} variant="text">{cta}</Action>
            </section>
          ))}
        </div>
      </div>
    </section>
  )
}

function EditorialFeature({ titleId, page, photo, label, href, action, reverse = false }) {
  if (page.kind !== 'ok') return null
  return (
    <section className={`feature ${reverse ? 'feature--reversed' : ''}`} aria-labelledby={titleId}>
      <div className={`container section feature-grid ${photo ? '' : 'feature-grid--text'}`}>
        {photo && <Media src={mediaUrl(photo.imageId)} alt={photo.title} sizes="(max-width: 760px) 92vw, 50vw" />}
        <div>
          <p className="eyebrow">{label}</p>
          <h2 id={titleId}>{page.data.title}</h2>
          <Text>{excerpt(page.data.body)}</Text>
          <Action href={href} variant="text">{action}</Action>
        </div>
      </div>
    </section>
  )
}

export default async function Home() {
  const [home, about, academics, gallery] = await Promise.all(
    ['home', 'about', 'academics', 'gallery'].map(resource => getPublicContent(resource)),
  )
  const hero = home.data?.heroes[0]
  const photos = editorialPhotos(gallery.data)
  const previews = (gallery.data ?? []).filter(item => mediaUrl(item.imageId)).slice(0, 3)
  return (
    <>
      <section className="home-hero">
        <Media className="hero-media" src={mediaUrl(hero?.imageId)} alt="" priority sizes="100vw" />
        <div className="container hero-grid">
          <div className="hero-copy">
            <p className="eyebrow">The SchoolHub experience</p>
            <h1>{hero?.title ?? 'Welcome to SchoolHub'}</h1>
            {hero ? <Text>{hero.body}</Text> : <p className="hero-description">Explore admissions, academics and school life.</p>}
            <div className="hero-actions">
              <Action href="/admissions" variant="gold">Explore admissions</Action>
              <Action href="/about" variant="light">Discover our school</Action>
            </div>
          </div>
        </div>
      </section>
      <nav className="pathways" aria-label="Quick links">
        <div className="container pathways-grid">
          {journeys.map(({ href, title, description }) => (
            <Link href={href} key={href}>
              <div><span className="pathway-title">{title}</span><span className="pathway-description">{description}</span></div>
              <span className="pathway-arrow" aria-hidden="true">↗</span>
            </Link>
          ))}
        </div>
      </nav>
      <EditorialFeature titleId="school-introduction" page={about} photo={photos.about} label="Discover our school"
        href="/about" action="Read about SchoolHub" />
      <EditorialFeature titleId="academic-experience" page={academics} photo={photos.academics} label="Academic experience"
        href="/academics" action="Explore academics" reverse />
      {previews.length > 0 && <section className="section gallery-preview" aria-labelledby="campus-gallery">
        <div className="container">
          <div className="section-heading">
            <div><p className="eyebrow">Campus life</p><h2 id="campus-gallery">School life in pictures</h2></div>
            <Action href="/gallery" variant="text">Explore the gallery</Action>
          </div>
          <div className="preview-grid">{previews.map(photo => (
            <figure key={photo._id}>
              <Media src={mediaUrl(photo.imageId)} alt={photo.title} sizes="(max-width: 760px) 92vw, 42vw" />
              <figcaption>{photo.title}</figcaption>
            </figure>
          ))}</div>
        </div>
      </section>}
      {home.kind === 'ok' ? <Updates events={home.data.events} notices={home.data.notices} /> :
        <div className="container section"><ContentState>Campus updates are temporarily unavailable.</ContentState></div>}
      <ClosingCall title="Your next chapter starts here." />
    </>
  )
}

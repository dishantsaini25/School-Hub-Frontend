import Link from 'next/link'
import { Brand } from './brand.jsx'
import { campusLinks, contactLink, primaryLinks } from '../lib/navigation.js'
import { Suspense } from 'react'
import { getPublicContent, publishedInformationLinks } from '../lib/cms.js'

export async function OfficeLink() {
  const response = await getPublicContent('settings')
  return response.kind === 'ok' && response.data.length > 0
    ? <Link href="/contact#school-office">School office</Link>
    : null
}

export async function OfficeNote() {
  const response = await getPublicContent('settings')
  const office = response.data?.find(item => item.title.toLowerCase() === 'school office')
  return office ? <p className="footer-office">{office.body}</p> : null
}

export function Footer({ portal, office }) {
  return (
    <footer className="site-footer">
      <div className="container footer-main">
        <div>
          <Brand />
          <p>Fictional school demonstration. Photography is illustrative.</p>
        </div>
        <nav aria-labelledby="footer-school">
          <h2 id="footer-school">The school</h2>
          {primaryLinks.slice(1).map(link => <Link key={link.href} href={link.href}>{link.label}</Link>)}
        </nav>
        <nav aria-labelledby="footer-campus">
          <h2 id="footer-campus">Campus life</h2>
          {campusLinks.map(link => <Link key={link.href} href={link.href}>{link.label}</Link>)}
        </nav>
        <nav aria-labelledby="footer-contact">
          <h2 id="footer-contact">Get in touch</h2>
          <Link href={contactLink.href}>Contact the school</Link>
          <Link href="/contact#enquiry">Make an enquiry</Link>
          {office}
          {portal && <a href={portal}>Portal login <span aria-hidden="true">↗</span></a>}
          <Suspense fallback={null}><InformationLinks /></Suspense>
        </nav>
      </div>
    </footer>
  )
}

async function InformationLinks() {
  return (await publishedInformationLinks()).map(({ href, label }) => <Link key={href} href={href}>{label}</Link>)
}

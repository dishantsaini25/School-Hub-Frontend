import Link from 'next/link'
import { displayDate } from '../lib/content.js'

export function Action({ href, children, variant = 'primary' }) {
  return <Link className={`action action--${variant}`} href={href}>
    {children} <span aria-hidden="true">→</span>
  </Link>
}

export function PageHeader({ title, description, section }) {
  return (
    <section className="page-header">
      <div className="container">
        {section && <p className="eyebrow">{section}</p>}
        <h1>{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
    </section>
  )
}

export function Text({ children }) {
  return <div className="cms-copy">
    {children.split(/(?:\r?\n\s*){2,}/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
  </div>
}

export function ContentState({ children, kind = 'empty' }) {
  return <p className="content-state" role={kind === 'loading' ? 'status' : undefined}>{children}</p>
}

export function DateText({ value }) {
  return <time dateTime={value}>{displayDate(value)}</time>
}

export function ClosingCall({ title = 'Questions for the school?' }) {
  return (
    <section className="closing">
      <div className="container closing-inner">
        <h2>{title}</h2>
        <Action href="/contact#enquiry" variant="gold">Make an enquiry</Action>
      </div>
    </section>
  )
}

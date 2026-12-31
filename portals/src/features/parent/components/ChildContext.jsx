import { useChildDashboard } from '../hooks/useChildDashboard.js'

export function ChildContext({ child, title = child.name, academic, status, heading = true }) {
  const Title = heading ? 'h2' : 'p'
  return (
    <section aria-label="Selected child context" className="min-w-0 space-y-3 break-words rounded-card border border-silver-linen bg-porcelain p-4">
      <div>
        <p className="text-sm font-semibold text-accessible-muted">Selected child</p>
        <Title className="text-xl font-semibold text-royal-midnight">{title}</Title>
      </div>
      {academic ? (
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div><dt className="text-accessible-muted">Section</dt><dd className="font-semibold">{academic.section}</dd></div>
          <div><dt className="text-accessible-muted">Roll number</dt><dd className="font-semibold">{academic.rollNo}</dd></div>
        </dl>
      ) : <p role="status" className="text-sm text-accessible-muted">
        {status === 'loading' ? 'Loading academic details…' : 'Academic details unavailable.'}
      </p>}
    </section>
  )
}

export function LinkedChildContext({ linked, title, heading }) {
  const read = useChildDashboard(linked)
  if (!read.child) return null
  return <ChildContext child={read.child} title={title} heading={heading}
    academic={read.status === 'success' ? read.data : null} status={read.status} />
}

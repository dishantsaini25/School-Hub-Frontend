import { useId, useState } from 'react'
import { Button } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { useTeacherRead } from '../useTeacherRead.js'
import TeacherReadError from './TeacherReadError.jsx'

function PreviewRows({ read, resource, emptyTitle, children }) {
  const result = useTeacherRead(read)
  if (result.status === 'loading') return <LoadingState label={`Loading ${resource}…`} />
  if (result.status === 'error') return <TeacherReadError resource={resource} error={result.error} onRetry={result.retry} />
  if (!result.data.length) return <EmptyState title={emptyTitle} />
  return <ul className="divide-y divide-silver-linen">
    {result.data.map((row) => <li key={row._id} className="space-y-1 py-3 first:pt-0 last:pb-0">{children(row)}</li>)}
  </ul>
}

export default function DashboardPreview({ title, description, resource, read, emptyTitle, children }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  return <section aria-labelledby={id + '-heading'} className="min-w-0 space-y-3 rounded-card border border-silver-linen bg-porcelain p-4 [overflow-wrap:anywhere] sm:p-5">
    <h3 id={id + '-heading'} className="text-lg font-semibold text-royal-midnight">{title}</h3>
    <p className="text-sm text-accessible-muted">{description}</p>
    <Button variant="outline" size="sm" aria-expanded={open} aria-controls={id + '-panel'}
      onClick={() => setOpen((previous) => !previous)}>{open ? 'Hide ' : 'Show '}{resource}</Button>
    <div id={id + '-panel'} hidden={!open} className="border-t border-silver-linen pt-3">
      {open && <PreviewRows read={read} resource={resource} emptyTitle={emptyTitle}>{children}</PreviewRows>}
    </div>
  </section>
}

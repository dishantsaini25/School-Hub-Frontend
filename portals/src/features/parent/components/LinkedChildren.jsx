import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { useLinkedChildren } from '../hooks/useLinkedChildren.js'
import ChildSelector from './ChildSelector.jsx'

export default function LinkedChildren({ title, children }) {
  const linked = useLinkedChildren()
  return (
    <section className="min-w-0 space-y-5">
      <h1 className="text-3xl font-semibold">{title}</h1>
      {linked.status === 'loading' && <LoadingState label="Loading linked children…" />}
      {linked.status === 'error' && (
        <ErrorState title="Unable to load linked children" message={linked.error.message} onRetry={linked.retry} />
      )}
      {linked.status === 'empty' && (
        <EmptyState title="No linked children" description="Contact your school if a child should be linked to your account." />
      )}
      <ChildSelector linked={linked} />
      {linked.status === 'success' && children(linked)}
    </section>
  )
}

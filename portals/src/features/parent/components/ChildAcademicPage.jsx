import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { useLinkedChildRead } from '../hooks/useLinkedChildRead.js'
import { LinkedChildContext } from './ChildContext.jsx'
import LinkedChildren from './LinkedChildren.jsx'

function AcademicRead({ title, linked, load, children }) {
  const read = useLinkedChildRead(linked, load)
  if (read.status === 'idle' || read.status === 'loading') {
    return <LoadingState label={`Loading ${title.toLowerCase()}…`} />
  }
  if (read.status === 'error') {
    const { error } = read
    if (error.status === 403 || error.code === 'FORBIDDEN') {
      return <ErrorState title="Child access denied" message="Your access to this child may have changed."
        onRetry={linked.retry} retryLabel="Refresh linked children" />
    }
    if (error.status === 404 || error.code === 'NOT_FOUND') {
      return <ErrorState title="Academic enrollment unavailable"
        message="No academic context was found for this child in the current session." onRetry={read.retry} />
    }
    return <ErrorState title={`Unable to load ${title.toLowerCase()}`} message={error.message} onRetry={read.retry} />
  }
  return (
    <div className="min-w-0 space-y-4">
      <LinkedChildContext linked={linked} />
      {children(read.data, read.selectionRevision)}
    </div>
  )
}

export default function ChildAcademicPage({ title, load, children }) {
  return (
    <LinkedChildren title={title}>
      {(linked) => <AcademicRead title={title} linked={linked} load={load}>{children}</AcademicRead>}
    </LinkedChildren>
  )
}

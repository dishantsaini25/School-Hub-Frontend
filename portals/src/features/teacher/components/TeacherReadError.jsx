import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'

export default function TeacherReadError({ resource, error, onRetry, retryLabel }) {
  if (error?.status === 403 || error?.code === 'FORBIDDEN') {
    return <ErrorState title="Access denied" message={`You do not have permission to view ${resource}.`} />
  }

  if (error?.status === 404 || error?.code === 'NOT_FOUND') {
    return (
      <ErrorState
        title="Teacher data unavailable"
        message="Please check whether a current academic session is configured and try again."
        onRetry={onRetry}
        retryLabel={retryLabel}
      />
    )
  }

  if (error?.status === 401 || error?.code === 'UNAUTHORIZED') {
    return <ErrorState title="Sign-in required" message="Sign out and sign in again to continue." />
  }

  let message = 'Please try again.'
  if (error?.code === 'NETWORK') message = 'Check your connection and try again.'
  if (error?.code === 'INVALID_RESPONSE') message = 'The service returned unexpected data. Try again.'

  return <ErrorState title={`Unable to load ${resource}`} message={message} onRetry={onRetry} retryLabel={retryLabel} />
}

import { ErrorState } from '../../shared/components/common/ErrorState.jsx'

export default function ReadError({ resource, read, retry = read.retry }) {
  const status = read.error?.status
  const denied = status === 403 || status === 401
  return <ErrorState
    title={denied ? 'Access denied' : status === 404 ? 'Academic access unavailable' : `Unable to load ${resource}`}
    message={denied ? 'Your access may have changed.' : status === 404 ? 'Check that the record and current enrollment are available.' : read.error?.message}
    onRetry={retry} retryLabel={denied ? 'Recheck access' : 'Try again'} />
}

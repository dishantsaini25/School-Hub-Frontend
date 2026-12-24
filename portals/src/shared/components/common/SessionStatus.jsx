export default function SessionStatus({ status, error, onTakeover, onRetry, retrying }) {
  if (status === 'initializing') {
    return <p className="p-6 text-sm text-accessible-muted" role="status">Checking your session…</p>
  }

  if (status === 'recovery-required') {
    return (
      <div role="alert" className="space-y-2">
        <h2 className="font-semibold">Session recovery required</h2>
        <p>Sign in from an isolated browser profile or context with a separate cookie jar.</p>
        <p>The authentication operation in this browser context remains unresolved.</p>
      </div>
    )
  }

  if (status === 'displaced') {
    return (
      <div className="space-y-4">
        <p role="status">Another tab owns the portal session. You can continue in that tab or transfer the session to this one.</p>
        <button className="portal-button" type="button" onClick={onTakeover}>Use this tab</button>
      </div>
    )
  }

  if (status === 'coordination-busy') {
    return (
      <div className="space-y-3" aria-busy={retrying}>
        <p role="alert">{error.message}</p>
        <button className="portal-button" type="button" disabled={retrying} onClick={onRetry}>
          {retrying ? 'Checking session…' : 'Retry session check'}
        </button>
      </div>
    )
  }

  if (status === 'unavailable') {
    return (
      <div className="space-y-3">
        <p role="alert">{error?.message ?? 'The portal could not check your session.'}</p>
        <button className="portal-button" type="button" onClick={() => globalThis.location.reload()}>
          Reload portal
        </button>
      </div>
    )
  }

  return null
}

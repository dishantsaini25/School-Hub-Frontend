import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { realtimeClient } from '../../app/store.js'
import { useRealtimeUpdates } from '../../shared/realtime/client.js'
import { EmptyState } from '../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../shared/components/common/LoadingState.jsx'
import { Button, Pagination } from '../../shared/components/ui/index.js'
import { isId } from '../communication/data.js'
import { useConversationRead } from '../communication/useConversationRead.js'
import { markNotificationRead, readNotifications } from './api.js'
import NotificationList from './NotificationList.jsx'
const denied = (error) => [401, 403, 404].includes(error?.status) || ['UNAUTHORIZED', 'FORBIDDEN', 'NOT_FOUND'].includes(error?.code)

function feedback(outcome, rows) {
  if (!outcome) return null
  if (outcome.kind === 'success') return 'Notification marked as read.'
  const row = rows.find(({ _id }) => _id === outcome.id)
  if (outcome.kind === 'uncertain') return row?.read
    ? 'The server now reports this notification as read. The earlier request outcome is unconfirmed.'
    : 'The earlier request outcome is unknown. No automatic retry was made.'
  if (outcome.kind === 'denied') return 'The server denied the change. A fresh inbox read is required before retrying.'
  return 'The server rejected the change. Review the current notification state before trying again.'
}

function Inbox({ actorId, role }) {
  const [page, setPage] = useState(1)
  const [pending, setPending] = useState(null)
  const [outcome, setOutcome] = useState(null)
  const [failed, setFailed] = useState(() => new Set())
  const [confirmed, setConfirmed] = useState(null)
  const mounted = useRef(false)
  const lock = useRef(false)
  const snapshot = useRef(null)
  const load = useCallback((signal) => readNotifications(actorId, role, page, signal), [actorId, role, page])
  const inbox = useConversationRead(load)
  useRealtimeUpdates(realtimeClient, actorId, undefined, (event) => {
    if (event.type === 'reconcile' || event.type === 'notification:committed') inbox.retry()
  })
  const ready = inbox.status === 'ready'
  const rows = ready ? inbox.data.rows.map((row) => confirmed?.source === inbox.data
    ? confirmed.rows.get(row._id) ?? row : row) : []
  const message = feedback(outcome, rows)

  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  function changePage(next) {
    if (lock.current || next === page) return
    setConfirmed(null)
    setOutcome(null)
    setPage(next)
  }

  async function acknowledge(row) {
    if (!mounted.current || lock.current || !ready || row.read || !rows.includes(row)) return
    const source = inbox.data
    if (snapshot.current?.source !== source) snapshot.current = { source, blocked: false, read: new Set() }
    const guard = snapshot.current
    if (guard.blocked || guard.read.has(row._id)) return

    lock.current = true
    setPending(row._id)
    setOutcome(null)
    try {
      const updated = await markNotificationRead(actorId, role, row)
      if (!mounted.current) return
      guard.read.add(row._id)
      setConfirmed((current) => ({ source, rows: new Map([
        ...(current?.source === source ? current.rows : []), [row._id, updated],
      ]) }))
      setFailed((current) => new Set([...current].filter((id) => id !== row._id)))
      setOutcome({ id: row._id, kind: 'success' })
    } catch (error) {
      if (!mounted.current) return
      guard.blocked = true
      if (denied(error)) setOutcome({ id: row._id, kind: 'denied' })
      else setOutcome({ id: row._id, kind: error.definitive ? 'rejected' : 'uncertain' })
      setFailed((current) => new Set(current).add(row._id))
      setConfirmed(null)
      inbox.retry()
    } finally {
      lock.current = false
      if (mounted.current) setPending(null)
    }
  }

  const recoverPage = page > 1 && (inbox.status === 'error' || (ready && page > Math.max(1, inbox.data.pagination.totalPages)))

  return <section className="min-w-0 max-w-5xl space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold sm:text-3xl">Notifications</h1>
      {ready && <Button variant="outline" disabled={Boolean(pending)} onClick={() => {
        if (!lock.current) { setConfirmed(null); inbox.retry() }
      }}>Refresh notifications</Button>}
    </header>
    {message && <p role="status" className="rounded-control bg-ivory-mist p-3 text-sm">{message}</p>}
    {pending && <p role="status" className="text-sm text-accessible-muted">Updating read status…</p>}
    {inbox.status === 'loading' && <LoadingState label="Loading notifications…" />}
    {inbox.status === 'error' && <ErrorState title={denied(inbox.error) ? 'Notification access denied' : 'Unable to load notifications'}
      message={denied(inbox.error) ? 'Refresh to check access to your inbox.' : 'Try a fresh read of your inbox.'}
      onRetry={inbox.retry} retryLabel="Refresh notifications" />}
    {ready && !rows.length && <EmptyState title="No notifications on this page" description="School notifications will appear here." />}
    <NotificationList rows={rows} renderAction={(row) => (
        <Button variant={failed.has(row._id) ? 'outline' : 'primary'}
          loading={pending === row._id} disabled={Boolean(pending)} onClick={() => void acknowledge(row)}>
          {failed.has(row._id) ? 'Retry marking as read' : 'Mark as read'}
        </Button>
    )} />
    {ready && !recoverPage && <fieldset disabled={Boolean(pending)} className="min-w-0">
      <Pagination label="Notification pages" pagination={inbox.data.pagination} onPageChange={changePage} />
    </fieldset>}
    {recoverPage && <Button variant="outline" onClick={() => changePage(1)}>Return to first page</Button>}
  </section>
}

export default function NotificationsPage({ role }) {
  const actorId = useSelector(({ auth }) => auth.status === 'authenticated' && auth.user?.role === role ? auth.user.id : null)
  return isId(actorId) ? <Inbox key={`${role}:${actorId}`} actorId={actorId} role={role} />
    : <ErrorState title="Notification access required" message="Sign in to the appropriate portal to view your inbox." />
}

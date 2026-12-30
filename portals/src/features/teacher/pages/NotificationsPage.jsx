import { useCallback, useState } from 'react'
import { useSelector } from 'react-redux'
import { Button } from '../../../shared/components/ui/index.js'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import WorkflowReadError from '../components/WorkflowReadError.jsx'
import WorkflowPagination from '../components/WorkflowPagination.jsx'
import { markNotificationRead, readNotifications } from '../communication-api.js'
import { useTeacherRead } from '../useTeacherRead.js'
import { outcomeMessage, useWorkflowWrite } from '../useWorkflowWrite.js'

function Notifications({ actorId }) {
  const [page, setPage] = useState(1)
  const read = useCallback((signal) => readNotifications(actorId, page, signal), [actorId, page])
  const notifications = useTeacherRead(read)
  const action = useWorkflowWrite(actorId, notifications.retry)
  const ready = notifications.status === 'ready'
  const rows = ready ? notifications.data.rows : []
  return <section className="min-w-0 max-w-5xl space-y-4">
    <h1 className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Notifications</h1>
    {notifications.status === 'loading' && <LoadingState label="Loading notifications…" />}
    {notifications.status === 'error' && <WorkflowReadError resource="notifications" read={notifications} />}
    {ready && !rows.length && <EmptyState title="No notifications on this page" description="School notifications will appear here." />}
    {Object.entries(action.outcomes).map(([key, outcome]) => {
      const row = rows.find(({ _id }) => _id === key)
      return <p key={key} role="status">
        {outcomeMessage(outcome.kind)}
        {outcome.kind === 'uncertain' && row?.read && ' The current server state is read.'}
      </p>
    })}
    {ready && Object.values(action.outcomes).some(({ kind }) => kind === 'uncertain') &&
      <Button variant="outline" disabled={Boolean(action.pending)} onClick={notifications.retry}>Refresh notifications</Button>}
    <ul aria-label="School notifications" className="space-y-3">
      {rows.map((row) => <li key={row._id} className="min-w-0 space-y-3 rounded-card border border-silver-linen bg-porcelain p-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
          <span className={`rounded-control px-2 py-1 font-semibold ${row.read ? 'bg-ivory-mist text-royal-midnight' : 'bg-scholar-teal text-porcelain'}`}>
            {row.read ? 'Read' : 'Unread'}
          </span>
          <time className="text-accessible-muted" dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString()}</time>
        </div>
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{row.text}</p>
        {!row.read && (action.outcomes[row._id]?.kind === 'uncertain'
          ? <Button variant="outline" disabled={Boolean(action.pending)}
              onClick={() => void action.run(row._id, null, () => markNotificationRead(row._id, actorId), { retry: true })}>
              Retry marking as read
            </Button>
          : <Button disabled={Boolean(action.pending)}
              onClick={() => void action.run(row._id, null, () => markNotificationRead(row._id, actorId))}>Mark as read</Button>)}
      </li>)}
    </ul>
    {(ready || notifications.status === 'error') && <WorkflowPagination label="Notification pages" page={page}
      pagination={notifications.data?.pagination} onPageChange={setPage} disabled={Boolean(action.pending)} />}
  </section>
}

export default function NotificationsPage() {
  const actorId = useSelector((state) => state.auth.user?.id)
  return actorId && <Notifications key={actorId} actorId={actorId} />
}

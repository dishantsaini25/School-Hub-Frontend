import { useEffect, useState } from 'react'
import { EmptyState } from '../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../shared/components/common/LoadingState.jsx'
import { Pagination, Select } from '../../shared/components/ui/index.js'
import { getStudentAcademicSessions } from './api.js'

const label = ({ name, startDate, endDate }) => `${name} (${startDate} to ${endDate})`

function clearsSelection(error) {
  return [401, 403].includes(error.status) ||
    ['UNAUTHORIZED', 'FORBIDDEN', 'STALE_SESSION', 'DISPLACED'].includes(error.code)
}

export default function SessionFilter({ studentId, children }) {
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState(null)
  const [selected, setSelected] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    getStudentAcademicSessions(studentId, page, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return
        setSettled((previous) => ({
          page, attempt, data,
          current: data.sessions.find(({ isCurrent }) => isCurrent) ??
            (previous?.current?._id === data.currentSessionId ? previous.current : undefined),
        }))
      },
      (error) => {
        if (controller.signal.aborted) return
        const denied = clearsSelection(error)
        if (denied) setSelected(null)
        setSettled((previous) => ({ ...(!denied && previous), page, attempt, error }))
      },
    )
    return () => controller.abort()
  }, [studentId, page, attempt])

  const pending = settled?.page !== page || settled?.attempt !== attempt
  const error = pending ? null : settled.error
  const data = settled?.data
  const { currentSessionId, sessions = [] } = data ?? {}
  const activeId = data?.pagination.total ? selected?._id ?? currentSessionId : null
  const byId = new Map(sessions.map((session) => [session._id, session]))
  if (selected && !byId.has(selected._id)) byId.set(selected._id, selected)
  const current = byId.get(currentSessionId) ?? settled?.current
  const options = []
  if (currentSessionId) options.push({ value: currentSessionId,
    label: current ? `${label(current)} · Current` : 'Current session' })
  for (const session of byId.values()) {
    if (session._id !== currentSessionId) options.push({ value: session._id, label: label(session) })
  }

  return (
    <>
      <section aria-label="Academic session discovery" className="space-y-3 rounded-card border border-silver-linen bg-porcelain p-3">
        {pending && <LoadingState label="Loading academic sessions…" />}
        {error && <ErrorState title="Unable to load academic sessions" message={error.message}
          onRetry={() => setAttempt((value) => value + 1)} retryLabel="Retry sessions" />}
        {data?.pagination.total === 0 && <EmptyState title="No academic sessions"
          description="There are no eligible academic enrollments for this account." />}
        {data?.pagination.total > 0 && <>
          <Select label="Academic session" value={activeId ?? ''} placeholder="Select a session"
            options={options} disabled={pending || Boolean(error)}
            onChange={(event) => {
              const id = event.target.value
              setSelected(id === currentSessionId ? null : byId.get(id))
            }} />
          {!currentSessionId && <p className="text-sm text-accessible-muted">No current enrollment. Select a historical session.</p>}
          {data.pagination.totalPages > 1 && (
            <Pagination pagination={data.pagination} onPageChange={setPage} showPageJump />
          )}
        </>}
      </section>
      {activeId && children(activeId === currentSessionId ? '' : activeId,
        (activeId === currentSessionId ? current : byId.get(activeId)) ?? { _id: activeId })}
    </>
  )
}

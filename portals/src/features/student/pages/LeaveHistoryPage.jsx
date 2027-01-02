import { useEffect, useState } from 'react'
import { useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { DataTable, Pagination } from '../../../shared/components/ui/index.js'
import SessionFilter from '../SessionFilter.jsx'
import { getStudentLeaves } from '../api.js'

const statuses = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' }
const columns = [
  { key: 'fromDate', header: 'From', render: ({ fromDate }) => <time dateTime={fromDate}>{fromDate}</time> },
  { key: 'toDate', header: 'To', render: ({ toDate }) => <time dateTime={toDate}>{toDate}</time> },
  { key: 'reason', header: 'Reason', render: ({ reason }) => <span className="break-words whitespace-pre-wrap">{reason}</span> },
  { key: 'status', header: 'Status', render: ({ status }) => statuses[status] },
]

function LeaveHistory({ studentId, sessionId }) {
  const [page, setPage] = useState(1)
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState(null)
  const result = settled?.page === page && settled.attempt === attempt ? settled : null

  useEffect(() => {
    const controller = new AbortController()
    getStudentLeaves(studentId, page, { sessionId, signal: controller.signal }).then(
      (data) => { if (!controller.signal.aborted) setSettled({ page, attempt, data }) },
      (error) => { if (!controller.signal.aborted) setSettled({ page, attempt, error }) },
    )
    return () => controller.abort()
  }, [studentId, sessionId, page, attempt])

  if (!result) return <LoadingState page label="Loading leave history…" />
  if (result.error) return <ErrorState title="Unable to load leave history"
    message={result.error.code === 'NOT_FOUND' ? 'Your enrollment for this session is unavailable.' : result.error.message}
    onRetry={() => setAttempt((value) => value + 1)} />

  const { rows, pagination } = result.data
  return (
    <section aria-label="Leave requests" className="min-w-0 space-y-4">
      {rows.length > 0
        ? <DataTable caption="Leave requests" rows={rows} columns={columns} getRowId={({ _id }) => _id} />
        : <EmptyState title="No leave records" description={
          pagination.total ? 'Choose another page to see your leave history.' : 'No leave requests are available for this session.'
        } />}
      {pagination.total > 0 && <Pagination label="Leave history pages" pagination={pagination} onPageChange={setPage} showPageJump />}
    </section>
  )
}

export default function LeaveHistoryPage() {
  const studentId = useSelector((state) => state.auth.user.id)
  return (
    <div className="min-w-0 max-w-7xl space-y-4">
      <h1 className="text-2xl font-semibold sm:text-3xl">Leave history</h1>
      <Link to="/student/attendance" className="portal-button inline-flex">Back to attendance</Link>
      <SessionFilter key={studentId} studentId={studentId}>
        {(sessionId, session) => <LeaveHistory key={session._id} studentId={studentId} sessionId={sessionId} />}
      </SessionFilter>
    </div>
  )
}

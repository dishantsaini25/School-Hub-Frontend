import { useCallback, useMemo, useState } from 'react'
import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { getParentPaymentPage } from '../api.js'
import { selectParentSession } from '../childSlice.js'
import StatusLabel from './StatusLabel.jsx'
import { formatPaymentDate, pageFinanceRows, sortPaymentRows } from '../financeData.js'
import { useParentRead } from '../hooks/useParentRead.js'

const statusLabel = { creating: 'Pending · Preparing payment', created: 'Pending · Awaiting capture', paid: 'Paid' }
const paymentColumns = [
  { key: 'id', header: 'Payment reference', rowHeader: true, render: ({ id }) => <span className="break-all">{id}</span> },
  { key: 'status', header: 'Status', render: ({ status }) => <StatusLabel tone={status === 'paid' ? 'positive' : 'warning'}>{statusLabel[status]}</StatusLabel> },
  { key: 'paidAt', header: 'Paid at (IST)', render: ({ paidAt }) => paidAt ? formatPaymentDate(paidAt) : '—' },
  { key: 'archived', header: 'Record', render: ({ archived }) => archived ? 'Archived' : 'Active' },
]

export function PaymentTable({ rows, pagination: serverPagination, onPageChange, renderActions }) {
  const [page, setPage] = useState(1)
  const sorted = useMemo(() => serverPagination ? rows : sortPaymentRows(rows), [rows, serverPagination])
  const { rows: visibleRows, pagination } = serverPagination
    ? { rows, pagination: serverPagination } : pageFinanceRows(sorted, page)
  const caption = renderActions ? 'Receipt candidates' : 'Payment history'
  return (
    <div className="min-w-0 space-y-3">
      <DataTable caption={caption} columns={paymentColumns} rows={visibleRows} renderActions={renderActions}
        emptyTitle={renderActions ? 'No receipt candidates' : 'No payment history'}
        emptyDescription={renderActions ? 'Paid payment records will appear here when available.' : 'Your payment records will appear here.'} />
      {pagination.totalPages > 1 && (
        <Pagination label={caption + ' pages'} pagination={pagination}
          onPageChange={serverPagination ? onPageChange : setPage} />
      )}
    </div>
  )
}

export default function PaymentHistory({ children, state }) {
  const session = useSelector(selectParentSession)
  const [selection, setSelection] = useState(null)
  const page = selection?.session === session ? selection.page : 1
  const load = useCallback((id, signal) => getParentPaymentPage(id, signal,
    { page, limit: 10, ...(state && { state }) }), [page, state])
  const read = useParentRead({
    session,
    enabled: Boolean(session),
    load,
    studentId: session?.userId,
  })

  if (read.status === 'idle') return null
  if (read.status === 'loading') return <LoadingState label="Loading payment history…" />
  if (read.status === 'error') {
    return <ErrorState title="Unable to load payment history" message={read.error.message} onRetry={read.retry} />
  }
  return children({ ...read.data, onPageChange: (next) => setSelection({ session, page: next }) })
}

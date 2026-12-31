import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { getParentPayments } from '../api.js'
import { selectParentSession } from '../childSlice.js'
import StatusLabel from './StatusLabel.jsx'
import { formatPaymentDate } from '../financeData.js'
import { useParentRead } from '../hooks/useParentRead.js'

const statusLabel = { creating: 'Pending · Preparing payment', created: 'Pending · Awaiting capture', paid: 'Paid' }
const paymentColumns = [
  { key: 'id', header: 'Payment reference', rowHeader: true, render: ({ id }) => <span className="break-all">{id}</span> },
  { key: 'status', header: 'Status', render: ({ status }) => <StatusLabel tone={status === 'paid' ? 'positive' : 'warning'}>{statusLabel[status]}</StatusLabel> },
  { key: 'paidAt', header: 'Paid at (IST)', render: ({ paidAt }) => paidAt ? formatPaymentDate(paidAt) : '—' },
  { key: 'archived', header: 'Record', render: ({ archived }) => archived ? 'Archived' : 'Active' },
]

export function PaymentTable({ rows, renderActions }) {
  return (
    <DataTable caption={renderActions ? 'Receipt candidates' : 'Payment history'} columns={paymentColumns}
      rows={rows} renderActions={renderActions}
      emptyTitle={renderActions ? 'No receipt candidates' : 'No payment history'}
      emptyDescription={renderActions ? 'Paid payment records will appear here when available.' : 'Your payment records will appear here.'} />
  )
}

export default function PaymentHistory({ children }) {
  const session = useSelector(selectParentSession)
  const read = useParentRead({
    session,
    enabled: Boolean(session),
    load: getParentPayments,
    studentId: session?.userId,
  })

  if (read.status === 'idle') return null
  if (read.status === 'loading') return <LoadingState label="Loading payment history…" />
  if (read.status === 'error') {
    return <ErrorState title="Unable to load payment history" message={read.error.message} onRetry={read.retry} />
  }
  return children(read.data)
}

import { useState } from 'react'
import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { Modal } from '../../../shared/components/ui/Modal.jsx'
import { getPaymentReceipt } from '../api.js'
import { selectParentSession } from '../childSlice.js'
import PaymentHistory, { PaymentTable } from '../components/PaymentHistory.jsx'
import { formatInr, formatPaymentDate } from '../financeData.js'
import { useParentRead } from '../hooks/useParentRead.js'

const receiptErrors = {
  400: 'The server could not validate the receipt request or amount.',
  401: 'Your session could not be verified. Sign in again to view this receipt.',
  403: 'You do not have access to this receipt.',
  404: 'The payment or invoice is no longer available for a receipt.',
  409: 'The payment is awaiting capture or needs reconciliation before a receipt is available.',
}

function ReceiptDetails({ paymentId, close }) {
  const session = useSelector(selectParentSession)
  const read = useParentRead({ session, enabled: Boolean(session), load: getPaymentReceipt, studentId: paymentId })
  if (!session) return null
  return (
    <Modal open title="Payment receipt" onClose={close}>
      {read.status === 'loading' && <LoadingState label="Loading receipt…" />}
      {read.status === 'error' && (
        <ErrorState title="Unable to show receipt"
          message={receiptErrors[read.error.status] ?? read.error.message} onRetry={read.retry} />
      )}
      {read.status === 'success' && (
        <div className="space-y-3">
          <p className="font-semibold text-scholar-teal">Test-mode receipt</p>
          <dl className="grid grid-cols-2 gap-3 break-words">
            <div><dt>Receipt number</dt><dd>{read.data.receiptNo}</dd></div>
            <div><dt>Amount</dt><dd>{formatInr(read.data.amountPaise)}</dd></div>
            <div><dt>Currency</dt><dd>{read.data.currency}</dd></div>
            <div><dt>Paid at (IST)</dt><dd>{formatPaymentDate(read.data.paidAt)}</dd></div>
          </dl>
        </div>
      )}
    </Modal>
  )
}

function ReceiptCandidates({ rows, pagination, onPageChange }) {
  const [paymentId, setPaymentId] = useState(null)
  const candidates = rows.filter((payment) => payment.status === 'paid')

  return (
    <>
      <PaymentTable rows={candidates} pagination={pagination} onPageChange={onPageChange}
        renderActions={(payment) => payment.archived ? (
        <span className="text-sm text-accessible-muted">Receipt unavailable</span>
      ) : (
        <Button variant="outline" size="sm" aria-label={`View receipt for payment ${payment.id}`}
          onClick={() => setPaymentId(payment.id)}>View receipt</Button>
      )} />
      {paymentId && <ReceiptDetails key={paymentId} paymentId={paymentId} close={() => setPaymentId(null)} />}
    </>
  )
}

export default function ReceiptsPage() {
  return (
    <section className="min-w-0 space-y-4">
      <h1 className="text-3xl font-semibold">Receipts</h1>
      <p className="text-accessible-muted">These receipts are for payments made by your account, across linked children. The server checks your current access when you open a receipt.</p>
      <PaymentHistory state="paid">{(page) => <ReceiptCandidates {...page} />}</PaymentHistory>
    </section>
  )
}

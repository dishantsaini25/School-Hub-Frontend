import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { useStore } from 'react-redux'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { createParentPaymentOrder, getChildInvoice, getParentPaymentStatus, getPaymentReceipt, verifyParentPayment } from '../api.js'
import { prepareRazorpay, razorpayCheckout } from '../razorpayCheckout.js'
import { selectParentSession } from '../childSlice.js'
import { checkoutAvailable, checkoutProof, clearCheckoutRecovery, eligibleInvoice,
  readCheckoutRecovery, sameInvoice, saveCheckoutRecovery, statusMatchesRecovery } from '../checkoutData.js'
import { formatInr, formatPaymentDate } from '../financeData.js'

export default function InvoiceCheckout({ invoice, context, adapter, onPaid }) {
  const { session, childId, revision } = context
  const owner = session.userId
  const store = useStore()
  const flight = useRef(null)
  const knownPayment = useRef(null)
  const [confirmation, setConfirmation] = useState(false)
  const [busy, setBusy] = useState('')
  const [evidence, setEvidence] = useState(() => readCheckoutRecovery(owner, childId, invoice.id))
  const [status, setStatus] = useState(null)
  const [reservationSeen, setReservationSeen] = useState(false)
  const [message, setMessage] = useState('')
  const [paymentId, setPaymentId] = useState(null)
  const [receipt, setReceipt] = useState(null)
  useLayoutEffect(() => () => {
    flight.current?.abort()
    flight.current = null
  }, [session, childId, revision, invoice.id])
  const checkOnMount = useEffectEvent(() => { void recheck() })
  useEffect(() => { checkOnMount() }, [session, childId, revision, invoice.id])

  function authorized() {
    const state = store.getState()
    return selectParentSession(state) === session && state.child.selectedId === childId &&
      state.child.selectionRevision === revision
  }

  function begin(label) {
    if (flight.current || !authorized()) return null
    const controller = new AbortController()
    flight.current = controller
    setBusy(label)
    setMessage('')
    return controller
  }

  function current(controller) {
    return !controller.signal.aborted && flight.current === controller && authorized()
  }

  function finish(controller) {
    if (current(controller)) setBusy('')
    if (flight.current === controller) flight.current = null
  }

  function persist(next) {
    saveCheckoutRecovery(owner, next)
    setEvidence(next)
  }

  function paid(id) {
    setPaymentId(id)
    try {
      clearCheckoutRecovery(owner, invoice.id)
      setEvidence(null)
    } catch {
      setMessage('Local payment review could not be cleared.')
    }
    if (!invoice.paid) onPaid()
  }

  async function checkStatus(controller) {
    const confirmed = await getParentPaymentStatus(invoice.id, invoice.amountPaise, controller.signal)
    if (!current(controller)) return null
    const saved = readCheckoutRecovery(owner, childId, invoice.id)
    if (!statusMatchesRecovery(confirmed, saved) ||
        (invoice.paid && confirmed.state !== 'paid') ||
        (knownPayment.current && confirmed.paymentId && knownPayment.current !== confirmed.paymentId)) {
      throw new Error('Inconsistent payment status')
    }
    setStatus(confirmed.state)
    setEvidence(saved)
    if (confirmed.paymentId) {
      knownPayment.current = confirmed.paymentId
      setReservationSeen(true)
    }
    if (confirmed.state === 'paid') paid(confirmed.paymentId)
    else if (confirmed.state === 'creating') setMessage('Payment remains unresolved. The order reservation is being created.')
    else if (confirmed.state === 'created') setMessage('Payment remains unresolved. An order already exists and cannot be resumed here.')
    else if (saved || knownPayment.current) {
      setMessage('Payment remains unresolved. No payment record was found, but this does not confirm the previous attempt failed.')
    }
    return confirmed
  }

  async function start(event) {
    event.preventDefault()
    if (!confirmation || status !== 'none' || knownPayment.current ||
        !checkoutAvailable(adapter) || !eligibleInvoice(invoice) || paymentId ||
        readCheckoutRecovery(owner, childId, invoice.id)) return
    const controller = begin('Checking invoice…')
    if (!controller) return
    const { signal } = controller
    let dispatched = false
    try {
      const fresh = await getChildInvoice(childId, invoice.id, signal)
      if (!current(controller)) return
      if (!eligibleInvoice(fresh) || !sameInvoice(fresh, invoice) || !checkoutAvailable(adapter) ||
          readCheckoutRecovery(owner, childId, invoice.id)) {
        setMessage('The invoice or checkout availability changed. Refresh before confirming a payment.')
        setConfirmation(false)
        return
      }

      const confirmed = await checkStatus(controller)
      if (!current(controller) || confirmed?.state !== 'none' || knownPayment.current ||
          !checkoutAvailable(adapter) || readCheckoutRecovery(owner, childId, invoice.id)) return

      const initial = { invoiceId: invoice.id, childId, amountPaise: fresh.amountPaise, paymentId: null, stage: 'order' }
      persist(initial)
      dispatched = true
      setBusy('Requesting payment order…')
      const order = await createParentPaymentOrder(invoice.id, fresh.amountPaise, signal)
      if (!current(controller)) return
      if (!checkoutAvailable(adapter)) {
        setMessage('Checkout is unavailable. The payment order still needs review.')
        return
      }
      const ordered = { ...initial, paymentId: order.paymentId, stage: 'checkout' }
      persist(ordered)
      knownPayment.current = order.paymentId
      setReservationSeen(true)
      setBusy('Checkout in progress…')
      const outcome = await adapter.launch(order, { signal })
      if (!current(controller)) return
      if (outcome?.kind !== 'completed') {
        setMessage(outcome?.kind === 'cancelled' ? 'Checkout cancelled. The order may still exist.'
          : outcome?.kind === 'failed' ? 'Checkout failed. The order may still exist.'
            : 'Checkout was interrupted or returned an unrecognized result.')
        return
      }
      const proof = checkoutProof(outcome.proof, order.orderId)
      persist({ ...ordered, stage: 'verification' })
      setBusy('Verifying payment…')
      const verification = await verifyParentPayment(order.paymentId, proof, signal)
      if (!current(controller)) return
      if (verification === 'paid') await checkStatus(controller)
      else setMessage('Awaiting backend confirmation.')
    } catch {
      if (current(controller)) {
        setStatus(null)
        setMessage(dispatched
          ? 'Payment outcome unresolved. Check payment status before taking another action.'
          : 'Checkout could not start. Verify invoice access and local review storage. No payment order was requested.')
      }
    } finally { finish(controller) }
  }

  async function recheck() {
    const controller = begin('Checking payment status…')
    if (!controller) return
    try {
      await checkStatus(controller)
    } catch {
      if (current(controller)) {
        setStatus(null)
        setMessage(invoice.paid
          ? 'Payment status is unavailable. This payment could not be confirmed.'
          : 'Payment status is unavailable. Checkout remains blocked until the status can be checked.')
      }
    } finally { finish(controller) }
  }

  async function openReceipt() {
    if (!paymentId) return
    const controller = begin('Loading receipt…')
    if (!controller) return
    setReceipt(null)
    try {
      const [value, fresh] = await Promise.all([
        getPaymentReceipt(paymentId, controller.signal), getChildInvoice(childId, invoice.id, controller.signal),
      ])
      if (!current(controller)) return
      if (!fresh?.paid || fresh.archived || value.amountPaise !== invoice.amountPaise || !sameInvoice(fresh, invoice)) {
        setMessage('Receipt unavailable for the selected invoice.')
        return
      }
      setReceipt(value)
    } catch {
      if (current(controller)) setMessage('Receipt unavailable. The server could not authorize or confirm it.')
    } finally { finish(controller) }
  }

  async function prepareTestCheckout() {
    const controller = begin('Loading test checkout…')
    if (!controller) return
    try {
      const ready = await prepareRazorpay()
      if (current(controller)) setMessage(ready ? '' : 'Test checkout could not load. No payment order was requested.')
    } catch {
      if (current(controller)) setMessage('Test checkout could not load. No payment order was requested.')
    } finally { finish(controller) }
  }

  const available = checkoutAvailable(adapter)
  const needsReview = evidence || reservationSeen
  const canStart = !paymentId && !needsReview && status === 'none' && available && eligibleInvoice(invoice)
  const checkingRecordedPayment = invoice.paid && !paymentId && !message
  return <div className="space-y-3 border-t border-silver-linen pt-4">
    <h3 className="font-semibold">Payment confirmation</h3>
    {(busy || checkingRecordedPayment) && <p role="status">{busy || 'Checking payment status…'}</p>}
    {paymentId && <p role="status">Payment confirmed paid.</p>}
    {message && <p role="status">{message}</p>}
    {receipt && <div className="break-words">
      <h3 className="font-semibold">Test-mode receipt</h3>
      <p>{receipt.receiptNo} · {formatInr(receipt.amountPaise)} · {formatPaymentDate(receipt.paidAt)} IST</p>
    </div>}
    {paymentId ? <Button variant="outline" disabled={Boolean(busy)} onClick={openReceipt}>View confirmed receipt</Button> : <>
      {evidence?.invalid
        ? <p role="alert">Payment review evidence is unavailable or invalid. Checkout is blocked. Contact the school.</p>
        : needsReview && <p>Payment review required. Checkout remains blocked for this invoice.</p>}
      {!available && eligibleInvoice(invoice) && <p>Checkout is currently unavailable.</p>}
      {adapter === razorpayCheckout && !available && !needsReview && status === 'none' && eligibleInvoice(invoice) &&
        <Button variant="outline" disabled={Boolean(busy)} onClick={prepareTestCheckout}>Load test checkout</Button>}
      {!canStart && <Button variant="outline" disabled={Boolean(busy)} onClick={recheck}>Check payment status</Button>}
      {canStart && <form className="space-y-2" onSubmit={start}>
          <label className="flex gap-2">
            <input type="checkbox" checked={confirmation} disabled={Boolean(busy)}
              onChange={(event) => setConfirmation(event.target.checked)} />
            I confirm payment of {formatInr(invoice.amountPaise)} for {invoice.head}.
          </label>
          <Button type="submit" disabled={!confirmation || Boolean(busy)}>Start checkout</Button>
      </form>}
    </>}
  </div>
}

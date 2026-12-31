import { useLayoutEffect, useRef, useState } from 'react'
import { useStore } from 'react-redux'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { createParentPaymentOrder, getChildInvoices, getParentPayments, getPaymentReceipt, verifyParentPayment } from '../api.js'
import { selectParentSession } from '../childSlice.js'
import { checkoutAvailable, checkoutProof, clearCheckoutRecovery, confirmedPayment, eligibleInvoice,
  readCheckoutRecovery, sameInvoice, saveCheckoutRecovery } from '../checkoutData.js'
import { formatInr, formatPaymentDate } from '../financeData.js'

export default function InvoiceCheckout({ invoice, context, adapter, onPaid }) {
  const { session, childId, revision } = context
  const owner = session.userId
  const store = useStore()
  const flight = useRef(null)
  const [confirmation, setConfirmation] = useState(false)
  const [busy, setBusy] = useState('')
  const [evidence, setEvidence] = useState(() => readCheckoutRecovery(owner, childId, invoice.id))
  const [message, setMessage] = useState('')
  const [paymentId, setPaymentId] = useState(null)
  const [receipt, setReceipt] = useState(null)
  useLayoutEffect(() => () => flight.current?.abort(), [])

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
    setMessage('Payment confirmed paid.')
    try {
      clearCheckoutRecovery(owner, invoice.id)
      setEvidence(null)
    } catch {
      setMessage('Payment confirmed paid. Local review could not be cleared.')
    }
    onPaid()
  }

  async function start(event) {
    event.preventDefault()
    if (!confirmation || !checkoutAvailable(adapter) || !eligibleInvoice(invoice) || paymentId ||
        readCheckoutRecovery(owner, childId, invoice.id)) return
    const controller = begin('Checking invoice…')
    if (!controller) return
    const { signal } = controller
    let dispatched = false
    try {
      const [{ invoices }, payments] = await Promise.all([
        getChildInvoices(childId, signal), getParentPayments(owner, signal),
      ])
      if (!current(controller)) return
      const fresh = invoices.find(({ id }) => id === invoice.id)
      if (!eligibleInvoice(fresh) || !sameInvoice(fresh, invoice) || !checkoutAvailable(adapter) ||
          readCheckoutRecovery(owner, childId, invoice.id)) {
        setMessage('The invoice or checkout availability changed. Refresh before confirming a payment.')
        setConfirmation(false)
        return
      }

      const initial = { invoiceId: invoice.id, childId, amountPaise: fresh.amountPaise, paymentId: null, stage: 'order' }
      const existing = payments.filter((payment) => payment.invoiceId === invoice.id)
      if (existing.length) {
        persist({ ...initial, paymentId: existing.length === 1 ? existing[0].id : null })
        setMessage('A payment record already exists for this invoice. Check its status before taking another action.')
        return
      }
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
      const status = await verifyParentPayment(order.paymentId, proof, signal)
      if (!current(controller)) return
      if (status === 'paid') paid(order.paymentId)
      else setMessage('Awaiting backend confirmation.')
    } catch {
      if (current(controller)) setMessage(dispatched
        ? 'Payment outcome unresolved. Check payment status before taking another action.'
        : 'Checkout could not start. Verify invoice access and local review storage. No payment order was requested.')
    } finally { finish(controller) }
  }

  async function recheck() {
    const saved = readCheckoutRecovery(owner, childId, invoice.id)
    if (!saved || saved.invalid) return
    const controller = begin('Checking payment status…')
    if (!controller) return
    try {
      const [{ invoices }, payments] = await Promise.all([
        getChildInvoices(childId, controller.signal), getParentPayments(owner, controller.signal),
      ])
      if (!current(controller)) return
      const match = confirmedPayment(invoices.find(({ id }) => id === invoice.id), payments, saved)
      if (match) paid(match)
      else setMessage('Payment remains unresolved. A missing or pending record does not release the order. Contact the school if it persists.')
    } catch {
      if (current(controller)) setMessage('Payment status is unavailable. The unresolved payment remains blocked.')
    } finally { finish(controller) }
  }

  async function openReceipt() {
    if (!paymentId) return
    const controller = begin('Loading receipt…')
    if (!controller) return
    setReceipt(null)
    try {
      const [value, { invoices }] = await Promise.all([
        getPaymentReceipt(paymentId, controller.signal), getChildInvoices(childId, controller.signal),
      ])
      if (!current(controller)) return
      const fresh = invoices.find(({ id }) => id === invoice.id)
      if (!fresh?.paid || fresh.archived || value.amountPaise !== invoice.amountPaise || !sameInvoice(fresh, invoice)) {
        setMessage('Receipt unavailable for the selected invoice.')
        return
      }
      setReceipt(value)
    } catch {
      if (current(controller)) setMessage('Receipt unavailable. The server could not authorize or confirm it.')
    } finally { finish(controller) }
  }

  const available = checkoutAvailable(adapter)
  return <div className="space-y-3 border-t border-silver-linen pt-4">
    {busy && <p role="status">{busy}</p>}
    {message && <p role="status">{message}</p>}
    {receipt && <div className="break-words">
      <h3 className="font-semibold">Test-mode receipt</h3>
      <p>{receipt.receiptNo} · {formatInr(receipt.amountPaise)} · {formatPaymentDate(receipt.paidAt)} IST</p>
    </div>}
    {paymentId ? <Button variant="outline" disabled={Boolean(busy)} onClick={openReceipt}>View confirmed receipt</Button>
      : evidence?.invalid ? <p role="alert">Payment review evidence is unavailable or invalid. Checkout is blocked. Contact the school.</p>
        : evidence ? <>
          <p>Payment review required. Checkout remains blocked for this invoice.</p>
          <Button variant="outline" disabled={Boolean(busy)} onClick={recheck}>Check payment status</Button>
        </> : eligibleInvoice(invoice) && (available ? <form className="space-y-2" onSubmit={start}>
          <label className="flex gap-2">
            <input type="checkbox" checked={confirmation} disabled={Boolean(busy)}
              onChange={(event) => setConfirmation(event.target.checked)} />
            I confirm payment of {formatInr(invoice.amountPaise)} for {invoice.head}.
          </label>
          <Button type="submit" disabled={!confirmation || Boolean(busy)}>Start checkout</Button>
        </form> : <p>Checkout is currently unavailable.</p>)}
  </div>
}

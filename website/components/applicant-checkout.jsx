
'use client'

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import {
  admissionPayment, checkoutAvailable, formatAdmissionPaise, readApplicantReceipt,
  reconcileApplicantCheckout, runApplicantCheckout,
} from '../lib/applicant-payment.js'
import { prepareRazorpay, razorpayCheckout, razorpayTestEnabled } from '../lib/razorpay-checkout.js'

const feedback = {
  cancelled: 'Checkout closed. Check payment status before trying again.',
  failed: 'Checkout did not complete. Check payment status before trying again.',
  pending: 'Payment is not yet confirmed. Check payment status again later.',
  uncertain: 'The payment outcome could not be confirmed. Check payment status before trying again.',
  conflict: 'Checkout is unavailable or an order already requires review. Check payment status.',
  denied: 'Could not authorize the payment. Check your tracking details.',
  'already-attempted': 'An attempt for this invoice has already been started. Check payment status.',
  creating: 'A payment reservation is being created. Check the status again later.',
  created: 'An order already exists for this invoice. Checkout cannot resume that order here.',
  unresolved: 'No payment record was found. The previous payment attempt is still unresolved.',
  'storage-unavailable': 'Local payment review evidence is unavailable or invalid. Checkout remains blocked.',
}

export function ApplicantCheckout({ snapshot, credentials, signal, attempts, adapter = razorpayTestEnabled ? razorpayCheckout : undefined }) {
  const initial = admissionPayment(snapshot)
  const [payment, setPayment] = useState({ kind: 'checking' })
  const [reservationSeen, setReservationSeen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [phase, setPhase] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [receiptError, setReceiptError] = useState('')
  const [sdkError, setSdkError] = useState('')
  const pending = useRef(null)
  const knownPayment = useRef(null)
  useLayoutEffect(() => () => {
    pending.current?.abort()
    pending.current = null
  }, [signal])
  const checkOnMount = useEffectEvent(() => { if (initial.invoice) void recheck() })
  useEffect(() => { checkOnMount() }, [signal])

  async function perform(work, start, accept) {
    if (pending.current || signal.aborted) return
    const controller = new AbortController()
    const active = AbortSignal.any([signal, controller.signal])
    pending.current = controller
    setPhase(start)
    try {
      const result = await work(active)
      if (!active.aborted) accept(result)
    } finally {
      if (pending.current === controller) pending.current = null
      if (!active.aborted) setPhase('')
    }
  }

  function receive(next) {
    if (next.paymentId && knownPayment.current && knownPayment.current !== next.paymentId) {
      setPayment({ kind: 'uncertain' })
      return
    }
    if (next.paymentId) {
      knownPayment.current = next.paymentId
      setReservationSeen(true)
    }
    setPayment(next.kind === 'none' && knownPayment.current ? { kind: 'unresolved' } : next)
  }

  function recheck() {
    setConfirming(false)
    return perform(active => reconcileApplicantCheckout({ snapshot, credentials, signal: active,
      expectedPaymentId: knownPayment.current }), 'checking', receive)
  }

  function startCheckout() {
    if (!confirming || payment.kind !== 'none' || reservationSeen) return
    setConfirming(false)
    void perform(active => runApplicantCheckout({
      snapshot, credentials, signal: active, confirmed: true, adapter, attempts,
      onPhase: next => { if (!active.aborted) setPhase(next) },
    }), 'ordering', receive)
  }

  if (!initial.invoice) return null
  const ready = checkoutAvailable(adapter)
  const clean = payment.kind === 'none' && !reservationSeen
  const paymentLabel = payment.kind === 'paid' ? 'Paid' : clean ? 'Unpaid'
    : payment.kind === 'checking' ? 'Checking payment status' : 'Awaiting confirmation'
  return <section className="applicant-checkout" aria-labelledby="applicant-fee-heading">
    <h3 id="applicant-fee-heading">Admission fee</h3>
    <p className="applicant-fee-summary">
      <strong>{formatAdmissionPaise(initial.invoice.amountPaise)}</strong>
      <span className="applicant-payment-state" data-paid={payment.kind === 'paid'}>{paymentLabel}</span>
    </p>
    {phase && <p role="status">{{
      ordering: 'Preparing checkout…', checkout: 'Checkout is open…', verifying: 'Verifying payment…',
      checking: 'Checking payment status…', receipt: 'Loading receipt…', sdk: 'Loading test checkout…',
    }[phase]}</p>}
    {feedback[payment.kind] && <p role="status">{feedback[payment.kind]}</p>}
    {payment.kind !== 'paid' && <>
      {!ready && <p>Online payment is currently unavailable.</p>}
      {sdkError && <p role="alert">{sdkError}</p>}
      {!ready && clean && adapter === razorpayCheckout &&
        <button className="action" type="button" disabled={Boolean(phase)} onClick={() => {
          setSdkError('')
          void perform(() => prepareRazorpay().catch(() => false), 'sdk', (loaded) => {
            if (!loaded) setSdkError('Test checkout could not load. No payment order was requested.')
          })
        }}>Load test checkout</button>}
      {ready && clean && !confirming &&
        <button className="action" type="button" disabled={Boolean(phase)} onClick={() => setConfirming(true)}>Continue to payment</button>}
      {confirming && clean && <div className="form-actions" role="group" aria-label="Confirm admission fee payment">
        <button className="action" type="button" disabled={Boolean(phase)} onClick={startCheckout}>Confirm payment</button>
        <button className="action action--secondary" type="button" onClick={() => setConfirming(false)}>Cancel</button>
      </div>}
      {!clean && <button className="action action--secondary" type="button" disabled={Boolean(phase)} onClick={() => void recheck()}>
        Check payment status
      </button>}
    </>}
    {payment.kind === 'paid' && payment.paymentId && !receipt &&
      <button className="action action--secondary" type="button" disabled={Boolean(phase)} onClick={() => {
        setReceiptError('')
        void perform(active => readApplicantReceipt({ payment, credentials, signal: active }), 'receipt', result => {
          if (result.kind === 'ok') setReceipt(result.data)
          else setReceiptError('The receipt could not be loaded. Check your tracking details or try again later.')
        })
      }}>View receipt</button>}
    {receiptError && <p role="alert">{receiptError}</p>}
    {receipt && <dl className="admissions-details">
      <div><dt>Receipt number</dt><dd>{receipt.receiptNo}</dd></div>
      <div><dt>Amount paid</dt><dd>{formatAdmissionPaise(receipt.amountPaise)} ({receipt.currency})</dd></div>
      <div><dt>Payment date</dt><dd><time dateTime={receipt.paidAt}>{new Intl.DateTimeFormat('en-IN', {
        dateStyle: 'medium', timeZone: 'Asia/Kolkata',
      }).format(new Date(receipt.paidAt))}</time></dd></div>
    </dl>}
  </section>
}

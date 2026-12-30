
'use client'

import { useRef, useState } from 'react'
import {
  admissionPayment, checkoutAvailable, formatAdmissionPaise, readApplicantReceipt,
  reconcileApplicantCheckout, runApplicantCheckout,
} from '../lib/applicant-payment.js'

const feedback = {
  cancelled: 'Checkout closed. Check payment status before trying again.',
  failed: 'Checkout did not complete. Check payment status before trying again.',
  pending: 'Payment is not yet confirmed. Check payment status again later.',
  uncertain: 'The payment outcome could not be confirmed. Check payment status before trying again.',
  conflict: 'Checkout is unavailable or an order already requires review. Check payment status.',
  denied: 'Could not authorize the payment. Check your tracking details.',
  'already-attempted': 'An attempt for this invoice has already been started. Check payment status.',
}

export function ApplicantCheckout({ snapshot, credentials, signal, attempts, adapter }) {
  const initial = admissionPayment(snapshot)
  const [payment, setPayment] = useState(initial)
  const [confirming, setConfirming] = useState(false)
  const [phase, setPhase] = useState('')
  const [outcome, setOutcome] = useState('')
  const [receipt, setReceipt] = useState(null)
  const [receiptError, setReceiptError] = useState('')
  const pending = useRef(false)
  if (initial.kind === 'ineligible') return null

  async function perform(work, start, accept) {
    if (pending.current || signal.aborted) return
    pending.current = true
    setPhase(start)
    try {
      const result = await work()
      if (!signal.aborted) accept(result)
    } finally {
      pending.current = false
      if (!signal.aborted) setPhase('')
    }
  }

  function receive(result) {
    if (result.kind === 'paid') {
      setPayment(result)
      setOutcome('')
    } else setOutcome(result.kind)
  }

  function startCheckout() {
    if (!confirming) return
    setConfirming(false)
    void perform(() => runApplicantCheckout({
      snapshot, credentials, signal, confirmed: true, adapter, attempts, onPhase: setPhase,
    }), 'ordering', receive)
  }

  const hasAttempt = attempts.has(initial.invoice._id)
  const ready = checkoutAvailable(adapter)
  const paymentLabel = payment.kind === 'paid' ? 'Paid' : hasAttempt ? 'Awaiting confirmation' : 'Unpaid'
  return <section className="applicant-checkout" aria-labelledby="applicant-fee-heading">
    <h3 id="applicant-fee-heading">Admission fee</h3>
    <p className="applicant-fee-summary">
      <strong>{formatAdmissionPaise(payment.invoice.amountPaise)}</strong>
      <span className="applicant-payment-state" data-paid={payment.kind === 'paid'}>{paymentLabel}</span>
    </p>
    {phase && <p role="status">{{
      ordering: 'Preparing checkout…', checkout: 'Checkout is open…', verifying: 'Verifying payment…',
      checking: 'Checking payment status…', receipt: 'Loading receipt…',
    }[phase]}</p>}
    {outcome && <p role="status">{feedback[outcome] ?? 'Payment checkout is currently unavailable.'}</p>}
    {payment.kind !== 'paid' && <>
      {!ready && !hasAttempt && <p>Online payment is currently unavailable.</p>}
      {ready && !hasAttempt && !confirming &&
        <button className="action" type="button" disabled={Boolean(phase)} onClick={() => setConfirming(true)}>Continue to payment</button>}
      {confirming && <div className="form-actions" role="group" aria-label="Confirm admission fee payment">
        <button className="action" type="button" onClick={startCheckout}>Confirm payment</button>
        <button className="action action--secondary" type="button" onClick={() => setConfirming(false)}>Cancel</button>
      </div>}
      {hasAttempt && <button className="action action--secondary" type="button" disabled={Boolean(phase)}
        onClick={() => void perform(() => reconcileApplicantCheckout({ snapshot, credentials, signal }), 'checking', receive)}>
        Check payment status
      </button>}
    </>}
    {payment.kind === 'paid' && payment.paymentId && !receipt &&
      <button className="action action--secondary" type="button" disabled={Boolean(phase)} onClick={() => {
        setReceiptError('')
        void perform(() => readApplicantReceipt({ payment, credentials, signal }), 'receipt', result => {
          if (result.kind === 'ok') setReceipt(result.data)
          else setReceiptError('The receipt could not be loaded. Check your tracking details or try again later.')
        })
      }}>View receipt</button>}
    {payment.kind === 'paid' && !payment.paymentId && <p>A receipt is not available for this payment.</p>}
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

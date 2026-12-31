# Day 12–13 applicant checkout

The existing tracking form authorizes an application with its reference and
`X-Status-Token`. The token remains in browser memory for this tracked result.
Changing either field, performing another tracking lookup, or leaving the page
invalidates the old operation and removes its payment and receipt information.

| Endpoint under /api/v1 | Contract |
|---|---|
| GET /public/applications/:id/status | Authorized status and nullable admission invoice. The optional paymentId identifies a paid payment. |
| POST /payments/orders | Body {invoiceId}. HTTP 201 returns {paymentId, orderId, keyId, amount, currency}. amount is integer paise. Currency is INR and the current backend accepts test checkout keys. |
| POST /payments/verify | Exact razorpay_order_id, razorpay_payment_id, and razorpay_signature fields. HTTP 200 returns {paymentId, status}, with status pending or paid. |
| GET /payments/:id/receipt | Authorized paid payment only. HTTP 200 returns {receiptNo, amountPaise, currency, paidAt}. |

Source contracts are in the backend family router, family validator, admission
service and payment service. The parent portal uses its own bearer context.
Applicant calls use the tracking header and omit cookies. No callback payload
or applicant token is included in URLs, logs, storage, or the adapter input.

## Adapter handoff for S4

The optional website-local adapter provides synchronous
`available(): boolean` and async `launch(order, { signal })`. Order has the five
fields from the order response and is already validated. The adapter returns
`{kind: 'cancelled'}`, `{kind: 'failed'}`, or
`{kind: 'completed', proof}`, where proof contains the three exact provider
fields above. An unrecognized response or an interruption is uncertain.
An adapter must respect cancellation and check that checkout can actually
launch before returning true from available. S4 can align the adapter result
shape while preserving its independent authorization and state management.

## Financial states

An authorized approved or enrolled application with an unpaid admission
invoice may enter explicit confirmation. A missing or unavailable adapter
prevents any order request. Once order creation is dispatched, further writes
for the same invoice are blocked for that mounted tracking session.
Cancellation, failed launch, ambiguous order creation, and ambiguous
verification leave an explicit status check. That read reuses the authorized
application endpoint and matches the invoice ID and amount. The provider
callback only supplies proof. Paid requires verified backend success or
authorized readback, and receipt access requires a confirmed payment ID.

Reload persistence is deliberately absent. Durable uncertain-order recovery
requires a supported backend/provider workflow. The current backend may
return an already-created reservation or require provider reconciliation.
The normal website build has no adapter, no provider script, and no mock
payment switch. All adapter calls in verification are injected synthetics.

Day 14 follow-up includes backend enquiry reference search and ParentLink
editing or restoration. Actual checkout integration, private environment
readiness, and provider/live acceptance remain deferred.

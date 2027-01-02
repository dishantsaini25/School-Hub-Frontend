const scriptUrl = 'https://checkout.razorpay.com/v1/checkout.js'
export const razorpayTestEnabled = import.meta.env?.VITE_RAZORPAY_TEST_CHECKOUT === '1'

let loading
let active = false

function available() {
  return razorpayTestEnabled && typeof globalThis.Razorpay === 'function'
}

export function prepareRazorpay() {
  if (!razorpayTestEnabled || !globalThis.document) return Promise.resolve(false)
  if (available()) return Promise.resolve(true)
  loading ??= new Promise((resolve) => {
    const script = globalThis.document.createElement('script')
    script.src = scriptUrl
    script.async = true
    script.referrerPolicy = 'no-referrer'
    function finish() {
      globalThis.clearTimeout(timeout)
      script.onload = null
      script.onerror = null
      const ready = available()
      if (!ready) script.remove()
      resolve(ready)
    }
    const timeout = globalThis.setTimeout(finish, 12_000)
    script.onload = finish
    script.onerror = finish
    globalThis.document.head.append(script)
  }).finally(() => { loading = undefined })
  return loading
}

function launch(order, { signal } = {}) {
  if (!available() || active || signal?.aborted ||
    !/^rzp_test_[a-zA-Z0-9]+$/.test(order?.keyId ?? '') ||
    !/^order_[a-zA-Z0-9]+$/.test(order?.orderId ?? '') ||
    order.currency !== 'INR' || !Number.isSafeInteger(order.amount) || order.amount <= 0) {
    return Promise.resolve({ kind: 'failed' })
  }
  active = true
  return new Promise((resolve) => {
    let modal
    let settled = false
    function finish(result) {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', abort)
      active = false
      resolve(result)
    }
    function abort() {
      finish({ kind: 'cancelled' })
      try { modal?.close() } catch { /* An obsolete modal cannot update the active operation. */ }
    }
    try {
      modal = new globalThis.Razorpay({
        key: order.keyId, order_id: order.orderId, amount: order.amount, currency: order.currency,
        name: 'SchoolHub',
        handler: (proof) => finish({
          kind: 'completed',
          proof: {
            razorpay_order_id: proof?.razorpay_order_id,
            razorpay_payment_id: proof?.razorpay_payment_id,
            razorpay_signature: proof?.razorpay_signature,
          },
        }),
        modal: { ondismiss: () => finish({ kind: 'cancelled' }) },
      })
      modal.on('payment.failed', () => {
        finish({ kind: 'failed' })
        try { modal.close() } catch { /* The failed checkout cannot update the active operation. */ }
      })
      signal?.addEventListener('abort', abort, { once: true })
      if (signal?.aborted) abort()
      else modal.open()
    } catch {
      finish({ kind: 'failed' })
    }
  })
}

export const razorpayCheckout = Object.freeze({ available, launch })

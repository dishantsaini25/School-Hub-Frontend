import { child, childNames, parentEmails } from '../../../../e2e/fixtures/dashboard-data.js'
import { expect, mockPassword, test } from '../../../../e2e/fixtures/mock-api.js'
import { apiBase, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'

const invoiceId = '300000000000000000000001'
const paymentId = '400000000000000000000001'
const paidAt = '2026-12-24T08:30:00.000Z'
const invoice = { _id: invoiceId, studentId: child.a, head: 'Tuition', amountPaise: 350_001,
  dueDate: '2026-12-30', paid: false, archived: false }
const order = { paymentId, orderId: 'order_synthetic', keyId: 'rzp_test_synthetic', amount: invoice.amountPaise, currency: 'INR' }
const proof = { razorpay_order_id: order.orderId, razorpay_payment_id: 'pay_synthetic', razorpay_signature: 'a'.repeat(64) }
const statusPath = '/payments/invoices/' + invoiceId + '/status'
const mockPath = /^\/(parent\/children\/[a-f0-9]{24}\/invoices|parent\/payments|payments\/(?:orders|verify|[a-f0-9]{24}\/receipt|invoices\/[a-f0-9]{24}\/status))$/

async function setup(page, mock, options = {}) {
  const payerId = mock.parent.users[parentEmails.primary]._id
  const key = 'schoolhub.parent.checkout.' + payerId + '.' + invoiceId
  const state = { invoice: { ...invoice }, order, calls: [], status: 'paid', checkoutState: 'none', payments: [], ...options }
  await page.route((url) => url.origin === portalOrigin && url.pathname === '/parent/checkout-test', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script type="module">import "/@vite/client"; import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$ = () => {}; window.$RefreshSig$ = () => (type) => type; window.__vite_plugin_react_preamble_installed__ = true; await import("/src/features/parent/test/checkout-mount.js");</script>' }))
  await page.route((url) => url.href.startsWith(apiBase + '/') && mockPath.test(url.pathname.slice('/api/v1'.length)),
    async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname.slice('/api/v1'.length)
      const headers = { 'Access-Control-Allow-Origin': portalOrigin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' }
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      expect(request.headers().authorization).toMatch(/^Bearer /)
      const body = request.method() === 'POST' ? request.postDataJSON() : undefined
      state.calls.push({ path, method: request.method(), body })
      const success = (data, status = 200) => route.fulfill({ status, headers, json: { success: true, message: 'OK', data } })
      const error = (status, code) => route.fulfill({ status, headers, json: { success: false, message: code, code, fieldErrors: {} } })
      if (path.endsWith('/invoices')) return success(path.includes(child.a) ? [state.invoice] : [])
      if (path === '/parent/payments') return success(state.payments)
      if (path.endsWith('/status')) {
        expect(path).toBe(statusPath)
        expect(request.method()).toBe('GET')
        expect(request.postData()).toBeNull()
        expect(new URL(request.url()).search).toBe('')
        const override = await state.beforeStatus?.()
        if (request.failure()) return
        if (override) return success(override)
        if (state.statusError === 'network') return route.abort('failed')
        if (state.statusError === 409) return error(409, 'CONFLICT')
        if (state.statusError === 404) return error(404, 'NOT_FOUND')
        if (state.statusError) return error(500, 'INTERNAL')
        const current = state.invoice.paid ? 'paid' : state.checkoutState
        return success({ invoiceId, amountPaise: state.invoice.amountPaise, currency: 'INR',
          state: current, paymentId: current === 'none' ? null : paymentId, ...state.statusPatch })
      }
      if (path === '/payments/orders') {
        state.checkoutState = 'creating'
        await state.beforeOrder?.()
        if (state.loseOrder) {
          if (state.noneAfterOrder) state.checkoutState = 'none'
          return route.abort('failed')
        }
        state.checkoutState = 'created'
        return success(state.order, 201)
      }
      if (path === '/payments/verify') {
        if (state.failVerification) return error(500, 'INTERNAL')
        if (state.status === 'paid') state.markPaid()
        return success({ paymentId, status: state.status })
      }
      if (state.denyReceipt) return error(403, 'FORBIDDEN')
      return success({ receiptNo: 'TEST-' + paymentId, currency: 'INR', amountPaise: invoice.amountPaise, paidAt })
    })
  state.markPaid = () => {
    state.invoice.paid = true
    state.payments = [{ _id: paymentId, invoiceId, payerId, status: 'paid', paidAt, archived: false }]
  }
  await page.goto('/login')
  await logIn(page, parentEmails.primary, mockPassword)
  await expect(page.getByRole('heading', { name: 'Parent dashboard' })).toBeVisible()
  await page.goto(state.production ? '/parent/fees' : '/parent/checkout-test?outcome=' + (state.mode ?? 'completed'))
  return { state, key }
}

async function detail(page) {
  await page.getByRole('button', { name: 'View invoice for Tuition' }).click()
  return page.getByRole('dialog', { name: 'Invoice details' })
}

async function start(dialog) {
  await dialog.getByRole('checkbox', { name: /confirm payment of ₹3,500.01/ }).check()
  await dialog.getByRole('button', { name: 'Start checkout' }).click()
}

const mutations = (state) => state.calls.filter(({ method }) => method === 'POST')
const statusReads = (state) => state.calls.filter(({ path }) => path === statusPath)
const recordedStatus = (dialog) => dialog.getByText('Recorded invoice status', { exact: true }).locator('..').locator('dd')

test('production checkout is unavailable and cannot create a payment order', async ({ page, mock }) => {
  const { state } = await setup(page, mock, { production: true })
  const dialog = await detail(page)
  await expect(dialog).toContainText('Checkout is currently unavailable.')
  await expect.poll(() => state.calls.some(({ path, method }) => path === statusPath && method === 'GET')).toBe(true)
  expect(mutations(state)).toHaveLength(0)
})

for (const restriction of ['paid', 'archived', 'applicationId']) {
  test('checkout excludes ' + restriction + ' invoices', async ({ page, mock }) => {
    const { state } = await setup(page, mock, { invoice: { ...invoice,
      [restriction]: restriction === 'applicationId' ? paymentId : true } })
    const dialog = await detail(page)
    await expect(dialog.getByRole('button', { name: 'Start checkout' })).toHaveCount(0)
    expect(mutations(state)).toHaveLength(0)
  })
}

for (const [condition, options] of [
  ['a conflict', { statusError: 409 }],
  ['an opaque refusal', { statusError: 404 }],
  ['a server error', { statusError: 500 }],
  ['a dropped connection', { statusError: 'network' }],
  ['a non-paid backend state', { statusPatch: { state: 'created' } }],
  ['a mismatched paid response', { statusPatch: { amountPaise: invoice.amountPaise + 1 } }],
]) {
  test('a recorded paid invoice stays unconfirmed after ' + condition, async ({ page, mock }) => {
    const { state } = await setup(page, mock, { invoice: { ...invoice, paid: true }, ...options })
    const dialog = await detail(page)
    await expect(recordedStatus(dialog)).toHaveText('Paid')
    await expect(dialog.getByRole('status').filter({ hasText: /This payment could not be confirmed/ })).toBeVisible()
    await expect(dialog.getByText('Payment confirmed paid.', { exact: true })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'View confirmed receipt' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Start checkout' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Check payment status' })).toBeEnabled()
    expect(statusReads(state)).toHaveLength(1)
    expect(mutations(state)).toHaveLength(0)
  })
}

test('a recorded paid invoice waits for matching confirmation and still requires receipt authorization', async ({ page, mock }) => {
  const arrived = Promise.withResolvers()
  const release = Promise.withResolvers()
  const { state } = await setup(page, mock, {
    invoice: { ...invoice, paid: true },
    denyReceipt: true,
    beforeStatus() { arrived.resolve(); return release.promise },
  })
  try {
    await expect(page.getByRole('button', { name: 'View invoice for Tuition' })).toBeVisible()
    expect(statusReads(state)).toHaveLength(0)
    const dialog = await detail(page)
    await arrived.promise
    await expect(recordedStatus(dialog)).toHaveText('Paid')
    await expect(dialog.getByRole('status').filter({ hasText: 'Checking payment status…' })).toBeVisible()
    await expect(dialog.getByText('Payment confirmed paid.', { exact: true })).toHaveCount(0)
    const receipt = dialog.getByRole('button', { name: 'View confirmed receipt' })
    await expect(receipt).toHaveCount(0)
    release.resolve()
    await expect(dialog.getByText('Payment confirmed paid.', { exact: true })).toBeVisible()
    await expect(receipt).toBeVisible()
    await receipt.click()
    await expect(dialog.getByText(/Receipt unavailable/)).toBeVisible()
    await expect(dialog.getByText('Payment confirmed paid.', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Test-mode receipt')).toHaveCount(0)
    expect(statusReads(state)).toHaveLength(1)
    expect(state.calls.filter(({ path }) => path.endsWith('/receipt')).map(({ path }) => path)).toEqual([
      '/payments/' + paymentId + '/receipt',
    ])
    expect(mutations(state)).toHaveLength(0)
  } finally { release.resolve() }
})

for (const checkoutState of ['creating', 'created']) {
  test('authoritative ' + checkoutState + ' blocks checkout on first view and reload without a local marker', async ({ page, mock }) => {
    const { state, key } = await setup(page, mock, { checkoutState })
    for (const reload of [false, true]) {
      if (reload) await page.reload()
      const dialog = await detail(page)
      await expect(dialog.getByText(checkoutState === 'creating' ? /reservation is being created/ : /order already exists/)).toBeVisible()
      await expect(dialog.getByRole('button', { name: 'Start checkout' })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'View confirmed receipt' })).toHaveCount(0)
      expect(await page.evaluate((key) => globalThis.sessionStorage.getItem(key), key)).toBeNull()
    }
    expect(mutations(state)).toHaveLength(0)
  })
}

test('failed and mismatched authoritative status block checkout until a valid read-only recheck', async ({ page, mock }) => {
  const { state } = await setup(page, mock, { statusError: true })
  const dialog = await detail(page)
  const check = dialog.getByRole('button', { name: 'Check payment status' })
  await expect(dialog.getByText(/Payment status is unavailable/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Start checkout' })).toHaveCount(0)
  state.statusError = false
  state.statusPatch = { invoiceId: paymentId }
  const mismatched = page.waitForResponse((res) => res.url() === apiBase + statusPath && res.status() === 200)
  await check.click()
  await mismatched
  await expect(dialog.getByText(/Payment status is unavailable/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Start checkout' })).toHaveCount(0)
  state.statusPatch = {}
  await check.click()
  await expect(dialog.getByRole('button', { name: 'Start checkout' })).toBeDisabled()
  expect(mutations(state)).toHaveLength(0)
})

test('lost verification can become paid only through a matching authoritative recheck', async ({ page, mock }) => {
  const { state, key } = await setup(page, mock, { failVerification: true })
  const dialog = await detail(page)
  await start(dialog)
  await expect(dialog.getByText(/Payment outcome unresolved/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'View confirmed receipt' })).toHaveCount(0)
  expect(JSON.parse(await page.evaluate((key) => globalThis.sessionStorage.getItem(key), key)).paymentId).toBe(paymentId)
  state.markPaid()
  state.statusPatch = { paymentId: invoiceId }
  const check = dialog.getByRole('button', { name: 'Check payment status' })
  await check.click()
  await expect(dialog.getByText(/Payment status is unavailable/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'View confirmed receipt' })).toHaveCount(0)
  state.statusPatch = {}
  await check.click()
  await expect(dialog.getByText('Payment confirmed paid.')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'View confirmed receipt' })).toBeVisible()
  expect(mutations(state).map(({ path }) => path)).toEqual(['/payments/orders', '/payments/verify'])
})

test('closing the invoice and switching children cancels the obsolete authoritative read', async ({ page, mock }) => {
  const entered = Promise.withResolvers()
  const release = Promise.withResolvers()
  let first = true
  const { state } = await setup(page, mock, { async beforeStatus() {
    if (!first) return
    first = false
    entered.resolve()
    await release.promise
    return { invoiceId, amountPaise: invoice.amountPaise, currency: 'INR', state: 'paid', paymentId }
  } })
  try {
    const dialog = await detail(page)
    await entered.promise
    const canceled = page.waitForEvent('requestfailed', { predicate: (request) =>
      request.method() === 'GET' && request.url() === apiBase + statusPath })
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    const selector = page.getByRole('combobox', { name: 'Select child' })
    await selector.selectOption(child.b)
    expect((await canceled).failure()?.errorText).toBe('net::ERR_ABORTED')
    await expect(page.getByRole('heading', { name: 'Invoices for ' + childNames[child.b] })).toBeVisible()
    await selector.selectOption(child.a)
    const active = await detail(page)
    await expect(active.getByRole('button', { name: 'Start checkout' })).toBeDisabled()
    release.resolve()
    await expect(active.getByRole('button', { name: 'View confirmed receipt' })).toHaveCount(0)
    expect(mutations(state)).toHaveLength(0)
  } finally { release.resolve() }
})

test('exact paise, duplicate lock, authoritative paid verification, authorized receipt and refresh', async ({ page, mock }) => {
  const arrived = Promise.withResolvers()
  const release = Promise.withResolvers()
  const { state, key } = await setup(page, mock, { beforeOrder() { arrived.resolve(); return release.promise } })
  try {
    await page.getByRole('combobox', { name: 'Sort invoices' }).selectOption('oldest')
    const dialog = await detail(page)
    await expect(dialog.getByRole('button', { name: 'Start checkout' })).toBeDisabled()
    await dialog.getByRole('checkbox').check()
    await dialog.locator('form').evaluate((form) => { form.requestSubmit(); form.requestSubmit() })
    await arrived.promise
    await expect(dialog.getByRole('button', { name: 'Start checkout' })).toHaveCount(0)
    expect(await page.evaluate((key) => JSON.parse(globalThis.sessionStorage.getItem(key)), key)).toEqual({
      version: 1, invoiceId, childId: child.a, amountPaise: 350_001, paymentId: null, stage: 'order',
    })
    await expect(dialog.getByRole('button', { name: 'View confirmed receipt' })).toHaveCount(0)
    release.resolve()
    await expect(dialog.getByText('Payment confirmed paid.')).toBeVisible()
    await expect(recordedStatus(dialog)).toHaveText('Unpaid')
    expect(mutations(state).map(({ path, body }) => ({ path, body }))).toEqual([
      { path: '/payments/orders', body: { invoiceId, checkoutIntent: 'new-only' } }, { path: '/payments/verify', body: proof },
    ])
    state.denyReceipt = true
    await dialog.getByRole('button', { name: 'View confirmed receipt' }).click()
    await expect(dialog.getByText(/Receipt unavailable/)).toBeVisible()
    await expect(dialog.getByText('Test-mode receipt')).toHaveCount(0)
    state.denyReceipt = false
    await dialog.getByRole('button', { name: 'View confirmed receipt' }).click()
    await expect(dialog.getByText(/TEST-.*₹3,500.01/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Close dialog' }).click()
    await expect(page.getByRole('row', { name: /Tuition/ }).getByRole('cell', { name: 'Paid', exact: true })).toBeVisible()
    await expect(page.getByRole('combobox', { name: 'Sort invoices' })).toHaveValue('oldest')
    await expect(page.getByRole('table', { name: 'Payment history' })).toContainText('Paid')
  } finally { release.resolve() }
})

for (const [label, options, message, count] of [
  ['cancelled', { mode: 'cancelled' }, /Checkout cancelled/, 1],
  ['failed launch', { mode: 'failed' }, /Checkout failed/, 1],
  ['unknown adapter outcome', { mode: 'unknown' }, /unrecognized result/, 1],
  ['mismatched proof', { mode: 'wrong-proof' }, /Payment outcome unresolved/, 1],
  ['mismatched amount', { order: { ...order, amount: 350_000 } }, /Payment outcome unresolved/, 1],
  ['ambiguous order', { loseOrder: true }, /Payment outcome unresolved/, 1],
  ['ambiguous order followed by none', { loseOrder: true, noneAfterOrder: true }, /Payment outcome unresolved/, 1],
  ['verification failure', { failVerification: true }, /Payment outcome unresolved/, 2],
  ['pending capture', { status: 'pending' }, /Awaiting backend confirmation/, 2],
]) {
  test(label + ' remains unresolved without mutation replay or receipt', async ({ page, mock }) => {
    const { state, key } = await setup(page, mock, options)
    const dialog = await detail(page)
    await start(dialog)
    await expect(dialog.getByText(message)).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'View confirmed receipt' })).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: 'Start checkout' })).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Check payment status' }).click()
    await expect(dialog.getByText(/Payment remains unresolved/)).toBeVisible()
    const stored = await page.evaluate((key) => JSON.parse(globalThis.sessionStorage.getItem(key)), key)
    expect(Object.keys(stored).sort()).toEqual(['amountPaise', 'childId', 'invoiceId', 'paymentId', 'stage', 'version'])
    expect(mutations(state)).toHaveLength(count)
    if (label === 'pending capture') {
      await page.reload()
      const recovered = await detail(page)
      state.markPaid()
      await recovered.getByRole('button', { name: 'Check payment status' }).click()
      await expect(recovered.getByText('Payment confirmed paid.')).toBeVisible()
      await expect(recovered.getByRole('button', { name: 'View confirmed receipt' })).toBeVisible()
      expect(mutations(state)).toHaveLength(count)
    }
  })
}

test('reload during an order request restores its marker without a second order', async ({ page, mock }) => {
  const arrived = Promise.withResolvers()
  const release = Promise.withResolvers()
  const { state } = await setup(page, mock, { loseOrder: true, beforeOrder() { arrived.resolve(); return release.promise } })
  try {
    await start(await detail(page))
    await arrived.promise
    await page.reload()
    const recovered = await detail(page)
    await expect(recovered.getByRole('button', { name: 'Check payment status' })).toBeVisible()
    await expect(recovered.getByRole('button', { name: 'Start checkout' })).toHaveCount(0)
    expect(mutations(state)).toHaveLength(1)
  } finally { release.resolve() }
})

test('storage failure blocks new orders and malformed evidence stays blocked after reload', async ({ page, mock }) => {
  const { state, key } = await setup(page, mock)
  const dialog = await detail(page)
  await page.evaluate((key) => {
    const set = globalThis.Storage.prototype.setItem
    globalThis.Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new globalThis.DOMException('Synthetic storage error')
      return set.call(this, name, value)
    }
  }, key)
  await start(dialog)
  await expect(dialog.getByText(/No payment order was requested/)).toBeVisible()
  await page.reload()
  await page.evaluate((key) => globalThis.sessionStorage.setItem(key, 'invalid'), key)
  await expect(await detail(page)).toContainText('evidence is unavailable or invalid')
  expect(mutations(state)).toHaveLength(0)
})

test('closing checkout, switching children and returning cannot verify a stale callback', async ({ page, mock }) => {
  const { state } = await setup(page, mock, { mode: 'hold' })
  const dialog = await detail(page)
  await start(dialog)
  await expect(dialog.getByText('Checkout in progress…')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  const selector = page.getByRole('combobox', { name: 'Select child' })
  await selector.selectOption(child.b)
  await expect(page.getByRole('heading', { name: 'Invoices for ' + childNames[child.b] })).toBeVisible()
  await expect(page.getByRole('button', { name: 'View invoice for Tuition' })).toHaveCount(0)
  await selector.selectOption(child.a)
  await expect(await detail(page)).toContainText('Payment review required.')
  expect(mutations(state).map(({ path }) => path)).toEqual(['/payments/orders'])
})

test('another account’s recovery marker is not used for this authorized invoice', async ({ page, mock }) => {
  const { state } = await setup(page, mock)
  const other = mock.parent.users[parentEmails.other]._id
  await page.evaluate(({ owner, invoiceId }) => globalThis.sessionStorage.setItem('schoolhub.parent.checkout.' + owner + '.' + invoiceId,
    'invalid'), { owner: other, invoiceId })
  const dialog = await detail(page)
  await expect(dialog.getByRole('button', { name: 'Start checkout' })).toBeVisible()
  await expect(dialog.getByText(/Payment review required/)).toHaveCount(0)
  expect(mutations(state)).toHaveLength(0)
})

test('preflight blocks a known pending reservation even without a local marker', async ({ page, mock }) => {
  const payerId = mock.parent.users[parentEmails.primary]._id
  const { state } = await setup(page, mock, { payments: [
    { _id: paymentId, invoiceId, payerId, status: 'creating', archived: false },
  ], checkoutState: 'creating' })
  const dialog = await detail(page)
  await expect(dialog.getByText(/reservation is being created/i)).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Start checkout' })).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Check payment status' })).toBeVisible()
  expect(mutations(state)).toHaveLength(0)
})

test('fresh invoice validation blocks checkout after the amount changes', async ({ page, mock }) => {
  const { state } = await setup(page, mock)
  const dialog = await detail(page)
  await expect(dialog.getByRole('button', { name: 'Start checkout' })).toBeVisible()
  state.invoice.amountPaise += 1
  await start(dialog)
  await expect(dialog.getByText(/invoice or checkout availability changed/)).toBeVisible()
  expect(mutations(state)).toHaveLength(0)
})

test('an unresolved review is restored only when its original parent signs back in', async ({ page, mock }) => {
  const { state } = await setup(page, mock, { mode: 'cancelled' })
  const dialog = await detail(page)
  await start(dialog)
  await expect(dialog.getByText(/Checkout cancelled/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: /Account options/ }).click()
  await Promise.all([
    page.waitForResponse((response) => response.url() === apiBase + '/auth/logout'),
    page.getByRole('button', { name: 'Sign out', exact: true }).click(),
  ])
  // The test entry mounts only Fees. Sign back in through the regular portal.
  await page.goto('/login')
  await logIn(page, parentEmails.other, mockPassword)
  await expect(page.getByRole('heading', { name: 'Parent dashboard' })).toBeVisible()
  await page.goto('/parent/checkout-test?outcome=cancelled')
  await expect(page.getByRole('heading', { name: 'No invoices' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'View invoice for Tuition' })).toHaveCount(0)
  await page.getByRole('button', { name: /Account options/ }).click()
  await Promise.all([
    page.waitForResponse((response) => response.url() === apiBase + '/auth/logout'),
    page.getByRole('button', { name: 'Sign out', exact: true }).click(),
  ])
  await page.goto('/login')
  await logIn(page, parentEmails.primary, mockPassword)
  await expect(page.getByRole('heading', { name: 'Parent dashboard' })).toBeVisible()
  await page.goto('/parent/checkout-test?outcome=cancelled')
  await expect(await detail(page)).toContainText('Payment review required.')
  expect(mutations(state).map(({ path }) => path)).toEqual(['/payments/orders'])
})

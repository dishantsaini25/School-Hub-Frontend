import { child, childNames, parentEmails } from '../../../../e2e/fixtures/dashboard-data.js'
import { expect, mockPassword, mockSuccess, test } from '../../../../e2e/fixtures/mock-api.js'
import { signOut, apiBase, logIn, portalOrigin } from '../../../../e2e/helpers/portal.js'

const id = (number) => String(number).padStart(24, '0')
const invoicePath = (studentId) => '/parent/children/' + studentId + '/invoices'
const receiptPath = (paymentId) => '/payments/' + paymentId + '/receipt'
const financePath = /^\/(?:parent\/children\/[a-f0-9]{24}\/invoices|parent\/payments|payments\/(?:[a-f0-9]{24}\/receipt|invoices\/[a-f0-9]{24}\/status))$/
const selector = (page) => page.getByRole('combobox', { name: 'Select child' })
const invoice = { _id: id(31), studentId: child.a, head: 'Tuition', amountPaise: 123456, dueDate: '2026-12-30', paid: false, archived: false }
const paidAt = '2026-12-24T08:30:00.000Z'
const payment = { _id: id(41), invoiceId: invoice._id, status: 'paid', paidAt, archived: false }
const receipt = { receiptNo: 'TEST-' + payment._id, amountPaise: 123456, currency: 'INR', paidAt }
const ok = (data) => ({ data })
const error = (status, code) => ({ status, code })

async function interceptFinance(page, respond) {
  await page.route((url) => url.href.startsWith(apiBase + '/') &&
    financePath.test(url.pathname.slice('/api/v1'.length)), async (route) => {
    const headers = {
      'Access-Control-Allow-Origin': portalOrigin,
      'Access-Control-Allow-Headers': 'Authorization',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
    }
    const request = route.request()
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    expect(request.method()).toBe('GET')
    expect(Boolean(await request.headerValue('authorization'))).toBe(true)
    const url = new URL(request.url())
    const endpoint = url.pathname.slice('/api/v1'.length)
    if (endpoint === '/parent/payments' || endpoint.endsWith('/invoices')) {
      expect(url.searchParams.get('page')).toMatch(/^[1-9]\d*$/)
      expect(url.searchParams.get('limit')).toMatch(/^(?:1|10)$/)
    } else {
      expect(url.search).toBe('')
    }
    const { status = 200, data, code, finish, pagination, totals } = endpoint === '/payments/invoices/' + invoice._id + '/status'
      ? ok({ invoiceId: invoice._id, amountPaise: invoice.amountPaise, currency: 'INR', state: 'none', paymentId: null })
      : await respond(endpoint, url.searchParams)
    try {
      if (request.failure()) return
      await route.fulfill({
        status, headers,
        json: status === 200 ? { success: true, message: 'OK', data, ...(pagination && { pagination }), ...(totals && { totals }) }
          : { success: false, code, message: code, fieldErrors: {} },
      })
    } finally { finish?.() }
  })
}

async function signIn(page, email = parentEmails.primary) {
  await page.goto('/login')
  await logIn(page, email, mockPassword)
  await expect(page.getByRole('heading', { name: 'Parent dashboard' })).toBeVisible()
}

function hold(reply) {
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const settled = Promise.withResolvers()
  return {
    started: started.promise, settled: settled.promise, release: resume.resolve,
    async respond() {
      started.resolve()
      await resume.promise
      return { ...reply, finish: settled.resolve }
    },
  }
}

function canceledRead(page, endpoint) {
  return page.waitForEvent('requestfailed', {
    predicate: (request) => request.method() === 'GET' &&
      new URL(request.url()).pathname === new URL(apiBase + endpoint).pathname,
  })
}

test('fees separate complete child totals, archived invoices and payer history at mobile width', async ({ page, mock }) => {
  const payerId = mock.parent.users[parentEmails.primary]._id
  const more = Array.from({ length: 10 }, (_, index) => ({
    ...invoice, _id: id(100 + index), amountPaise: 100, paid: true, head: 'Paid fee ' + index,
  }))
  const archived = { ...invoice, _id: id(32), head: 'Archived fee', amountPaise: 500, archived: true }
  await interceptFinance(page, (endpoint) => endpoint === '/parent/payments' ? ok([
    { ...payment, payerId }, { ...payment, _id: id(42), payerId, status: 'created', paidAt: null },
  ]) : endpoint === invoicePath(child.a) ? ok([invoice, archived, ...more]) : error(403, 'FORBIDDEN'))
  await signIn(page)
  await expect(selector(page)).toHaveValue(child.a)
  await page.getByRole('link', { name: 'Fees and Payments' }).click()
  await expect(page.getByRole('heading', { name: 'Invoices for ' + childNames[child.a] })).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: 'Total invoiced' })).toContainText('₹1,249.56')
  await expect(page.getByRole('article').filter({ hasText: 'Paid invoice total' })).toContainText('₹10.00')
  await expect(page.getByRole('article').filter({ hasText: 'Active outstanding' })).toContainText('₹1,234.56')
  await expect(page.getByRole('table', { name: 'Payment history' })).toContainText('Awaiting capture')
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByRole('row', { name: /Paid fee 9/ })).toBeVisible()
  await page.getByRole('combobox', { name: 'Record visibility' }).selectOption('archived')
  await expect(page.getByRole('row', { name: /Archived fee/ })).toContainText('Archived')
  await expect(page.getByRole('article').filter({ hasText: 'Total invoiced' })).toContainText('₹1,249.56')
  await page.getByRole('button', { name: 'View invoice for Archived fee' }).click()
  await expect(page.getByRole('dialog', { name: 'Invoice details' })).toContainText('₹5.00')
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.setViewportSize({ width: 375, height: 850 })
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
})

test('server-paged finances request one owned page and keep totals independent of rows', async ({ page, mock }) => {
  const payerId = mock.parent.users[parentEmails.primary]._id
  const invoices = Array.from({ length: 11 }, (_, index) => ({
    ...invoice, _id: id(301 + index), head: 'Paged invoice ' + (index + 1), amountPaise: 100,
  }))
  const payments = Array.from({ length: 11 }, (_, index) => ({ ...payment, _id: id(401 + index), payerId }))
  const reads = []
  await interceptFinance(page, (endpoint, params) => {
    const current = Number(params.get('page'))
    const limit = Number(params.get('limit'))
    reads.push({ endpoint, page: current, limit, state: params.get('state') })
    const rows = endpoint === '/parent/payments' ? payments : invoices
    return {
      data: rows.slice((current - 1) * limit, current * limit),
      pagination: { page: current, limit, total: rows.length, totalPages: Math.ceil(rows.length / limit) },
      ...(endpoint !== '/parent/payments' && { totals: { totalPaise: 1100, paidPaise: 0, activeOutstandingPaise: 1100 } }),
    }
  })
  await signIn(page)
  await page.getByRole('link', { name: 'Fees and Payments', exact: true }).click()
  await expect(page.getByText('Paged invoice 1', { exact: true })).toBeVisible()
  await expect(page.getByText('Paged invoice 11', { exact: true })).toHaveCount(0)
  await page.getByRole('navigation', { name: 'Invoice pages' }).getByRole('button', { name: 'Next page' }).click()
  await expect(page.getByText('Paged invoice 11', { exact: true })).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: 'Active outstanding' })).toContainText('₹11.00')
  expect(reads).toContainEqual({ endpoint: invoicePath(child.a), page: 2, limit: 10, state: null })
  expect(reads.filter((entry) => entry.endpoint === '/parent/payments').every((entry) => entry.page === 1)).toBe(true)
  await page.getByRole('link', { name: 'Receipts', exact: true }).click()
  await expect(page.getByRole('table', { name: 'Receipt candidates', exact: true })).toBeVisible()
  expect(reads).toContainEqual({ endpoint: '/parent/payments', page: 1, limit: 10, state: 'paid' })
  expect(reads.every((entry) => !entry.endpoint.startsWith('/payments/'))).toBe(true)
})

test('payment and receipt pages browse locally without eager status or receipt reads', async ({ page, mock }) => {
  const payerId = mock.parent.users[parentEmails.primary]._id
  const paid = Array.from({ length: 12 }, (_, index) => ({
    ...payment, _id: id(100 + index), payerId, createdAt: paidAt, archived: index === 0,
  }))
  const pending = { ...payment, _id: id(200), payerId, createdAt: paidAt, status: 'creating', paidAt: null }
  const candidate = id(101)
  const requests = []
  const finished = new Set()
  page.on('request', (request) => {
    if (request.method() === 'GET' && request.url().startsWith(apiBase + '/')) {
      requests.push(request)
    }
  })
  page.on('requestfinished', (request) => finished.add(request))
  await interceptFinance(page, (endpoint) => {
    if (endpoint.startsWith('/parent/children/')) return ok([invoice])
    if (endpoint === '/parent/payments') return ok([...paid, pending])
    expect(endpoint).toBe(receiptPath(candidate))
    return ok({ ...receipt, receiptNo: 'TEST-' + candidate })
  })

  const apiPath = (request) => new URL(request.url()).pathname.slice('/api/v1'.length)
  const paymentReads = () => requests.filter((request) => apiPath(request) === '/parent/payments').length
  const confirmationReads = () => requests.filter((request) => /^\/payments\//.test(apiPath(request)))
  await signIn(page)
  await page.getByRole('link', { name: 'Fees and Payments', exact: true }).click()
  const history = page.getByRole('table', { name: 'Payment history', exact: true })
  await expect(history.getByRole('rowheader')).toHaveCount(10)
  await expect(history.getByRole('rowheader').first()).toHaveText(pending._id)
  const historyReads = paymentReads()
  await page.getByRole('navigation', { name: 'Payment history pages' }).getByRole('button', { name: 'Next page' }).click()
  await expect(history.getByRole('rowheader')).toHaveText([id(102), candidate, id(100)])
  expect(paymentReads()).toBe(historyReads)
  expect(confirmationReads()).toEqual([])

  await page.getByRole('link', { name: 'Receipts', exact: true }).click()
  const candidates = page.getByRole('table', { name: 'Receipt candidates' })
  await expect(candidates.getByRole('rowheader')).toHaveCount(10)
  await expect(candidates.getByRole('rowheader', { name: pending._id })).toHaveCount(0)
  const receiptReads = paymentReads()
  await page.getByRole('navigation', { name: 'Receipt candidates pages' }).getByRole('button', { name: 'Next page' }).click()
  await expect(candidates.getByRole('rowheader')).toHaveText([candidate, id(100)])
  await expect(candidates.getByText('Receipt unavailable')).toBeVisible()
  expect(paymentReads()).toBe(receiptReads)
  expect(confirmationReads()).toEqual([])
  await candidates.getByRole('button', { name: 'View receipt for payment ' + candidate }).click()
  const dialog = page.getByRole('dialog', { name: 'Payment receipt' })
  await expect(dialog).toContainText('TEST-' + candidate)
  await expect(dialog).toContainText('₹1,234.56')

  // StrictMode may abort the first effect setup. Count completed responses separately.
  await expect.poll(() => confirmationReads().every((request) => finished.has(request) || request.failure())).toBe(true)
  const attempts = confirmationReads()
  expect(attempts.length).toBeLessThanOrEqual(2)
  expect(attempts.every((request) => apiPath(request) === receiptPath(candidate))).toBe(true)
  const completed = attempts.filter((request) => finished.has(request))
  expect(completed).toHaveLength(1)
  expect((await completed[0].response())?.status()).toBe(200)
  expect(await completed[0].headerValue('authorization')).toMatch(/^Bearer /)
  for (const request of attempts.filter((attempt) => !finished.has(attempt))) {
    expect(request.failure()?.errorText).toBe('net::ERR_ABORTED')
  }
})

test('child switching and revoked links invalidate invoice details and discard an obsolete response', async ({ page, mock }) => {
  expect(mock.parent).toBeDefined()
  const firstB = hold(ok([{ ...invoice, _id: id(33), studentId: child.b, head: 'Obsolete B invoice' }]))
  let denyB = false
  await interceptFinance(page, (endpoint) => {
    if (endpoint === '/parent/payments' || endpoint === invoicePath(child.a)) return ok(endpoint === '/parent/payments' ? [] : [invoice])
    expect(endpoint).toBe(invoicePath(child.b))
    return denyB ? error(403, 'FORBIDDEN') : firstB.respond()
  })
  try {
    await signIn(page)
    await expect(selector(page)).toHaveValue(child.a)
    await page.getByRole('link', { name: 'Fees and Payments' }).click()
    await page.getByRole('button', { name: 'View invoice for Tuition' }).click()
    await expect(page.getByRole('dialog', { name: 'Invoice details' })).toBeVisible()
    await page.keyboard.press('Escape')
    await selector(page).selectOption(child.b)
    await firstB.started
    await expect(page.getByText('Loading child invoices…')).toBeVisible()
    await expect(page.getByRole('table', { name: 'Child invoices' })).toHaveCount(0)
    const aborted = canceledRead(page, invoicePath(child.b))
    await selector(page).selectOption(child.a)
    expect((await aborted).failure()?.errorText).toBe('net::ERR_ABORTED')
    firstB.release()
    await firstB.settled
    await expect(page.getByRole('button', { name: 'View invoice for Tuition' })).toBeVisible()
    await expect(page.getByText('Obsolete B invoice')).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)

    denyB = true
    mock.parent.revoke(parentEmails.primary, child.b)
    await selector(page).selectOption(child.b)
    await expect(page.getByRole('heading', { name: 'Child access denied' })).toBeVisible()
    await expect(page.getByRole('table', { name: 'Child invoices' })).toHaveCount(0)
    await page.getByRole('button', { name: 'Refresh linked children' }).click()
    await expect(selector(page)).toHaveValue(child.a)
    await expect(page.getByRole('option', { name: /Synthetic Child B/ })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: 'No payment history' })).toBeVisible()
  } finally { firstB.release() }
})

test('receipts use the local payment ID, enforce server decisions, and recover after refresh', async ({ page, mock }) => {
  const payerId = mock.parent.users[parentEmails.primary]._id
  let refreshCount = 0
  let receiptReads = 0
  let reply = null
  await interceptFinance(page, (endpoint) => {
    if (endpoint === '/parent/payments') return ok([
      { ...payment, payerId }, { ...payment, _id: id(42), payerId, archived: true },
      { ...payment, _id: id(43), payerId, status: 'creating', paidAt: null },
    ])
    expect(endpoint).toBe(receiptPath(payment._id))
    receiptReads += 1
    return reply ?? (mock.count('/auth/refresh') === refreshCount ? error(401, 'UNAUTHORIZED') : ok(receipt))
  })
  await signIn(page)
  await page.getByRole('link', { name: 'Receipts', exact: true }).click()
  await expect(page.getByText('Receipt unavailable', { exact: true })).toBeVisible()
  const open = page.getByRole('button', { name: 'View receipt for payment ' + payment._id })
  await expect(open).toBeVisible()
  expect(receiptReads).toBe(0)
  refreshCount = mock.count('/auth/refresh')
  await open.click()
  const dialog = page.getByRole('dialog', { name: 'Payment receipt' })
  await expect(dialog).toContainText('Test-mode receipt')
  await expect(dialog).toContainText(receipt.receiptNo)
  await expect(dialog).toContainText('₹1,234.56')
  expect(mock.count('/auth/refresh')).toBe(refreshCount + 1)
  await page.setViewportSize({ width: 375, height: 850 })
  await expect(dialog).toBeVisible()
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
  await page.getByRole('button', { name: 'Close dialog' }).click()
  reply = error(403, 'FORBIDDEN')
  await open.click()
  await expect(dialog).toContainText('You do not have access to this receipt.')
  await expect(dialog.getByText(receipt.receiptNo)).toHaveCount(0)
  for (const [status, code, message] of [
    [404, 'NOT_FOUND', 'no longer available'],
    [409, 'CONFLICT', 'awaiting capture or needs reconciliation'],
    [400, 'INVALID', 'could not validate'],
  ]) {
    reply = error(status, code)
    await dialog.getByRole('button', { name: 'Try again' }).click()
    await expect(dialog).toContainText(message)
    await expect(dialog.getByText(receipt.receiptNo)).toHaveCount(0)
  }
})

test('closing a pending receipt aborts it and switching accounts clears payer history', async ({ page, mock }) => {
  const primary = mock.parent.users[parentEmails.primary]._id
  const other = mock.parent.users[parentEmails.other]._id
  const pending = hold(ok(receipt))
  let payerId = primary
  await interceptFinance(page, (endpoint) => {
    if (endpoint === '/parent/payments') return ok(payerId === primary ? [{ ...payment, payerId }] : [])
    expect(endpoint).toBe(receiptPath(payment._id))
    return pending.respond()
  })
  try {
    await signIn(page)
    await page.getByRole('link', { name: 'Receipts', exact: true }).click()
    await page.getByRole('button', { name: 'View receipt for payment ' + payment._id }).click()
    await pending.started
    await expect(page.getByText('Loading receipt…')).toBeVisible()
    const aborted = canceledRead(page, receiptPath(payment._id))
    await page.getByRole('button', { name: 'Close dialog' }).click()
    expect((await aborted).failure()?.errorText).toBe('net::ERR_ABORTED')
    pending.release()
    await pending.settled
    await expect(page.getByRole('dialog')).toHaveCount(0)
    const [logout] = await Promise.all([
      page.waitForResponse((response) => response.url() === apiBase + '/auth/logout' &&
        response.request().method() === 'POST'),
      signOut(page),
    ])
    expect(logout.status()).toBe(200)
    expect(await logout.json()).toMatchObject({ success: true, data: null })
    await expect(page).toHaveURL(/\/login$/)
    await expect.poll(() => page.evaluate(() => globalThis.localStorage.getItem('schoolhub.portal.unresolved'))).toBeNull()
    payerId = other
    await logIn(page, parentEmails.other, mockPassword)
    await expect(page.getByRole('heading', { name: 'Parent dashboard' })).toBeVisible()
    await page.getByRole('link', { name: 'Receipts', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'No receipt candidates' })).toBeVisible()
    await expect(page.getByText(payment._id, { exact: true })).toHaveCount(0)
  } finally { pending.release() }
})

test('malformed invoices hide totals and a retry can show a verified empty collection', async ({ page, mock }) => {
  expect(mock.parent).toBeDefined()
  let invoices = [{ ...invoice, amountPaise: null }]
  await interceptFinance(page, (endpoint) => endpoint === '/parent/payments' ? ok([]) : ok(invoices))
  await signIn(page)
  await expect(selector(page)).toHaveValue(child.a)
  await page.getByRole('link', { name: 'Fees and Payments' }).click()
  await expect(page.getByRole('heading', { name: 'Unable to load child invoices' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Total invoiced' })).toHaveCount(0)
  invoices = []
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'No invoices' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No payment history' })).toBeVisible()
})

test('switching children changes invoices without reloading or changing payer history', async ({ page, mock }) => {
  const payerId = mock.parent.users[parentEmails.primary]._id
  let historyReads = 0
  await interceptFinance(page, (endpoint) => {
    if (endpoint === '/parent/payments') {
      historyReads += 1
      return ok([{ ...payment, payerId }])
    }
    if (endpoint === invoicePath(child.a)) return ok([invoice])
    expect(endpoint).toBe(invoicePath(child.b))
    return ok([{ ...invoice, _id: id(34), studentId: child.b, head: 'Activity fee', amountPaise: 4200 }])
  })

  await signIn(page)
  await expect(selector(page)).toHaveValue(child.a)
  await page.getByRole('link', { name: 'Fees and Payments' }).click()
  const history = page.getByRole('table', { name: 'Payment history' })
  await expect(history.getByRole('row', { name: new RegExp(payment._id) })).toContainText('Paid')
  await expect(page.getByRole('button', { name: 'View invoice for Tuition' })).toBeVisible()
  const loadedHistory = historyReads
  expect(loadedHistory).toBeGreaterThan(0)

  await selector(page).selectOption(child.b)
  await expect(page.getByRole('button', { name: 'View invoice for Activity fee' })).toBeVisible()
  await expect(page.getByRole('article').filter({ hasText: 'Active outstanding' })).toContainText('₹42.00')
  await expect(page.getByRole('button', { name: 'View invoice for Tuition' })).toHaveCount(0)
  await expect(history.getByRole('row', { name: new RegExp(payment._id) })).toContainText('Paid')
  expect(historyReads).toBe(loadedHistory)
})

test('dashboard and Fees agree on active outstanding and keep historical invoices visible', async ({ page, mock }) => {
  const activeInvoice = { ...invoice, head: 'Active tuition fee', amountPaise: 350_000 }
  const archivedInvoice = {
    ...invoice, _id: id(32), head: 'Archived tuition fee', amountPaise: 50_000, archived: true,
  }
  const paidInvoice = { ...invoice, _id: id(33), head: 'Paid tuition fee', amountPaise: 25_000, paid: true }
  mock.nextRead('/parent/children/' + child.a + '/dashboard', mockSuccess({
    ...mock.parent.dashboard(child.a), duePaise: 350_000,
  }), { untilCleared: true })
  await interceptFinance(page, (endpoint) => endpoint === '/parent/payments' ? ok([])
    : endpoint === invoicePath(child.a) ? ok([activeInvoice, archivedInvoice, paidInvoice]) : error(403, 'FORBIDDEN'))

  await page.setViewportSize({ width: 375, height: 850 })
  await signIn(page)
  await expect(selector(page)).toHaveValue(child.a)
  const card = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'Active outstanding', exact: true }),
  })
  const description = card.getByText('Unpaid active invoices for this child. Archived invoices are excluded.', { exact: true })
  for (const width of [375, 820, 1440]) {
    await test.step('Dashboard card at ' + width + 'px', async () => {
      await page.setViewportSize({ width, height: 850 })
      await expect(card.getByText('₹3,500.00', { exact: true })).toBeVisible()
      await description.scrollIntoViewIfNeeded()
      await expect(description).toBeInViewport()
      expect(await description.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
      expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth <= globalThis.document.documentElement.clientWidth)).toBe(true)
    })
  }

  await page.getByRole('link', { name: 'Fees and Payments' }).click()
  const outstanding = page.getByRole('article').filter({
    has: page.getByRole('heading', { name: 'Active outstanding', exact: true }),
  })
  await expect(outstanding.getByText('₹3,500.00', { exact: true })).toBeVisible()
  await expect(page.getByRole('row', { name: /Active tuition fee/ })).toContainText('₹3,500.00')
  const archived = page.getByRole('row', { name: /Archived tuition fee/ })
  await expect(archived).toContainText('₹500.00')
  await expect(archived.getByRole('cell', { name: 'Archived', exact: true })).toBeVisible()
  await expect(page.getByRole('row', { name: /Paid tuition fee/ }).getByRole('cell', { name: 'Paid', exact: true })).toBeVisible()
})

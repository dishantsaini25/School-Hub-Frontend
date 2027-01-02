import assert from 'node:assert/strict'
import test from 'node:test'
import { protectedRequests } from '../../../shared/api/interceptors.js'
import { classifyInvoiceCheck, collectFinancePages, feeInput, invoiceInput, isDueDate, matchesFeeClass,
  observedFeeChange, paiseInput, rupeesToPaise } from './finance.js'

const id = (digit) => digit.repeat(24)
const fee = { _id: id('1'), sessionId: id('2'), classId: id('3'), head: 'Tuition', amountPaise: 350_000 }
const invoice = { studentId: id('4'), feeId: fee._id, dueDate: '2024-02-29' }
const values = { sessionId: fee.sessionId, classId: fee.classId, head: ' Tuition ', amount: '3500.00' }

test('Admin issuance keys are only forwarded to issuance routes and a POST is never replayed after 401', async () => {
  const calls = []
  let refreshed = 0
  const signal = new AbortController().signal
  const session = {
    snapshot: () => ({ generation: 1, revision: refreshed, signal }),
    assertCurrent: () => {},
    bearer: () => 'synthetic-admin-bearer',
  }
  const client = protectedRequests({
    session, refresh: () => { refreshed++ },
    send: async (path, options) => {
      calls.push({ path, ...options })
      if (options.method === 'POST' || refreshed === 0) throw Object.assign(new Error(), { status: 401 })
      return { data: 'confirmed' }
    },
  })
  const issuanceKey = 'a'.repeat(64)
  await assert.rejects(client('GET', '/admin/invoices', { issuanceKey }), { code: 'INVALID' })
  await assert.rejects(client('GET', '/admin/invoices/issuance', { issuanceKey: 'A'.repeat(64) }), { code: 'INVALID' })
  assert.equal(calls.length, 0)
  await assert.rejects(client('POST', '/admin/invoices', { issuanceKey }), { status: 401 })
  assert.equal(refreshed, 0)
  assert.equal(calls.length, 1)
  assert.deepEqual(await client('GET', '/admin/invoices/issuance', { issuanceKey }), { data: 'confirmed' })
  assert.equal(refreshed, 1)
  assert.deepEqual(calls.map(({ method, issuanceKey: key }) => [method, key]),
    [['POST', issuanceKey], ['GET', issuanceKey], ['GET', issuanceKey]])
})

test('currency input converts decimal text exactly at both boundaries', () => {
  for (const [input, expected] of [['0.01', 1], ['1.10', 110], ['1.3', 130], ['3500.01', 350001],
    ['1000000.00', 100_000_000], [' 0.29 ', 29]]) {
    assert.equal(rupeesToPaise(input), expected)
    assert.equal(rupeesToPaise(paiseInput(expected)), expected)
  }
})

test('currency input rejects imprecise, out of range, signed, and non-decimal values', () => {
  for (const value of ['0', '-1', '+1', '1000000.01', '1.001', '1e3', '1,000', '1.', '', 1.2]) {
    assert.equal(rupeesToPaise(value), null)
  }
})

test('fee changes are trimmed, allowlisted, and empty edits are rejected', () => {
  assert.deepEqual(feeInput({ ...values, extra: true }, 'create').body, {
    sessionId: fee.sessionId, classId: fee.classId, head: 'Tuition', amountPaise: 350_000,
  })
  assert.ok(feeInput(values, 'edit', fee).errors.form)
  assert.deepEqual(feeInput({ ...values, amount: '3500.01' }, 'edit', fee).body, { amountPaise: 350_001 })
  assert.deepEqual(feeInput({ reason: ' Replace rate ' }, 'archive').body, { reason: 'Replace rate' })
  assert.ok(feeInput({ reason: ' ' }, 'archive').errors.reason)
  assert.ok(feeInput({ ...values, classId: '', head: 'x'.repeat(181) }, 'create').errors.head)
})

test('invoice input requires both IDs and actual calendar dates and omits pricing fields', () => {
  const { body, errors } = invoiceInput({ ...invoice, amountPaise: 1, head: 'fake', paid: true, applicationId: id('5') })
  assert.deepEqual(errors, {})
  assert.deepEqual(body, invoice)
  assert.deepEqual(Object.keys(invoiceInput({ studentId: '', feeId: '', dueDate: '2023-02-29' }).errors),
    ['studentId', 'feeId', 'dueDate'])
  for (const date of ['2024-04-31', '2024-00-01', '2024-2-29', '2024-02-29T00:00:00.000Z']) {
    assert.equal(isDueDate(date), false)
  }
})

test('enrollment eligibility requires active rows, the same student, fee session and section class', () => {
  const enrollment = { archived: false, studentId: invoice.studentId, sessionId: fee.sessionId, sectionId: id('5') }
  const section = { archived: false, _id: id('5'), sessionId: fee.sessionId, classId: fee.classId }
  assert.equal(matchesFeeClass(enrollment, section, invoice.studentId, fee), true)
  assert.equal(matchesFeeClass({ ...enrollment, archived: true }, section, invoice.studentId, fee), false)
  assert.equal(matchesFeeClass(enrollment, { ...section, archived: true }, invoice.studentId, fee), false)
  assert.equal(matchesFeeClass(enrollment, { ...section, classId: id('6') }, invoice.studentId, fee), false)
  assert.equal(matchesFeeClass({ ...enrollment, sessionId: id('6') }, section, invoice.studentId, fee), false)
  assert.equal(matchesFeeClass(null, section, invoice.studentId, fee), false)
})

test('invoice reconciliation distinguishes older, matching, missing and ambiguous records without confirming a POST', () => {
  const row = { _id: id('6'), studentId: invoice.studentId, dueDate: invoice.dueDate,
    head: fee.head, amountPaise: fee.amountPaise }
  const attempt = { body: invoice, fee, knownIds: new Set([row._id]) }
  const candidate = { ...row, _id: id('7') }
  assert.match(classifyInvoiceCheck([row], attempt), /No new matching invoice/)
  assert.match(classifyInvoiceCheck([candidate], attempt), /does not prove/)
  assert.match(classifyInvoiceCheck([candidate, { ...candidate, _id: id('8') }], attempt), /Multiple/)
  assert.match(classifyInvoiceCheck([{ ...candidate, applicationId: id('9') }, { ...candidate, amountPaise: 1 }], attempt), /No new/)
})

test('fee reconciliation uses the active key or exact record ID and requested fields', () => {
  const { _id, ...body } = fee
  const row = { _id, ...body, archived: false }
  assert.equal(observedFeeChange([row], { mode: 'create', body }), true)
  assert.equal(observedFeeChange([{ ...row, archived: true }], { mode: 'create', body }), false)
  assert.equal(observedFeeChange([row], { mode: 'edit', record: fee, body: { amountPaise: fee.amountPaise } }), true)
  assert.equal(observedFeeChange([{ ...row, _id: id('a') }], { mode: 'edit', record: fee, body }), false)
  assert.equal(observedFeeChange([{ ...row, archived: true, archiveReason: 'Renew' }],
    { mode: 'archive', record: fee, body: { reason: 'Renew' } }), true)
})

test('evidence and lookups read every page and reject incomplete or drifting pagination', async () => {
  const rows = Array.from({ length: 102 }, (_, index) => ({ _id: index }))
  const reply = (page, limit, total = rows.length) => ({
    rows: rows.slice((page - 1) * limit, page * limit),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  })
  assert.deepEqual(await collectFinancePages(reply), rows)
  await assert.rejects(collectFinancePages((page, limit) => reply(page, limit, page === 1 ? rows.length : 103)),
    { code: 'INVALID_RESPONSE' })
  await assert.rejects(collectFinancePages((page, limit) => page === 1 ? reply(page, limit) :
    { ...reply(page, limit), rows: [rows[1], rows[101]] }), { code: 'INVALID_RESPONSE' })
})

test('pre-integration finance verification uses Vite to load the actual forms', async (context) => {
  const { createServer } = await import('vite')
  const { createElement } = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')
  const vite = await createServer({ envDir: false, server: { middlewareMode: true, ws: false, watch: null } })
  context.after(() => vite.close())
  const url = '/src/features/admin/workflows/'
  const forms = await vite.ssrLoadModule(url + 'FinanceForms.jsx')

  await context.test('exports the subscribed module contract and removes unsubscribed callbacks', async () => {
    const operations = await vite.ssrLoadModule(url + 'financeOperations.js')
    assert.equal(typeof forms.FinanceDialog, 'function')
    assert.equal(typeof forms.FinanceActions, 'function')
    assert.equal(Object.hasOwn(operations, 'listeners'), false)
    const key = 'test:finance-subscription'
    const calls = []
    const stopFirst = operations.listen(() => calls.push('first'))
    const stopSecond = operations.listen(() => calls.push('second'))
    try {
      operations.publish(key, { status: 'pending' })
      stopFirst()
      stopFirst()
      operations.publish(key, { status: 'uncertain' })
      stopSecond()
      operations.publish(key, null)
      assert.deepEqual(calls, ['first', 'second', 'second'])
    } finally {
      stopFirst()
      stopSecond()
      operations.publish(key, null)
    }
  })

  await context.test('archive confirmation shows resolved labels, ID fallbacks, amount and required reason', () => {
    const record = { ...fee, amountPaise: 350_001 }
    const resolved = renderToStaticMarkup(createElement(forms.ArchiveFeeSummary, {
      record, labels: { session: 'Academic year 2026–27', klass: 'Class 8' },
    }))
    for (const label of ['Tuition', 'Academic year 2026–27', 'Class 8', '₹3,500.01',
      'Previously issued invoices retain their existing financial values.']) {
      assert.ok(resolved.includes(label), 'Expected archive detail: ' + label)
    }
    assert.ok(!resolved.includes(record.sessionId))
    assert.ok(!resolved.includes(record.classId))

    const dialog = renderToStaticMarkup(createElement(forms.FinanceDialog, {
      owner: id('a'), mode: 'archive', record,
    }))
    assert.ok(dialog.includes(record.sessionId) && dialog.includes(record.classId))
    assert.match(dialog, /Archive reason/)
    assert.match(dialog, /<input[^>]*\brequired=""/)
    assert.ok(feeInput({ reason: ' ' }, 'archive', record).errors.reason)
  })
  await context.test('validates stored recovery evidence by version and operation', async () => {
    const { parseRecovery } = await vite.ssrLoadModule(url + 'financeOperations.js')
    const base = { version: 1, startedAt: 1700000000000, knownIds: [id('5')] }
    const invoiceReview = { ...base, mode: 'invoice', body: invoice,
      fee: { head: fee.head, amountPaise: fee.amountPaise } }
    assert.deepEqual([...parseRecovery(invoiceReview, 'invoice').knownIds], base.knownIds)
    assert.equal(parseRecovery(invoiceReview, 'fee'), null)
    assert.equal(parseRecovery({ ...invoiceReview, version: 2 }, 'invoice'), null)
    assert.equal(parseRecovery({ ...invoiceReview, knownIds: [id('5'), id('5')] }, 'invoice'), null)
    assert.equal(parseRecovery({ ...invoiceReview, body: { ...invoice, paid: true } }, 'invoice'), null)
    assert.equal(parseRecovery({ ...base, mode: 'edit', record: fee, body: { amountPaise: 5 } }, 'fee').status, 'uncertain')
    assert.equal(parseRecovery({ ...base, mode: 'archive', record: fee, knownIds: [] }, 'fee').status, 'uncertain')
  })

})

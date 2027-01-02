import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getChildInvoices, getParentPayments, getPaymentReceipt } from '../api.js'
import { formatInr, invoicePage, invoiceTotals, pageFinanceRows, parseChildInvoicePage, parseChildInvoices,
  parseParentPaymentPage, parseParentPayments, parsePaymentReceipt, sortPaymentRows } from '../financeData.js'

const id = (number) => String(number).padStart(24, '0')
const child = id(1)
const parent = id(2)
const invoice = { _id: id(3), studentId: child, head: 'Tuition', amountPaise: 123456, dueDate: '2028-02-29', paid: false, archived: false }
const payment = { _id: id(4), invoiceId: invoice._id, payerId: parent, status: 'creating', archived: false }
const paidAt = '2026-12-24T08:30:00.000Z'
const receipt = { receiptNo: 'TEST-' + payment._id, amountPaise: invoice.amountPaise, currency: 'INR', paidAt }
const wrap = (data) => ({ success: true, message: 'OK', data })
const invalid = { code: 'INVALID_RESPONSE' }

test('child invoice totals cover the complete collection and exclude archived unpaid from active outstanding', () => {
  const source = [invoice, { ...invoice, _id: id(5), amountPaise: 900, paid: true, archived: true },
    { ...invoice, _id: id(6), amountPaise: 100, archived: true }]
  const { invoices, totals } = parseChildInvoices(wrap(source), child)
  assert.deepEqual(totals, { totalPaise: 124456, paidPaise: 900, activeOutstandingPaise: 123456 })
  assert.equal(invoicePage(invoices, { status: 'paid', visibility: 'archived', sort: 'due-asc', page: 1 }).rows.length, 1)
  assert.deepEqual(invoiceTotals(invoices), totals)
  assert.deepEqual(parseChildInvoices(wrap([]), child), {
    invoices: [], totals: { totalPaise: 0, paidPaise: 0, activeOutstandingPaise: 0 },
  })
})

test('financial totals reject partial lists, duplicate and unrelated invoices, ambiguous fields and overflow', () => {
  assert.throws(() => parseChildInvoices({ ...wrap([invoice]), pagination: { total: 99 } }, child), invalid)
  assert.throws(() => parseChildInvoices(wrap([invoice, invoice]), child), invalid)
  for (const patch of [{ studentId: id(9) }, { amountPaise: null }, { amountPaise: 1.5 },
    { amountPaise: -1 }, { amountPaise: 0 }, { paid: 'false' }, { paid: undefined },
    { archived: null }, { archived: undefined }, { currency: 'USD' }, { dueDate: '2027-02-29' }, { _id: 'not-an-id' }]) {
    assert.throws(() => parseChildInvoices(wrap([{ ...invoice, ...patch }]), child), invalid)
  }
  assert.throws(() => parseChildInvoices(wrap([
    { ...invoice, amountPaise: Number.MAX_SAFE_INTEGER }, { ...invoice, _id: id(6), amountPaise: 1 },
  ]), child), invalid)
})

test('filters and sorts finance rows before local pagination without changing the source', () => {
  const raw = Array.from({ length: 13 }, (_, index) => ({
    ...invoice, _id: id(index + 10), amountPaise: index + 1, paid: index === 0,
  }))
  const { invoices } = parseChildInvoices(wrap(raw), child)
  const filters = { status: 'unpaid', visibility: 'active', sort: 'amount-desc', page: 2 }
  const { rows, pagination } = invoicePage(invoices, filters)
  assert.deepEqual(rows.map((row) => row.amountPaise), [3, 2])
  assert.deepEqual(pagination, { page: 2, limit: 10, total: 12, totalPages: 2 })
  assert.equal(invoices[0].amountPaise, 1)
})

test('bounded invoices preserve whole-child totals and reject mismatched page or ownership', () => {
  const request = { page: 1, limit: 1 }
  const pagination = { ...request, total: 2, totalPages: 2 }
  const totals = { totalPaise: 124456, paidPaise: 900, activeOutstandingPaise: 123456 }
  const response = { ...wrap([invoice]), pagination, totals }
  assert.deepEqual(parseChildInvoicePage(response, child, request).totals, totals)
  assert.deepEqual(parseChildInvoicePage(response, child, request).pagination, pagination)
  assert.throws(() => parseChildInvoicePage(response, child, { ...request, page: 2 }), invalid)
  assert.throws(() => parseChildInvoicePage(response, child, { ...request, id: id(9) }), invalid)
  assert.throws(() => parseChildInvoicePage(response, id(9), request), invalid)
  assert.throws(() => parseChildInvoicePage({ ...response, totals: { ...totals, paidPaise: 1001 } }, child, request), invalid)
  assert.throws(() => parseChildInvoicePage({ ...response, data: [] }, child, request), invalid)
})

test('bounded payment pages reject foreign payers and records that do not match the requested state', () => {
  const request = { page: 1, limit: 1, state: 'paid' }
  const response = {
    ...wrap([{ ...payment, status: 'paid', paidAt }]),
    pagination: { page: 1, limit: 1, total: 1, totalPages: 1 },
  }
  assert.equal(parseParentPaymentPage(response, parent, request).rows[0].paidAt, paidAt)
  assert.throws(() => parseParentPaymentPage(response, id(9), request), invalid)
  assert.throws(() => parseParentPaymentPage(response, parent, { ...request, state: 'created' }), invalid)
})

test('payment history accepts nullable optional fields and preserves payer-owned statuses without inventing amounts', () => {
  const rows = parseParentPayments(wrap([
    payment, { ...payment, _id: id(5), status: 'created', paidAt: null },
    { ...payment, _id: id(6), status: 'paid', archived: true, paidAt, orderId: 'order_synthetic' },
  ]), parent)
  assert.deepEqual(rows.map(({ status, archived }) => [status, archived]), [
    ['creating', false], ['created', false], ['paid', true],
  ])
  assert.equal(rows[0].paidAt, null)
  assert.equal(rows[2].paidAt, paidAt)
  assert.ok(rows.every((row) => !Object.hasOwn(row, 'amountPaise') && !Object.hasOwn(row, 'studentId')))
  assert.deepEqual(parseParentPayments(wrap([]), parent), [])
})

test('payment pages sort newest first without losing pending or archived records', () => {
  const source = Array.from({ length: 13 }, (_, index) => ({
    ...payment, _id: id(100 + index), createdAt: paidAt,
  }))
  source[0] = { ...source[0], status: 'paid', paidAt, archived: true }
  source[1] = { ...source[1], createdAt: null }
  source[2] = { ...source[2], createdAt: '2026-12-25T08:30:00.000Z' }
  const rows = parseParentPayments(wrap(source), parent)
  Object.defineProperty(rows, 'toSorted', { value: undefined })
  Object.freeze(rows)
  const originalOrder = rows.map(({ id: key }) => key)
  const sorted = sortPaymentRows(rows)
  assert.notEqual(sorted, rows)
  const first = pageFinanceRows(sorted, 1)
  const last = pageFinanceRows(sorted, 3)
  assert.deepEqual(first.rows.map(({ id: key }) => key), [id(102), id(112), id(111), id(110), id(109),
    id(108), id(107), id(106), id(105), id(104)])
  assert.deepEqual(last.rows.map(({ id: key }) => key), [id(103), id(100), id(101)])
  assert.deepEqual(last.pagination, { page: 2, limit: 10, total: 13, totalPages: 2 })
  assert.ok(last.rows[1].archived)
  assert.equal(first.rows[0].status, 'creating')
  assert.deepEqual(rows.map(({ id: key }) => key), originalOrder)
  assert.deepEqual(pageFinanceRows([], 3), { rows: [], pagination: { page: 1, limit: 10, total: 0, totalPages: 0 } })
})

test('payment history rejects another payer and malformed finance data', () => {
  for (const patch of [{ payerId: id(9) }, { payerId: undefined }, { status: 'pending' }, { archived: undefined },
    { invoiceId: 'invalid' }, { orderId: 123 }, { paidAt: '2026-12-24' }]) {
    assert.throws(() => parseParentPayments(wrap([{ ...payment, ...patch }]), parent), invalid)
  }
  assert.throws(() => parseParentPayments(wrap(null), parent), invalid)
})

test('receipts require the exact test reference, INR, valid timestamp and amount', () => {
  assert.deepEqual(parsePaymentReceipt({ ...receipt, ignored: 'extra' }, payment._id), receipt)
  for (const patch of [{ receiptNo: 'TEST-' + id(99) }, { receiptNo: undefined }, { currency: 'USD' },
    { paidAt: '2026-02-30T08:30:00.000Z' }, { amountPaise: undefined }, { amountPaise: NaN }]) {
    assert.throws(() => parsePaymentReceipt({ ...receipt, ...patch }, payment._id), invalid)
  }
})

test('INR formatting preserves paise including at the safe integer boundary', () => {
  assert.equal(formatInr(0), '₹0.00')
  assert.equal(formatInr(100001), '₹1,000.01')
  assert.equal(formatInr(Number.MAX_SAFE_INTEGER), '₹9,00,71,99,25,47,409.91')
  assert.throws(() => formatInr(undefined), invalid)
})

test('finance API validates IDs before making any request', async () => {
  for (const get of [getChildInvoices, getParentPayments, getPaymentReceipt]) {
    await assert.rejects(() => get('A'.repeat(24)), { code: 'INVALID' })
  }
})

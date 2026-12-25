import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getChildInvoices, getParentPayments, getPaymentReceipt } from '../api.js'
import { formatInr, invoicePage, invoiceTotals, parseChildInvoices, parseParentPayments, parsePaymentReceipt } from '../financeData.js'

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

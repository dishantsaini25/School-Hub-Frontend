import { useCallback, useState } from 'react'
import { useSelector } from 'react-redux'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { DashboardCard } from '../../../shared/components/ui/DashboardCard.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Modal } from '../../../shared/components/ui/Modal.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { getChildInvoicePage } from '../api.js'
import { LinkedChildContext } from '../components/ChildContext.jsx'
import InvoiceCheckout from '../components/InvoiceCheckout.jsx'
import { unavailableCheckout } from '../checkoutData.js'
import LinkedChildren from '../components/LinkedChildren.jsx'
import PaymentHistory, { PaymentTable } from '../components/PaymentHistory.jsx'
import { formatInr, invoicePage } from '../financeData.js'
import { useLinkedChildRead } from '../hooks/useLinkedChildRead.js'
import { razorpayCheckout, razorpayTestEnabled } from '../razorpayCheckout.js'

const defaultFilters = { status: 'all', visibility: 'all', sort: 'due-asc', page: 1 }
const statuses = [
  { value: 'all', label: 'All payment statuses' }, { value: 'paid', label: 'Paid' },
  { value: 'unpaid', label: 'Unpaid' },
]
const visibilities = [
  { value: 'all', label: 'Active and archived' }, { value: 'active', label: 'Active' },
  { value: 'archived', label: 'Archived' },
]
const sorts = [
  { value: 'due-asc', label: 'Earliest due date' }, { value: 'newest', label: 'Newest invoice' },
  { value: 'oldest', label: 'Oldest invoice' },
]
const columns = [
  { key: 'head', header: 'Fee description', rowHeader: true },
  { key: 'amountPaise', header: 'Amount', render: ({ amountPaise }) => formatInr(amountPaise) },
  { key: 'dueDate', header: 'Due date' },
  { key: 'paid', header: 'Payment status', render: ({ paid }) => paid ? 'Paid' : 'Unpaid' },
  { key: 'archived', header: 'Record', render: ({ archived }) => archived ? 'Archived' : 'Active' },
]

function InvoiceDetails({ invoice, close, context, adapter, onPaid }) {
  return (
    <Modal open title="Invoice details" onClose={close}>
      <dl className="grid grid-cols-2 gap-3 break-words">
        {columns.map(({ key, header, render }) => (
          <div key={key}>
            <dt className="text-sm text-accessible-muted">{key === 'paid' ? 'Recorded invoice status' : header}</dt>
            <dd className="font-semibold">{render ? render(invoice) : invoice[key]}</dd>
          </div>
        ))}
      </dl>
      {!invoice.archived && !invoice.applicationId
        ? <InvoiceCheckout key={invoice.id + ':' + invoice.amountPaise}
          invoice={invoice} context={context} adapter={adapter} onPaid={onPaid} />
        : invoice.paid && <p role="status">Payment confirmation is unavailable for this invoice.</p>}
    </Modal>
  )
}

function InvoiceCollection({ data, context, adapter, onPaid, reloadInvoices, filters, setFilters }) {
  const [openInvoice, setOpenInvoice] = useState(null)
  const [refreshOnClose, setRefreshOnClose] = useState(false)
  const { invoices, totals } = data
  const selected = invoices.find((invoice) => invoice.id === openInvoice)
  const { rows, pagination } = data.pagination
    ? { rows: invoices, pagination: data.pagination }
    : invoicePage(invoices, filters)

  function filter(field, value) {
    setFilters((previous) => ({ ...previous, [field]: value, page: 1 }))
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <DashboardCard title="Total invoiced" value={formatInr(totals.totalPaise)}
          description="All invoices for this child, including archived records." />
        <DashboardCard title="Paid invoice total" value={formatInr(totals.paidPaise)}
          description="Paid invoices for this child, including archived records." />
        <DashboardCard title="Active outstanding" value={formatInr(totals.activeOutstandingPaise)}
          description="Unpaid active invoices for this child. Archived invoices are excluded." />
      </div>
      {(invoices.length || totals.totalPaise > 0) ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="Payment status" value={filters.status} options={statuses}
              onChange={(event) => filter('status', event.target.value)} />
            <Select label="Record visibility" value={filters.visibility} options={visibilities}
              onChange={(event) => filter('visibility', event.target.value)} />
            <Select label="Sort invoices" value={filters.sort} options={sorts}
              onChange={(event) => filter('sort', event.target.value)} />
          </div>
          <DataTable caption="Child invoices" columns={columns} rows={rows} emptyTitle="No matching invoices"
            emptyDescription="Try changing the invoice filters."
            renderActions={(invoice) => (
              <Button variant="outline" size="sm" aria-label={`View invoice for ${invoice.head}`}
                onClick={() => setOpenInvoice(invoice.id)}>View invoice</Button>
            )} />
          {pagination.totalPages > 1 && (
            <Pagination label="Invoice pages" pagination={pagination}
              onPageChange={(page) => setFilters((previous) => ({ ...previous, page }))} />
          )}
        </>
      ) : <EmptyState title="No invoices" description="Invoices for this child will appear here." />}
      {selected && <InvoiceDetails invoice={selected} context={context} adapter={adapter}
        onPaid={() => { setRefreshOnClose(true); onPaid() }} close={() => {
          setOpenInvoice(null)
          if (refreshOnClose) { setRefreshOnClose(false); reloadInvoices() }
        }} />}
    </div>
  )
}

function ChildInvoices({ linked, adapter, onPaid }) {
  const [filterState, setFilterState] = useState(null)
  const revision = useSelector((state) => state.child.selectionRevision)
  const filters = filterState?.revision === revision ? filterState.values : defaultFilters
  const { page, sort, status, visibility } = filters
  const load = useCallback((id, signal) => getChildInvoicePage(id, signal, {
    page, limit: 10, sort: sort === 'due-asc' ? 'dueAsc' : sort, status: visibility,
    ...(status !== 'all' && { paid: status === 'paid' }),
  }), [page, sort, status, visibility])
  const read = useLinkedChildRead(linked, load)

  function updateFilters(update) {
    setFilterState((previous) => ({ revision, values: update(previous?.revision === revision ? previous.values : defaultFilters) }))
  }
  if (read.status === 'loading' || read.status === 'idle') return <LoadingState label="Loading child invoices…" />
  if (read.status === 'error') {
    if (read.error.status === 403 || read.error.code === 'FORBIDDEN') {
      return <ErrorState title="Child access denied" message="Refresh linked children to check your current access."
        onRetry={linked.retry} retryLabel="Refresh linked children" />
    }
    return <ErrorState title="Unable to load child invoices" message={read.error.message} onRetry={read.retry} />
  }

  return (
    <div className="min-w-0 space-y-4">
      <LinkedChildContext linked={linked} title={'Invoices for ' + read.child.name} />
      <InvoiceCollection key={read.selectionRevision} data={read.data} adapter={adapter} onPaid={onPaid} reloadInvoices={read.retry}
        filters={filters} setFilters={updateFilters}
        context={{ session: linked.session, childId: read.child.id, revision: read.selectionRevision }} />
    </div>
  )
}

export default function FeesPage({ checkoutAdapter = razorpayTestEnabled ? razorpayCheckout : unavailableCheckout } = {}) {
  const [historyRevision, setHistoryRevision] = useState(0)
  return (
    <div className="min-w-0 space-y-8">
      <LinkedChildren title="Fees and Payments">
        {(linked) => <ChildInvoices linked={linked} adapter={checkoutAdapter}
          onPaid={() => setHistoryRevision((value) => value + 1)} />}
      </LinkedChildren>
      <section aria-labelledby="payment-history" className="min-w-0 space-y-3 rounded-card border border-silver-linen p-4">
        <h2 id="payment-history" className="text-xl font-semibold">Your payment history</h2>
        <p className="text-accessible-muted">These payment records belong to your account.</p>
        <PaymentHistory key={historyRevision}>{(page) => <PaymentTable {...page} />}</PaymentHistory>
      </section>
    </div>
  )
}

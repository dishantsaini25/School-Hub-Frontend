import { Copy, Eye } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { Button, DataTable, Input, Modal, Pagination, RowActions, Select } from '../../../shared/components/ui/index.js'
import { useAdminList } from '../cms/api.js'
import { listEnquiries, maxEnquiryPage } from './api.js'

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const Visibility = ({ archived }) => <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${archived
  ? 'bg-ivory-mist text-accessible-muted' : 'bg-scholar-teal/10 text-scholar-teal'}`}>{archived ? 'Archived' : 'Active'}</span>
const columns = [
  { key: 'name', header: 'Sender', rowHeader: true,
    render: ({ name }) => <span className="wrap-anywhere">{name}</span> },
  { key: 'email', header: 'Email', render: ({ email }) => <span className="wrap-anywhere">{email}</span> },
  { key: 'message', header: 'Message',
    render: ({ message }) => <p className="line-clamp-2 min-w-40 whitespace-pre-wrap wrap-anywhere">{message}</p> },
  { key: 'createdAt', header: 'Submitted',
    render: ({ createdAt }) => <time dateTime={createdAt}>{dateTime.format(new Date(createdAt))}</time> },
  { key: 'archived', header: 'Archive status', render: ({ archived, archiveReason }) => <>
    <Visibility archived={archived} />
    {archived && archiveReason && <p className="wrap-anywhere">{archiveReason}</p>}
  </> },
]

function EnquiryDetails({ entry, close }) {
  const [copy, setCopy] = useState('idle')
  async function copyReference() {
    setCopy('pending')
    try {
      await globalThis.navigator.clipboard.writeText(entry._id)
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
  }

  return <Modal open title="Enquiry details" onClose={close}>
    <div className="rounded-card border border-silver-linen bg-ivory-mist p-3">
      <p className="text-sm font-semibold">Visitor reference</p>
      <code className="block select-all wrap-anywhere text-sm">{entry._id}</code>
      <Button variant="outline" size="sm" className="mt-2" leadingIcon={<Copy className="size-4" />}
        loading={copy === 'pending'} onClick={copyReference}>Copy reference</Button>
      {copy === 'copied' && <p role="status" className="mt-1 text-sm">Reference copied.</p>}
      {copy === 'failed' && <p role="alert" className="mt-1 text-sm text-error">Copy failed. Select and copy the reference manually.</p>}
    </div>
    <dl className="grid gap-3 wrap-anywhere sm:grid-cols-2">
      <div><dt className="font-semibold">Sender</dt><dd>{entry.name}</dd></div>
      <div><dt className="font-semibold">Email</dt><dd>{entry.email}</dd></div>
      <div><dt className="font-semibold">Submitted</dt>
        <dd><time dateTime={entry.createdAt}>{dateTime.format(new Date(entry.createdAt))}</time></dd></div>
      <div><dt className="font-semibold">Archive status</dt><dd><Visibility archived={entry.archived} /></dd></div>
      {entry.archiveReason && <div><dt className="font-semibold">Archive reason</dt><dd>{entry.archiveReason}</dd></div>}
    </dl>
    <div><h3 className="font-semibold">Message</h3><p className="whitespace-pre-wrap wrap-anywhere">{entry.message}</p></div>
  </Modal>
}

export default function EnquiriesPage() {
  const owner = useSelector((state) => state.auth.user?.id)
  return <Inbox key={owner} />
}

const emptyFilters = { reference: '', email: '', status: 'all' }

function Inbox() {
  const [query, setQuery] = useState({ page: 1, limit: 25 })
  const [draft, setDraft] = useState(emptyFilters)
  const [errors, setErrors] = useState({})
  const [entry, setEntry] = useState(null)
  const opener = useRef(null)
  useEffect(() => {
    if (!entry) opener.current?.focus()
  }, [entry])
  const [version, setVersion] = useState(0)
  const result = useAdminList(listEnquiries, 'enquiries', query, version)
  const goToPage = (page) => setQuery((current) => ({ ...current, page }))
  const { pagination } = result
  const lastPage = Math.min(pagination?.totalPages ?? 0, maxEnquiryPage)
  const outside = pagination && result.rows.length === 0 && query.page > Math.max(1, lastPage)

  function apply(values) {
    const reference = values.reference.trim().toLowerCase()
    const email = values.email.trim().toLowerCase()
    const invalid = {}
    if (reference && !/^[a-f0-9]{24}$/.test(reference)) invalid.reference = 'Enter a 24-character hexadecimal reference.'
    if (email && (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) invalid.email = 'Enter a valid sender email.'
    setErrors(invalid)
    if (Object.keys(invalid).length) return

    const status = values.status === 'all' ? undefined : values.status
    setDraft({ ...values, reference, email })
    setQuery((current) => (
      current.reference === (reference || undefined) && current.email === (email || undefined) && current.status === status
        ? current
        : { page: 1, limit: current.limit, reference: reference || undefined, email: email || undefined, status }
    ))
  }

  return <section className="min-w-0 space-y-4">
    <header className="space-y-1">
      <h1 className="text-2xl font-semibold sm:text-3xl">Enquiries</h1>
      <p className="text-sm text-accessible-muted">Review messages submitted through the school website.</p>
    </header>
    <form aria-label="Enquiry filters" noValidate onSubmit={(event) => { event.preventDefault(); apply(draft) }}
      className="space-y-3 rounded-card border border-silver-linen bg-porcelain p-3">
      <div className="grid gap-3 sm:grid-cols-3">
        <Input label="Visitor reference" type="search" value={draft.reference} error={errors.reference}
          onChange={(event) => setDraft({ ...draft, reference: event.target.value })} />
        <Input label="Sender email" type="email" value={draft.email} error={errors.email}
          onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
        <Select label="Visibility" value={draft.status}
          options={[{ value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }]}
          onChange={(event) => setDraft({ ...draft, status: event.target.value })} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit">Apply filters</Button>
        <Button variant="outline" onClick={() => apply(emptyFilters)}>Reset filters</Button>
      </div>
    </form>
    {result.status === 'error' ? <ErrorState title="Enquiries unavailable" message={result.error.message}
      onRetry={() => setVersion((current) => current + 1)} /> : <>
      <DataTable caption="Enquiries" rows={result.rows} columns={columns} getRowId={(row) => row._id}
        loading={result.status === 'loading'} emptyTitle={outside ? 'Page unavailable' : 'No enquiries'}
        renderActions={(row) => <RowActions subject={row.name} primary={[{
          label: 'View enquiry', icon: Eye, onAction: (trigger) => { opener.current = trigger; setEntry(row) },
        }]} />}
        emptyDescription={outside ? 'This page no longer has any enquiries.' : 'There are no enquiries to display.'} />
      {outside ? <Button onClick={() => goToPage(1)}>Return to first page</Button> : pagination &&
        <Pagination pagination={pagination} pageSizes={[10, 25, 50, 100]} onPageChange={goToPage}
          onPageSizeChange={(limit) => setQuery((current) => ({ ...current, page: 1, limit }))} showPageJump />}
    </>}
    {entry && <EnquiryDetails entry={entry} close={() => setEntry(null)} />}
  </section>
}

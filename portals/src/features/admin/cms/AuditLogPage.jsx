import { Eye } from 'lucide-react'
import { useState } from 'react'
import { useSelector } from 'react-redux'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { Modal } from '../../../shared/components/ui/Modal.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { RowActions } from '../../../shared/components/ui/RowActions.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { isManagementId, listAuditLogs, useAdminList } from './api.js'

const utcDateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'long', timeZone: 'UTC',
})
const defaults = { actorId: '', action: '', dateFrom: '', dateTo: '', sort: 'newest' }
const fields = [
  ['actorId', 'Actor ID', 'text'], ['action', 'Exact action', 'text'],
  ['dateFrom', 'From UTC date', 'date'], ['dateTo', 'To UTC date', 'date'],
]
const sameFilters = (left, right) =>
  Object.keys(defaults).every((key) => (left[key] ?? defaults[key]) === (right[key] ?? defaults[key]))

export default function AuditLogPage() {
  const owner = useSelector((state) => state.auth.user?.id)
  return <AuditContent key={owner} />
}

function AuditContent() {
  const [query, setQuery] = useState({ page: 1 })
  const [version, setVersion] = useState(0)
  const [inputs, setInputs] = useState(defaults)
  const [errors, setErrors] = useState({})
  const [selection, setSelection] = useState(null)
  const result = useAdminList(listAuditLogs, '/admin/audit-logs', query, version)
  const detail = selection?.query === query && selection.version === version
    ? result.rows.find((row) => row._id === selection.id) : null

  function apply(event) {
    event.preventDefault()
    const { dateFrom, dateTo, sort } = inputs
    const actorId = inputs.actorId.trim()
    const action = inputs.action.trim()
    const nextErrors = {}
    if (actorId && !isManagementId(actorId)) nextErrors.actorId = 'Enter a 24-character hexadecimal actor ID.'
    if (dateFrom && dateTo && dateFrom > dateTo) nextErrors.dateTo = 'Choose a date on or after the start date.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return
    const filters = { actorId: actorId || undefined, action: action || undefined,
      dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, sort: sort === 'newest' ? undefined : sort }
    setInputs({ ...inputs, actorId, action })
    setQuery((current) => sameFilters(current, filters) ? current : { page: 1, ...filters })
  }

  function reset() {
    setInputs(defaults)
    setErrors({})
    setQuery((current) => sameFilters(current, defaults) ? current : { page: 1 })
  }

  const applied = fields.flatMap(([key, label]) => query[key] ? [`${label} ${query[key]}`] : [])
  if (query.sort === 'oldest') applied.push('Oldest first')

  return <section className="min-w-0 space-y-4">
    <header className="space-y-1">
      <h1 className="text-2xl font-semibold sm:text-3xl">Audit logs</h1>
      <p className="text-sm text-accessible-muted">Review recorded activity by actor, action, or UTC date.</p>
    </header>
    <form aria-label="Audit filters" onSubmit={apply}
      className="space-y-3 rounded-card border border-silver-linen bg-porcelain p-3">
      <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {fields.map(([field, label, type]) => (
          <Input key={field} label={label} type={type} maxLength={180} value={inputs[field]} error={errors[field]}
            onChange={(event) => {
              const value = event.target.value
              setInputs((current) => ({ ...current, [field]: value }))
              setErrors({})
            }} />
        ))}
        <Select label="Sort" value={inputs.sort}
          options={[{ value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }]}
          onChange={(event) => setInputs((current) => ({ ...current, sort: event.target.value }))} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="submit">Apply filters</Button>
        <Button variant="outline" onClick={reset}>Reset filters</Button>
      </div>
      <p className="wrap-anywhere text-sm text-accessible-muted" role="status">
        {applied.length ? 'Applied filters: ' + applied.join(' · ') : 'No filters applied. Newest records first.'}
      </p>
    </form>
    {result.status === 'error' ? <ErrorState title="Audit logs unavailable" message={result.error.message}
      onRetry={() => setVersion((current) => current + 1)} /> : <>
      <DataTable caption="Audit logs" rows={result.rows} getRowId={(row) => row._id} loading={result.status === 'loading'}
        emptyTitle="No audit records" emptyDescription="No recorded activity matches the applied filters."
        renderActions={(row) => <RowActions subject={`${row.actorLabel}, ${utcDateTime.format(new Date(row.createdAt))}`} primary={[{
          label: 'View details', icon: Eye, onAction: () => setSelection({ id: row._id, query, version }),
        }]} />}
        columns={[
          { key: 'actorLabel', header: 'Actor', rowHeader: true, render: (row) => <span className="wrap-anywhere">{row.actorLabel}</span> },
          { key: 'action', header: 'Action', render: (row) => <span className="block min-w-40 wrap-anywhere">{row.action}</span> },
          { key: 'target', header: 'Target', render: (row) => <span className="block max-w-64 wrap-anywhere">{row.target || '—'}</span> },
          { key: 'createdAt', header: 'Time (UTC)', render: (row) =>
            <time dateTime={row.createdAt}>{utcDateTime.format(new Date(row.createdAt))}</time> },
        ]} />
      {result.pagination && <Pagination pagination={result.pagination} showPageJump
        onPageChange={(page) => setQuery((current) => current.page === page ? current : { ...current, page })} />}
    </>}
    <Modal open={Boolean(detail)} title="Audit record details" onClose={() => setSelection(null)}>
      {detail && <dl className="grid gap-3 wrap-anywhere sm:grid-cols-2 [&_dt]:font-semibold">
        <div><dt>Record ID</dt><dd>{detail._id}</dd></div>
        <div><dt>Actor</dt><dd>{detail.actorLabel}</dd></div>
        {detail.actorId !== null && <div><dt>Actor ID</dt><dd>{detail.actorId}</dd></div>}
        <div><dt>Action</dt><dd>{detail.action}</dd></div>
        {detail.target !== null && <div><dt>Target</dt><dd>{detail.target}</dd></div>}
        <div><dt>Time (UTC)</dt><dd><time dateTime={detail.createdAt}>{utcDateTime.format(new Date(detail.createdAt))}</time></dd></div>
        <div><dt>Original timestamp</dt><dd>{detail.createdAt}</dd></div>
      </dl>}
    </Modal>
  </section>
}

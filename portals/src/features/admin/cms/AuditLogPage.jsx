import { useState } from 'react'
import { useSelector } from 'react-redux'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { Modal } from '../../../shared/components/ui/Modal.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { listAuditLogs, useAdminList, useAdminQuery } from './api.js'

const utcDateTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'long', timeZone: 'UTC',
})

export default function AuditLogPage() {
  const owner = useSelector((state) => state.auth.user?.id)
  return <AuditContent key={owner} />
}

function AuditContent() {
  const { query, filter, goToPage } = useAdminQuery()
  const [version, setVersion] = useState(0)
  const [inputs, setInputs] = useState({})
  const [selection, setSelection] = useState(null)
  const result = useAdminList(listAuditLogs, '/admin/audit-logs', query, version)
  const detail = selection?.query === query && selection.version === version
    ? result.rows.find((row) => row._id === selection.id) : null
  return <section className="min-w-0 space-y-4">
    <h1 className="text-3xl font-semibold">Audit logs</h1>
    <div className="grid gap-3 sm:grid-cols-3">
      {[['actorId', 'Actor ID', 'text'], ['action', 'Exact action', 'text'],
        ['dateFrom', 'From UTC date', 'date'], ['dateTo', 'To UTC date', 'date']].map(([field, label, type]) => (
        <Input key={field} label={label} type={type} maxLength={180} value={inputs[field] ?? ''}
          onChange={(event) => {
            const value = event.target.value
            setInputs((current) => ({ ...current, [field]: value }))
            if (type === 'date') filter(field, value)
          }}
          onBlur={(event) => { if (type === 'text') filter(field, event.target.value.trim()) }} />
      ))}
      <Select label="Sort" value={query.sort ?? 'newest'}
        options={[{ value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }]}
        onChange={(event) => filter('sort', event.target.value)} />
    </div>
    {result.status === 'error' ? <ErrorState title="Audit logs unavailable" message={result.error.message}
      onRetry={() => setVersion((current) => current + 1)} /> : <>
      <DataTable caption="Audit logs" rows={result.rows} getRowId={(row) => row._id} loading={result.status === 'loading'}
        renderActions={(row) => <Button variant="outline"
          onClick={() => setSelection({ id: row._id, query, version })}>View details</Button>}
        columns={[{ key: 'actorLabel', header: 'Actor' }, { key: 'action', header: 'Action' },
          { key: 'target', header: 'Target' }, { key: 'createdAt', header: 'Time (UTC)' }]} />
      {result.pagination && <Pagination pagination={result.pagination} onPageChange={goToPage} />}
    </>}
    <Modal open={Boolean(detail)} title="Audit record details" onClose={() => setSelection(null)}>
      {detail && <dl className="space-y-3 wrap-anywhere">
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

import { useState } from 'react'
import { useSelector } from 'react-redux'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { listAdminPage, useAdminList, useAdminQuery } from './api.js'

export default function AuditLogPage() {
  const owner = useSelector((state) => state.auth.user?.id)
  return <AuditContent key={owner} />
}

function AuditContent() {
  const { query, filter, goToPage } = useAdminQuery()
  const [version, setVersion] = useState(0)
  const [inputs, setInputs] = useState({})
  const result = useAdminList(listAdminPage, '/admin/audit-logs', query, version)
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
        columns={[{ key: 'actorLabel', header: 'Actor' }, { key: 'action', header: 'Action' },
          { key: 'target', header: 'Target' }, { key: 'createdAt', header: 'Time (UTC)' }]} />
      {result.pagination && <Pagination pagination={result.pagination} onPageChange={goToPage} />}
    </>}
  </section>
}

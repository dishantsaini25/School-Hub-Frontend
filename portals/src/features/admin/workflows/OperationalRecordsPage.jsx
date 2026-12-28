import { useState } from 'react'
import { useSelector } from 'react-redux'
import { NavLink, useParams } from 'react-router-dom'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { isManagementId, useAdminList, useAdminQuery } from '../cms/api.js'
import { listOperationalRecords } from './api.js'
import { FinanceActions } from './FinanceForms.jsx'
import { useFinanceBlocked } from './financeOperations.js'

const amount = (paise) => Number.isSafeInteger(paise) ? (paise / 100).toLocaleString('en-IN', {
  style: 'currency', currency: 'INR',
}) : 'Unavailable'
const enums = (...values) => [{ value: '', label: 'Any' }, ...values.map((value) => ({ value, label: value }))]
const configs = {
  fees: {
    title: 'Fee structures', ids: [['sessionId', 'Session ID'], ['classId', 'Class ID']],
    sort: { value: 'headAsc', label: 'Head' },
    columns: [
      { key: 'head', header: 'Fee head', rowHeader: true }, { key: 'sessionId', header: 'Session ID' },
      { key: 'classId', header: 'Class ID' }, { key: 'amountPaise', header: 'Amount', render: (row) => amount(row.amountPaise) },
      { key: 'archived', header: 'Visibility', render: (row) => row.archived ? 'Archived' : 'Active' },
    ],
  },
  applications: {
    title: 'Applications', ids: [['sessionId', 'Session ID'], ['classId', 'Class ID']],
    columns: [
      { key: '_id', header: 'Application ID', rowHeader: true }, { key: 'studentName', header: 'Applicant' },
      { key: 'classId', header: 'Class ID' }, { key: 'sessionId', header: 'Session ID' },
      { key: 'status', header: 'Stage' },
    ],
  },
  invoices: {
    title: 'Invoices', ids: [['studentId', 'Student ID'], ['applicationId', 'Application ID']],
    sort: { value: 'dueAsc', label: 'Due date' },
    columns: [
      { key: 'head', header: 'Invoice head', rowHeader: true },
      { key: 'studentId', header: 'Student ID' }, { key: 'applicationId', header: 'Application ID' },
      { key: 'dueDate', header: 'Due date' }, { key: 'amountPaise', header: 'Amount', render: (row) => amount(row.amountPaise) },
      { key: 'paid', header: 'Payment state', render: (row) => row.paid ? 'Paid' : 'Unpaid' },
    ],
  },
}

export default function OperationalRecordsPage() {
  const owner = useSelector((state) => state.auth.user?.id)
  const { kind } = useParams()
  if (!Object.hasOwn(configs, kind)) return <ErrorState title="Browse page unavailable" message="Select a supported collection." />
  return <Records key={`${owner}:${kind}`} kind={kind} owner={owner} />
}

function Records({ kind, owner }) {
  const { title, ids, sort, columns } = configs[kind]
  const idFields = [['id', 'Record ID'], ...ids]
  const { query, search, setSearch, filter, goToPage } = useAdminQuery()
  const [version, setVersion] = useState(0)
  const [inputs, setInputs] = useState({})
  const [invalid, setInvalid] = useState('')
  const result = useAdminList(listOperationalRecords, kind, query, version)
  const [selection, setSelection] = useState(null)
  const [message, setMessage] = useState('')
  const blocked = useFinanceBlocked(owner, kind)
  const manageFees = kind === 'fees'
  const manageInvoices = kind === 'invoices'

  function openFinance(mode, record) {
    setMessage('')
    setSelection({ mode, record })
  }

  function refreshFinance(notice = '') {
    setMessage(notice)
    setVersion((current) => current + 1)
  }
  return <section className="min-w-0 space-y-4">
    <nav aria-label="Workflow discovery" className="flex flex-wrap gap-3">
      {Object.entries(configs).map(([key, value]) => <NavLink key={key} className="underline" to={`/admin/workflows/${key}`}>{value.title}</NavLink>)}
    </nav>
    <h1 className="text-3xl font-semibold">{title}</h1>
    {(manageFees || manageInvoices) && <>
      <Button disabled={blocked} onClick={() => openFinance(manageFees ? 'create' : 'invoice')}>
        {manageFees ? 'Create fee structure' : 'Issue invoice'}
      </Button>
      <FinanceActions owner={owner} kind={kind} selection={selection} message={message}
        close={() => setSelection(null)} refresh={refreshFinance} />
    </>}
    <form className="grid items-end gap-3 sm:grid-cols-3" onSubmit={(event) => {
      event.preventDefault()
      const filters = idFields.map(([key]) => [key, inputs[key]?.trim()])
      if (filters.some(([, value]) => value && !isManagementId(value))) {
        setInvalid('Use a 24-character hexadecimal ID.')
        return
      }
      setInvalid('')
      for (const [key, value] of filters) filter(key, value)
    }}>
      {idFields.map(([key, label]) => <Input key={key} label={label} value={inputs[key] ?? ''}
        onChange={(event) => { const value = event.target.value; setInputs((current) => ({ ...current, [key]: value })) }} />)}
      <Button type="submit" variant="outline">Apply ID filters</Button>
    </form>
    {invalid && <p role="alert">{invalid}</p>}
    <div className="grid gap-3 sm:grid-cols-3">
      <Select label="Sort" value={query.sort ?? 'newest'} onChange={(event) => filter('sort', event.target.value)}
        options={[{ value: 'newest', label: 'Newest' }, { value: 'oldest', label: 'Oldest' }, ...(sort ? [sort] : [])]} />
      {kind === 'fees' && <>
        <Select label="Visibility" value={query.status ?? 'active'} onChange={(event) => filter('status', event.target.value)}
          options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }, { value: 'all', label: 'All' }]} />
        <Input label="Search fee head" maxLength={180} value={search} onChange={(event) => setSearch(event.target.value)} />
      </>}
      {kind === 'applications' && <Select label="Application stage" value={query.stage ?? ''} onChange={(event) => filter('stage', event.target.value)}
        options={enums('submitted', 'approved', 'rejected', 'enrolled')} />}
      {kind === 'invoices' && <>
        <Select label="Payment state" value={query.paid ?? ''} onChange={(event) => filter('paid', event.target.value)}
          options={[{ value: '', label: 'Any' }, { value: 'true', label: 'Paid' }, { value: 'false', label: 'Unpaid' }]} />
        <Input type="date" label="Due from" value={query.dueFrom ?? ''} onChange={(event) => filter('dueFrom', event.target.value)} />
        <Input type="date" label="Due to" value={query.dueTo ?? ''} onChange={(event) => filter('dueTo', event.target.value)} />
      </>}
    </div>
    {result.status === 'error' ? <ErrorState title="Records unavailable" message={result.error.message}
      onRetry={() => setVersion((current) => current + 1)} /> : <>
      <DataTable caption={title} columns={columns} rows={result.rows} getRowId={(row) => row._id}
        loading={result.status === 'loading'} renderActions={manageFees ? (row) => row.archived === false && (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={blocked} onClick={() => openFinance('edit', row)}>
              Edit fee structure
            </Button>
            <Button size="sm" variant="outline" disabled={blocked} onClick={() => openFinance('archive', row)}>
              Archive fee structure
            </Button>
          </div>
        ) : undefined} />
      {result.pagination && <Pagination pagination={result.pagination} onPageChange={goToPage} />}
    </>}
  </section>
}

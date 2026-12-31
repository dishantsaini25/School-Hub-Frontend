import { Archive, Eye, Pencil } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { useParams } from 'react-router-dom'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { isManagementId, useAdminList, useAdminQuery } from '../cms/api.js'
import { listOperationalRecords } from './api.js'
import { RoutePills, RowActions } from '../../../shared/components/ui/index.js'
import { AdmissionActions } from './AdmissionActions.jsx'
import { FinanceActions } from './FinanceForms.jsx'
import { useFinanceBlocked } from './financeOperations.js'
import { formatInr } from './finance.js'
import { academicLabels } from './financeApi.js'
import { WorkflowStatus } from './WorkflowPresentation.jsx'

const enums = (...values) => [{ value: '', label: 'Any' }, ...values.map((value) => ({ value, label: value }))]
const byId = (value) => value ? <span className="[overflow-wrap:anywhere]">{value}</span> : '—'
const visibility = (row) => <WorkflowStatus tone={row.archived ? 'neutral' : 'positive'}>{row.archived ? 'Archived' : 'Active'}</WorkflowStatus>
const stageTones = { submitted: 'warning', approved: 'positive', rejected: 'negative', enrolled: 'positive' }
const configs = {
  fees: {
    title: 'Fee structures', ids: [['sessionId', 'Session ID'], ['classId', 'Class ID']],
    description: 'Manage fee heads and amounts by academic session and class.',
    sort: { value: 'headAsc', label: 'Head' },
    columns: [
      { key: 'head', header: 'Fee head', rowHeader: true, render: (row) => <span className="break-words">{row.head}</span> },
      { key: 'sessionId', header: 'Academic session' }, { key: 'classId', header: 'Class' },
      { key: 'amountPaise', header: 'Amount', render: (row) => <span className="whitespace-nowrap tabular-nums">{formatInr(row.amountPaise)}</span> },
      { key: 'archived', header: 'Visibility', render: visibility },
    ],
  },
  applications: {
    title: 'Applications', ids: [['sessionId', 'Session ID'], ['classId', 'Class ID']],
    description: 'Review admission decisions, invoice status, and enrollment eligibility.',
    columns: [
      { key: 'studentName', header: 'Applicant', rowHeader: true, render: (row) => <span className="break-words">{row.studentName}</span> },
      { key: '_id', header: 'Application ID', render: (row) => byId(row._id) },
      { key: 'classId', header: 'Class' }, { key: 'sessionId', header: 'Academic session' },
      { key: 'status', header: 'Stage', render: (row) => <WorkflowStatus tone={stageTones[row.status]}>{row.status}</WorkflowStatus> },
      { key: 'archived', header: 'Visibility', render: visibility },
    ],
  },
  invoices: {
    title: 'Invoices', ids: [['studentId', 'Student ID'], ['applicationId', 'Application ID']],
    description: 'Browse issued invoices and issue new invoices from active fee structures.',
    sort: { value: 'dueAsc', label: 'Due date' },
    columns: [
      { key: 'head', header: 'Invoice head', rowHeader: true },
      { key: 'studentId', header: 'Student ID', render: (row) => byId(row.studentId) },
      { key: 'applicationId', header: 'Application ID', render: (row) => byId(row.applicationId) },
      { key: 'dueDate', header: 'Due date' },
      { key: 'amountPaise', header: 'Amount', render: (row) => <span className="whitespace-nowrap tabular-nums">{formatInr(row.amountPaise)}</span> },
      { key: 'paid', header: 'Payment state', render: (row) => <WorkflowStatus tone={row.paid ? 'positive' : 'warning'}>{row.paid ? 'Paid' : 'Unpaid'}</WorkflowStatus> },
      { key: 'archived', header: 'Visibility', render: visibility },
    ],
  },
}
const workflowLinks = Object.entries(configs).map(([key, value]) => ({ to: '/admin/workflows/' + key, label: value.title }))

function useAcademicLabels(rows) {
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!rows?.length) return
    const controller = new AbortController()
    void academicLabels(rows, controller.signal).then((labels) => {
      if (!controller.signal.aborted) setResult({ rows, labels })
    })
    return () => controller.abort()
  }, [rows])
  return result?.rows === rows ? result?.labels : undefined
}

export default function OperationalRecordsPage() {
  const owner = useSelector((state) => state.auth.user?.id)
  const { kind } = useParams()
  if (!Object.hasOwn(configs, kind)) return <ErrorState title="Browse page unavailable" message="Select a supported collection." />
  return <Records key={`${owner}:${kind}`} kind={kind} owner={owner} />
}

function Records({ kind, owner }) {
  const { title, ids, sort, columns, description } = configs[kind]
  const idFields = [['id', 'Record ID'], ...ids]
  const { query, search, setSearch, filter, goToPage } = useAdminQuery()
  const [version, setVersion] = useState(0)
  const [inputs, setInputs] = useState({})
  const [invalid, setInvalid] = useState('')
  const result = useAdminList(listOperationalRecords, kind, query, version)
  const [selection, setSelection] = useState(null)
  const [message, setMessage] = useState('')
  const opener = useRef(null)
  const heading = useRef(null)
  const blocked = useFinanceBlocked(owner, kind)
  const manageFees = kind === 'fees'
  const manageInvoices = kind === 'invoices'
  const labels = useAcademicLabels(!manageInvoices && result.status === 'ready' ? result.rows : null)
  const displayedColumns = columns.map((column) => ['sessionId', 'classId'].includes(column.key)
    ? { ...column, render: (row) => labels?.[column.key].get(row[column.key]) ?? byId(row[column.key]) }
    : column)

  useEffect(() => {
    if (selection || !opener.current) return
    const target = opener.current
    opener.current = null
    if (target.isConnected && !target.disabled) target.focus()
    else heading.current?.focus()
  }, [selection])

  function openDialog(trigger, next) {
    opener.current = trigger
    setMessage('')
    setSelection(next)
  }

  function refreshFinance(notice = '') {
    setMessage(notice)
    setVersion((current) => current + 1)
  }
  return <section className="min-w-0 max-w-7xl space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-1">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold sm:text-3xl">{title}</h1>
        <p className="text-sm text-accessible-muted">{description}</p>
      </div>
      {(manageFees || manageInvoices) && <Button disabled={blocked}
        onClick={(event) => openDialog(event.currentTarget, { mode: manageFees ? 'create' : 'invoice' })}>
        {manageFees ? 'Create fee structure' : 'Issue invoice'}
      </Button>}
    </header>
    <RoutePills label="Workflow discovery" links={workflowLinks} />
    {(manageFees || manageInvoices) && <>
      <FinanceActions owner={owner} kind={kind} selection={selection} message={message}
        close={() => setSelection(null)} refresh={refreshFinance} />
    </>}
    {kind === 'applications' && <>
      {message && <p role="status">{message}</p>}
      <AdmissionActions owner={owner} selection={selection} labels={labels} close={() => setSelection(null)} refresh={refreshFinance} />
    </>}
    <section aria-label="Record filters" className="space-y-3 rounded-card border border-silver-linen bg-porcelain p-3">
    <form className="grid min-w-0 items-start gap-3 sm:grid-cols-2 xl:grid-cols-4" onSubmit={(event) => {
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
      <Button className="sm:self-end" type="submit" variant="outline">Apply ID filters</Button>
    </form>
    {invalid && <p role="alert">{invalid}</p>}
    <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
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
    </section>
    {result.status === 'error' ? <ErrorState title="Records unavailable" message={result.error.message}
      onRetry={() => setVersion((current) => current + 1)} /> : <>
      <DataTable caption={title} columns={displayedColumns} rows={result.rows} getRowId={(row) => row._id}
        emptyTitle="No matching records" emptyDescription="Change the filters to look for other records."
        loading={result.status === 'loading'} renderActions={manageFees ? (row) => row.archived === false && (
          <RowActions subject={row.head} primary={[
            { label: 'Edit fee structure', icon: Pencil, disabled: blocked,
              onAction: (trigger) => openDialog(trigger, { mode: 'edit', record: row }) },
            { label: 'Archive fee structure', icon: Archive, disabled: blocked,
              onAction: (trigger) => openDialog(trigger, { mode: 'archive', record: row }) },
          ]} />
        ) : kind === 'applications' ? (row) => <RowActions subject={row.studentName} primary={[{
          label: 'View details', icon: Eye, onAction: (trigger) => openDialog(trigger, { id: row._id }),
        }]} /> : undefined} />
      {result.pagination && <Pagination pagination={result.pagination} onPageChange={goToPage} showPageJump />}
    </>}
  </section>
}

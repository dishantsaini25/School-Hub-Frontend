import { useCallback, useEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { Button, DataTable, Input, Modal, Select } from '../../../shared/components/ui/index.js'
import {
  archiveParentLink, createParentLink, linkArchivePayload, linkedAccountLabel, listParentLinks,
  loadLinkAccounts, matchesUnresolvedLink, parentLinkPayload, reconcileParentLink,
} from './api.js'

const sessionEnded = (error) => ['STALE_SESSION', 'DISPLACED'].includes(error?.code)

function useLinkRead(load) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller

    async function run() {
      await Promise.resolve()
      if (signal.aborted) return
      try {
        const data = await load(signal)
        if (!signal.aborted) setResult({ attempt, data })
      } catch (error) {
        if (!signal.aborted && !sessionEnded(error) && error.code !== 'CANCELLED') setResult({ attempt, error })
      }
    }

    void run()
    return () => controller.abort()
  }, [load, attempt])

  return {
    ...(result?.attempt === attempt ? result : {}),
    retry: () => setAttempt((value) => value + 1),
  }
}

function LinkDialog({ link, parents, students, unresolved, onUncertain, onClose }) {
  const [values, setValues] = useState({ parentId: '', studentId: '', relation: '', reason: '' })
  const [errors, setErrors] = useState({})
  const [pending, setPending] = useState(false)
  const [uncertain, setUncertain] = useState(null)
  const [findings, setFindings] = useState(() => new Map())
  const [acknowledged, setAcknowledged] = useState(false)
  const request = useRef(null)
  const firstField = useRef(null)
  const related = unresolved.filter((operation) => matchesUnresolvedLink(operation, link ?? values))
  const needsAcknowledgement = related.length > 0 && !acknowledged
  const title = link ? 'Archive parent link' : 'Add parent link'

  useEffect(() => () => request.current?.abort(), [])

  async function checkOutcome(operation, signal) {
    let message
    try {
      message = await reconcileParentLink(operation, signal)
    } catch (error) {
      if (sessionEnded(error)) return
      message = 'The active list could not be checked. The outcome remains unconfirmed.'
    }
    if (!signal.aborted) setFindings((current) => new Map(current).set(operation, message))
  }

  async function runRequest(work) {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setPending(true)
    try {
      await work(controller.signal)
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setPending(false)
      }
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (request.current || uncertain || needsAcknowledgement) return
    const { data, errors: invalid } = link ? linkArchivePayload(values.reason) : parentLinkPayload(values, parents, students)
    if (Object.keys(invalid).length) {
      setErrors(invalid)
      return
    }

    setErrors({})
    setAcknowledged(false)
    await runRequest(async (signal) => {
      try {
        if (link) await archiveParentLink(link, data, signal)
        else await createParentLink(data, signal)
        if (!signal.aborted) onClose(true)
      } catch (error) {
        if (signal.aborted || sessionEnded(error)) return
        if (error.definitive && [400, 401, 403, 404, 409, 429].includes(error.status)) {
          let message = error.message
          if (error.status === 409 && !link) message = 'This parent and student already have an active link.'
          if (error.status === 404 && link) message = 'This relationship is no longer available. Refresh the active list.'
          if (error.status === 400 && !link) message = 'Check that both accounts are active and have the required roles, and review the relationship text.'
          setErrors({ ...error.fieldErrors, form: message, refresh: error.status === 404 && Boolean(link) })
          return
        }
        const operation = link
          ? { mode: 'archive', id: link._id, parentId: link.parentId, studentId: link.studentId }
          : { mode: 'create', ...data }
        onUncertain(operation)
        setUncertain(operation)
        await checkOutcome(operation, signal)
      }
    })
  }

  function dismiss() {
    if (!request.current) onClose(Boolean(uncertain || errors.refresh))
  }

  function field(name) {
    return {
      value: values[name],
      error: errors[name] ?? errors['body.' + name],
      disabled: pending || Boolean(uncertain),
      required: true,
      onChange: (event) => {
        const value = event.target.value
        if (name === 'parentId' || name === 'studentId') setAcknowledged(false)
        setValues((current) => ({ ...current, [name]: value }))
        setErrors((current) => current.refresh ? current : {})
      },
    }
  }

  const options = (accounts, role) => [...accounts.keys()].map((id) => ({
    value: id, label: linkedAccountLabel(accounts, id, role),
  }))

  return (
    <Modal open title={title} onClose={dismiss} initialFocusRef={firstField}
      dismissOnEscape={!pending} dismissOnBackdrop={!pending}
      description={link ? 'Archiving removes the parent’s access through this relationship.' : undefined}>
      <form className="space-y-4" noValidate onSubmit={submit}>
        {link ? (
          <>
            <p className="[overflow-wrap:anywhere]">{linkedAccountLabel(parents, link.parentId, 'parent')}
              {' → '}{linkedAccountLabel(students, link.studentId, 'student')}</p>
            <p className="[overflow-wrap:anywhere]">{link.relation}</p>
            <Input {...field('reason')} ref={firstField} label="Archive reason" />
          </>
        ) : (
          <>
            <Select {...field('parentId')} ref={firstField} label="Parent" placeholder="Select a parent" options={options(parents, 'parent')} />
            <Select {...field('studentId')} label="Student" placeholder="Select a student" options={options(students, 'student')} />
            <Input {...field('relation')} label="Relationship" />
          </>
        )}
        {errors.form && <p role="alert" className="break-words text-error">{errors.form}</p>}
        {uncertain && (
          <div className="space-y-2 rounded-card border border-silver-linen p-3">
            <p role="alert" className="font-semibold">Outcome unconfirmed. The change may already have been saved.</p>
            <p aria-live="polite">{pending ? 'Checking the active list…' : findings.get(uncertain)}</p>
            <Button variant="outline" disabled={pending} onClick={() => runRequest((signal) => checkOutcome(uncertain, signal))}>
              Check outcome again
            </Button>
          </div>
        )}
        {!uncertain && related.length > 0 && (
          <div className="space-y-3 rounded-card border border-silver-linen p-3">
            <p role="alert" className="font-semibold">A previous change for this relationship has an unconfirmed outcome.</p>
            {related.map((operation, index) => (
              <div key={index} className="space-y-1">
                <p>{operation.mode === 'create' ? 'Previous creation' : 'Previous archive'}</p>
                <p aria-live="polite">{findings.get(operation)}</p>
                <Button variant="outline" disabled={pending} onClick={() => runRequest((signal) => checkOutcome(operation, signal))}>
                  Check previous outcome
                </Button>
              </div>
            ))}
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={acknowledged} disabled={pending}
                onChange={(event) => setAcknowledged(event.target.checked)} />
              <span>I acknowledge the unconfirmed outcome and want to submit a new attempt.</span>
            </label>
          </div>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={pending} onClick={dismiss}>
            {uncertain || errors.refresh ? 'Close and refresh links' : 'Cancel'}
          </Button>
          {!uncertain && (
            <Button type="submit" variant={link ? 'destructive' : 'primary'} loading={pending}
              disabled={needsAcknowledgement || errors.refresh}>
              {link ? 'Archive relationship' : 'Create link'}
            </Button>
          )}
        </div>
      </form>
    </Modal>
  )
}

function ParentLinksContent() {
  const links = useLinkRead(listParentLinks)
  const loadParents = useCallback((signal) => loadLinkAccounts('parents', signal), [])
  const loadStudents = useCallback((signal) => loadLinkAccounts('students', signal), [])
  const parents = useLinkRead(loadParents)
  const students = useLinkRead(loadStudents)
  const [dialog, setDialog] = useState(null)
  const [unresolved, setUnresolved] = useState([])
  const opener = useRef(null)
  const addButton = useRef(null)
  const canCreate = Boolean(parents.data?.size && students.data?.size)
  const columns = [
    { key: 'parent', header: 'Parent', rowHeader: true, render: (link) => linkedAccountLabel(parents.data, link.parentId, 'parent') },
    { key: 'student', header: 'Student', render: (link) => linkedAccountLabel(students.data, link.studentId, 'student') },
    { key: 'relation', header: 'Relationship' },
  ]

  useEffect(() => {
    if (dialog || !opener.current) return
    const target = opener.current.isConnected ? opener.current : addButton.current
    opener.current = null
    target?.focus()
  }, [dialog])

  function open(event, selection) {
    opener.current = event.currentTarget
    setDialog(selection)
  }

  return (
    <section className="min-w-0 max-w-6xl space-y-6">
      <header className="space-y-2">
        <h1 className="text-3xl font-semibold">Parent links</h1>
        <p className="text-accessible-muted">Manage the relationships that give parents access to linked students.</p>
        {unresolved.length > 0 && (
          <p role="status">Some link changes remain unconfirmed. Reopen a matching form to check the previous outcome.</p>
        )}
      </header>
      <Button ref={addButton} disabled={!canCreate} onClick={(event) => open(event, {})}>Add link</Button>
      {parents.error && (
        <ErrorState title="Parent options are incomplete" message={parents.error.message} retryLabel="Retry parent options" onRetry={parents.retry} />
      )}
      {students.error && (
        <ErrorState title="Student options are incomplete" message={students.error.message} retryLabel="Retry student options" onRetry={students.retry} />
      )}
      {(!parents.data && !parents.error || !students.data && !students.error) && <p role="status">Loading account options…</p>}
      {parents.data && students.data && !canCreate && (
        <EmptyState title="No eligible account options" description="An active parent and an active student are required to add a link." />
      )}
      {links.error ? <ErrorState title="Unable to load parent links" message={links.error.message} onRetry={links.retry} /> : (
        <DataTable caption="Active parent links" columns={columns} rows={links.data ?? []} loading={!links.data}
          getRowId={(link) => link._id} emptyTitle="No active parent links"
          renderActions={(link) => (
            <Button variant="outline" size="sm" onClick={(event) => open(event, { link })}
              aria-label={'Archive link for ' + linkedAccountLabel(parents.data, link.parentId, 'parent') + ' and ' +
                linkedAccountLabel(students.data, link.studentId, 'student')}>Archive</Button>
          )} />
      )}
      {dialog && (
        <LinkDialog link={dialog.link} parents={parents.data} students={students.data} unresolved={unresolved}
          onUncertain={(operation) => setUnresolved((current) => [...current, operation])}
          onClose={(refresh) => {
            setDialog(null)
            if (refresh) links.retry()
          }} />
      )}
    </section>
  )
}

export default function ParentLinksPage() {
  const id = useSelector((state) => state.auth.user.id)
  return <ParentLinksContent key={id} />
}

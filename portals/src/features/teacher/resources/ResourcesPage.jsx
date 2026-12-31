import { Archive, Eye, Pencil } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { Button, DataTable, Modal, Pagination, RowActions } from '../../../shared/components/ui/index.js'
import { readClasses, readClassNames } from '../api.js'
import { isId } from '../dashboard-data.js'
import { useTeacherRead } from '../useTeacherRead.js'
import { readResource, readResourceRecovery, readResources, writeResource } from './api.js'
import { accessDenied, resourcePairs, safeResourceLink } from './data.js'
import { beginRecovery, clearRecovery, readRecovery } from './recovery.js'
import ResourceForm from './ResourceForm.jsx'

const initialQuery = { page: 1, limit: 25 }
const dialogTitles = { details: 'Resource details', create: 'New resource', edit: 'Edit resource', archive: 'Archive resource' }
const successMessages = { create: 'Resource created.', edit: 'Resource updated.', archive: 'Resource archived.' }
const errorMessages = { 400: 'Check the submitted resource fields.', 409: 'The resource or its academic scope changed. Review the refreshed resources.',
  429: 'Too many requests. Try again later.' }
const wrap = 'min-w-0 break-words [overflow-wrap:anywhere]'

function ReadError({ error, onRetry, title }) {
  return <ErrorState title={accessDenied(error) ? 'Resource access unavailable' : title}
    message={accessDenied(error) ? 'This data is unavailable in your current teacher scope.' : 'Try a fresh read.'} onRetry={onRetry} />
}

function ResourceDetails({ resource, scopeLabel, showContent }) {
  const link = safeResourceLink(resource.url)
  return (
    <dl className={`space-y-3 ${wrap}`}>
      <div><dt className="font-semibold">Title</dt><dd>{resource.title}</dd></div>
      <div><dt className="font-semibold">Class, section and subject</dt><dd>{scopeLabel(resource)}</dd></div>
      {showContent && <>
        <div><dt className="font-semibold">Description</dt><dd className="whitespace-pre-wrap">{resource.description}</dd></div>
        {resource.url && <div><dt className="font-semibold">Resource link</dt><dd>
          {link ? <>
            <a className="text-scholar-teal underline" href={link} target="_blank" rel="noopener noreferrer">Open resource link</a>
            <span className="block text-sm text-accessible-muted">{new URL(link).hostname}</span>
          </> : 'The saved link is unavailable for safe opening.'}
        </dd></div>}
      </>}
    </dl>
  )
}

function ResourcesContent({ actorId }) {
  const [query, setQuery] = useState(initialQuery)
  const [dialog, setDialog] = useState(null)
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState(false)
  const [recovery, setRecovery] = useState(() => readRecovery(actorId))
  const [review, setReview] = useState(null)
  const mounted = useRef(false)
  const writeLock = useRef(false)
  const opener = useRef(null)
  const heading = useRef(null)
  const restoreFocus = useRef(false)

  useLayoutEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (dialog || !restoreFocus.current) return
    restoreFocus.current = false
    const target = opener.current
    if (target?.isConnected && !target.disabled) target.focus()
    else heading.current?.focus()
  }, [dialog])

  const list = useTeacherRead(useCallback((signal) => readResources(actorId, query, signal), [actorId, query]))
  const allocations = useTeacherRead(readClasses)
  const classNames = useTeacherRead(readClassNames)
  const resourceId = dialog?.id
  const detail = useTeacherRead(useCallback((signal) => resourceId ? readResource(actorId, resourceId, signal) : null, [actorId, resourceId]))
  const reconciliation = useTeacherRead(useCallback((signal) => review ? readResourceRecovery(actorId, review, signal) : null, [actorId, review]))
  const options = allocations.status === 'ready' ? resourcePairs(allocations.data, classNames.data) : []
  const detailError = resourceId && detail.status === 'error'
  const suppressList = detailError && accessDenied(detail.error)
  const canWrite = !pending && !recovery && !suppressList && list.status === 'ready' && allocations.status === 'ready'
  const paired = (row) => options.find(({ sectionId, subjectId }) => sectionId === row.sectionId && subjectId === row.subjectId)
  const scopeLabel = (row) => paired(row)?.label ?? 'Section and subject names unavailable'

  function open(eventTarget, mode, id) {
    if (writeLock.current || (mode !== 'details' && !canWrite)) return
    opener.current = eventTarget
    setMessage('')
    if (id) detail.retry()
    if (mode === 'create') allocations.retry()
    setDialog({ mode, id })
  }

  function close() {
    if (writeLock.current) return
    if (suppressList) { list.retry(); allocations.retry() }
    restoreFocus.current = true
    setDialog(null)
  }

  function refreshList() {
    setQuery((current) => ({ ...current, page: 1 }))
    list.retry()
    allocations.retry()
  }

  async function save(payload) {
    if (writeLock.current || !canWrite || !dialog || dialog.mode === 'details') return
    const { mode } = dialog
    const original = mode === 'create' ? undefined : detail.status === 'ready' ? detail.data : undefined
    if (mode === 'create' ? !paired(payload) : !original || !paired(original)) return

    writeLock.current = true
    const marker = beginRecovery(actorId, original?._id ?? null)
    if (!marker) {
      writeLock.current = false
      setRecovery(readRecovery(actorId) ?? { unavailable: true })
      setMessage('Recovery could not be saved. No request was sent.')
      close()
      return
    }
    setPending(true)
    let error
    try {
      await writeResource({ mode, original, payload, actorId })
    } catch (failure) {
      error = failure
    } finally {
      writeLock.current = false
    }
    // Leave the marker available to the next mount when the initiating view has gone away.
    if (!mounted.current) return
    const resolved = !error || error.definitive
    const cleared = resolved && clearRecovery(actorId, marker)
    setRecovery(cleared ? null : readRecovery(actorId) ?? marker)
    setPending(false)
    setMessage(!error ? successMessages[mode] : !resolved ? '' : accessDenied(error)
      ? 'This resource is unavailable in your current teacher scope.' : errorMessages[error.status] ?? 'The change was rejected.')
    close()
    refreshList()
  }

  function acknowledge() {
    if (!review || reconciliation.status !== 'ready' || review.attemptId !== recovery?.attemptId || list.status !== 'ready') return
    if (!clearRecovery(actorId, review)) {
      setRecovery(readRecovery(actorId) ?? { unavailable: true })
      setReview(null)
      return
    }
    setRecovery(null)
    setReview(null)
    setMessage('The unresolved outcome was acknowledged. You can make another change.')
  }

  const columns = [
    { key: 'title', header: 'Title', rowHeader: true, render: ({ title }) => <span className={`block min-w-40 ${wrap}`}>{title}</span> },
    { key: 'scope', header: 'Class, section and subject', render: (row) => <span className={`block min-w-36 ${wrap}`}>{scopeLabel(row)}</span> },
  ]

  const resource = resourceId && detail.status === 'ready' ? detail.data : null
  const editScopeReady = resource && allocations.status === 'ready' && paired(resource)
  return (
    <section className="min-w-0 max-w-7xl space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold sm:text-3xl">Resources</h1>
        <Button disabled={!canWrite || !options.length} onClick={(event) => open(event.currentTarget, 'create')}>Add resource</Button>
      </header>
      {message && <p role="status">{message}</p>}
      {recovery && <section aria-label="Resource change recovery" className="space-y-2 rounded-card border border-silver-linen p-4">
        {recovery.unavailable ? <>
          <p role="alert">Recovery storage is unavailable or invalid. Writes are blocked until the recovery record can be checked.</p>
          <Button variant="outline" onClick={() => { setRecovery(readRecovery(actorId)); refreshList() }}>Check recovery storage</Button>
        </> : <>
          <p role="status">A previous resource change has an unresolved outcome. It will not be sent again automatically.</p>
          <Button variant="outline" disabled={Boolean(review) && reconciliation.status === 'loading'} onClick={() => {
            setReview(recovery)
            reconciliation.retry()
            refreshList()
          }}>Review current resources</Button>
          {review && reconciliation.status === 'error' && <p role="alert">The authorized recovery read failed. Writes remain blocked.</p>}
          {review && reconciliation.status === 'ready' && list.status === 'ready' && <>
            <p>The current list does not establish whether the earlier request succeeded. Review the list before continuing.</p>
            <Button variant="outline" onClick={acknowledge}>Acknowledge unresolved outcome</Button>
          </>}
        </>}
      </section>}
      {allocations.status === 'error' && <ReadError error={allocations.error} title="Unable to load allocations" onRetry={allocations.retry} />}
      {allocations.status === 'loading' && <LoadingState label="Loading allocated sections and subjects" />}
      {allocations.status === 'ready' && !options.length && <p role="status">You need a current subject allocation to make resource changes.</p>}
      {list.status === 'error' ? <ReadError error={list.error} title="Unable to load resources" onRetry={refreshList} /> : !suppressList && (
        <DataTable caption="Teacher resources" columns={columns} rows={list.data?.rows ?? []}
          getRowId={(row) => row._id} loading={list.status === 'loading'} emptyTitle="No resources to display"
          renderActions={(row) => {
            const action = (mode, label, icon) => ({ label, icon, ariaLabel: `${label} ${row.title}`, onAction: (target) => open(target, mode, row._id) })
            const editable = canWrite && paired(row)
            return <RowActions subject={row.title} primary={[action('details', 'View details for', Eye),
              ...(editable ? [action('edit', 'Edit', Pencil)] : [])]} secondary={editable ? [action('archive', 'Archive', Archive)] : []} />
          }} />
      )}
      {!suppressList && list.status === 'ready' && <>
        <Pagination pagination={list.data.pagination} label="Resource pages" showPageJump
          onPageChange={(page) => setQuery((current) => ({ ...current, page }))}
          onPageSizeChange={(limit) => setQuery({ page: 1, limit })} />
        {query.page > Math.max(1, list.data.pagination.totalPages) && <Button variant="outline" onClick={refreshList}>Return to first page</Button>}
      </>}
      {dialog && <Modal open onClose={close} title={dialogTitles[dialog.mode]} dismissOnEscape={!pending} dismissOnBackdrop={!pending}
        description={dialog.mode === 'archive' ? 'Confirm that you want to archive this resource. It will be removed from the active list.' : undefined}>
        {resourceId && detail.status === 'loading' && <LoadingState label="Loading resource details" />}
        {detailError && <ReadError error={detail.error} title="Unable to load resource details" onRetry={suppressList ? undefined : detail.retry} />}
        {resource && <ResourceDetails resource={resource} scopeLabel={scopeLabel} showContent={dialog.mode === 'details'} />}
        {pending && <p role="status" className="my-2 text-sm text-accessible-muted">Saving resource change…</p>}
        {((dialog.mode === 'create' && allocations.status === 'ready' && options.length > 0) ||
          (dialog.mode !== 'details' && editScopeReady)) && (
          <ResourceForm mode={dialog.mode} resource={resource} options={options} onSave={save} onCancel={close} pending={pending} />
        )}
        {dialog.mode === 'create' && allocations.status === 'loading' && <LoadingState label="Checking teacher allocations" />}
        {dialog.mode === 'create' && allocations.status === 'error' && <ReadError error={allocations.error} title="Unable to load allocations" onRetry={allocations.retry} />}
        {dialog.mode === 'create' && allocations.status === 'ready' && !options.length && <p role="status">No current subject allocations are available.</p>}
        {resource && dialog.mode !== 'details' && !editScopeReady && <p role="status">Resource changes require the current subject allocation.</p>}
      </Modal>}
    </section>
  )
}

export default function ResourcesPage() {
  const actorId = useSelector((state) => state.auth.status === 'authenticated' && state.auth.user?.role === 'teacher' ? state.auth.user.id : null)
  return isId(actorId) ? <ResourcesContent key={actorId} actorId={actorId} /> : <ErrorState title="Teacher access required"
    message="Sign in as a teacher to view resources." />
}

import { Archive } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { Button, DataTable, Input, RowActions } from '../../../shared/components/ui/index.js'
import { archiveKnowledge, ingestKnowledge } from './api.js'
import { audiences, categories, permissionDenied } from './data.js'
import KnowledgeDialog from './KnowledgeDialog.jsx'
import { beginRecovery, clearRecovery, knowledgeRecoveryKey, readRecovery } from './recovery.js'
import { useKnowledgeRead } from './useKnowledgeRead.js'

const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const label = (options, value) => options.find((option) => option.value === value).label
const columns = [
  { key: 'title', header: 'Title', rowHeader: true, render: ({ title }) => <span className="block min-w-36 [overflow-wrap:anywhere]">{title}</span> },
  { key: 'category', header: 'Category', render: ({ category }) => <span className="rounded-control bg-ivory-mist px-2 py-1 font-medium">{label(categories, category)}</span> },
  { key: 'audience', header: 'Audience', render: ({ audience }) => label(audiences, audience) },
  { key: 'createdAt', header: 'Added', render: ({ createdAt }) => <time className="whitespace-nowrap text-accessible-muted" dateTime={createdAt}>{formatDate.format(new Date(createdAt))}</time> },
]

function writeError(error, archive) {
  if (permissionDenied(error)) return 'You are no longer authorized to make this change.'
  if (error.status === 429) return archive ? 'Too many requests. Wait before trying again.'
    : 'The ingestion rate limit was reached. Wait before trying again.'
  if (error.status === 400) return archive ? 'The server rejected the archive reason.'
    : 'The server rejected the document. Check the fields and use anonymous approved policy text.'
  if (error.status === 404 || error.status === 409) return 'This document is no longer available. Review the refreshed list.'
  if (!archive && error.status >= 500) return 'The ingestion service or its embedding provider is unavailable. The document outcome could not be confirmed.'
  if (error.definitive) return 'The server rejected the change.'
  return 'The change could not be confirmed.'
}

function KnowledgeContent({ actorId }) {
  const list = useKnowledgeRead(actorId)
  const [dialog, setDialog] = useState(null)
  const [search, setSearch] = useState('')
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState(null)
  const [recovery, setRecovery] = useState(() => readRecovery(actorId))
  const [cleanup, setCleanup] = useState(null)
  const [acknowledged, setAcknowledged] = useState(null)
  const active = useRef(false)
  const locked = useRef(false)
  const opener = useRef(null)
  const heading = useRef(null)
  const restoreFocus = useRef(false)
  const canWrite = list.status === 'ready' && !recovery && !pending
  const reviewed = list.status === 'ready' && list.reviewedAttempt === recovery?.attempt
  const query = search.trim().toLowerCase()
  const rows = list.status === 'ready' ? list.rows : []
  const visibleRows = rows.filter((row) => [row.title, label(categories, row.category), label(audiences, row.audience)]
    .some((value) => value.toLowerCase().includes(query)))

  useLayoutEffect(() => {
    active.current = true
    return () => { active.current = false }
  }, [])

  useEffect(() => {
    if (dialog || !restoreFocus.current) return
    restoreFocus.current = false
    if (opener.current?.isConnected && !opener.current.disabled) opener.current.focus()
    else heading.current?.focus()
  }, [dialog])

  useEffect(() => {
    function sync(event) {
      if (locked.current || (event.key !== null && event.key !== knowledgeRecoveryKey(actorId))) return
      const stored = readRecovery(actorId)
      setRecovery((current) => stored?.attempt ? stored : current?.attempt ? current : stored)
      setAcknowledged(null)
    }
    globalThis.addEventListener('storage', sync)
    return () => globalThis.removeEventListener('storage', sync)
  }, [actorId])

  function open(trigger, row) {
    if (locked.current || !canWrite) return
    const stored = readRecovery(actorId)
    if (stored) { setRecovery(stored); return }
    opener.current = trigger
    setFeedback(null)
    setDialog({ row })
  }

  function close() {
    if (locked.current) return
    restoreFocus.current = true
    setDialog(null)
  }

  async function save(payload) {
    if (locked.current || !dialog || !canWrite) return
    const { row } = dialog
    if (row && !list.rows.some(({ _id }) => _id === row._id)) return
    locked.current = true
    const marker = beginRecovery(actorId)
    if (!marker) {
      locked.current = false
      setRecovery(readRecovery(actorId) ?? { unavailable: true })
      setFeedback({ error: 'The recovery marker could not be saved. No request was sent.' })
      close()
      return
    }

    setPending(true)
    let result
    let error
    try {
      result = await (row ? archiveKnowledge(actorId, row, payload) : ingestKnowledge(actorId, payload))
    } catch (failure) {
      error = failure
    } finally {
      locked.current = false
    }
    if (!active.current) return

    const resolved = !error || error.definitive
    const cleared = resolved && clearRecovery(actorId, marker)
    const stored = cleared ? null : readRecovery(actorId)
    setRecovery(cleared ? null : stored?.attempt ? stored : marker)
    setCleanup(resolved && !cleared ? marker : null)
    setAcknowledged(null)
    setPending(false)
    setFeedback(error ? { error: writeError(error, Boolean(row)) } : row ? { archived: true } : { result })
    close()
    list.refresh()
  }

  function checkStorage() {
    const previous = readRecovery(actorId)
    if (cleanup?.attempt && previous?.attempt === cleanup.attempt) clearRecovery(actorId, cleanup)
    const current = readRecovery(actorId)
    if (!current || (current.attempt && current.attempt !== cleanup?.attempt)) setCleanup(null)
    setRecovery(current)
    setAcknowledged(null)
    list.refresh()
  }

  function acknowledge() {
    if (!reviewed || !recovery?.attempt || recovery.attempt !== acknowledged || cleanup) return
    const current = readRecovery(actorId)
    if (current === null || clearRecovery(actorId, recovery)) {
      setRecovery(null)
      setFeedback({ notice: 'Outcome acknowledged. Any new write requires a separate confirmation.' })
    } else {
      if (current?.attempt) setRecovery(current)
      setFeedback({ error: 'The recovery marker could not be cleared. Changes are still blocked.' })
    }
    setAcknowledged(null)
  }

  return <section className="min-w-0 max-w-7xl space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-2">
        <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold sm:text-3xl">Knowledge management</h1>
        <p className="text-sm text-accessible-muted">Manage approved policy text available for retrieval.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {!recovery && <Button variant="outline" disabled={pending || list.status === 'loading'} onClick={() => list.refresh()}>Refresh documents</Button>}
        <Button disabled={!canWrite} onClick={(event) => open(event.currentTarget)}>Add document</Button>
      </div>
    </header>
    {feedback?.result && <p role="status" className="rounded-control border border-success/30 bg-porcelain p-3 text-success [overflow-wrap:anywhere]">
      Document {feedback.result.docId} ingested. {feedback.result.chunkCount} {feedback.result.chunkCount === 1 ? 'chunk' : 'chunks'} created.
    </p>}
    {feedback?.archived && <p role="status" className="rounded-control border border-success/30 bg-porcelain p-3 text-success">Document archived.</p>}
    {feedback?.notice && <p role="status" className="rounded-control bg-ivory-mist p-3">{feedback.notice}</p>}
    {feedback?.error && <p role="alert" className="rounded-control border border-error/30 bg-porcelain p-3 text-error">{feedback.error}</p>}
    {recovery && <section aria-label="Knowledge write recovery" className="space-y-3 rounded-card border border-silver-linen bg-porcelain p-4">
      <h2 className="text-lg font-semibold">Review previous change</h2>
      {cleanup || recovery.unavailable ? <>
        <p role="alert">{cleanup ? 'The server outcome is known. The recovery marker could not be cleared.'
          : 'Recovery storage is unavailable or invalid. Changes are blocked until it can be checked.'}</p>
        <Button variant="outline" onClick={checkStorage}>Check recovery storage</Button>
      </> : <>
        <p role="alert">A previous change has an unresolved outcome. No request will be replayed automatically.</p>
        <Button variant="outline" disabled={list.reviewedAttempt === recovery.attempt && list.status === 'loading'}
          onClick={() => { setAcknowledged(null); list.refresh(recovery.attempt) }}>Review current documents</Button>
        {reviewed && <>
          <p>A matching title or other metadata does not establish that the earlier ingestion succeeded. An absent document does not establish who archived it.</p>
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={acknowledged === recovery.attempt}
            onChange={(event) => setAcknowledged(event.target.checked ? recovery.attempt : null)} />
          <span>I understand the previous outcome is unresolved and another change could repeat it.</span></label>
          <Button variant="outline" disabled={acknowledged !== recovery.attempt} onClick={acknowledge}>Acknowledge unresolved outcome</Button>
        </>}
      </>}
    </section>}
    {rows.length > 0 && <div className="grid items-end gap-3 rounded-card border border-silver-linen bg-porcelain p-3 sm:grid-cols-[minmax(0,24rem)_1fr]">
      <Input label="Search documents" type="search" value={search} autoComplete="off" placeholder="Title, category or audience"
        onChange={(event) => setSearch(event.target.value)} />
      <p role="status" className="pb-1 text-sm text-accessible-muted">Showing {visibleRows.length} of {rows.length} active documents</p>
    </div>}
    {list.status === 'loading' && <LoadingState label="Loading knowledge documents…" />}
    {list.status === 'error' && <ErrorState title={permissionDenied(list.error) ? 'Knowledge access denied' : 'Unable to load knowledge'}
      message={recovery ? 'An authorized read must succeed before another change can be made.' : 'Refresh the list to check your current access.'}
      onRetry={() => list.refresh(list.reviewedAttempt)} />}
    {list.status === 'ready' && !visibleRows.length && <EmptyState
      title={rows.length > 0 ? 'No matching documents' : 'No active knowledge documents'}
      description={rows.length > 0 ? 'Search by title, category or audience.' : 'Add approved policy text to make it available for retrieval.'} />}
    {visibleRows.length > 0 && <DataTable columns={columns} caption="Knowledge documents"
      rows={visibleRows} getRowId={(row) => row._id} renderActions={canWrite ? (row) => <RowActions subject={row.title} primary={[
        { label: 'Archive', icon: Archive, onAction: (trigger) => open(trigger, row) },
      ]} /> : undefined} />}
    {dialog && <KnowledgeDialog row={dialog.row} blocked={!canWrite} pending={pending} onClose={close} onSend={save} />}
  </section>
}

export default function KnowledgePage() {
  const actorId = useSelector(({ auth }) => auth.status === 'authenticated' && auth.user?.role === 'admin' ? auth.user.id : null)
  return actorId ? <KnowledgeContent key={actorId} actorId={actorId} />
    : <ErrorState title="Administrator access required" message="Sign in as an administrator to manage knowledge documents." />
}

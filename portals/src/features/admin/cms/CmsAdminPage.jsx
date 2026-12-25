import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { NavLink, useParams } from 'react-router-dom'
import { Button } from '../../../shared/components/ui/Button.jsx'
import { DataTable } from '../../../shared/components/ui/DataTable.jsx'
import { Input } from '../../../shared/components/ui/Input.jsx'
import { Modal } from '../../../shared/components/ui/Modal.jsx'
import { Pagination } from '../../../shared/components/ui/Pagination.jsx'
import { Select } from '../../../shared/components/ui/Select.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { editorialKinds, isManagementId, listCms, loadActiveMedia, useAdminList, useAdminQuery, writeCms } from './api.js'

const labels = { pages: 'Pages', heroes: 'Heroes', gallery: 'Gallery', notices: 'Notices', events: 'Events',
  faqs: 'FAQs', settings: 'Settings', media: 'Media' }
const kinds = [...editorialKinds, 'media']
const choices = (...values) => values.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))
const imageKind = (kind) => kind === 'heroes' || kind === 'gallery'
const uploads = new Map()
const listeners = new Set()
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener) }

function setOperation(key, operation) {
  if (operation) uploads.set(key, operation)
  else uploads.delete(key)
  for (const listener of listeners) listener()
}

export default function CmsAdminPage() {
  const owner = useSelector((state) => state.auth.user?.id)
  const { kind = 'pages' } = useParams()
  if (!kinds.includes(kind)) return <ErrorState title="CMS collection unavailable" message="Select a supported collection." />
  return <Collection key={`${owner}:${kind}`} owner={owner} kind={kind} />
}

function Collection({ owner, kind }) {
  const { query, search, setSearch, filter, goToPage } = useAdminQuery()
  const [recordId, setRecordId] = useState('')
  const [idError, setIdError] = useState('')
  const [version, setVersion] = useState(0)
  const [dialog, setDialog] = useState(null)
  const [values, setValues] = useState({})
  const [file, setFile] = useState(null)
  const [mediaResult, setMediaResult] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [checking, setChecking] = useState(false)
  const mounted = useRef(false)
  const operationKey = `${owner}:${kind}`
  const previous = useSyncExternalStore(subscribe, () => uploads.get(operationKey))
  const result = useAdminList(listCms, kind, query, version)
  const isMedia = kind === 'media'
  const currentMedia = mediaResult?.version === version ? mediaResult : null
  const media = currentMedia?.rows
  const reload = () => setVersion((current) => current + 1)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (!imageKind(kind)) return undefined
    const controller = new AbortController()
    loadActiveMedia(controller.signal).then(
      (rows) => { if (!controller.signal.aborted) setMediaResult({ version, rows }) },
      () => { if (!controller.signal.aborted) setMediaResult({ version, failed: true }) },
    )
    return () => controller.abort()
  }, [kind, version])

  function open(mode, record) {
    setDialog({ mode, record })
    setValues({ status: 'draft', ...record, reason: '' })
    setFile(null)
    setError('')
    setAcknowledged(false)
  }

  async function inspect(operation) {
    if (!operation?.id || checking) return
    setChecking(true)
    try {
      const { rows } = await listCms(kind, { id: operation.id, status: 'all' })
      const row = rows.find(({ _id }) => _id === operation.id)
      const finding = row ? `The exact record is currently ${row.archived ? 'archived' : 'active'}.` : 'The exact record is unavailable.'
      if (uploads.get(operationKey) === operation) setOperation(operationKey, { ...operation, finding })
      if (mounted.current) reload()
    } catch {
      if (uploads.get(operationKey) === operation)
        setOperation(operationKey, { ...operation, finding: 'Reconciliation could not read the record.' })
    } finally {
      if (mounted.current) setChecking(false)
    }
  }

  function payloadFor(mode) {
    if (mode === 'archive' || mode === 'restore') {
      const reason = values.reason.trim()
      if (!reason || reason.length > 180) throw new Error('Enter a reason of 1 to 180 characters.')
      return { reason }
    }
    if (isMedia) {
      if (!file || !['image/png', 'image/jpeg'].includes(file.type) || file.size > 5_000_000)
        throw new Error('Choose a PNG or JPEG image no larger than 5 MB.')
      const body = new globalThis.FormData()
      body.append('file', file)
      return body
    }
    const fields = ['title', 'body', 'status', ...(kind === 'pages' ? ['slug'] : []),
      ...(kind === 'events' ? ['date'] : []), ...(imageKind(kind) ? ['imageId'] : [])]
    const body = Object.fromEntries(fields.map((field) => [field, values[field]?.trim()]))
    if (imageKind(kind) && (!media || !media.some(({ _id }) => _id === body.imageId)))
      throw new Error('Select an available active image.')
    if (fields.some((field) => !body[field])) throw new Error('Complete all fields.')
    return body
  }

  async function submit(event) {
    event.preventDefault()
    const existing = uploads.get(operationKey)
    if (checking || existing?.pending || (existing && !acknowledged)) return
    const { mode, record } = dialog
    let body
    try { body = payloadFor(mode) } catch (error) { setError(error.message); return }
    const operation = { id: record?._id, mode, pending: true }
    setOperation(operationKey, operation)
    setError('')
    setAcknowledged(false)
    try {
      await writeCms(kind, mode, record, body)
      setOperation(operationKey, null)
      if (mounted.current) {
        setDialog(null)
        setNotice(isMedia && mode === 'create' ? 'Image uploaded.' : 'Change saved.')
        reload()
      }
    } catch (error) {
      const current = error?.definitive ? null : {
        ...operation, pending: false,
        finding: isMedia && mode === 'create'
          ? 'The upload outcome could not be confirmed. A missing Media catalog record does not mean the provider upload failed. Reconcile the previous attempt before uploading the same file again.'
          : 'The change may have committed.',
      }
      setOperation(operationKey, current)
      if (mounted.current) {
        setError(error?.definitive ? error.message : 'Outcome unconfirmed.')
        if (current?.id) await inspect(current)
        else if (current) reload()
      }
    }
  }

  const busy = Boolean(previous?.pending)
  const mode = dialog?.mode
  const lifecycle = mode === 'archive' || mode === 'restore'
  const needsMedia = imageKind(kind) && dialog && !lifecycle
  const selectedImage = media?.some(({ _id }) => _id === values.imageId)
  const mediaFeedback = imageKind(kind) && (currentMedia?.failed
    ? <ErrorState title="Active media options unavailable" message="Retry to load the images available for selection."
      onRetry={reload} retryLabel="Retry active media" />
    : !media && <p role="status">Loading active media options…</p>)
  const field = (key, label, props = {}) => <Input label={label} value={values[key] ?? ''}
    onChange={(event) => setValues((value) => ({ ...value, [key]: event.target.value }))} required {...props} />
  const columns = [
    { key: isMedia ? 'url' : 'title', header: isMedia ? 'Image URL' : 'Title',
      render: (row) => <span className="break-all">{row[isMedia ? 'url' : 'title']}</span> },
    { key: 'archived', header: 'Visibility', render: (row) => row.archived ? 'Archived' : 'Active' },
    ...(!isMedia ? [{ key: 'status', header: 'Publication', render: (row) => row.status === 'published' ? 'Published' : 'Draft' }] : []),
    ...(kind === 'pages' ? [{ key: 'slug', header: 'Slug' }] : []),
    ...(kind === 'events' ? [{ key: 'date', header: 'Date' }] : []),
  ]
  return <section className="min-w-0 space-y-4">
    <nav aria-label="CMS collections" className="flex flex-wrap gap-3">
      {kinds.map((kind) => <NavLink key={kind} className="underline" to={`/admin/cms/${kind}`}>{labels[kind]}</NavLink>)}
    </nav>
    <h1 className="text-3xl font-semibold">{labels[kind]}</h1>
    <Button onClick={() => open('create')} disabled={busy || (imageKind(kind) && !media)}>
      {isMedia ? 'Upload image' : 'Add content'}
    </Button>
    {!needsMedia && mediaFeedback}
    {notice && <p role="status">{notice}</p>}
    {previous && <p role="status">{previous.pending ? 'Change pending.' : previous.finding}</p>}
    <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => {
      event.preventDefault()
      const id = recordId.trim()
      if (id && !isManagementId(id)) {
        setIdError('Use a 24-character hexadecimal ID.')
        return
      }
      setIdError('')
      filter('id', id)
    }}>
      <Input label="Record ID" value={recordId} onChange={(event) => setRecordId(event.target.value)} />
      <Button type="submit" variant="outline">Apply ID filter</Button>
    </form>
    {idError && <p role="alert">{idError}</p>}
    <div className="grid gap-3 sm:grid-cols-3">
      <Select label="Visibility" value={query.status ?? 'active'} options={choices('active', 'archived', 'all')} onChange={(event) => filter('status', event.target.value)} />
      <Select label="Sort" value={query.sort ?? 'newest'}
        options={[...choices('newest', 'oldest'), ...(!isMedia ? [{ value: 'titleAsc', label: 'Title' }] : []),
          ...(kind === 'events' ? [{ value: 'dateAsc', label: 'Date' }] : [])]} onChange={(event) => filter('sort', event.target.value)} />
      {!isMedia && <>
        <Input label={kind === 'pages' ? 'Search title or slug' : 'Search title'} maxLength={180} value={search}
          onChange={(event) => setSearch(event.target.value)} />
        <Select label="Publication filter" value={query.publication ?? ''} options={[{ value: '', label: 'Any' }, ...choices('draft', 'published')]}
          onChange={(event) => filter('publication', event.target.value)} />
      </>}
      {kind === 'events' && <>
        <Input label="From date" type="date" value={query.dateFrom ?? ''} onChange={(event) => filter('dateFrom', event.target.value)} />
        <Input label="To date" type="date" value={query.dateTo ?? ''} onChange={(event) => filter('dateTo', event.target.value)} />
      </>}
    </div>
    {result.status === 'error' ? <ErrorState title="Collection unavailable" message={result.error.message} onRetry={reload} /> : <>
      <DataTable caption={labels[kind]} rows={result.rows} columns={columns} getRowId={(row) => row._id}
        loading={result.status === 'loading'} renderActions={(row) => row.archived
          ? (isMedia || kind === 'settings' ? null : <Button onClick={() => open('restore', row)} disabled={busy}>Restore</Button>)
          : <div className="flex gap-2">
            {!isMedia && <Button variant="outline" onClick={() => open('edit', row)} disabled={busy || (imageKind(kind) && !media)}>Edit</Button>}
            <Button variant="destructive" onClick={() => open('archive', row)} disabled={busy}>Archive</Button>
          </div>} />
      {result.pagination && <Pagination pagination={result.pagination} onPageChange={goToPage} />}
    </>}
    <Modal open={Boolean(dialog)} title={mode === 'restore' ? 'Restore draft' : mode === 'archive' ? 'Archive record' :
      isMedia ? 'Upload image' : mode === 'edit' ? 'Edit content' : 'Add content'}
      onClose={() => { if (!busy) setDialog(null) }} dismissOnBackdrop={!busy} dismissOnEscape={!busy}>
      {dialog && <form className="space-y-3" onSubmit={submit}>
        {error && <p role="alert">{error}</p>}
        {previous && !previous.pending && <div>
          <p>{previous.finding}</p>
          {previous.id && <Button type="button" variant="outline" disabled={checking} onClick={() => void inspect(previous)}>Check previous outcome</Button>}
          <label className="flex gap-2"><input type="checkbox" checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)} />I reviewed the unresolved outcome and want to submit a new attempt.</label>
        </div>}
        {lifecycle ? <>
          {mode === 'restore' && <p>Restoration saves a draft. Publish it separately when ready.</p>}
          {field('reason', mode === 'restore' ? 'Restore reason' : 'Archive reason', { maxLength: 180 })}
        </> : isMedia ? <Input label="Image file" required type="file" accept="image/png,image/jpeg"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)} /> : <>
          {field('title', 'Title', { maxLength: 180 })}
          <label className="block space-y-1">
            <span>Body</span>
            <textarea className="portal-field min-h-28" required maxLength={2000} value={values.body ?? ''}
              onChange={(event) => {
                const body = event.target.value
                setValues((value) => ({ ...value, body }))
              }} />
          </label>
          <Select label="Publication" value={values.status} options={choices('draft', 'published')}
            onChange={(event) => setValues((value) => ({ ...value, status: event.target.value }))} />
          {kind === 'pages' && field('slug', 'Slug', { maxLength: 60, pattern: '[a-z0-9-]+' })}
          {kind === 'events' && field('date', 'Event date', { type: 'date' })}
          {needsMedia && mediaFeedback}
          {needsMedia && <Select label="Image" required disabled={!media} value={selectedImage ? values.imageId : ''}
            error={media && values.imageId && !selectedImage ? 'Select an available active image.' : undefined}
            options={[{ value: '', label: 'Select an active image' }, ...(media ?? []).map(({ _id, url }) => ({ value: _id, label: url }))]}
            onChange={(event) => setValues((value) => ({ ...value, imageId: event.target.value }))} />}
        </>}
        <Button type="submit" loading={busy} disabled={checking || (needsMedia && !selectedImage) || (Boolean(previous) && !acknowledged)}>
          {mode === 'restore' ? 'Restore' : mode === 'archive' ? 'Archive' : isMedia ? 'Upload' : 'Save content'}
        </Button>
      </form>}
    </Modal>
  </section>
}

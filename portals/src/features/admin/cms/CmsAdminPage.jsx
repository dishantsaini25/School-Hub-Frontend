import { Archive, ArchiveRestore, Eye, Pencil } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useSelector } from 'react-redux'
import { useParams } from 'react-router-dom'
import { Button, DataTable, Input, Modal, Pagination, RoutePills, RowActions, SearchableSelect, Select } from '../../../shared/components/ui/index.js'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import {
  editorialKinds, isManagementId, listCms, loadActiveMedia, readSetting, reconcileSetting,
  settingChanges, settingFields, useAdminList, useAdminQuery, writeCms,
} from './api.js'
import { clearSettingsMarker, readSettingsMarker, startSettingsMarker } from './settingsRecovery.js'
import CmsDetail from './CmsDetail.jsx'
import MediaPreview from './MediaPreview.jsx'

const labels = { pages: 'Pages', heroes: 'Heroes', gallery: 'Gallery', notices: 'Notices', events: 'Events',
  faqs: 'FAQs', settings: 'Settings', media: 'Media' }
const descriptions = {
  pages: 'Manage page content for the school website.',
  heroes: 'Manage featured images and text on the home page.',
  gallery: 'Manage photos and captions shown in the public gallery.',
  notices: 'Manage announcements published on the school website.',
  events: 'Manage event dates and descriptions.',
  faqs: 'Manage answers to frequently asked questions.',
  settings: 'Manage shared school information used on the website.',
  media: 'Upload, preview, and archive website images.',
}
const kinds = [...editorialKinds, 'media']
const collectionLinks = kinds.map((kind) => ({ to: '/admin/cms/' + kind, label: labels[kind] }))
const choices = (...values) => values.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))
const imageKind = (kind) => kind === 'heroes' || kind === 'gallery'
const uploads = new Map()
const listeners = new Set()
const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener) }
const initializedSettings = new Set()
const storagePending = {}
const storageBlocked = {}
const editableResolutions = ['active', 'matching', 'different']
const settingFindings = {
  active: 'The setting is currently active.',
  matching: 'Current values match your attempted changes. The original save outcome is unconfirmed.',
  different: 'Current values differ from your attempted changes.',
  archived: 'This setting is now archived.',
  missing: 'No setting with this ID was found.',
  failed: 'Could not verify the current setting. Check again before making another change.',
}

function setOperation(key, operation) {
  if (operation) uploads.set(key, operation)
  else uploads.delete(key)
  for (const listener of listeners) listener()
}

function restoreSettingsProtection(owner, key, previousOperation) {
  let operation = previousOperation
  try {
    const marker = readSettingsMarker(owner)
    if (marker) operation = { id: marker.id, marker }
  } catch {
    operation = storageBlocked
  }
  initializedSettings.add(key)
  setOperation(key, operation)
  return operation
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
  const [selection, setSelection] = useState(null)
  const [values, setValues] = useState({})
  const [imageSearch, setImageSearch] = useState('')
  const [file, setFile] = useState(null)
  const [mediaResult, setMediaResult] = useState(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [checking, setChecking] = useState(false)
  const [detailId, setDetailId] = useState(null)
  const [detailError, setDetailError] = useState('')
  const settingsRequest = useRef(null)
  const opener = useRef(null)
  const addButton = useRef(null)
  const mounted = useRef(false)
  const operationKey = `${owner}:${kind}`
  const isSettings = kind === 'settings'
  const previous = useSyncExternalStore(subscribe, () => isSettings && !initializedSettings.has(operationKey)
    ? storagePending : uploads.get(operationKey))
  const storageUnavailable = previous === storageBlocked || previous === storagePending
  const result = useAdminList(listCms, kind, query, version)
  const detail = selection?.query === query && selection.version === version
    ? result.rows.find((row) => row._id === selection.id) : null
  const isMedia = kind === 'media'
  const mode = dialog?.mode
  const needsMedia = imageKind(kind) && (mode === 'create' || mode === 'edit')
  const currentMedia = mediaResult?.version === version ? mediaResult : null
  const media = currentMedia?.rows
  const reload = () => setVersion((current) => current + 1)

  useEffect(() => {
    if (isSettings && !initializedSettings.has(operationKey)) restoreSettingsProtection(owner, operationKey)
  }, [isSettings, owner, operationKey])
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      settingsRequest.current?.abort()
    }
  }, [])
  useEffect(() => {
    if (!needsMedia || currentMedia) return
    const controller = new AbortController()
    loadActiveMedia(controller.signal).then(
      (rows) => { if (!controller.signal.aborted) setMediaResult({ version, rows }) },
      () => { if (!controller.signal.aborted) setMediaResult({ version, failed: true }) },
    )
    return () => controller.abort()
  }, [needsMedia, version, currentMedia])

  useEffect(() => {
    if (dialog || detail || detailId || !opener.current) return
    const trigger = opener.current.isConnected ? opener.current : addButton.current
    opener.current = null
    trigger?.focus()
  }, [dialog, detail, detailId])

  function open(mode, record) {
    settingsRequest.current?.abort()
    setDetailId(null)
    setDetailError('')
    setDialog({ mode, record })
    setValues({ status: 'draft', ...record, reason: '' })
    setFile(null)
    setImageSearch('')
    setError('')
    setAcknowledged(false)
  }

  async function editSetting(id, recovery) {
    const previousOperation = uploads.get(operationKey)
    if (storageUnavailable || previousOperation?.pending ||
        (recovery ? previousOperation !== recovery || !acknowledged || !editableResolutions.includes(recovery.resolution)
          : previousOperation?.marker)) return
    settingsRequest.current?.abort()
    const controller = new AbortController()
    settingsRequest.current = controller
    setDetailId(id)
    setDetailError('')
    try {
      const record = await readSetting(id, controller.signal)
      if (controller.signal.aborted || uploads.get(operationKey) !== previousOperation) return
      if (recovery) {
        clearSettingsMarker(owner, recovery.marker)
        setOperation(operationKey, null)
      }
      open('edit', record)
    } catch (error) {
      if (controller.signal.aborted) return
      setDetailError(error.status === 404
        ? 'This setting is missing or archived. Refresh the collection before editing.'
        : 'Could not load current settings. Try opening the setting again.')
      if (recovery && uploads.get(operationKey) === recovery) {
        setAcknowledged(false)
        setOperation(operationKey, { ...recovery, resolution: 'failed', record: undefined })
      }
      reload()
    } finally {
      if (settingsRequest.current === controller) {
        settingsRequest.current = null
        setDetailId(null)
      }
    }
  }

  async function inspectSetting(operation) {
    if (uploads.get(operationKey) !== operation || operation.pending || settingsRequest.current) return
    const controller = new AbortController()
    settingsRequest.current = controller
    setChecking(true)
    setAcknowledged(false)
    const checkingOperation = { ...operation, resolution: undefined, record: undefined }
    setOperation(operationKey, checkingOperation)
    try {
      const finding = await reconcileSetting(operation.id, operation.changes, controller.signal)
      if (controller.signal.aborted || uploads.get(operationKey) !== checkingOperation) return
      setOperation(operationKey, { ...checkingOperation, ...finding })
      reload()
    } catch {
      if (!controller.signal.aborted && uploads.get(operationKey) === checkingOperation)
        setOperation(operationKey, { ...checkingOperation, resolution: 'failed' })
    } finally {
      if (!controller.signal.aborted) {
        settingsRequest.current = null
        setChecking(false)
      }
    }
  }

  function dismissSettingRecovery(recovery) {
    if (!acknowledged || uploads.get(operationKey) !== recovery || settingsRequest.current ||
        !['missing', 'archived'].includes(recovery.resolution)) return
    try {
      clearSettingsMarker(owner, recovery.marker)
      setOperation(operationKey, null)
    } catch {
      setDetailError('Could not clear settings recovery protection. Check current settings before trying again.')
      setOperation(operationKey, { ...recovery, resolution: 'failed', record: undefined })
    }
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
    if (storageUnavailable || checking || existing?.pending || existing?.marker || (existing && !acknowledged)) return
    const { mode, record } = dialog
    const settingsEdit = kind === 'settings' && mode === 'edit'
    let body
    let marker
    try {
      body = settingsEdit ? settingChanges(record, values) : payloadFor(mode)
      if (settingsEdit && !Object.keys(body).length) return
    } catch (error) { setError(error.message); return }
    if (settingsEdit) {
      try {
        marker = startSettingsMarker(owner, record._id)
      } catch {
        const restored = restoreSettingsProtection(owner, operationKey, existing)
        const message = 'Could not establish settings recovery protection. The save was not sent.'
        if (restored?.marker || restored === storageBlocked) {
          setDialog(null)
          setAcknowledged(false)
          setDetailError(message)
        } else {
          setError(message)
        }
        return
      }
    }
    const operation = { id: record?._id, mode, pending: true, ...(settingsEdit && { changes: body, marker }) }
    setOperation(operationKey, operation)
    setError('')
    setAcknowledged(false)
    try {
      await writeCms(kind, mode, record, body)
      if (marker) clearSettingsMarker(owner, marker)
      setOperation(operationKey, null)
      if (mounted.current) {
        setDialog(null)
        setNotice(isMedia && mode === 'create' ? 'Image uploaded.' : 'Change saved.')
        reload()
      }
    } catch (error) {
      let definitive = error?.definitive && !(settingsEdit && error.status === 409)
      if (definitive && marker) {
        try { clearSettingsMarker(owner, marker) } catch { definitive = false }
      }
      const current = definitive ? null : {
        ...operation, pending: false,
        finding: isMedia && mode === 'create'
          ? 'The upload outcome could not be confirmed. A missing Media catalog record does not mean the provider upload failed. Reconcile the previous attempt before uploading the same file again.'
          : 'The change may have committed.',
      }
      setOperation(operationKey, current)
      if (mounted.current) {
        setError(definitive ? error.message : 'Outcome unconfirmed.')
        if (current?.marker) {
          setDialog(null)
          await inspectSetting(current)
        } else if (current?.id) await inspect(current)
        else if (current) reload()
      }
    }
  }

  const busy = Boolean(previous?.pending)
  const recovery = previous?.marker && !busy ? previous : null
  const mutationsBlocked = busy || storageUnavailable || Boolean(recovery)
  const resolved = recovery?.resolution && recovery.resolution !== 'failed'
  const canReloadSetting = editableResolutions.includes(recovery?.resolution)
  const settingsEdit = kind === 'settings' && mode === 'edit'
  const unchanged = settingsEdit && settingFields.every((key) => values[key]?.trim() === dialog.record[key])
  const lifecycle = mode === 'archive' || mode === 'restore'
  const selectedImage = media?.find(({ _id }) => _id === values.imageId)
  const imageOption = ({ _id, url }) => ({ value: _id, label: _id + ' / ' + url })
  const imageOptions = (media ?? []).filter(({ _id, url }) =>
    (_id + ' ' + url).toLowerCase().includes(imageSearch.trim().toLowerCase())).slice(0, 30).map(imageOption)
  const mediaFeedback = imageKind(kind) && (currentMedia?.failed
    ? <ErrorState title="Active media options unavailable" message="Retry to load the images available for selection."
      onRetry={reload} retryLabel="Retry active media" />
    : !media && <p role="status">Loading active media options…</p>)
  const field = (key, label, props = {}) => <Input label={label} value={values[key] ?? ''}
    onChange={(event) => setValues((value) => ({ ...value, [key]: event.target.value }))} required {...props} />
  const columns = [
    ...(isMedia ? [
      { key: 'preview', header: 'Preview', render: (row) => <MediaPreview key={row.url} media={row} lazy /> },
      { key: '_id', header: 'Record ID' },
    ] : []),
    { key: isMedia ? 'url' : 'title', header: isMedia ? 'Image URL' : 'Title',
      render: (row) => <span className="break-all">{row[isMedia ? 'url' : 'title']}</span> },
    { key: 'archived', header: 'Visibility', render: (row) => <span className="whitespace-nowrap">{row.archived ? 'Archived' : 'Active'}</span> },
    ...(!isMedia ? [{ key: 'status', header: 'Publication', render: (row) => <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${row.status === 'published'
      ? 'bg-scholar-teal/10 text-scholar-teal' : 'bg-ivory-mist text-accessible-muted'}`}>{row.status === 'published' ? 'Published' : 'Draft'}</span> }] : []),
    ...(kind === 'pages' ? [{ key: 'slug', header: 'Slug' }] : []),
    ...(kind === 'events' ? [{ key: 'date', header: 'Date' }] : []),
    ...(isMedia ? [
      { key: 'archiveReason', header: 'Archive reason', render: (row) => <span className="wrap-anywhere">{row.archiveReason}</span> },
      { key: 'createdAt', header: 'Created (UTC)', render: (row) => row.createdAt && <time dateTime={row.createdAt}>{row.createdAt}</time> },
      { key: 'updatedAt', header: 'Updated (UTC)', render: (row) => row.updatedAt && <time dateTime={row.updatedAt}>{row.updatedAt}</time> },
    ] : []),
  ]
  return <section className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold sm:text-3xl">{labels[kind]}</h1>
        <p className="text-sm text-accessible-muted">{descriptions[kind]}</p>
      </div>
      <Button ref={addButton} onClick={(event) => { opener.current = event.currentTarget; open('create') }}
        disabled={mutationsBlocked}>
        {isMedia ? 'Upload image' : 'Add content'}
      </Button>
    </header>
    <RoutePills label="CMS collections" links={collectionLinks} />
    {notice && <p role="status">{notice}</p>}
    {previous && !recovery && !storageUnavailable && <p role="status">{previous.pending ? 'Change pending.' : previous.finding}</p>}
    {previous === storageBlocked && <ErrorState title="Settings changes are locked"
      message="Settings recovery storage could not be read. Existing settings are available to view."
      onRetry={() => restoreSettingsProtection(owner, operationKey)} retryLabel="Check recovery storage" />}
    {detailId && <p role="status">Loading current settings…</p>}
    {detailError && <p role="alert">{detailError}</p>}
    {recovery && <section className="space-y-2" aria-label="Settings save recovery">
      <p role="status">{checking ? 'Checking the current setting…'
        : settingFindings[recovery.resolution] ?? 'The previous save outcome needs to be checked.'}</p>
      {!recovery.changes && <p>The original save outcome cannot be determined after reloading this page.</p>}
      {recovery.changes && <details>
        <summary>Review attempted changes</summary>
        <dl>{Object.entries(recovery.changes).map(([key, value]) => <div key={key}>
          <dt className="capitalize">{key}</dt><dd className="whitespace-pre-wrap wrap-anywhere">{value}</dd>
        </div>)}</dl>
      </details>}
      {!recovery.changes && recovery.record && <dl aria-label="Current setting">
        {settingFields.map((key) => <div key={key}>
          <dt className="capitalize">{key}</dt>
          <dd className="whitespace-pre-wrap wrap-anywhere">{recovery.record[key]}</dd>
        </div>)}
      </dl>}
      <Button variant="outline" disabled={checking || Boolean(detailId)}
        onClick={() => void inspectSetting(recovery)}>Check current setting</Button>
      {resolved && !checking && <>
        <label className="flex gap-2"><input type="checkbox" checked={acknowledged} disabled={Boolean(detailId)}
          onChange={(event) => setAcknowledged(event.target.checked)} />I reviewed the previous attempt.</label>
        {canReloadSetting ? <Button disabled={!acknowledged || Boolean(detailId)}
          onClick={() => void editSetting(recovery.id, recovery)}>Reload current settings</Button>
          : <Button disabled={!acknowledged} onClick={() => dismissSettingRecovery(recovery)}>Dismiss previous attempt</Button>}
      </>}
    </section>}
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
      <Input label="Record ID" type="search" error={idError} value={recordId}
        onChange={(event) => { setRecordId(event.target.value); setIdError('') }} />
      <Button type="submit" variant="outline">Apply ID filter</Button>
    </form>
    <div className="grid gap-3 rounded-card border border-silver-linen bg-porcelain p-3 sm:grid-cols-2 xl:grid-cols-4">
      <Select label="Visibility" value={query.status ?? 'active'} options={choices('active', 'archived', 'all')} onChange={(event) => filter('status', event.target.value)} />
      <Select label="Sort" value={query.sort ?? 'newest'}
        options={[...choices('newest', 'oldest'), ...(!isMedia ? [{ value: 'titleAsc', label: 'Title' }] : []),
          ...(kind === 'events' ? [{ value: 'dateAsc', label: 'Date' }] : [])]} onChange={(event) => filter('sort', event.target.value)} />
      {!isMedia && <>
        <Input label={kind === 'pages' ? 'Search title or slug' : 'Search title'} type="search" maxLength={180} value={search}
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
        loading={result.status === 'loading'} renderActions={(row) => {
          const subject = isMedia ? 'image ' + row._id : row.title + ' (' + row._id + ')'
          const action = (label, icon, callback, disabled) => ({
            label, icon, disabled, destructive: label === 'Archive',
            onAction: (trigger) => { opener.current = trigger; callback() },
          })
          const primary = []
          if (!isMedia) primary.push(action('View details', Eye, () => setSelection({ id: row._id, query, version })))
          if (row.archived) {
            if (!isMedia && !isSettings) primary.push(action('Restore', ArchiveRestore, () => open('restore', row), busy))
          } else {
            if (!isMedia) primary.push(action('Edit', Pencil, () => {
              if (isSettings) void editSetting(row._id)
              else open('edit', row)
            }, mutationsBlocked || detailId === row._id))
            primary.push(action('Archive', Archive, () => open('archive', row), mutationsBlocked))
          }
          return <RowActions subject={subject} primary={primary} />
        }} />
      {result.pagination && <Pagination pagination={result.pagination} onPageChange={goToPage} />}
    </>}
    <Modal open={Boolean(detail)} title="Content details" onClose={() => setSelection(null)}>
      {detail && <CmsDetail key={detail._id} kind={kind} id={detail._id} archived={detail.archived} />}
    </Modal>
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
          {kind === 'settings' && <p>Archived settings cannot currently be restored through the application.</p>}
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
          {kind === 'settings' && (values.status === 'published' || dialog.record?.status === 'published') &&
            <p role="status">{dialog.record?.status === 'published'
              ? 'Saving changes to this published setting may affect public content immediately.'
              : 'Publishing this setting makes it visible to the public immediately.'}</p>}
          {kind === 'pages' && field('slug', 'Slug', { maxLength: 60, pattern: '[a-z0-9-]+' })}
          {kind === 'events' && field('date', 'Event date', { type: 'date' })}
          {needsMedia && mediaFeedback}
          {needsMedia && <>
            <SearchableSelect label="Image" disabled={!media} value={values.imageId}
              selectedOption={selectedImage && imageOption(selectedImage)} search={imageSearch}
              onSearchChange={setImageSearch} options={imageOptions} emptyMessage="No matching active images"
              onChange={(imageId) => setValues((value) => ({ ...value, imageId }))} />
            {media && values.imageId && !selectedImage && <p role="alert" className="text-sm text-error">Select an available active image.</p>}
            {selectedImage && <MediaPreview key={selectedImage.url} media={selectedImage} />}
          </>}
        </>}
        <Button type="submit" loading={busy} disabled={checking || unchanged || (needsMedia && !selectedImage) || (Boolean(previous) && !acknowledged)}>
          {mode === 'restore' ? 'Restore' : mode === 'archive' ? 'Archive' : isMedia ? 'Upload' : 'Save content'}
        </Button>
      </form>}
    </Modal>
  </section>
}

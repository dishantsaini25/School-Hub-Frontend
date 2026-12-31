import { useId, useRef, useState } from 'react'
import { Button, Input, Modal, SearchableSelect } from '../../../shared/components/ui/index.js'
import { audiences, categories, prepareArchive, prepareIngestion } from './data.js'

function SearchField({ label, options, value, onChange, error }) {
  const errorId = useId()
  const [search, setSearch] = useState('')
  const visible = options.filter((option) => option.label.toLowerCase().includes(search.trim().toLowerCase()))
  return <fieldset className="min-w-0 space-y-1" aria-label={`${label} selection`} aria-describedby={error ? errorId : undefined}>
    <SearchableSelect label={label} options={visible} value={value} selectedOption={options.find((option) => option.value === value)}
      search={search} onSearchChange={(next) => { setSearch(next); onChange('') }}
      onChange={(next) => { onChange(next); setSearch('') }} />
    {error && <p id={errorId} className="text-sm text-error" role="alert">{error}</p>}
  </fieldset>
}

export default function KnowledgeDialog({ row, blocked, pending, onClose, onSend }) {
  const [fields, setFields] = useState({ title: '', category: '', audience: '', text: '', approved: false })
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState({})
  const [review, setReview] = useState(null)
  const textId = useId()
  const approvalId = useId()
  const titleInput = useRef(null)
  const reasonInput = useRef(null)
  const cancelButton = useRef(null)
  const titleLength = fields.title.trim().length
  const textLength = fields.text.trim().length

  function change(field, value) {
    setFields((current) => field === 'approved' ? { ...current, approved: value }
      : { ...current, [field]: value, approved: false })
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  function submit(event) {
    event.preventDefault()
    if (blocked || pending) return
    if (row) {
      const validated = prepareArchive(reason)
      setErrors({ reason: validated.error })
      if (validated.payload) onSend(validated.payload)
      return
    }
    const validated = prepareIngestion(fields)
    setErrors(validated.errors)
    if (validated.payload) setReview(validated.payload)
  }

  if (review) return <Modal key="confirm" open title="Confirm ingestion" onClose={onClose} initialFocusRef={cancelButton}
    description="This sends the approved document for processing and adds it to the knowledge base for the selected audience."
    dismissOnBackdrop={!pending} dismissOnEscape={!pending} footer={<>
      <Button ref={cancelButton} variant="outline" onClick={() => setReview(null)} disabled={pending}>Back to form</Button>
      <Button onClick={() => onSend(review)} disabled={blocked} loading={pending}>Confirm ingestion</Button>
    </>}>
    <dl className="space-y-2 [overflow-wrap:anywhere]">
      <div><dt className="font-semibold">Title</dt><dd>{review.title}</dd></div>
      <div><dt className="font-semibold">Category</dt><dd>{categories.find(({ value }) => value === review.category).label}</dd></div>
      <div><dt className="font-semibold">Audience</dt><dd>{audiences.find(({ value }) => value === review.audience).label}</dd></div>
      <div><dt className="font-semibold">Policy text length</dt><dd>{review.text.length} characters</dd></div>
    </dl>
    {pending && <p role="status" className="mt-3 rounded-control bg-ivory-mist p-3 text-sm">Submitting approved document…</p>}
  </Modal>

  return <Modal key="form" open title={row ? 'Archive knowledge document' : 'Add knowledge document'} onClose={onClose}
    description={row ? 'Archiving removes this document from active retrieval. Enter a reason to confirm.' : 'Use approved policy text without personal or sensitive information.'}
    initialFocusRef={row ? reasonInput : titleInput} dismissOnBackdrop={!pending} dismissOnEscape={!pending}>
    <form noValidate onSubmit={submit} className="space-y-4">
      {row ? <>
        <dl className="grid gap-x-4 gap-y-2 rounded-control bg-ivory-mist p-3 text-sm [overflow-wrap:anywhere] sm:grid-cols-[6rem_minmax(0,1fr)]">
          <dt className="font-semibold">Document</dt><dd>{row.title}</dd>
          <dt className="font-semibold">Category</dt><dd>{categories.find(({ value }) => value === row.category).label}</dd>
          <dt className="font-semibold">Audience</dt><dd>{audiences.find(({ value }) => value === row.audience).label}</dd>
        </dl>
        <Input ref={reasonInput} label="Archive reason" required value={reason} error={errors.reason} disabled={pending}
          helperText="Use 1 to 180 characters."
          onChange={(event) => { setReason(event.target.value); setErrors({}) }} />
      </> : <>
        <Input ref={titleInput} label="Title" required value={fields.title} error={errors.title}
          helperText={`${titleLength} / 180 characters`}
          onChange={(event) => change('title', event.target.value)} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SearchField label="Category" options={categories} value={fields.category} onChange={(value) => change('category', value)} error={errors.category} />
          <SearchField label="Audience" options={audiences} value={fields.audience} onChange={(value) => change('audience', value)} error={errors.audience} />
        </div>
        <div className="space-y-1">
          <label htmlFor={textId} className="block text-sm font-semibold">Policy text</label>
          <textarea id={textId} required value={fields.text} onChange={(event) => change('text', event.target.value)}
            className="portal-field min-h-32 w-full resize-y [overflow-wrap:anywhere]" aria-invalid={Boolean(errors.text) || undefined}
            aria-describedby={`${textId}-help${errors.text ? ` ${textId}-error` : ''}`} />
          <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
            <p id={`${textId}-help`} className="text-accessible-muted">Use 10 to 12,000 characters.</p>
            <p className={textLength > 12000 ? 'font-medium text-error' : 'text-accessible-muted'}>{textLength} / 12,000 characters</p>
          </div>
          {errors.text && <p id={`${textId}-error`} className="text-sm text-error" role="alert">{errors.text}</p>}
        </div>
        <label className="flex items-start gap-2">
          <input id={approvalId} type="checkbox" required checked={fields.approved} className="mt-1"
            aria-invalid={Boolean(errors.approved) || undefined} aria-describedby={errors.approved ? `${approvalId}-error` : undefined}
            onChange={(event) => change('approved', event.target.checked)} />
          <span>I confirm this document is approved for the selected audience.</span>
        </label>
        {errors.approved && <p id={`${approvalId}-error`} className="text-sm text-error" role="alert">{errors.approved}</p>}
      </>}
      {pending && <p role="status" className="rounded-control bg-ivory-mist p-3 text-sm">Archiving document…</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-silver-linen pt-4">
        <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
        <Button type="submit" variant={row ? 'destructive' : 'primary'} disabled={blocked} loading={pending}>
          {row ? 'Confirm archive' : 'Review ingestion'}
        </Button>
      </div>
    </form>
  </Modal>
}

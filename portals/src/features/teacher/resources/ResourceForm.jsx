import { useId, useState } from 'react'
import { Button, Input, SearchableSelect } from '../../../shared/components/ui/index.js'
import { prepareResource, safeResourceLink } from './data.js'

export default function ResourceForm({ mode, resource, options, onSave, onCancel, pending }) {
  const id = useId()
  const [fields, setFields] = useState(() => ({ title: resource?.title ?? '', description: resource?.description ?? '',
    url: safeResourceLink(resource?.url) ?? '', reason: '' }))
  const [pairValue, setPairValue] = useState('')
  const [search, setSearch] = useState('')
  const [errors, setErrors] = useState({})
  const pair = options.find(({ value }) => value === pairValue)
  const selected = options.filter(({ label }) => label.toLowerCase().includes(search.trim().toLowerCase()))

  function change(event) {
    const { name, value } = event.target
    setFields((current) => ({ ...current, [name]: value }))
    setErrors((current) => ({ ...current, [name]: undefined, form: undefined }))
  }

  function submit(event) {
    event.preventDefault()
    if (pending) return
    const result = prepareResource(mode, fields, pair, resource)
    setErrors(result.errors)
    if (!Object.keys(result.errors).length) onSave(result.payload)
  }

  const archive = mode === 'archive'
  const label = archive ? 'Confirm archive' : mode === 'edit' ? 'Save changes' : 'Create resource'
  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      {archive ? (
        <Input label="Archive reason" name="reason" required value={fields.reason} onChange={change}
          error={errors.reason} disabled={pending} />
      ) : (
        <>
          {mode === 'create' && (
            <div className="space-y-1">
              <SearchableSelect label="Allocated section and subject" value={pairValue} selectedOption={pair}
                options={selected} search={search} onSearchChange={(value) => { setSearch(value); setPairValue('') }} disabled={pending}
                onChange={(value) => { setPairValue(value); setSearch(''); setErrors((current) => ({ ...current, scope: undefined })) }} />
              {errors.scope && <p role="alert" className="text-sm text-error">{errors.scope}</p>}
            </div>
          )}
          <Input label="Title" name="title" required value={fields.title} onChange={change} error={errors.title} disabled={pending} />
          <div className="space-y-1">
            <label htmlFor={`${id}-description`} className="block text-sm font-semibold">Description</label>
            <textarea id={`${id}-description`} name="description" required value={fields.description} onChange={change}
              disabled={pending} className="portal-field min-h-28 w-full" aria-invalid={Boolean(errors.description) || undefined}
              aria-describedby={errors.description ? `${id}-description-error` : undefined} />
            {errors.description && <p id={`${id}-description-error`} className="text-sm text-error">{errors.description}</p>}
          </div>
          <Input label="HTTPS URL (optional)" name="url" type="url" value={fields.url} onChange={change} disabled={pending}
            error={errors.url} helperText={mode === 'edit' && resource.url
              ? 'Leaving this blank keeps the saved link. Enter a new HTTPS link to replace it.'
              : 'Use an HTTPS link without a username or password.'} />
        </>
      )}
      {errors.form && <p role="alert" className="text-sm text-error">{errors.form}</p>}
      <div className="flex flex-wrap justify-end gap-2 border-t border-silver-linen pt-4">
        <Button variant="outline" onClick={onCancel} disabled={pending}>Cancel</Button>
        <Button type="submit" variant={archive ? 'destructive' : 'primary'} loading={pending}>{label}</Button>
      </div>
    </form>
  )
}

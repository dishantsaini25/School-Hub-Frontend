import { useEffect, useState } from 'react'
import { SearchableSelect } from '../../../shared/components/ui/index.js'
import { accountSearchLimit, listAccounts, readAccount } from '../accounts/api.js'

const searchLimit = 20
const clearOption = { value: '', label: 'Any' }
const labelOf = ({ name, code, email }) => `${name} · ${code || email}`
const optionFor = (row) => ({ value: row._id, label: labelOf(row) })

export default function AccountPicker({ scope, label, value, onChange, disabled, allowClear = false, error }) {
  const [query, setQuery] = useState({ search: '', revision: 0 })
  const [settled, setSettled] = useState(null)
  const [choice, setChoice] = useState(null)
  const [verified, setVerified] = useState(null)
  const { search, revision } = query
  const q = search.trim()
  const tooLong = q.length > accountSearchLimit
  const state = settled?.scope === scope && settled.revision === revision ? settled : null
  const options = state?.options ?? []
  const selected = choice?.value === value ? choice : verified?.value === value ? verified : undefined

  function changeSearch(next) {
    setQuery((previous) => ({
      search: next,
      revision: previous.revision + Number(previous.search.trim() !== next.trim()),
    }))
  }

  useEffect(() => {
    if (disabled || tooLong) return
    const controller = new AbortController()
    const timer = globalThis.setTimeout(() => {
      listAccounts(scope, { q, limit: searchLimit, signal: controller.signal }).then(
        ({ rows, pagination }) => {
          if (!controller.signal.aborted) setSettled({ scope, revision, options: rows.map(optionFor),
            truncated: pagination.total > searchLimit })
        },
        () => { if (!controller.signal.aborted) setSettled({ scope, revision, error: 'Could not load matching accounts.' }) },
      )
    }, 250)
    return () => { globalThis.clearTimeout(timer); controller.abort() }
  }, [scope, q, revision, disabled, tooLong])

  useEffect(() => {
    if (!value || choice?.value === value) return
    const controller = new AbortController()
    readAccount(scope, value, controller.signal, { status: 'all' }).then(
      (row) => { if (!controller.signal.aborted) setVerified(optionFor(row)) },
      () => { if (!controller.signal.aborted) setVerified({ value, label: 'Account unavailable' }) },
    )
    return () => controller.abort()
  }, [scope, value, choice])

  return (
    <div className="min-w-0 space-y-1">
      <SearchableSelect label={label} value={value} selectedOption={selected} search={search}
        onSearchChange={changeSearch} options={allowClear ? [clearOption, ...options] : options}
        error={tooLong ? 'Search must be 180 characters or fewer.' : state?.error}
        loading={!disabled && !tooLong && !state} disabled={disabled}
        onChange={(id, option) => { setChoice(option); changeSearch(''); onChange(id) }} />
      {!disabled && state?.error && <p role="alert" className="text-sm text-error">{state.error}</p>}
      {!disabled && state?.error && <button type="button" className="portal-button"
        onClick={() => setQuery((previous) => ({ ...previous, revision: previous.revision + 1 }))}>Retry {label.toLowerCase()} search</button>}
      {!disabled && allowClear && state?.options?.length === 0 && <p role="status" className="text-sm text-accessible-muted">No matching accounts.</p>}
      {!disabled && state?.truncated && <p className="text-xs text-accessible-muted">Showing up to 20 matches. Refine the search for more specific results.</p>}
      {allowClear && value && <button type="button" className="portal-button" disabled={disabled}
        onClick={() => { changeSearch(''); onChange('') }}>Clear {label.toLowerCase()}</button>}
      {error && <p role="alert" className="text-sm text-error">{error}</p>}
    </div>
  )
}

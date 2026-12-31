import { X } from 'lucide-react'
import { useRef, useState } from 'react'
import { useField } from '../../hooks/useField.js'

export function SearchableSelect({
  label, value, selectedOption, onChange, search, onSearchChange, options,
  loading = false, error, validationError, emptyMessage = 'No matching options', disabled = false,
}) {
  const { controlId: id, errorId } = useField(undefined, undefined, validationError)
  const input = useRef(null)
  const [open, setOpen] = useState(false)
  const [activeValue, setActiveValue] = useState(null)
  const visible = open && !disabled
  const selected = options.find((option) => option.value === value) ??
    (selectedOption?.value === value ? selectedOption : undefined)
  const available = loading || error ? [] : options.filter((option) => !option.disabled)
  const active = visible ? available.find((option) => option.value === activeValue) : undefined
  const optionId = (option) => `${id}-option-${options.indexOf(option)}`

  function close() {
    setOpen(false)
    setActiveValue(null)
  }

  function select(option) {
    close()
    onChange(option.value, option)
  }

  function handleKey(event) {
    if (event.key === 'Escape' && visible) {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      const current = available.indexOf(active)
      const next = event.key === 'ArrowDown'
        ? (current + 1) % available.length
        : (current <= 0 ? available.length - 1 : current - 1)
      setActiveValue(available[next]?.value ?? null)
    } else if (event.key === 'Enter' && visible) {
      event.preventDefault()
      if (active) select(active)
    }
  }

  return (
    <div className="relative min-w-0 space-y-2" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) close()
    }}>
      <label htmlFor={id} className="block text-sm font-semibold text-royal-midnight">{label}</label>
      {selected && <p id={`${id}-selected`} className="break-words text-sm text-accessible-muted">Selected: {selected.label}</p>}
      <div className="relative">
        <input ref={input} id={id} role="combobox" aria-autocomplete="list" aria-expanded={visible}
          aria-controls={`${id}-list`} aria-activedescendant={active && optionId(active)}
          aria-invalid={Boolean(validationError) || undefined}
          aria-describedby={[selected && `${id}-selected`, validationError && errorId].filter(Boolean).join(' ') || undefined}
          className={`portal-field ${search && !disabled ? 'pr-12' : ''}`} type="text" autoComplete="off"
          disabled={disabled} value={search} onClick={() => setOpen(true)} onKeyDown={handleKey}
          onChange={(event) => {
            setOpen(true)
            setActiveValue(null)
            onSearchChange(event.target.value)
          }} />
        {search && !disabled && <button type="button" aria-label={`Clear search for ${label.toLowerCase()}`}
          className="portal-icon-action absolute top-1/2 right-0 -translate-y-1/2"
          onClick={() => {
            input.current.focus()
            setOpen(true)
            setActiveValue(null)
            onSearchChange('')
          }}><X aria-hidden="true" className="size-4" /></button>}
      </div>
      {validationError && <p id={errorId} className="text-sm font-medium text-error">{validationError}</p>}
      <div hidden={!visible} className="absolute inset-x-0 top-full z-10 mt-1 rounded-control border border-silver-linen bg-porcelain p-1 text-sm shadow-md">
        {error ? <p role="alert" className="p-2 text-error">{error}</p> :
          (loading || !options.length) && <p role="status" className="p-2">{loading ? 'Loading options…' : emptyMessage}</p>}
        <ul role="listbox" id={`${id}-list`} aria-label={label} aria-busy={loading}
          className="max-h-56 overflow-auto">
          {!loading && !error && options.map((option) => (
            <li key={option.value} id={optionId(option)} role="option" aria-selected={value === option.value}
              aria-disabled={option.disabled || undefined}
              ref={option === active ? (node) => { node?.scrollIntoView({ block: 'nearest' }) } : undefined}
              className={`break-words rounded-control px-3 py-2 ${option === active ? 'bg-scholar-teal text-porcelain' :
                option.disabled ? 'text-accessible-muted' : 'cursor-pointer hover:bg-ivory-mist'}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { if (!option.disabled) select(option) }}>
              {option.label}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

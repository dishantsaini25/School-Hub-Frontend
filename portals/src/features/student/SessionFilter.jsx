import { useState } from 'react'
import { Button, Input, Select } from '../../shared/components/ui/index.js'
import { isId } from './assignmentContract.js'

export default function SessionFilter({ sessionId, onChange }) {
  const [historical, setHistorical] = useState(Boolean(sessionId))
  const [value, setValue] = useState(sessionId)
  const [error, setError] = useState('')
  return (
    <form className="flex flex-wrap items-end gap-3 rounded-card border border-silver-linen bg-porcelain p-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (!historical) return
        const id = value.trim()
        if (!isId(id)) { setError('Enter the 24-character session ID provided by your school.'); return }
        setError('')
        onChange(id)
      }}>
      <Select label="Academic session" value={historical ? 'historical' : 'current'}
        options={[{ value: 'current', label: 'Current session' }, { value: 'historical', label: 'Historical session' }]}
        onChange={(event) => {
          const previous = event.target.value === 'historical'
          setHistorical(previous)
          setError('')
          if (!previous) { setValue(''); onChange('') }
        }} />
      {historical && <>
        <Input label="Session ID" value={value} error={error} maxLength={24}
          onChange={(event) => { setValue(event.target.value); setError('') }} />
        <Button type="submit" variant="outline">Load session</Button>
      </>}
      {historical && !sessionId && <p className="basis-full text-sm text-accessible-muted">Showing the current session until a historical session is loaded.</p>}
      {sessionId && <p className="basis-full text-sm text-accessible-muted">Showing the selected session. Records may be historical.</p>}
    </form>
  )
}

import { useId } from 'react'

export function useField(id, helperText, error, describedBy) {
  const generatedId = useId()
  const controlId = id ?? generatedId
  const helpId = helperText ? `${controlId}-help` : undefined
  const errorId = error ? `${controlId}-error` : undefined
  return {
    controlId,
    helpId,
    errorId,
    description: [describedBy, helpId, errorId].filter(Boolean).join(' ') || undefined,
  }
}

import { useField } from '../../hooks/useField.js'
import { Field } from './Field.jsx'

export function Input({
  id, label, helperText, error, required, className = '', 'aria-describedby': describedBy,
  'aria-invalid': invalid, ...nativeProps
}) {
  const field = useField(id, helperText, error, describedBy)

  return (
    <Field field={field} label={label} required={required} helperText={helperText} error={error}>
      <input
        {...nativeProps}
        id={field.controlId}
        required={required}
        aria-describedby={field.description}
        aria-invalid={error ? true : invalid}
        className={`portal-field ${className}`}
      />
    </Field>
  )
}

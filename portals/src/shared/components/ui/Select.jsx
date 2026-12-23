import { useField } from '../../hooks/useField.js'
import { Field } from './Field.jsx'

export function Select({
  id, label, helperText, error, required, options, placeholder, className = '',
  'aria-describedby': describedBy, 'aria-invalid': invalid, ...nativeProps
}) {
  const field = useField(id, helperText, error, describedBy)

  return (
    <Field field={field} label={label} required={required} helperText={helperText} error={error}>
      <select
        {...nativeProps}
        id={field.controlId}
        required={required}
        aria-describedby={field.description}
        aria-invalid={error ? true : invalid}
        className={`portal-field pr-8 ${className}`}
      >
        {placeholder && <option value="" disabled>{placeholder}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value} disabled={option.disabled}>{option.label}</option>
        ))}
      </select>
    </Field>
  )
}

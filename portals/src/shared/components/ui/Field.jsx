export function Field({ field, label, required, helperText, error, children }) {
  return (
    <div className="min-w-0 space-y-2">
      <label htmlFor={field.controlId} className="block text-sm font-semibold text-royal-midnight">
        {label}
        {required && <span aria-hidden="true" className="ml-1 text-error">*</span>}
      </label>
      {children}
      {helperText && <p id={field.helpId} className="text-sm text-accessible-muted">{helperText}</p>}
      {error && <p id={field.errorId} className="text-sm font-medium text-error">{error}</p>}
    </div>
  )
}

import { LoaderCircle } from 'lucide-react'

const variants = {
  primary: 'border-transparent bg-scholar-teal text-porcelain hover:bg-royal-midnight',
  secondary: 'border-transparent bg-ivory-mist text-royal-midnight hover:bg-silver-linen',
  outline: 'border-control-border bg-porcelain text-royal-midnight hover:bg-ivory-mist',
  ghost: 'border-transparent text-royal-midnight hover:bg-ivory-mist',
  destructive: 'border-transparent bg-error text-porcelain hover:bg-error/85',
}

const sizes = {
  sm: 'min-h-11 px-3 text-sm md:min-h-10',
  md: 'min-h-11 px-4 text-sm',
  lg: 'min-h-12 px-6 text-base',
}

export function Button({
  variant = 'primary', size = 'md', type = 'button', loading = false, disabled = false,
  leadingIcon, trailingIcon, className = '', children, ...nativeProps
}) {
  return (
    <button
      {...nativeProps}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={`inline-flex min-w-11 items-center justify-center gap-2 rounded-control border font-semibold disabled:cursor-not-allowed disabled:opacity-60 ${variants[variant]} ${sizes[size]} ${className}`}
    >
      {loading ? <LoaderCircle aria-hidden="true" className="size-4 shrink-0 motion-safe:animate-spin" /> :
        leadingIcon && <span aria-hidden="true" className="inline-flex shrink-0">{leadingIcon}</span>}
      {children}
      {trailingIcon && <span aria-hidden="true" className="inline-flex shrink-0">{trailingIcon}</span>}
    </button>
  )
}

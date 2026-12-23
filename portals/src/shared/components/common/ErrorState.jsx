import { CircleAlert } from 'lucide-react'
import { Button } from '../ui/Button.jsx'

export function ErrorState({ title = 'Unable to load', message, onRetry, retryLabel = 'Try again' }) {
  const text = typeof message === 'string' && message.trim() ? message : 'Please try again.'
  return (
    <div className="space-y-3 rounded-card border border-error/30 bg-porcelain p-4">
      <div role="alert" className="flex items-start gap-3">
        <CircleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-error" />
        <div className="min-w-0">
          <h2 className="text-lg font-semibold">{title}</h2>
          <p className="break-words text-sm">{text}</p>
        </div>
      </div>
      {onRetry && <Button variant="outline" onClick={onRetry}>{retryLabel}</Button>}
    </div>
  )
}

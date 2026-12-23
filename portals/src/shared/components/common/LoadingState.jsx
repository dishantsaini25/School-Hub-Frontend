import { LoaderCircle } from 'lucide-react'

export function LoadingState({ label = 'Loading…', page = false }) {
  return (
    <div role="status" className={`flex items-center gap-2 text-sm text-accessible-muted ${page ? 'min-h-48 justify-center p-6' : ''}`}>
      <LoaderCircle aria-hidden="true" className="size-5 shrink-0 text-scholar-teal motion-safe:animate-spin" />
      <span>{label}</span>
    </div>
  )
}

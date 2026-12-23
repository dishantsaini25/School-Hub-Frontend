import { LoadingState } from '../common/LoadingState.jsx'

export function DashboardCard({ title, value, icon, description, loading = false }) {
  return (
    <article aria-busy={loading || undefined} className="min-w-0 space-y-3 rounded-card border border-silver-linen bg-porcelain p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{title}</h2>
        {icon && <span className="shrink-0 text-scholar-teal" aria-hidden="true">{icon}</span>}
      </div>
      {loading ? <LoadingState label={`Loading ${title}…`} /> : (
        <p className="break-words text-3xl font-semibold text-royal-midnight">{value}</p>
      )}
      {description && <p className="text-sm text-accessible-muted">{description}</p>}
    </article>
  )
}

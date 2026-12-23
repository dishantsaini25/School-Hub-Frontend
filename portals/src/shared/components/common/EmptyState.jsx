export function EmptyState({ title, description, icon, action }) {
  return (
    <div className="space-y-2 rounded-card bg-ivory-mist p-4 text-center">
      {icon && <span aria-hidden="true" className="inline-flex text-scholar-teal">{icon}</span>}
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="text-sm text-accessible-muted">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  )
}

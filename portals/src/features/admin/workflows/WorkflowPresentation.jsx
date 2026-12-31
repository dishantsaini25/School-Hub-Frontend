const tones = {
  neutral: 'bg-ivory-mist text-ink-slate',
  positive: 'bg-green-50 text-green-800',
  warning: 'bg-amber-50 text-amber-900',
  negative: 'bg-red-50 text-red-800',
}

export function WorkflowStatus({ children, tone = 'neutral' }) {
  return <span className={'inline-block rounded-control px-2 py-1 text-xs font-semibold capitalize ' + tones[tone]}>
    {children}
  </span>
}

export function WorkflowDetails({ entries }) {
  return <dl className="grid min-w-0 gap-3 text-sm [overflow-wrap:anywhere] sm:grid-cols-2">
    {entries.map(([label, value]) => (
      <div key={label}>
        <dt className="text-accessible-muted">{label}</dt>
        <dd className="font-semibold">{value ?? 'Unavailable'}</dd>
      </div>
    ))}
  </dl>
}

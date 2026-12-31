const tones = {
  positive: 'bg-success/10 text-success',
  warning: 'bg-warning/10 text-warning',
  negative: 'bg-error/10 text-error',
  neutral: 'bg-ivory-mist text-royal-midnight',
}

export default function StatusLabel({ children, tone = 'neutral' }) {
  return <span className={`inline-block rounded-full px-2 py-1 text-sm font-medium ${tones[tone]}`}>{children}</span>
}

export default function WorkflowPlaceholder({ title, description = 'This workflow will be available in a later release.' }) {
  return (
    <section aria-labelledby="workflow-heading" className="max-w-2xl space-y-5">
      <h1 id="workflow-heading" className="text-3xl font-semibold">{title}</h1>
      <p className="rounded-card border border-silver-linen bg-porcelain p-5 text-accessible-muted">
        <strong className="block text-royal-midnight">Coming Soon</strong>
        {description}
      </p>
    </section>
  )
}

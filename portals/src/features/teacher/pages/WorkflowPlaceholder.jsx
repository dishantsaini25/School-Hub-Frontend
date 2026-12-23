export default function WorkflowPlaceholder({ title, description }) {
  return (
    <section aria-labelledby="teacher-workflow-heading" className="max-w-2xl space-y-5">
      <h1 id="teacher-workflow-heading" className="text-3xl font-semibold">{title}</h1>
      <p className="rounded-card border border-silver-linen bg-porcelain p-5 text-accessible-muted">
        {description}
      </p>
    </section>
  )
}

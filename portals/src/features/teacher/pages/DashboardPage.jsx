import { useSelector } from 'react-redux'

export default function DashboardPage() {
  const name = useSelector((state) => state.auth.user.name)

  return (
    <section className="max-w-2xl break-words">
      <h1 className="text-3xl font-semibold">Teacher dashboard</h1>
      <p className="mt-3 text-lg">Welcome, {name}.</p>
      <p className="mt-2 text-accessible-muted">This dashboard is a foundation placeholder for the teacher portal.</p>
    </section>
  )
}

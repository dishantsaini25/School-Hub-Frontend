import { useSelector } from 'react-redux'
import AssignedSections from '../components/AssignedSections.jsx'

export default function MyClassesPage() {
  const teacherId = useSelector((state) => state.auth.user.id)

  return (
    <section aria-labelledby="teacher-classes-heading" className="min-w-0 max-w-5xl space-y-6">
      <h1 id="teacher-classes-heading" className="text-3xl font-semibold">My Classes</h1>
      <AssignedSections key={teacherId} />
    </section>
  )
}

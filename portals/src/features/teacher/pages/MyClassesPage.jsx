import { useSelector } from 'react-redux'
import { RoutePills } from '../../../shared/components/ui/index.js'
import AssignedSections from '../components/AssignedSections.jsx'

const classLinks = [
  { to: '/teacher/classes', label: 'My Classes' },
  { to: '/teacher/attendance', label: 'Mark attendance' },
  { to: '/teacher/timetable', label: 'View timetable' },
]

export default function MyClassesPage() {
  const teacherId = useSelector((state) => state.auth.user.id)

  return (
    <section aria-labelledby="teacher-classes-heading" className="min-w-0 max-w-5xl space-y-6">
      <h1 id="teacher-classes-heading" className="text-2xl font-semibold text-royal-midnight sm:text-3xl">My Classes</h1>
      <RoutePills label="Class workflows" links={classLinks} />
      <AssignedSections key={teacherId} />
    </section>
  )
}

import { BookOpen, CalendarOff, ClipboardList } from 'lucide-react'
import { useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { DashboardCard } from '../../../shared/components/ui/index.js'
import { readDashboard } from '../api.js'
import AssignedSections from '../components/AssignedSections.jsx'
import TeacherReadError from '../components/TeacherReadError.jsx'
import { useTeacherRead } from '../useTeacherRead.js'

function DashboardCounts() {
  const counts = useTeacherRead(readDashboard)
  if (counts.status === 'error') {
    return <TeacherReadError resource="dashboard statistics" error={counts.error} onRetry={counts.retry} />
  }

  const loading = counts.status === 'loading'
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <DashboardCard
        title="Subject allocations"
        value={counts.data?.allocations}
        icon={<BookOpen className="size-5" />}
        description="Assigned section and subject pairs in the current session."
        loading={loading}
      />
      <DashboardCard
        title="Pending leave requests"
        value={counts.data?.pendingLeaves}
        icon={<CalendarOff className="size-5" />}
        description="Pending requests for sections where you are the class teacher."
        loading={loading}
      />
      <DashboardCard
        title="Active assignments"
        value={counts.data?.assignments}
        icon={<ClipboardList className="size-5" />}
        description="All your active assignments, including drafts."
        loading={loading}
      />
    </div>
  )
}

export default function DashboardPage() {
  const { id, name } = useSelector((state) => state.auth.user)
  return (
    <section aria-labelledby="teacher-dashboard-heading" className="min-w-0 max-w-6xl space-y-8">
      <header className="space-y-2 [overflow-wrap:anywhere]">
        <h1 id="teacher-dashboard-heading" className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Teacher dashboard</h1>
        <h2 className="text-lg font-medium text-accessible-muted">Welcome, {name}.</h2>
      </header>
      <DashboardCounts key={id} />
      <section aria-labelledby="teacher-allocations-heading" className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="teacher-allocations-heading" className="text-xl font-semibold">Assigned sections and subjects</h2>
          <Link to="/teacher/classes" className="inline-flex min-h-11 items-center rounded-control border border-control-border bg-porcelain px-3 text-sm font-semibold text-scholar-teal hover:bg-ivory-mist">
            Open My Classes
          </Link>
        </div>
        <AssignedSections key={id} />
      </section>
    </section>
  )
}

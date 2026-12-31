import { CalendarCheck, ClipboardList, GraduationCap, Wallet } from 'lucide-react'
import { useSelector } from 'react-redux'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { DashboardCard, RoutePills } from '../../../shared/components/ui/index.js'
import { ChildContext } from '../components/ChildContext.jsx'
import { formatInr } from '../financeData.js'
import ChildSelector from '../components/ChildSelector.jsx'
import { useChildDashboard } from '../hooks/useChildDashboard.js'
import { useLinkedChildren } from '../hooks/useLinkedChildren.js'

const quickLinks = [
  { to: '/parent/attendance', label: 'Attendance' },
  { to: '/parent/timetable', label: 'Timetable' },
  { to: '/parent/results', label: 'Results' },
  { to: '/parent/assignments', label: 'Assignments' },
  { to: '/parent/fees', label: 'Fees' },
  { to: '/parent/leaves', label: 'Leave Requests' },
]

function LatestResult({ result }) {
  return (
    <article className="space-y-3 rounded-card border border-silver-linen bg-porcelain p-4 shadow-sm">
      <h2 className="flex items-center gap-2 text-lg font-semibold">
        <GraduationCap className="size-5 text-scholar-teal" aria-hidden="true" />
        Latest published result
      </h2>
      {result === null ? (
        <p className="text-accessible-muted">No published results are available.</p>
      ) : (
        <div className="min-w-0 space-y-2 break-words">
          {result.name && <h3 className="font-semibold">{result.name}</h3>}
          {result.subject && <p>{result.subject}</p>}
          {result.date && <p className="text-sm text-accessible-muted">{result.date}</p>}
          {result.isAbsent === true ? <p>Absent</p> : (
            result.marksObtained !== undefined && result.maxMarks !== undefined &&
            <p>Marks: {result.marksObtained} / {result.maxMarks}</p>
          )}
          {result.percentage !== undefined && <p>Percentage: {result.percentage}%</p>}
          {result.grade && <p>Grade: {result.grade}</p>}
        </div>
      )}
    </article>
  )
}

function DashboardDetails({ data, child }) {
  return (
    <div className="space-y-5">
      <ChildContext child={child} title={data.name} academic={data} />
      <RoutePills label="Child dashboard quick actions" links={quickLinks} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <DashboardCard
          title="Attendance"
          icon={<CalendarCheck className="size-5" />}
          value={data.attendancePercent === null ? 'Unavailable' : `${data.attendancePercent}%`}
          description={data.attendancePercent === null ? 'No attendance records are available.' : undefined}
        />
        <DashboardCard
          title="Published assignments"
          icon={<ClipboardList className="size-5" />}
          value={data.assignments}
        />
        <DashboardCard
          title="Unpaid invoice total"
          description="Includes archived unpaid invoices. See Fees and Payments for active outstanding dues."
          icon={<Wallet className="size-5" />}
          value={formatInr(data.duePaise)}
        />
      </div>
      <LatestResult result={data.latestResult} />
    </div>
  )
}

export default function DashboardPage() {
  const name = useSelector((state) => state.auth.user?.name)
  const linked = useLinkedChildren()
  const dashboard = useChildDashboard(linked)

  return (
    <section className="min-w-0 space-y-6">
      <header className="space-y-2 break-words">
        <h1 className="text-3xl font-semibold">Parent dashboard</h1>
        {name && <p className="text-lg">Welcome, {name}.</p>}
      </header>
      {linked.status === 'loading' && <LoadingState label="Loading linked children…" />}
      {linked.status === 'error' && (
        <ErrorState title="Unable to load linked children" message={linked.error.message} onRetry={linked.retry} />
      )}
      {linked.status === 'empty' && (
        <EmptyState title="No linked children" description="Contact your school if a child should be linked to your account." />
      )}
      <ChildSelector linked={linked} />
      {linked.status === 'success' && (
        <div aria-live="polite" aria-busy={dashboard.status === 'loading'}>
          {(dashboard.status === 'idle' || dashboard.status === 'loading') &&
            <LoadingState label="Loading child dashboard…" />}
          {dashboard.status === 'error' && (
            dashboard.error.code === 'FORBIDDEN' || dashboard.error.status === 403 ? (
              <ErrorState title="Child access denied" message="Your access to this child may have changed." onRetry={linked.retry} retryLabel="Refresh linked children" />
            ) : dashboard.error.code === 'NOT_FOUND' || dashboard.error.status === 404 ? (
              <ErrorState title="Academic enrollment unavailable" message="A current academic enrollment or dashboard could not be found." onRetry={dashboard.retry} />
            ) : (
              <ErrorState title="Unable to load child dashboard" message={dashboard.error.message} onRetry={dashboard.retry} />
            )
          )}
          {dashboard.status === 'success' && <DashboardDetails data={dashboard.data} child={dashboard.child} />}
        </div>
      )}
    </section>
  )
}

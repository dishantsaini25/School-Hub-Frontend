import { BookOpen, CalendarOff, ClipboardList } from 'lucide-react'
import { useCallback } from 'react'
import { useSelector } from 'react-redux'
import { Link } from 'react-router-dom'
import { DashboardCard, RoutePills } from '../../../shared/components/ui/index.js'
import { ApiError } from '../../../shared/api/errors.js'
import { validAllocationPairs } from '../academic-data.js'
import { readAssignments, readClasses, readClassTeacherSections, readDashboard, readExams } from '../api.js'
import { todayIST } from '../attendance-data.js'
import AllocationTable from '../components/AllocationTable.jsx'
import DashboardPreview from '../components/DashboardPreview.jsx'
import TeacherReadError from '../components/TeacherReadError.jsx'
import { upcomingExams } from '../dashboard-data.js'
import { useTeacherRead } from '../useTeacherRead.js'

const workflows = [
  { to: '/teacher/attendance', label: 'Mark attendance' },
  { to: '/teacher/timetable', label: 'Weekly timetable' },
  { to: '/teacher/assignments', label: 'Assignments list' },
  { to: '/teacher/exams', label: 'Exam marks' },
  { to: '/teacher/leaves', label: 'Pending leave' },
]
const entityLink = 'inline-flex min-h-11 items-center font-semibold text-scholar-teal underline'
const metadata = 'text-sm text-accessible-muted'
const calendarDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
const displayDate = (date) => calendarDate.format(new Date(date + 'T00:00:00Z'))

async function readNextExams(signal) {
  return upcomingExams(await readExams(signal), todayIST())
}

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

function Dashboard({ actorId, name }) {
  const classes = useTeacherRead(readClasses)
  const pairs = new Map(validAllocationPairs(classes.data ?? []).map(({ sectionId, subjectId }) =>
    [`${sectionId._id}/${subjectId._id}`, `${sectionId.name} · ${subjectId.name}`]))
  const readRecentAssignments = useCallback(async (signal) => {
    const { rows, pagination } = await readAssignments({ page: 1, limit: 3 }, signal)
    if (pagination.page !== 1 || pagination.limit !== 3 || rows.some((row) => row.teacherId !== actorId)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    return rows
  }, [actorId])

  function academicLabel(row) {
    return pairs.get(`${row.sectionId}/${row.subjectId}`)
  }
  return (
    <section aria-labelledby="teacher-dashboard-heading" className="min-w-0 max-w-6xl space-y-8">
      <header className="space-y-2 [overflow-wrap:anywhere]">
        <h1 id="teacher-dashboard-heading" className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Teacher dashboard</h1>
        <h2 className="text-lg font-medium text-accessible-muted">Welcome, {name}.</h2>
      </header>
      <RoutePills label="Teaching workflows" links={workflows} />
      <DashboardCounts />
      <section aria-labelledby="teacher-allocations-heading" className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-1">
            <h2 id="teacher-allocations-heading" className="text-xl font-semibold">Assigned sections and subjects</h2>
            <p className={metadata}>Subject-period attendance uses these allocations.</p>
          </div>
          <Link to="/teacher/classes" className="inline-flex min-h-11 items-center rounded-control border border-control-border bg-porcelain px-3 text-sm font-semibold text-scholar-teal hover:bg-ivory-mist">
            Open My Classes
          </Link>
        </div>
        {classes.status === 'error' ?
          <TeacherReadError resource="assigned sections and subjects" error={classes.error} onRetry={classes.retry} /> :
          <AllocationTable rows={classes.data ?? []} loading={classes.status === 'loading'} />}
      </section>
      <section aria-labelledby="teacher-previews-heading" className="space-y-3">
        <h2 id="teacher-previews-heading" className="text-xl font-semibold text-royal-midnight">Teaching details</h2>
        <div className="grid min-w-0 items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <DashboardPreview title="Daily attendance" description="Current sections where you’re the class teacher."
            resource="class-teacher sections" read={readClassTeacherSections} emptyTitle="No current class-teacher sections">
            {(row) => <p className="font-semibold">{row.classId.name} · {row.name}</p>}
          </DashboardPreview>
          <DashboardPreview title="Recent assignments" description="Up to three active assignments in your current allocations, newest first."
            resource="recent assignments" read={readRecentAssignments} emptyTitle="No assignments in your current allocations">
            {(row) => <>
              <Link className={entityLink} to={`/teacher/assignments/${row._id}`}>{row.title}</Link>
              <p className={metadata}>{row.status === 'published' ? 'Published' : 'Draft'} · Due <time dateTime={row.dueDate}>{displayDate(row.dueDate)}</time></p>
              {academicLabel(row) && <p className={metadata}>{academicLabel(row)}</p>}
            </>}
          </DashboardPreview>
          <DashboardPreview title="Upcoming examinations" description="Up to three authorized examinations from today, in date order."
            resource="upcoming examinations" read={readNextExams} emptyTitle="No upcoming examinations in your allocations">
            {(row) => <>
              <p className="font-semibold">{row.name}</p>
              <p className={metadata}><time dateTime={row.date}>{displayDate(row.date)}</time> · {row.published ? 'Published' : 'Unpublished'}</p>
              {academicLabel(row) && <p className={metadata}>{academicLabel(row)}</p>}
            </>}
          </DashboardPreview>
        </div>
      </section>
    </section>
  )
}

export default function DashboardPage() {
  const { status, user } = useSelector((state) => state.auth)
  return status === 'authenticated' && user?.role === 'teacher'
    ? <Dashboard key={user.id} actorId={user.id} name={user.name} /> : null
}

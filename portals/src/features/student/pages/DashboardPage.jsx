import { useCallback, useEffect, useRef, useState } from 'react'
import { DashboardCard, RoutePills } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { ErrorState } from '../../../shared/components/common/ErrorState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { getStudentDashboard } from '../api.js'
import { readStudentDashboard } from '../dashboardRequest.js'

const quickLinks = [
  { to: '/student/attendance', label: 'Review daily records' },
  { to: '/student/timetable', label: 'View weekly schedule' },
  { to: '/student/results', label: 'See published marks' },
  { to: '/student/resources', label: 'Browse learning materials' },
]

export default function DashboardPage() {
  const [result, setResult] = useState({ status: 'loading', dashboard: null, error: null })
  const [attempt, setAttempt] = useState(0)
  const requestGeneration = useRef(0)

  const reload = useCallback(() => {
    setResult({ status: 'loading', dashboard: null, error: null })
    setAttempt((current) => current + 1)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const generation = ++requestGeneration.current

    readStudentDashboard({
      signal: controller.signal,
      isCurrent: () => requestGeneration.current === generation,
      request: getStudentDashboard,
    }).then((outcome) => {
      if (controller.signal.aborted || requestGeneration.current !== generation || outcome.type === 'ignored') return
      if (outcome.type === 'success')
        setResult({ status: 'success', dashboard: outcome.dashboard, error: null })
      else
        setResult({ status: 'error', dashboard: null, error: outcome.error })
      })

    return () => {
      if (requestGeneration.current === generation) requestGeneration.current += 1
      controller.abort()
    }
  }, [attempt])

  const dashboard = result.dashboard
  const attendance = dashboard?.attendancePercent
  const latestResult = dashboard?.latestResult

  return (
    <section className="min-w-0 max-w-7xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold sm:text-3xl">Student dashboard</h1>
        <p className="mt-2 text-accessible-muted">
          {dashboard ? `Welcome, ${dashboard.name}.` : 'Welcome.'}
        </p>
      </header>

      {result.status === 'loading' && <LoadingState page label="Loading your student dashboard…" />}
      {result.status === 'error' && <ErrorState message={result.error.message} onRetry={reload} />}
      {result.status === 'success' && (
        <>
          <RoutePills label="Academic shortcuts" links={quickLinks} />
          <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <DashboardCard title="Section" value={dashboard.section} />
            <DashboardCard title="Roll number" value={dashboard.rollNo} />
            <DashboardCard
              title="Attendance"
              value={attendance == null ? 'No data' : `${attendance}%`}
              description={attendance == null ? 'No daily attendance records yet.' : 'Daily attendance'}
            />
            <DashboardCard
              title="Assignments"
              value={dashboard.assignments}
              description="Published assignments for your section"
            />
          </div>

          {latestResult ? (
            <article className="space-y-2 rounded-card border border-silver-linen bg-porcelain p-4 shadow-sm">
              <h2 className="text-lg font-semibold">Latest published result</h2>
              <p className="font-semibold text-royal-midnight">{latestResult.name}</p>
              <p className="text-sm text-accessible-muted">
                {latestResult.subject && `${latestResult.subject} · `}
                {latestResult.isAbsent
                  ? <span>Absent</span>
                  : `${latestResult.marksObtained}/${latestResult.maxMarks} · ${latestResult.percentage}%`}
                {!latestResult.isAbsent && ` · Grade ${latestResult.grade}`}
              </p>
            </article>
          ) : (
            <EmptyState
              title="No published results yet"
              description="Published exam results will appear here when they are available."
            />
          )}
        </>
      )}
    </section>
  )
}

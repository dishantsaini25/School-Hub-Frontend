import { useSelector } from 'react-redux'
import { Button, DataTable } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { readClasses, readClassNames, readTimetable } from '../api.js'
import { groupTimetable } from '../timetable-data.js'
import { useTeacherRead } from '../useTeacherRead.js'
import TeacherReadError from '../components/TeacherReadError.jsx'

const columns = [
  { key: 'period', header: 'Period', rowHeader: true, render: (entry) => `Period ${entry.period}` },
  { key: 'className', header: 'Class', render: (entry) => <span className="break-words">{entry.className}</span> },
  { key: 'sectionName', header: 'Section', render: (entry) => <span className="break-words">{entry.sectionName}</span> },
  { key: 'subjectName', header: 'Subject', render: (entry) => <span className="break-words">{entry.subjectName}</span> },
  { key: 'room', header: 'Room', render: (entry) => <span className="break-words">{entry.room}</span> },
]

function TimetableContent() {
  const timetable = useTeacherRead(readTimetable)
  const allocations = useTeacherRead(readClasses)
  const classNames = useTeacherRead(readClassNames)
  if (timetable.status === 'loading') return <LoadingState label="Loading timetable…" />
  if (timetable.status === 'error') return <TeacherReadError resource="timetable" error={timetable.error} onRetry={timetable.retry} />
  if (!timetable.data.length) return <EmptyState title="No timetable entries" description="Your current teaching schedule is empty." />

  const days = groupTimetable(timetable.data, allocations.data, classNames.data)
  return (
    <div className="min-w-0 space-y-5">
      {allocations.status === 'error' && <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-accessible-muted">Academic labels are unavailable.</p><Button variant="outline" onClick={allocations.retry}>Retry academic labels</Button></div>}
      {classNames.status === 'error' && <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-accessible-muted">Class names are unavailable.</p><Button variant="outline" onClick={classNames.retry}>Retry class names</Button></div>}
      {(allocations.status === 'loading' || classNames.status === 'loading') && <LoadingState label="Loading academic labels…" />}
      <nav aria-label="Jump to timetable day" className="flex flex-wrap gap-2">
        {days.map(({ day, label }) => <a key={day} href={`#timetable-day-${day}`}
          aria-label={`Jump to ${label}`}
          className="inline-flex min-h-11 items-center rounded-control border border-control-border bg-porcelain px-3 text-sm font-semibold text-scholar-teal">
          {label}
        </a>)}
      </nav>
      <div className="min-w-0 space-y-4">
        {days.map(({ day, label, entries }) => (
          <section key={day} aria-labelledby={`timetable-day-${day}`} className="min-w-0 space-y-3 rounded-card border border-silver-linen bg-porcelain p-3 sm:p-4">
            <h2 id={`timetable-day-${day}`} tabIndex={-1} className="scroll-mt-4 text-lg font-semibold text-royal-midnight">{label}</h2>
            {entries.length ? (
              <DataTable caption={`${label} timetable`} columns={columns} rows={entries} getRowId={(entry) => entry._id} />
            ) : (
              <EmptyState title="No scheduled periods" description="There are no teaching periods for this day." />
            )}
          </section>
        ))}
      </div>
    </div>
  )
}

export default function TimetablePage() {
  const teacherId = useSelector((state) => state.auth.user.id)
  return (
    <section aria-labelledby="teacher-timetable-heading" className="min-w-0 max-w-6xl space-y-6">
      <header className="space-y-2">
        <h1 id="teacher-timetable-heading" className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Timetable</h1>
        <p className="text-sm text-accessible-muted">Your weekly teaching schedule for the current academic session.</p>
      </header>
      <TimetableContent key={teacherId} />
    </section>
  )
}

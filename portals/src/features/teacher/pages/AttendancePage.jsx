import { useState } from 'react'
import { useSelector } from 'react-redux'
import { Button, Input, Select } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { readClasses, readClassNames } from '../api.js'
import { academicOptions, changeAcademicSelection } from '../academic-data.js'
import { isCalendarDate, periodOptions, todayIST, validAttendanceScope } from '../attendance-data.js'
import AttendanceMarking from '../components/AttendanceMarking.jsx'
import TeacherReadError from '../components/TeacherReadError.jsx'
import { useTeacherRead } from '../useTeacherRead.js'

function AttendanceSelection({ allocations, classNames }) {
  const [selection, setSelection] = useState(() => ({ classId: '', sectionId: '', subjectId: '', date: todayIST(), period: '' }))
  const [busy, setBusy] = useState(false)
  const options = academicOptions(allocations, selection, classNames)
  const today = todayIST()
  const scope = { ...selection, period: Number(selection.period) }
  const ready = options.authorized && validAttendanceScope(scope, today)
  const update = (field) => (event) => {
    const value = event.target.value
    setSelection((current) => changeAcademicSelection(current, field, value))
  }

  if (!options.classes.length) return <EmptyState title="No authorized subject allocations" description="Subject-period attendance requires an active allocation." />

  return (
    <div className="min-w-0 space-y-6">
      <fieldset disabled={busy} className="min-w-0 rounded-card border border-silver-linen bg-porcelain p-4">
        <legend className="px-2 font-semibold">Attendance selection</legend>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <Select label="Class" options={options.classes} value={selection.classId} onChange={update('classId')} placeholder="Select a class" required />
          <Select label="Section" options={options.sections} value={selection.sectionId} onChange={update('sectionId')} placeholder="Select a section" disabled={!selection.classId} required />
          <Select label="Subject" options={options.subjects} value={selection.subjectId} onChange={update('subjectId')} placeholder="Select a subject" disabled={!selection.sectionId} required />
          <Input label="Attendance date" type="date" max={today} value={selection.date} onChange={update('date')} required
            error={selection.date && (!isCalendarDate(selection.date) || selection.date > today) ? 'Select a valid date no later than today (IST).' : undefined} />
          <Select label="Period" options={periodOptions} value={selection.period} onChange={update('period')} placeholder="Select a period" required />
        </div>
      </fieldset>
      {ready ? (
        <AttendanceMarking key={`${scope.classId}/${scope.sectionId}/${scope.subjectId}/${scope.date}/${scope.period}`} scope={scope} onBusy={setBusy} />
      ) : <p className="text-sm text-accessible-muted">Complete the academic, date and period selections to load the eligible roster.</p>}
    </div>
  )
}

function AttendanceContent() {
  const allocations = useTeacherRead(readClasses)
  const classNames = useTeacherRead(readClassNames)
  if (allocations.status === 'loading') return <LoadingState label="Loading authorized allocations…" />
  if (allocations.status === 'error') return <TeacherReadError resource="authorized allocations" error={allocations.error} onRetry={allocations.retry} />

  return (
    <>
      {classNames.status === 'error' && <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-accessible-muted">Class names are unavailable. Class IDs can still be used for selection.</p><Button variant="outline" onClick={classNames.retry}>Retry class names</Button></div>}
      <AttendanceSelection allocations={allocations.data} classNames={classNames.data} />
    </>
  )
}

export default function AttendancePage() {
  const teacherId = useSelector((state) => state.auth.user.id)
  return (
    <section aria-labelledby="teacher-attendance-heading" className="min-w-0 max-w-6xl space-y-6">
      <header className="space-y-2">
        <h1 id="teacher-attendance-heading" className="text-3xl font-semibold">Attendance</h1>
        <p className="text-sm text-accessible-muted">Mark attendance for your assigned subject periods. Daily attendance is not currently available.</p>
      </header>
      <AttendanceContent key={teacherId} />
    </section>
  )
}

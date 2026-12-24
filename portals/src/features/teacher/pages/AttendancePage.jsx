import { useState } from 'react'
import { useSelector } from 'react-redux'
import { Button, Input, Select } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { readClasses, readClassNames } from '../api.js'
import { academicOptions, changeAcademicSelection } from '../academic-data.js'
import { isCalendarDate, periodOptions, sameAttendanceScope, todayIST, validAttendanceScope } from '../attendance-data.js'
import AttendanceMarking from '../components/AttendanceMarking.jsx'
import TeacherReadError from '../components/TeacherReadError.jsx'
import { useTeacherRead } from '../useTeacherRead.js'
import { hasUnresolvedAttendance, useAttendanceSubmission } from '../useAttendanceSubmission.js'

function AttendanceSelection({ allocations, classNames, submission }) {
  const [selection, setSelection] = useState(() => ({ classId: '', sectionId: '', subjectId: '', date: todayIST(), period: '' }))
  const { batch } = submission
  const options = academicOptions(allocations, selection, classNames)
  const today = todayIST()
  const scope = { ...selection, period: Number(selection.period) }
  const ready = options.authorized && validAttendanceScope(scope, today)
  const update = (field) => (event) => {
    const value = event.target.value
    submission.resetAcknowledgement()
    setSelection((current) => changeAcademicSelection(current, field, value))
  }

  if (!options.classes.length) return (
    <>
      {hasUnresolvedAttendance(batch) && <BatchSelectionNotice batch={batch} allocations={allocations} classNames={classNames} />}
      <EmptyState title="No authorized subject allocations" description="Subject-period attendance requires an active allocation." />
    </>
  )

  return (
    <div className="min-w-0 space-y-6">
      {batch && (!ready || !sameAttendanceScope(batch.scope, scope)) && (
        <BatchSelectionNotice batch={batch} allocations={allocations} classNames={classNames} />
      )}
      <fieldset disabled={batch?.phase === 'saving'} className="min-w-0 rounded-card border border-silver-linen bg-porcelain p-4">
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
        <AttendanceMarking key={`${scope.classId}/${scope.sectionId}/${scope.subjectId}/${scope.date}/${scope.period}`} scope={scope} submission={submission} />
      ) : <p className="text-sm text-accessible-muted">Complete the academic, date and period selections to load the eligible roster.</p>}
    </div>
  )
}

function BatchSelectionNotice({ batch, allocations, classNames }) {
  const { scope } = batch
  const pair = allocations.find(({ sectionId, subjectId }) => sectionId?._id === scope.sectionId && subjectId?._id === scope.subjectId)
  const unresolved = hasUnresolvedAttendance(batch)
  return (
    <div role={unresolved ? 'alert' : 'status'} className="space-y-1 rounded-card border border-silver-linen bg-porcelain p-4 text-sm">
      <p className="font-semibold">{unresolved ? 'An earlier attendance batch still needs reconciliation.' :
        batch.assessment.kind === 'conflicting' ? 'Existing records conflict with the earlier attendance batch.' : 'The earlier attendance batch has been reconciled.'}</p>
      <p>{classNames?.get(scope.classId) ?? `Class ID: ${scope.classId}`} · {pair?.sectionId?.name ?? `Section ID: ${scope.sectionId}`} · {pair?.subjectId?.name ?? `Subject ID: ${scope.subjectId}`} · {scope.date} · Period {scope.period}</p>
      {unresolved && <p>The earlier submission may already have committed. Return to its original selection to review it. Other submissions are blocked until it is resolved.</p>}
    </div>
  )
}

function AttendanceContent({ teacherId }) {
  const allocations = useTeacherRead(readClasses)
  const classNames = useTeacherRead(readClassNames)
  const submission = useAttendanceSubmission(teacherId)
  if (allocations.status === 'loading') return <LoadingState label="Loading authorized allocations…" />
  if (allocations.status === 'error') return <TeacherReadError resource="authorized allocations" error={allocations.error} onRetry={allocations.retry} />

  return (
    <>
      {classNames.status === 'error' && <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-accessible-muted">Class names are unavailable. Class IDs can still be used for selection.</p><Button variant="outline" onClick={classNames.retry}>Retry class names</Button></div>}
      <AttendanceSelection allocations={allocations.data} classNames={classNames.data} submission={submission} />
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
      <AttendanceContent key={teacherId} teacherId={teacherId} />
    </section>
  )
}

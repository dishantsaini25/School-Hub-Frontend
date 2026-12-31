import { useState } from 'react'
import { useSelector } from 'react-redux'
import { Button, Input, Select } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { readClasses, readClassNames, readClassTeacherSections } from '../api.js'
import { academicOptions, changeAcademicSelection, dailyOptions } from '../academic-data.js'
import { isCalendarDate, periodOptions, sameAttendanceScope, todayIST, validAttendanceScope } from '../attendance-data.js'
import AttendanceMarking from '../components/AttendanceMarking.jsx'
import TeacherReadError from '../components/TeacherReadError.jsx'
import { useTeacherRead } from '../useTeacherRead.js'
import { hasUnresolvedAttendance, useAttendanceSubmission } from '../useAttendanceSubmission.js'

const modes = [{ value: 'subject', label: 'Subject attendance' }, { value: 'daily', label: 'Daily attendance' }]

function AttendanceSelection({ allocations, dailySections, classNames, submission }) {
  const [mode, setMode] = useState('subject')
  const [selection, setSelection] = useState(() => ({ classId: '', sectionId: '', subjectId: '', date: todayIST(), period: '' }))
  const { batch, correction } = submission
  const daily = mode === 'daily'
  const authority = daily ? dailySections : allocations
  const options = daily ? dailyOptions(dailySections.data ?? [], selection)
    : academicOptions(allocations.data ?? [], selection, classNames)
  const today = todayIST()
  const scope = { ...selection, subjectId: daily ? undefined : selection.subjectId, period: daily ? 0 : Number(selection.period) }
  const loaded = authority.status === 'ready'
  const hasClasses = options.classes.length > 0
  const ready = loaded && options.authorized && validAttendanceScope(scope, today)
  const saving = batch?.phase === 'saving' || correction?.phase === 'saving'
  const classLabel = options.classes.find(({ value }) => value === scope.classId)?.label
  const sectionLabel = options.sections.find(({ value }) => value === scope.sectionId)?.label
  const subjectLabel = options.subjects?.find(({ value }) => value === scope.subjectId)?.label
  const context = daily ? 'Daily attendance' : `${subjectLabel} · Period ${scope.period}`
  const update = (field) => (event) => {
    const value = event.target.value
    submission.resetAcknowledgement()
    setSelection((current) => changeAcademicSelection(current, field, value))
  }

  return (
    <div className="min-w-0 space-y-6">
      <div className="max-w-sm rounded-card border border-silver-linen bg-porcelain p-3 sm:p-4">
        <Select label="Attendance mode" options={modes} value={mode} disabled={saving} onChange={(event) => {
          submission.resetAcknowledgement()
          setMode(event.target.value)
          setSelection((current) => ({ ...current, classId: '', sectionId: '', subjectId: '', period: '' }))
        }} />
      </div>
      {batch && (!ready || !sameAttendanceScope(batch.scope, scope)) && (
        <BatchSelectionNotice batch={batch} allocations={allocations.data ?? []} dailySections={dailySections.data ?? []} classNames={classNames} />
      )}
      <CorrectionNotice correction={correction} onAcknowledge={submission.acknowledgeCorrection} />
      {authority.status === 'loading' && <LoadingState label={daily ? 'Loading class-teacher sections…' : 'Loading authorized allocations…'} />}
      {authority.status === 'error' && (
        <TeacherReadError resource={daily ? 'class-teacher sections' : 'authorized allocations'} error={authority.error} onRetry={authority.retry} />
      )}
      {loaded && !hasClasses && (
        <EmptyState title={daily ? 'No class-teacher sections' : 'No authorized subject allocations'}
          description={daily ? 'Daily attendance is available for your current class-teacher sections.' : 'Subject-period attendance requires an active allocation.'} />
      )}
      {loaded && hasClasses && (
        <fieldset disabled={saving} className="min-w-0 rounded-card border border-silver-linen bg-porcelain p-3 sm:p-4">
          <legend className="px-2 font-semibold text-royal-midnight">Attendance selection</legend>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <Select label="Class" options={options.classes} value={selection.classId} onChange={update('classId')} placeholder="Select a class" required />
            <Select label="Section" options={options.sections} value={selection.sectionId} onChange={update('sectionId')} placeholder="Select a section" disabled={!selection.classId} required />
            {!daily && <Select label="Subject" options={options.subjects} value={selection.subjectId} onChange={update('subjectId')} placeholder="Select a subject" disabled={!selection.sectionId} required />}
            <Input label="Attendance date" type="date" max={today} value={selection.date} onChange={update('date')} required
              error={selection.date && (!isCalendarDate(selection.date) || selection.date > today) ? 'Select a valid date no later than today (IST).' : undefined} />
            {!daily && <Select label="Period" options={periodOptions} value={selection.period} onChange={update('period')} placeholder="Select a period" required />}
          </div>
        </fieldset>
      )}
      {ready ? (
        <AttendanceMarking key={`${scope.classId}/${scope.sectionId}/${scope.subjectId}/${scope.date}/${scope.period}`}
          scope={scope} submission={submission} onAuthorityLost={authority.retry}
          context={`${classLabel} · ${sectionLabel} · ${context}`} />
      ) : loaded && hasClasses && (
        <p className="text-sm text-accessible-muted">{daily
          ? 'Select a class, section and date to load the eligible roster.'
          : 'Complete the academic, date and period selections to load the eligible roster.'}</p>
      )}
    </div>
  )
}

function BatchSelectionNotice({ batch, allocations, dailySections, classNames }) {
  const { scope } = batch
  const pair = allocations.find(({ sectionId, subjectId }) => sectionId?._id === scope.sectionId && subjectId?._id === scope.subjectId)
  const daily = dailySections.find(({ _id }) => _id === scope.sectionId)
  const unresolved = hasUnresolvedAttendance(batch)
  const context = scope.period === 0 ? 'Daily attendance'
    : `${pair?.subjectId?.name ?? `Subject ID: ${scope.subjectId}`} · Period ${scope.period}`
  return (
    <div role={unresolved ? 'alert' : 'status'} className="space-y-1 rounded-card border border-silver-linen bg-porcelain p-4 text-sm">
      <p className="font-semibold">{unresolved ? 'An earlier attendance batch still needs reconciliation.' :
        batch.assessment.kind === 'conflicting' ? 'Existing records conflict with the earlier attendance batch.' : 'The earlier attendance batch has been reconciled.'}</p>
      <p>{daily?.classId.name ?? classNames?.get(scope.classId) ?? `Class ID: ${scope.classId}`} · {pair?.sectionId?.name ?? daily?.name ?? `Section ID: ${scope.sectionId}`} · {context} · {scope.date}</p>
      {unresolved && <p>The earlier submission may already have committed. Return to its original selection to review it. Other submissions are blocked until it is resolved.</p>}
    </div>
  )
}

function CorrectionNotice({ correction, onAcknowledge }) {
  if (!correction || correction.phase === 'saving') return null
  const { phase, updated, observed, acknowledged, message } = correction
  if (phase === 'saved') return <p role="status">Correction saved as {updated.status} · Revision {updated.revision}</p>
  if (phase === 'conflict') return <p role="alert">The attendance record changed. Review the refreshed record before correcting it again.</p>
  if (phase === 'authority-lost') return <p role="alert">Correction access changed. Review the refreshed attendance and assignment access.</p>
  if (phase === 'rejected') return <p role="alert">{message}</p>
  return (
    <div className="space-y-2" role="status">
      <p>The correction outcome remains unconfirmed. Review authorized attendance before attempting another change.</p>
      {observed ? <p>Last observed status is {observed.status} · Revision {observed.revision}</p>
        : observed === null && <p>The record is unavailable in the authorized attendance results.</p>}
      {!acknowledged && observed !== undefined && <Button variant="outline" onClick={onAcknowledge}>Acknowledge unconfirmed correction</Button>}
    </div>
  )
}

function AttendanceContent({ teacherId }) {
  const allocations = useTeacherRead(readClasses)
  const dailySections = useTeacherRead(readClassTeacherSections)
  const classNames = useTeacherRead(readClassNames)
  const submission = useAttendanceSubmission(teacherId)

  return (
    <>
      {classNames.status === 'error' && <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-accessible-muted">Class names are unavailable. Class IDs can still be used for selection.</p><Button variant="outline" onClick={classNames.retry}>Retry class names</Button></div>}
      <AttendanceSelection allocations={allocations} dailySections={dailySections} classNames={classNames.data} submission={submission} />
    </>
  )
}

export default function AttendancePage() {
  const teacherId = useSelector((state) => state.auth.user.id)
  return (
    <section aria-labelledby="teacher-attendance-heading" className="min-w-0 max-w-6xl space-y-6">
      <header className="space-y-2">
        <h1 id="teacher-attendance-heading" className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Attendance</h1>
      </header>
      <AttendanceContent key={teacherId} teacherId={teacherId} />
    </section>
  )
}

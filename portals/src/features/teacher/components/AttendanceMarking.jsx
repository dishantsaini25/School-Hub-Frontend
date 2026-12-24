import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, DataTable, Select } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { createAttendance, readAttendance, readRoster } from '../api.js'
import { attendanceStatuses, buildAttendancePayload, recordedStudents } from '../attendance-data.js'
import { useTeacherRead } from '../useTeacherRead.js'
import TeacherReadError from './TeacherReadError.jsx'

const statusLabel = (value) => value[0].toUpperCase() + value.slice(1)
const statusOptions = [{ value: '', label: 'Unmarked' }, ...attendanceStatuses.map((value) => ({ value, label: statusLabel(value) }))]

function submissionFailure(error) {
  if (error?.status === 409 || error?.code === 'CONFLICT') {
    return { kind: 'conflict', refresh: true, refreshRoster: true, text: 'Attendance conflicts with an existing record or current academic state. Review the refreshed visible records before trying again.' }
  }
  if (error?.status === 403 || error?.code === 'FORBIDDEN') {
    return { kind: 'error', refresh: true, refreshRoster: true, text: 'You do not have permission to mark this attendance. Review your current roster and access.' }
  }
  if (error?.status === 400 || error?.code === 'INVALID') {
    return { kind: 'error', text: 'Check the selected date, period and eligible students. The date must belong to the current academic session.' }
  }
  if ([401, 404, 429].includes(error?.status)) {
    return { kind: 'error', text: 'Attendance could not be submitted. Check your session and current academic access before trying again.', refresh: error.status === 404, refreshRoster: error.status === 404 }
  }
  return { kind: 'uncertain', refresh: true, text: 'The attendance write outcome is uncertain. Review the refreshed visible records before trying again. An empty list does not prove the write failed.' }
}

export default function AttendanceMarking({ scope, onBusy }) {
  const { classId, sectionId, subjectId } = scope
  const rosterReader = useCallback((signal) => readRoster({ classId, sectionId, subjectId }, signal), [classId, sectionId, subjectId])
  const roster = useTeacherRead(rosterReader)
  const attendance = useTeacherRead(readAttendance)
  const [draft, setDraft] = useState({})
  const [saving, setSaving] = useState(false)
  const [outcome, setOutcome] = useState(null)
  const inFlight = useRef(false)
  const lifetime = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller.signal
    return () => controller.abort()
  }, [])

  const ready = roster.status === 'ready' && attendance.status === 'ready'
  const recorded = ready ? recordedStudents(attendance.data, roster.data, scope) : new Map()
  const entries = ready ? roster.data.flatMap(({ _id }) =>
    draft[_id] && !recorded.has(_id) ? [{ studentId: _id, status: draft[_id] }] : [],
  ) : []
  const missingConfirmation = ready && outcome?.saved?.some((row) => recorded.get(row.studentId)?._id !== row._id)
  const canSubmit = ready && !saving && !missingConfirmation && entries.length >= 1 && entries.length <= 100

  async function submit(event) {
    event.preventDefault()
    const signal = lifetime.current
    if (!canSubmit || inFlight.current || !signal || signal.aborted) return
    let payload
    try {
      payload = buildAttendancePayload(scope, roster.data, recorded, entries)
    } catch {
      setOutcome({ kind: 'error', text: 'Check the selected date, period and student entries.' })
      return
    }
    inFlight.current = true
    setSaving(true)
    onBusy(true)
    setOutcome(null)

    let result
    try {
      // The server may commit even if the caller leaves this page. Never replay this write automatically.
      const saved = await createAttendance(payload)
      result = { kind: 'success', saved, refresh: true, text: 'Attendance saved and confirmed in the refreshed records.' }
    } catch (error) {
      result = submissionFailure(error)
    } finally {
      inFlight.current = false
    }

    if (signal.aborted) return
    setOutcome(result)
    if (result.refreshRoster) roster.retry()
    if (result.refresh) attendance.retry()
    setSaving(false)
    onBusy(false)
  }

  function notice() {
    if (!outcome) return null
    if (outcome.refresh && !ready) {
      const failed = roster.status === 'error' || attendance.status === 'error'
      return (
        <div className="space-y-2">
          <p role={failed ? 'alert' : 'status'} className="text-sm text-royal-midnight">
            {failed ? 'Reconciliation failed. Refresh the failed read before submitting again.' : 'Refreshing authoritative attendance…'}
            {outcome.kind !== 'success' && ` ${outcome.text}`}
          </p>
          {failed && <Button variant="outline" onClick={() => { roster.retry(); attendance.retry() }}>Refresh roster and attendance</Button>}
        </div>
      )
    }
    if (missingConfirmation) return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-error">The saved attendance is not yet confirmed by the visible records. Refresh before submitting again.</p>
        <Button variant="outline" onClick={attendance.retry}>Refresh attendance</Button>
      </div>
    )
    return <p role={outcome.kind === 'success' ? 'status' : 'alert'} className="text-sm text-royal-midnight">{outcome.text}</p>
  }

  const columns = [
    { key: 'name', header: 'Student', rowHeader: true, render: (row) => <span className="break-words">{row.name}</span> },
    { key: 'code', header: 'Code', render: (row) => row.code || 'Unavailable' },
    { key: 'rollNo', header: 'Roll number' },
    { key: 'status', header: 'Attendance status', render: (row) => {
      const existing = recorded.get(row._id)
      return existing ? <span className="font-medium">{statusLabel(existing.status)} (recorded)</span> : (
        <Select label={`Status for ${row.name}, roll ${row.rollNo}`} options={statusOptions} value={draft[row._id] ?? ''}
          disabled={saving || missingConfirmation} onChange={(event) => {
            const value = event.target.value
            setDraft((current) => ({ ...current, [row._id]: value }))
          }} />
      )
    } },
  ]

  return (
    <section aria-labelledby="attendance-roster-heading" className="min-w-0 space-y-4">
      <h2 id="attendance-roster-heading" className="text-xl font-semibold">Eligible student roster</h2>
      {notice()}
      {roster.status === 'error' && <TeacherReadError resource="eligible roster" error={roster.error} onRetry={roster.retry} retryLabel="Retry roster" />}
      {attendance.status === 'error' && <TeacherReadError resource="existing attendance" error={attendance.error} onRetry={attendance.retry} retryLabel="Retry attendance" />}
      {!ready && (roster.status === 'loading' || attendance.status === 'loading') && <LoadingState label="Loading roster and existing attendance…" />}
      {ready && (roster.data.length === 0 ? (
        <EmptyState title="No eligible students" description="There are no active students in this roster." />
      ) : (
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <p className="text-sm text-accessible-muted">{recorded.size} recorded · {roster.data.length - recorded.size} unmarked</p>
          <DataTable caption="Student attendance marking" columns={columns} rows={roster.data} getRowId={(row) => row._id} />
          {recorded.size === roster.data.length && <p role="status" className="text-sm text-accessible-muted">All eligible students have recorded attendance.</p>}
          {entries.length > 100 && <p role="alert" className="text-sm text-error">Select no more than 100 students per submission.</p>}
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={saving} disabled={!canSubmit}>Save attendance</Button>
            <p className="text-sm text-accessible-muted">{entries.length} selected</p>
          </div>
        </form>
      ))}
    </section>
  )
}

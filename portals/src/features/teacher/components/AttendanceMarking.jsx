import { useCallback, useEffect, useRef, useState } from 'react'
import { Button, DataTable, Input, Modal, Select } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { readRoster } from '../api.js'
import { matchesRosterSearch } from '../academic-data.js'
import { attendanceStatuses, buildAttendancePayload, correctionPayload, isAttendanceRevision, occupiedAttendanceSlots, recordedStudents, sameAttendanceScope } from '../attendance-data.js'
import { correctionBlocksWrites, hasUnresolvedAttendance } from '../useAttendanceSubmission.js'
import { useTeacherRead } from '../useTeacherRead.js'
import TeacherReadError from './TeacherReadError.jsx'
import StudentRosterFilter from './StudentRosterFilter.jsx'

const statusLabel = (value) => value[0].toUpperCase() + value.slice(1)
const statusOptions = [{ value: '', label: 'Unmarked' }, ...attendanceStatuses.map((value) => ({ value, label: statusLabel(value) }))]

function BatchNotice({ batch, ready, readFailed, retryEligible, onRefresh, onAcknowledge }) {
  if (batch.phase === 'saving') return null
  if (batch.phase === 'resolved') {
    if (batch.assessment.kind === 'conflicting') {
      return <p role="alert" className="text-sm text-royal-midnight">Refreshed attendance conflicts with the earlier batch. Existing records are protected.</p>
    }
    const text = batch.result.kind === 'success' ? 'Attendance saved and confirmed in the refreshed records.' :
      'The earlier attendance batch is confirmed in the refreshed records. No retry is needed.'
    return <p role="status" className="text-sm text-royal-midnight">{text}</p>
  }

  const failed = readFailed || batch.phase === 'read-failed'
  if (!ready || batch.phase !== 'reviewed') {
    return (
      <div className="space-y-2">
        <p role={failed ? 'alert' : 'status'} className="text-sm text-royal-midnight">
          {failed ? 'Reconciliation failed. Refresh before submitting again.' : 'Refreshing authoritative attendance…'} The earlier submission may already have committed.
        </p>
        {(failed || ready) && <Button variant="outline" onClick={onRefresh}>Refresh roster and attendance</Button>}
      </div>
    )
  }

  const { assessment } = batch
  return (
    <div className="space-y-2 rounded-card border border-error/30 bg-porcelain p-4 text-sm">
      <p role="alert">
        {assessment.kind === 'conflicting' && 'Refreshed attendance conflicts with the earlier batch. Existing records are protected. '}
        {assessment.retryEntries.length === 0 && batch.result.kind === 'success' ?
          'The saved attendance is not yet confirmed by the visible records. Refresh before submitting again.' :
          'The attendance write outcome is uncertain. An empty list does not prove the write failed.'}
      </p>
      <p>{assessment.matching.length} confirmed · {assessment.conflicting.length} conflicting · {assessment.missing.length} unconfirmed</p>
      {batch.result.text && <p>{batch.result.text}</p>}
      {assessment.retryEntries.length > 0 && (
        <p>The earlier submission may already have committed. A retry can only include the original, still unconfirmed eligible entries with their submitted statuses.</p>
      )}
      {assessment.retryEntries.length > 0 && !retryEligible && <p>Some retry entries are no longer eligible. Refresh your roster before retrying.</p>}
      {batch.acknowledged && retryEligible && <p role="status">Retry risk acknowledged. Select Save attendance to deliberately retry the unconfirmed entries.</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onRefresh}>Refresh attendance</Button>
        {retryEligible && !batch.acknowledged && <Button variant="outline" onClick={onAcknowledge}>Acknowledge retry risk</Button>}
      </div>
    </div>
  )
}

function CorrectionDialog({ student, record, context, saving, onClose, onSubmit }) {
  const [status, setStatus] = useState(record.status)
  const [reason, setReason] = useState('')
  const [error, setError] = useState(false)
  const firstField = useRef(null)
  return (
    <Modal open title="Correct attendance" initialFocusRef={firstField} onClose={() => { if (!saving) onClose() }}
      dismissOnEscape={!saving} dismissOnBackdrop={!saving}>
      <form className="space-y-4" noValidate onSubmit={(event) => {
        event.preventDefault()
        if (saving) return
        let payload
        try {
          payload = correctionPayload(record, status, reason)
        } catch {
          setError(true)
          return
        }
        void onSubmit(payload)
      }}>
        <p className="break-words font-medium">{student.name} · Roll {student.rollNo}</p>
        <p>{context} · {record.date} · Current status {statusLabel(record.status)} · Revision {record.revision}</p>
        <Select ref={firstField} label="New attendance status" options={statusOptions.slice(1)}
          value={status} onChange={(event) => setStatus(event.target.value)} disabled={saving} required />
        <Input label="Correction reason" value={reason} onChange={(event) => { setReason(event.target.value); setError(false) }}
          error={error ? 'Enter a correction reason of 1 to 180 characters.' : undefined} disabled={saving} required />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={saving}>Save correction</Button>
        </div>
      </form>
    </Modal>
  )
}

export default function AttendanceMarking({ scope, submission, onAuthorityLost, context }) {
  const { classId, sectionId, subjectId, period } = scope
  const rosterReader = useCallback((signal) => readRoster({ classId, sectionId, subjectId, period }, signal), [classId, sectionId, subjectId, period])
  const roster = useTeacherRead(rosterReader)
  const attendance = useTeacherRead(submission.readRecords)
  const [draft, setDraft] = useState({})
  const [search, setSearch] = useState('')
  const [outcome, setOutcome] = useState(null)
  const [editing, setEditing] = useState(null)
  const lifetime = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller.signal
    return () => controller.abort()
  }, [])

  const ready = roster.status === 'ready' && attendance.status === 'ready'
  const visibleStudents = ready ? roster.data.filter((student) => matchesRosterSearch(student, search)) : []
  const { batch, correction } = submission
  const unresolved = hasUnresolvedAttendance(batch)
  const related = batch && sameAttendanceScope(batch.scope, scope)
  const saving = batch?.phase === 'saving'
  const correcting = correction?.phase === 'saving'
  const correctionBlocked = correctionBlocksWrites(correction)
  const recorded = ready ? recordedStudents(attendance.data, roster.data, scope) : new Map()
  const occupied = ready ? occupiedAttendanceSlots(attendance.data, roster.data, scope) : new Map()
  const retryEntries = related && batch.phase === 'reviewed' ? batch.assessment.retryEntries : []
  const retryEligible = ready && retryEntries.length > 0 && retryEntries.every(({ studentId }) =>
    roster.data.some(({ _id }) => _id === studentId) && !occupied.has(studentId),
  )
  const entries = unresolved ? (saving && related ? batch.attemptEntries : retryEntries) : ready ? roster.data.flatMap(({ _id }) =>
    draft[_id] && !occupied.has(_id) ? [{ studentId: _id, status: draft[_id] }] : [],
  ) : []
  const canSubmit = ready && !saving && !correctionBlocked && !editing && entries.length >= 1 && entries.length <= 100 &&
    (!unresolved || (related && retryEligible && batch.acknowledged))
  const retainedStatuses = unresolved && related ? new Map(batch.entries.map(({ studentId, status }) => [studentId, status])) : new Map()

  async function submit(event) {
    event.preventDefault()
    const signal = lifetime.current
    if (!canSubmit || !signal || signal.aborted) return
    let payload
    try {
      payload = buildAttendancePayload(scope, roster.data, occupied, entries)
    } catch {
      setOutcome({ kind: 'error', text: 'Check the selected date, period and student entries.' })
      return
    }
    setOutcome(null)
    const result = await submission.submit(scope, payload)
    if (!result || signal.aborted) return
    if (!result.tracked) setOutcome(result)
    if (result.refreshRoster) roster.retry()
    if (result.refresh) attendance.retry()
  }

  async function submitCorrection(payload) {
    const signal = lifetime.current
    if (!editing || !signal || signal.aborted) return
    const phase = await submission.submitCorrection(scope, editing.record, payload)
    if (!phase || signal.aborted) return
    setEditing(null)
    attendance.retry()
    if (phase === 'authority-lost') {
      roster.retry()
      onAuthorityLost()
    }
  }

  function notice() {
    if (!outcome) return null
    if (outcome.refresh && !ready) {
      const failed = roster.status === 'error' || attendance.status === 'error'
      return (
        <div className="space-y-2">
          <p role={failed ? 'alert' : 'status'} className="text-sm text-royal-midnight">
            {failed ? 'Reconciliation failed. Refresh the failed read before submitting again.' : 'Refreshing authoritative attendance…'}
            {` ${outcome.text}`}
          </p>
          {failed && <Button variant="outline" onClick={() => { roster.retry(); attendance.retry() }}>Refresh roster and attendance</Button>}
        </div>
      )
    }
    return <p role="alert" className="text-sm text-royal-midnight">{outcome.text}</p>
  }

  const columns = [
    { key: 'name', header: 'Student', rowHeader: true, render: (row) => <span className="break-words">{row.name}</span> },
    { key: 'code', header: 'Code', render: (row) => row.code || 'Unavailable' },
    { key: 'rollNo', header: 'Roll number' },
    { key: 'status', header: 'Attendance status', render: (row) => {
      const existing = recorded.get(row._id)
      if (existing) return (
        <div className="space-y-1">
          <p className="inline-block rounded-control bg-ivory-mist px-2 py-1 text-sm font-medium text-royal-midnight">{statusLabel(existing.status)} (recorded)</p>
          {isAttendanceRevision(existing.revision) && !unresolved && !correctionBlocked && (
            <Button variant="outline" size="sm" aria-label={`Correct attendance for ${row.name}, roll ${row.rollNo}`}
              onClick={() => setEditing({ student: row, record: existing })}>Correct</Button>
          )}
        </div>
      )
      if (occupied.has(row._id)) return <span className="font-medium">Already recorded for this period</span>
      return (
        <Select label={`Status for ${row.name}, roll ${row.rollNo}`} options={statusOptions} value={unresolved ? retainedStatuses.get(row._id) ?? '' : draft[row._id] ?? ''}
          disabled={unresolved || correctionBlocked} onChange={(event) => {
            const value = event.target.value
            setDraft((current) => ({ ...current, [row._id]: value }))
          }} />
      )
    } },
  ]

  return (
    <section aria-labelledby="attendance-roster-heading" className="min-w-0 space-y-4">
      <h2 id="attendance-roster-heading" className="text-xl font-semibold">Eligible student roster</h2>
      <p className="rounded-control bg-ivory-mist p-3 text-sm font-medium [overflow-wrap:anywhere]">
        {context} · <time dateTime={scope.date}>{scope.date}</time>
      </p>
      {notice()}
      {related && <BatchNotice batch={batch} ready={ready} retryEligible={retryEligible}
        readFailed={roster.status === 'error' || attendance.status === 'error'}
        onRefresh={() => { roster.retry(); attendance.retry() }} onAcknowledge={() => submission.acknowledge(scope)} />}
      {correction?.phase === 'uncertain' && ready && sameAttendanceScope(correction.scope, scope) && (
        <Button variant="outline" onClick={attendance.retry}>Refresh correction evidence</Button>
      )}
      {roster.status === 'error' && <TeacherReadError resource="eligible roster" error={roster.error} onRetry={roster.retry} retryLabel="Retry roster" />}
      {attendance.status === 'error' && <TeacherReadError resource="existing attendance" error={attendance.error} onRetry={attendance.retry} retryLabel="Retry attendance" />}
      {!ready && (roster.status === 'loading' || attendance.status === 'loading') && <LoadingState label="Loading roster and existing attendance…" />}
      {ready && (roster.data.length === 0 ? (
        <EmptyState title="No eligible students" description="There are no active students in this roster." />
      ) : (
        <form onSubmit={submit} className="min-w-0 space-y-4">
          <p className="text-sm text-accessible-muted">{occupied.size} recorded · {roster.data.length - occupied.size} unmarked</p>
          <StudentRosterFilter value={search} onChange={setSearch} visible={visibleStudents.length} total={roster.data.length} />
          <DataTable caption="Student attendance marking" columns={columns} rows={visibleStudents} getRowId={(row) => row._id}
            emptyTitle="No matching students" emptyDescription="Try another name, code or roll number." />
          {occupied.size === roster.data.length && <p role="status" className="text-sm text-accessible-muted">All eligible students have recorded attendance.</p>}
          {entries.length > 100 && <p role="alert" className="text-sm text-error">Select no more than 100 students per submission.</p>}
          <div className="flex flex-wrap items-center gap-3 rounded-card border border-silver-linen bg-porcelain p-3 sm:p-4">
            <Button type="submit" loading={saving} disabled={!canSubmit}>Save attendance</Button>
            <p className="text-sm text-accessible-muted">{entries.length} selected</p>
            {search.trim() && entries.some(({ studentId }) => !visibleStudents.some(({ _id }) => _id === studentId)) &&
              <p className="text-sm text-accessible-muted">The batch includes selected entries hidden by the search.</p>}
          </div>
        </form>
      ))}
      {editing && <CorrectionDialog {...editing} context={context} saving={correcting}
        onClose={() => setEditing(null)} onSubmit={submitCorrection} />}
    </section>
  )
}

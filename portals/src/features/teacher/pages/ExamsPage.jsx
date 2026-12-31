import { useCallback, useRef, useState } from 'react'
import { useSelector } from 'react-redux'
import { Button, Input, SearchableSelect } from '../../../shared/components/ui/index.js'
import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { LoadingState } from '../../../shared/components/common/LoadingState.jsx'
import { correctMark, createMarks, readClasses, readClassNames, readExams, readMarks, readRoster } from '../api.js'
import { matchesRosterSearch } from '../academic-data.js'
import StudentRosterFilter from '../components/StudentRosterFilter.jsx'
import TeacherReadError from '../components/TeacherReadError.jsx'
import { useTeacherRead } from '../useTeacherRead.js'
import { isDenial } from '../communication-data.js'
import { reconcileMarkBatch, validateMarkCorrection, validateMarkEntries } from '../marks-data.js'

function readTarget(read, target) {
  return read.attempt >= target
}

function MarkCorrection({ mark, student, exam, actorId, marksRead, onRefresh, onUnresolvedChange, blocked, scopeVisible }) {
  const [marks, setMarks] = useState(String(mark.marksObtained))
  const [isAbsent, setIsAbsent] = useState(mark.isAbsent)
  const [reason, setReason] = useState('')
  const [write, setWrite] = useState({ status: 'idle' })
  const [error, setError] = useState('')
  const lock = useRef(false)
  const refreshed = write.status === 'awaiting' && readTarget(marksRead, write.targetAttempt) && marksRead.status === 'ready'
  const refreshFailed = write.status === 'awaiting' && readTarget(marksRead, write.targetAttempt) && marksRead.status === 'error'
  const current = refreshed ? marksRead.data.find((row) => row._id === mark._id) : null
  const matching = current && current.examId === write.examId && current.studentId === write.studentId &&
    current.enteredBy === actorId && current.marksObtained === write.payload?.marksObtained && current.isAbsent === write.payload?.isAbsent

  async function submit() {
    if (lock.current || !scopeVisible || blocked || exam.published || (write.status === 'awaiting' && !write.acknowledged)) return
    let payload
    try {
      payload = write.status === 'awaiting' && write.acknowledged ? write.payload :
        validateMarkCorrection(exam, mark, marks.trim() === '' ? Number.NaN : Number(marks), isAbsent, reason)
    } catch {
      setError('Enter valid marks within the exam maximum and a correction reason of 1 to 180 characters.')
      return
    }
    const retryingUnresolvedCorrection = write.status === 'awaiting' && write.acknowledged
    const unresolvedWrite = write
    lock.current = true
    setError('')
    setWrite({ status: 'pending' })
    onUnresolvedChange(true, { type: 'correction', markId: mark._id, studentId: mark.studentId })
    let outcome = 'success'
    try {
      await correctMark(mark, payload, actorId)
    } catch (failure) {
      if (failure?.definitive && failure.status !== 409) {
        if (retryingUnresolvedCorrection) {
          setWrite({ ...unresolvedWrite, acknowledged: false, retryMessage: failure.message,
            targetAttempt: (marksRead.attempt ?? 0) + 1 })
          onRefresh()
        } else {
          setWrite({ status: 'error', message: failure.message })
          onUnresolvedChange(false)
          if (isDenial(failure)) onRefresh()
        }
        lock.current = false
        return
      }
      outcome = failure?.status === 409 ? 'conflict' : 'uncertain'
    }
    setWrite({ status: 'awaiting', payload, outcome, examId: mark.examId, studentId: mark.studentId,
      targetAttempt: (marksRead.attempt ?? 0) + 1, acknowledged: false })
    onRefresh()
    lock.current = false
  }

  function refresh() {
    setWrite((currentWrite) => ({ ...currentWrite, targetAttempt: (marksRead.attempt ?? 0) + 1, acknowledged: false }))
    onRefresh()
  }

  if (!scopeVisible) return null
  return (
    <div role="group" aria-label={`Correct marks for ${student.name}`} className="mt-3 grid min-w-0 gap-3 rounded-control border border-silver-linen p-3 sm:grid-cols-2">
      <Input label={`Correct marks for ${student.name}`} type="number" min="0" max={exam.maxMarks} step="1" value={marks} required
        onChange={(event) => { setMarks(event.target.value); setError('') }} disabled={blocked || exam.published || write.status === 'pending' || write.status === 'awaiting'} error={error} />
      <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
        <input type="checkbox" checked={isAbsent} disabled={blocked || exam.published || write.status === 'pending' || write.status === 'awaiting'}
          onChange={(event) => { setIsAbsent(event.target.checked); if (event.target.checked) setMarks('0') }} /> Absent (marks must be 0)
      </label>
      <Input label="Correction reason" value={reason} onChange={(event) => { setReason(event.target.value); setError('') }}
        maxLength={180} required disabled={blocked || exam.published || write.status === 'pending' || write.status === 'awaiting'} />
      {write.status === 'error' && <p role="alert" className="text-sm text-error sm:col-span-2">{write.message}</p>}
      {write.status === 'awaiting' && !matching && <div className="space-y-2 sm:col-span-2">
        {write.retryMessage && <p role="alert" className="text-sm text-error">The retry was rejected. The earlier correction remains unresolved; refresh marks before another deliberate retry.</p>}
        <p role={refreshFailed ? 'alert' : 'status'} className="text-sm text-error">
          {refreshFailed ? 'The correction outcome could not be verified. Refresh marks before retrying.' : refreshed ?
            `Refreshed marks show ${current ? `${current.marksObtained} marks${current.isAbsent ? ' (absent)' : ''}` : 'no active mark'}; the earlier correction remains unresolved.` :
            'Refreshing authorized marks to verify the correction. No automatic retry was made.'}
        </p>
        {refreshFailed && <Button type="button" variant="outline" onClick={refresh}>Refresh marks</Button>}
        {refreshed && current && !blocked && !write.acknowledged && <Button type="button" variant="outline"
          onClick={() => setWrite((state) => ({ ...state, acknowledged: true }))}>Acknowledge correction retry risk</Button>}
        {write.acknowledged && <p role="status">Retry risk acknowledged. Select Retry correction to deliberately resend the same correction.</p>}
      </div>}
      {matching && <p role="status" className="sm:col-span-2">{write.outcome === 'success'
        ? 'Correction saved and confirmed.'
        : write.outcome === 'conflict'
          ? 'Current server values match the attempted changes. The earlier correction was rejected.'
          : 'Current server values match the attempted changes. The outcome of the earlier request remains unknown.'}</p>}
      {error && <p role="alert" className="text-sm text-error sm:col-span-2">{error}</p>}
      {matching ? <Button type="button" className="sm:col-span-2" onClick={() => {
        setMarks(String(current.marksObtained)); setIsAbsent(current.isAbsent); setReason(''); setWrite({ status: 'idle' }); onUnresolvedChange(false)
      }}>Done reviewing correction</Button> : <Button type="button" className="sm:col-span-2" loading={write.status === 'pending'}
        onClick={() => void submit()}
        disabled={blocked || exam.published || write.status === 'pending' || write.status === 'awaiting' && !write.acknowledged}>
        {write.status === 'awaiting' ? 'Retry correction' : 'Save correction'}
      </Button>}
    </div>
  )
}

function MarksEditor({ exam, roster, marks, actorId, onRefresh, marksAttempt, examAttempt, marksStatus, examsStatus, exams, onUnresolvedChange, blocked, unresolvedCorrectionId, correctionScopeValid, scopeVisible }) {
  const [values, setValues] = useState({})
  const [studentSearch, setStudentSearch] = useState('')
  const [error, setError] = useState('')
  const [write, setWrite] = useState({ status: 'idle' })
  const lock = useRef(false)
  const existing = new Map(marks.filter((mark) => mark.examId === exam._id).map((mark) => [mark.studentId, mark]))
  const allowedToWrite = scopeVisible && !exam.published && !blocked
  const visibleCount = scopeVisible ? roster.filter((student) => matchesRosterSearch(student, studentSearch)).length : 0

  async function create(entries, previous = null) {
    if (lock.current || !scopeVisible || exam.published || blocked && !previous || write.status === 'awaiting' && !previous) return
    lock.current = true
    setError('')
    setWrite({ status: 'pending' })
    let outcome = 'success'
    let confirmed = previous?.confirmed ?? []
    try {
      const created = await createMarks({ examId: exam._id, entries }, actorId)
      confirmed = [...confirmed, ...created.map(({ _id, studentId }) => ({ _id, studentId }))]
    } catch (failure) {
      if (failure?.definitive && failure.status !== 409) {
        if (previous) {
          setWrite({ status: 'awaiting', batch: { ...previous, acknowledged: false, retryMessage: failure.message,
            currentMarksAttempt: marksAttempt, currentExamAttempt: examAttempt,
            targetMarksAttempt: marksAttempt + 1, targetExamAttempt: examAttempt + 1 } })
          onRefresh()
        } else {
          setWrite({ status: 'error', message: failure.message })
          onUnresolvedChange(false)
          if (isDenial(failure)) onRefresh()
        }
        lock.current = false
        return
      }
      outcome = failure?.status === 409 ? 'conflict' : 'uncertain'
    }
    const batch = {
      examId: previous?.examId ?? exam._id,
      actorId,
      entries: previous?.entries ?? entries,
      confirmed,
      outcome,
      acknowledged: false,
      targetMarksAttempt: (previous?.currentMarksAttempt ?? marksAttempt) + 1,
      targetExamAttempt: (previous?.currentExamAttempt ?? examAttempt) + 1,
    }
    setWrite({ status: 'awaiting', batch })
    onUnresolvedChange(true)
    onRefresh()
    lock.current = false
  }

  async function submit(event) {
    event.preventDefault()
    if (blocked || write.status === 'awaiting' || lock.current) return
    try {
      const payload = validateMarkEntries(exam, roster, values, marks)
      onUnresolvedChange(true)
      await create(payload.entries, null)
    } catch {
      setError('Select at least one eligible student and enter whole-number marks within the exam maximum. Absent students must have 0 marks.')
    }
  }

  const pendingBatch = write.status === 'awaiting' ? write.batch : null
  const readsReady = scopeVisible && pendingBatch && marksAttempt >= pendingBatch.targetMarksAttempt && examAttempt >= pendingBatch.targetExamAttempt &&
    marksStatus === 'ready' && examsStatus === 'ready'
  const readsFailed = pendingBatch && marksAttempt >= pendingBatch.targetMarksAttempt && examAttempt >= pendingBatch.targetExamAttempt &&
    (marksStatus === 'error' || examsStatus === 'error')
  const assessment = readsReady ? reconcileMarkBatch(pendingBatch, marks) : null
  const freshExam = exams.find((row) => row._id === pendingBatch?.examId)
  const lockedAfterRead = pendingBatch && readsReady && (!freshExam || freshExam.published)
  const batchResolved = assessment?.kind === 'matching'
  const retryEntries = assessment?.kind === 'inconclusive' && !lockedAfterRead
    ? assessment.retryable.filter(({ studentId }) => roster.some(({ _id }) => _id === studentId)) : []
  const unresolved = Boolean(pendingBatch && !batchResolved)

  function retryBatchRead() {
    setWrite({ status: 'awaiting', batch: { ...pendingBatch, acknowledged: false,
      currentMarksAttempt: marksAttempt, currentExamAttempt: examAttempt,
      targetMarksAttempt: marksAttempt + 1, targetExamAttempt: examAttempt + 1 } })
    onRefresh()
  }

  function retryMissing() {
    if (!pendingBatch || !assessment || pendingBatch.acknowledged !== true || !retryEntries.length || lockedAfterRead) return
    void create(retryEntries, { ...pendingBatch, currentMarksAttempt: marksAttempt, currentExamAttempt: examAttempt })
  }

  return (
    <section aria-labelledby="exam-mark-entry-heading" className="space-y-4">
      <h3 id="exam-mark-entry-heading" className="text-xl font-semibold">Student marks</h3>
      {scopeVisible && <p className="rounded-control bg-ivory-mist p-3 text-sm font-medium [overflow-wrap:anywhere]">
        {exam.name} · Maximum marks {exam.maxMarks}
      </p>}
      {unresolved && <div className="space-y-2 rounded-card border border-error/30 p-4">
        <p role="alert" className="text-sm text-error">
          {readsFailed ? 'Marks reconciliation failed. The earlier batch may have committed; refresh before any retry.' :
            !readsReady ? 'Refreshing authorized marks and exam status. No automatic retry was made.' : lockedAfterRead ?
              'The exam is now published or no longer available. The earlier batch cannot be retried.' : assessment?.kind === 'conflicting' ?
                `${assessment.conflicting.length} record(s) conflict with the submitted values. Review the current marks; no automatic retry was made.` :
                  `${assessment?.matching.length ?? 0} confirmed · ${assessment?.missing.length ?? 0} unconfirmed. An empty or partial read does not prove the remaining writes failed.`}
        </p>
        {pendingBatch.retryMessage && <p role="alert" className="text-sm text-error">The retry was rejected. The earlier batch remains unresolved; only a new fresh marks and exam read can support another deliberate retry.</p>}
        {readsFailed && <Button variant="outline" type="button" onClick={retryBatchRead}>Refresh marks and exam status</Button>}
        {retryEntries.length > 0 && !pendingBatch.acknowledged && <Button variant="outline" type="button"
          onClick={() => setWrite((current) => ({ status: 'awaiting', batch: { ...current.batch, acknowledged: true } }))}>
          Acknowledge marks retry risk
        </Button>}
        {pendingBatch.acknowledged && retryEntries.length > 0 && <>
          <p role="status">Retry risk acknowledged. Retry will include only missing student entries.</p>
          <Button type="button" onClick={retryMissing}>Retry remaining marks</Button>
        </>}
      </div>}
      {batchResolved && <div className="space-y-2">
        <p role="status">All marks in the earlier batch are confirmed in the refreshed records.</p>
        <Button type="button" variant="outline" onClick={() => { setWrite({ status: 'idle' }); setValues({}); setError(''); onUnresolvedChange(false) }}>Continue</Button>
      </div>}
      {write.status === 'error' && <p role="alert" className="text-sm text-error">{write.message}</p>}
      {exam.published && <p role="status" className="text-sm text-accessible-muted">This exam is published. New marks and corrections are locked.</p>}
      <form className="space-y-4" noValidate onSubmit={submit}>
        {scopeVisible && <StudentRosterFilter value={studentSearch} onChange={setStudentSearch} visible={visibleCount} total={roster.length} />}
        {scopeVisible && !visibleCount && <EmptyState title="No matching students" description="Try another name, code or roll number." />}
        <div className="divide-y divide-silver-linen rounded-card border border-silver-linen bg-porcelain">
          {roster.map((student) => {
            const mark = existing.get(student._id)
            const filteredOut = scopeVisible && !matchesRosterSearch(student, studentSearch)
            return <div key={student._id} hidden={filteredOut}
              className={`min-w-0 gap-3 p-4 md:grid-cols-[minmax(0,1fr)_minmax(12rem,1fr)] ${filteredOut ? 'hidden' : 'grid'}`}>
              <div className="min-w-0">
                {scopeVisible && <>
                  <h4 className="break-words font-semibold">{student.name}</h4>
                  <p className="text-sm text-accessible-muted">{student.code || 'Code unavailable'} · Roll {student.rollNo}</p>
                  {mark && <p className="mt-2">{mark.isAbsent ? 'Absent · 0 marks' : `${mark.marksObtained} / ${exam.maxMarks} marks`}</p>}
                </>}
                {mark && !exam.published && <MarkCorrection mark={mark} student={student} exam={exam} actorId={actorId}
                  marksRead={{ attempt: marksAttempt, status: marksStatus, data: marks }} onRefresh={onRefresh}
                  onUnresolvedChange={onUnresolvedChange} scopeVisible={scopeVisible}
                  blocked={!correctionScopeValid || blocked && unresolvedCorrectionId !== mark._id} />}
                {mark && exam.published && <p className="text-sm text-accessible-muted">Correction locked because the exam is published.</p>}
              </div>
              {scopeVisible && !mark && <div className="grid gap-3 sm:grid-cols-2">
                <Input label={`Marks for ${student.name}`} type="number" min="0" max={exam.maxMarks} step="1"
                  value={values[student._id]?.marks ?? ''} disabled={!allowedToWrite || unresolved}
                    onChange={(event) => { setValues((current) => ({ ...current, [student._id]: { ...current[student._id], marks: event.target.value, isAbsent: false } })); setError('') }} />
                <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
                  <input type="checkbox" checked={values[student._id]?.isAbsent ?? false} disabled={!allowedToWrite || unresolved}
                    onChange={(event) => setValues((current) => ({ ...current, [student._id]: { marks: event.target.checked ? '0' : '', isAbsent: event.target.checked } }))} /> Absent (0 marks)
                </label>
              </div>}
            </div>
          })}
        </div>
        {error && <p role="alert" className="text-sm text-error">{error}</p>}
        {write.status === 'error' && <p role="alert" className="text-sm text-error">{write.message}</p>}
        {roster.length > 100 && <p className="text-sm text-accessible-muted">Each save accepts up to 100 students. Enter a subset, confirm it, then enter the remaining students in another batch.</p>}
        {scopeVisible && studentSearch.trim() && <p className="text-sm text-accessible-muted">Saving includes entered marks hidden by the search.</p>}
        <Button type="submit" loading={write.status === 'pending'} disabled={!allowedToWrite || unresolved || write.status === 'awaiting' || write.status === 'pending' || roster.length === 0}>
          Save exam marks
        </Button>
      </form>
    </section>
  )
}

function ExamMarks({ actorId }) {
  const examsRead = useTeacherRead(readExams)
  const allocationsRead = useTeacherRead(readClasses)
  const classNames = useTeacherRead(readClassNames)
  const [selectedExamId, setSelectedExamId] = useState('')
  const [examSearch, setExamSearch] = useState('')
  const [selectedExamSnapshot, setSelectedExamSnapshot] = useState(null)
  const [hasUnresolvedBatch, setHasUnresolvedBatch] = useState(false)
  const [unresolvedCorrection, setUnresolvedCorrection] = useState(null)
  const [rosterCache, setRosterCache] = useState({ scope: null, rows: [] })
  const marksRead = useTeacherRead(readMarks)
  const freshSelectedExam = examsRead.status === 'ready' ? examsRead.data.find((row) => row._id === selectedExamId) ?? null : null
  const exam = freshSelectedExam ?? (hasUnresolvedBatch ? selectedExamSnapshot : null)
  const allocation = exam && allocationsRead.status === 'ready' ? allocationsRead.data.find(({ sectionId, subjectId }) =>
    sectionId?._id === exam.sectionId && subjectId?._id === exam.subjectId && sectionId.classId === subjectId.classId) : null
  const rosterClassId = allocation?.sectionId.classId
  const rosterSectionId = exam?.sectionId
  const rosterSubjectId = exam?.subjectId
  const rosterScope = rosterClassId && rosterSectionId && rosterSubjectId
    ? `${rosterClassId}/${rosterSectionId}/${rosterSubjectId}` : null
  const rosterRead = useCallback(async (signal) => {
    const [classId, sectionId, subjectId] = rosterScope?.split('/') ?? []
    const rows = rosterScope ? await readRoster({ classId, sectionId, subjectId }, signal) : []
    if (!signal.aborted) setRosterCache({ scope: rosterScope, rows })
    return rows
  }, [rosterScope])
  const roster = useTeacherRead(rosterRead)
  const rosterRows = roster.status === 'ready' ? roster.data : rosterCache.scope === rosterScope ? rosterCache.rows : []
  const options = examsRead.status === 'ready' ? examsRead.data.map((row) => {
    const pair = allocationsRead.status === 'ready' ? allocationsRead.data.find(({ sectionId, subjectId }) =>
      sectionId?._id === row.sectionId && subjectId?._id === row.subjectId && sectionId.classId === subjectId.classId) : null
    const className = pair && (classNames.data?.get(pair.sectionId.classId) ?? `Class ID: ${pair.sectionId.classId}`)
    return { value: row._id, label: `${row.name} · ${row.date}${pair ? ` · ${className} · ${pair.sectionId.name} · ${pair.subjectId.name}` : ''}` }
  }) : []
  // Keep the unresolved editor mounted while its protected workspace is hidden during reconciliation.
  if (hasUnresolvedBatch && selectedExamSnapshot && !options.some(({ value }) => value === selectedExamSnapshot._id)) {
    options.push({ value: selectedExamSnapshot._id, label: `${selectedExamSnapshot.name} · ${selectedExamSnapshot.date}` })
  }
  const allReadsReady = examsRead.status === 'ready' && allocationsRead.status === 'ready' && marksRead.status === 'ready'
  const selectedScopeReady = !selectedExamId || Boolean(freshSelectedExam && allocation && roster.status === 'ready')
  const protectedDataVisible = allReadsReady && selectedScopeReady
  const records = protectedDataVisible ? marksRead.data.filter((mark) => {
    const currentExam = examsRead.data.find((row) => row._id === mark.examId)
    const authorizedPair = currentExam && allocationsRead.data.some(({ sectionId, subjectId }) =>
      sectionId?._id === currentExam.sectionId && subjectId?._id === currentExam.subjectId && sectionId.classId === subjectId.classId)
    const currentRosterMember = !selectedExamId || mark.examId !== selectedExamId || rosterRows.some(({ _id }) => _id === mark.studentId)
    return authorizedPair && currentRosterMember
  }) : []
  const recoverySnapshot = unresolvedCorrection?.snapshot
  const editorExam = exam ?? (hasUnresolvedBatch ? recoverySnapshot?.exam : null)
  const editorAllocation = allocation ?? (hasUnresolvedBatch ? recoverySnapshot?.allocation : null)
  const editorRoster = allocation && roster.status === 'ready' ? rosterRows :
    hasUnresolvedBatch ? recoverySnapshot?.roster ?? [] : []
  const editorRecords = protectedDataVisible ? records : hasUnresolvedBatch ? recoverySnapshot?.marks ?? [] : []
  const hasErrors = examsRead.status === 'error' || allocationsRead.status === 'error' || marksRead.status === 'error'
  const showWorkspace = allReadsReady || hasUnresolvedBatch && Boolean(exam)

  function refresh() {
    marksRead.retry()
    examsRead.retry()
    allocationsRead.retry()
    roster.retry()
  }

  function updateUnresolved(value, context = null) {
    setHasUnresolvedBatch(value)
    setUnresolvedCorrection(value ? { ...context, snapshot: {
      exam: freshSelectedExam ?? exam,
      allocation,
      roster: rosterRows,
      marks: records,
    } } : null)
  }
  const correctionNoLongerActionable = unresolvedCorrection && (!records.some(({ _id }) => _id === unresolvedCorrection.markId) ||
    examsRead.status === 'ready' && (!freshSelectedExam || freshSelectedExam.published) ||
    allocationsRead.status === 'ready' && !allocation ||
    roster.status === 'ready' && !roster.data.some(({ _id }) => _id === unresolvedCorrection.studentId))

  return (
    <section aria-labelledby="teacher-exams-heading" className="min-w-0 max-w-6xl space-y-6">
      <header>
        <h1 id="teacher-exams-heading" className="text-2xl font-semibold text-royal-midnight sm:text-3xl">Examinations and Marks</h1>
        <p className="mt-2 text-sm text-accessible-muted">Review authorized exams and enter or correct student marks.</p>
      </header>
      {examsRead.status === 'loading' || allocationsRead.status === 'loading' || marksRead.status === 'loading' ?
        <LoadingState label="Loading authorized exams, allocations and marks…" /> : null}
      {examsRead.status === 'error' && <TeacherReadError resource="authorized exams" error={examsRead.error} onRetry={examsRead.retry} />}
      {allocationsRead.status === 'error' && <TeacherReadError resource="teacher allocations" error={allocationsRead.error} onRetry={allocationsRead.retry} />}
      {marksRead.status === 'error' && <TeacherReadError resource="entered marks" error={marksRead.error} onRetry={marksRead.retry} />}
      {hasErrors && hasUnresolvedBatch && <p role="alert">A marks write is unresolved. Refresh authorized marks and exam status before retrying.</p>}
      {!hasErrors && hasUnresolvedBatch && !unresolvedCorrection?.markId && !protectedDataVisible &&
        <p role="status">A marks batch remains unresolved while access is being checked.</p>}
      {correctionNoLongerActionable && <p role="alert">A mark correction remains unresolved. A safe retry requires current authorization and a fresh read of the original mark.</p>}
      {selectedExamId && roster.status === 'loading' && <LoadingState label="Refreshing the authorized exam roster…" />}
      {selectedExamId && roster.status === 'error' && <TeacherReadError resource="exam roster" error={roster.error} onRetry={roster.retry} />}
      {([examsRead, allocationsRead, marksRead, roster].some((read) => read.error?.status === 403) ||
        selectedExamId && allReadsReady && (!freshSelectedExam || !allocation)) &&
        <Button variant="outline" type="button" onClick={refresh}>Recheck marks access</Button>}
      {showWorkspace && <div hidden={!protectedDataVisible} aria-hidden={!protectedDataVisible} className="min-w-0 space-y-6">
        {options.length === 0 ? <EmptyState title="No authorized exams" description="No active exams are available in your current teacher allocations." /> : (
          <>
            <div className="max-w-lg rounded-card border border-silver-linen bg-porcelain p-3 sm:p-4">
              <SearchableSelect label="Authorized exam" value={selectedExamId} search={examSearch} onSearchChange={setExamSearch}
                options={options.filter(({ label }) => label.toLowerCase().includes(examSearch.trim().toLowerCase()))}
                selectedOption={options.find(({ value }) => value === selectedExamId)}
                onChange={(nextId) => {
                  setExamSearch('')
                  setSelectedExamId(nextId)
                  setSelectedExamSnapshot(examsRead.status === 'ready' ? examsRead.data.find((row) => row._id === nextId) ?? null : selectedExamSnapshot)
                }} disabled={hasUnresolvedBatch || examsRead.status !== 'ready'} />
            </div>
            {exam && <section aria-labelledby="selected-exam-heading" className="space-y-2 rounded-card border border-silver-linen bg-porcelain p-4 [overflow-wrap:anywhere]">
              <h2 id="selected-exam-heading" className="text-xl font-semibold">{exam.name}</h2>
              {allocation && <p className="text-sm text-accessible-muted">{allocation.sectionId.name} · {allocation.subjectId.name}</p>}
              <p>{exam.date} · Maximum marks {exam.maxMarks} · {exam.published ? 'Published' : 'Unpublished'}</p>
            </section>}
            {exam && !allocation && <p role="alert" className="text-sm text-error">{hasUnresolvedBatch ?
              'The exam allocation is no longer available. The previous marks write remains unresolved and cannot be retried in this scope.' :
              'The exam no longer has a matching active teacher allocation. Refresh exams and allocations before continuing.'}</p>}
            {exam && allocation && roster.status === 'ready' && rosterRows.length === 0 &&
              <EmptyState title="No eligible students" description="There are no active enrolled students in this exam section." />}
            {editorExam && editorAllocation && editorRoster.length > 0 && (roster.status === 'ready' || hasUnresolvedBatch) &&
                <MarksEditor key={`${editorExam._id}/${actorId}`} exam={editorExam} roster={editorRoster} marks={editorRecords}
                  actorId={actorId} onRefresh={refresh} marksAttempt={marksRead.attempt} examAttempt={examsRead.attempt}
                  marksStatus={marksRead.status} examsStatus={examsRead.status} exams={examsRead.status === 'ready' ? examsRead.data : [editorExam]}
                  onUnresolvedChange={updateUnresolved} blocked={hasUnresolvedBatch} unresolvedCorrectionId={unresolvedCorrection?.markId}
                  scopeVisible={protectedDataVisible}
                  correctionScopeValid={Boolean(freshSelectedExam && !freshSelectedExam.published && allocation && roster.status === 'ready')} />}
            <section aria-labelledby="teacher-entered-marks-heading" className="space-y-3">
              <h2 id="teacher-entered-marks-heading" className="text-xl font-semibold">Marks entered by you</h2>
              {records.length === 0 ? <EmptyState title="No marks entered" description="Marks you enter for currently authorized exams will appear here." /> :
                <ul className="grid min-w-0 gap-3 sm:grid-cols-2">
                  {records.map((mark) => {
                    const rowExam = (examsRead.data ?? [exam].filter(Boolean)).find((entry) => entry._id === mark.examId)
                    const student = rowExam?._id === exam?._id && roster.status === 'ready' ? rosterRows.find((row) => row._id === mark.studentId) : null
                    return <li key={mark._id} className="min-w-0 rounded-card border border-silver-linen bg-porcelain p-4">
                      <p className="break-words font-semibold">{student?.name ?? (rowExam ? rowExam.name : 'Authorized exam mark')}</p>
                      {student?.code && <p className="text-sm text-accessible-muted">{student.code} · Roll {student.rollNo}</p>}
                      <p>{rowExam?.name ?? 'Exam'} · {mark.isAbsent ? 'Absent · 0 marks' : `${mark.marksObtained} marks`}</p>
                      {rowExam?.published && <p className="text-sm text-accessible-muted">Published · correction locked</p>}
                    </li>
                  })}
                </ul>}
            </section>
          </>
        )}
      </div>}
    </section>
  )
}

export default function ExamsPage() {
  const actorId = useSelector((state) => state.auth.user?.id)
  return <ExamMarks key={actorId} actorId={actorId} />
}

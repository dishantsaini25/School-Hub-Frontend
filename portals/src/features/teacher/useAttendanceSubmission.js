import { useCallback, useEffect, useRef, useState } from 'react'
import { correctAttendance, createAttendance, readAttendance } from './api.js'
import { ApiError } from '../../shared/api/errors.js'
import { matchesAttendanceScope, reconcileAttendanceBatch, sameAttendanceEntries, sameAttendanceScope } from './attendance-data.js'

export function hasUnresolvedAttendance(batch) {
  return Boolean(batch && batch.phase !== 'resolved')
}

export function correctionBlocksWrites(correction) {
  return correction?.phase === 'saving' || (correction?.phase === 'uncertain' && !correction.acknowledged)
}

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
  return { kind: 'uncertain', refresh: true }
}

function mergeConfirmed(previous, rows) {
  const confirmed = new Map(previous.map(({ studentId, _id }) => [studentId, _id]))
  for (const { studentId, _id } of rows) {
    if (!confirmed.has(studentId)) confirmed.set(studentId, _id)
  }
  return Array.from(confirmed, ([studentId, _id]) => ({ studentId, _id }))
}

// One batch per identity-keyed attendance page. The ref guards synchronous events;
// state is the render projection. No batch leaves this owning page.
export function useAttendanceSubmission(actorId) {
  const [batch, setBatch] = useState(null)
  const [correction, setCorrection] = useState(null)
  const current = useRef(null)
  const currentCorrection = useRef(null)
  const lifetime = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller.signal
    return () => controller.abort()
  }, [])

  const publish = useCallback((next) => {
    current.current = next
    setBatch(next)
  }, [])

  const publishCorrection = useCallback((next) => {
    currentCorrection.current = next
    setCorrection(next)
  }, [])

  const readRecords = useCallback(async (signal) => {
    const owner = lifetime.current
    const previous = current.current
    const pendingCorrection = currentCorrection.current
    const checking = hasUnresolvedAttendance(previous) && previous.phase !== 'saving' && owner && !owner.aborted && !signal.aborted
      ? { ...previous, phase: 'checking', acknowledged: false, assessment: null } : null
    if (checking) publish(checking)
    const isCurrent = () => checking && !signal.aborted && !owner.aborted && current.current === checking
    try {
      const records = await readAttendance(signal)
      // This endpoint is actor-scoped. An inconsistent owner cannot be used as authoritative evidence.
      if (records.some((row) => row.markedBy !== actorId)) throw new ApiError('INVALID_RESPONSE')
      if (isCurrent()) {
        const assessment = reconcileAttendanceBatch(checking, records)
        publish({ ...checking, assessment, confirmed: mergeConfirmed(checking.confirmed, assessment.matching),
          phase: assessment.missing.length ? 'reviewed' : 'resolved' })
      }
      if (pendingCorrection?.phase === 'uncertain' && !owner?.aborted && !signal.aborted &&
          currentCorrection.current === pendingCorrection) {
        const { record } = pendingCorrection
        const observed = records.find((row) => row._id === record._id && row.studentId === record.studentId &&
          matchesAttendanceScope(row, record))
        publishCorrection({ ...pendingCorrection, observed: observed ?? null })
      }
      return records
    } catch (error) {
      if (isCurrent()) publish({ ...checking, phase: 'read-failed' })
      throw error
    }
  }, [actorId, publish, publishCorrection])

  function acknowledge(scope) {
    const pending = current.current
    if (pending?.phase === 'reviewed' && pending.actorId === actorId && sameAttendanceScope(pending.scope, scope) && pending.assessment.retryEntries.length) {
      publish({ ...pending, acknowledged: true })
    }
  }

  function resetAcknowledgement() {
    const pending = current.current
    if (pending?.acknowledged) publish({ ...pending, acknowledged: false })
  }

  async function submit(scope, payload) {
    const owner = lifetime.current
    const previous = current.current
    if (!owner || owner.aborted || correctionBlocksWrites(currentCorrection.current) ||
        previous?.phase === 'saving' || !matchesAttendanceScope(payload, scope)) return null
    const retry = hasUnresolvedAttendance(previous)
    if (retry && (previous.actorId !== actorId || previous.phase !== 'reviewed' || !previous.acknowledged ||
        !sameAttendanceScope(previous.scope, scope) || !sameAttendanceEntries(previous.assessment.retryEntries, payload.entries))) return null

    const attemptEntries = Object.freeze(payload.entries.map((entry) => Object.freeze({ ...entry })))
    const original = retry ? previous : {
      actorId,
      scope: Object.freeze({ ...scope }),
      entries: attemptEntries,
      confirmed: [],
    }
    const saving = { ...original, attemptEntries, phase: 'saving', assessment: null, acknowledged: false, result: null }
    publish(saving)
    let result
    let confirmed = saving.confirmed
    try {
      const saved = await createAttendance(payload)
      if (saved.some((row) => row.markedBy !== actorId)) result = { kind: 'uncertain', refresh: true }
      else {
        confirmed = mergeConfirmed(confirmed, saved)
        result = { kind: 'success', refresh: true }
      }
    } catch (error) {
      result = submissionFailure(error)
    }

    // Leaving the page does not cancel a server transaction. Ignore its late UI result.
    if (owner.aborted || current.current !== saving) return null
    const tracked = retry || result.kind === 'success' || result.kind === 'uncertain'
    if (tracked) {
      publish({ ...saving, confirmed, result, phase: 'awaiting' })
      return { ...result, tracked: true, refresh: true }
    }
    publish(null)
    return result
  }

  async function submitCorrection(scope, record, payload) {
    const owner = lifetime.current
    if (!owner || owner.aborted || hasUnresolvedAttendance(current.current) ||
        correctionBlocksWrites(currentCorrection.current) || record.markedBy !== actorId ||
        !matchesAttendanceScope(record, scope)) return null
    const saving = { record, scope, phase: 'saving' }
    publishCorrection(saving)
    let next
    try {
      const updated = await correctAttendance(record, payload)
      next = { phase: 'saved', updated }
    } catch (error) {
      if (['STALE_SESSION', 'DISPLACED', 'CANCELLED'].includes(error?.code)) {
        if (!owner.aborted && currentCorrection.current === saving) publishCorrection(null)
        return null
      }
      if (error?.definitive && error.status === 409) next = { phase: 'conflict' }
      else if (error?.definitive && [403, 404].includes(error.status)) next = { phase: 'authority-lost' }
      else if (error?.definitive) next = { phase: 'rejected', message: error.message }
      else next = { phase: 'uncertain', acknowledged: false }
    }
    if (owner.aborted || currentCorrection.current !== saving) return null
    publishCorrection({ ...saving, ...next })
    return next.phase
  }

  function acknowledgeCorrection() {
    const pending = currentCorrection.current
    if (pending?.phase === 'uncertain') publishCorrection({ ...pending, acknowledged: true })
  }

  return { batch, correction, readRecords, submit, acknowledge, resetAcknowledgement, submitCorrection, acknowledgeCorrection }
}

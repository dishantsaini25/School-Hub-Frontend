import { ApiError } from '../../shared/api/errors.js'
import { isId, isRecord } from './dashboard-data.js'

const invalid = () => { throw new ApiError('INVALID_RESPONSE') }
const validDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

export function parseExams(data) {
  if (!Array.isArray(data)) invalid()
  const ids = new Set()
  return data.map((exam) => {
    if (!isRecord(exam) || ![exam._id, exam.sectionId, exam.subjectId].every(isId) || ids.has(exam._id) ||
        typeof exam.name !== 'string' || !exam.name.trim() || !validDate(exam.date) ||
        !Number.isSafeInteger(exam.maxMarks) || exam.maxMarks < 1 || exam.maxMarks > 100000000 ||
        typeof exam.published !== 'boolean' || exam.archived !== false) invalid()
    ids.add(exam._id)
    return exam
  })
}

export function parseMarks(data) {
  if (!Array.isArray(data)) invalid()
  const ids = new Set()
  const slots = new Set()
  return data.map((mark) => {
    if (!isRecord(mark) || ![mark._id, mark.examId, mark.studentId, mark.enteredBy].every(isId) ||
        ids.has(mark._id) || !Number.isSafeInteger(mark.marksObtained) || mark.marksObtained < 0 ||
        typeof mark.isAbsent !== 'boolean' || (mark.isAbsent && mark.marksObtained !== 0) || mark.archived !== false) invalid()
    const slot = `${mark.examId}/${mark.studentId}`
    if (slots.has(slot)) invalid()
    ids.add(mark._id)
    slots.add(slot)
    return mark
  })
}

export function validateCreatedMarks(data, payload, actorId) {
  const rows = parseMarks(data)
  const expected = new Map(payload.entries.map((entry) => [entry.studentId, entry]))
  if (!isId(actorId) || rows.length !== expected.size || rows.some((mark) => {
    const entry = expected.get(mark.studentId)
    return mark.examId !== payload.examId || mark.enteredBy !== actorId || !entry ||
      mark.marksObtained !== entry.marksObtained || mark.isAbsent !== entry.isAbsent
  })) invalid()
  return rows
}

export function validateCorrectedMark(data, original, payload, actorId) {
  const [mark] = parseMarks([data])
  if (mark._id !== original._id || mark.examId !== original.examId || mark.studentId !== original.studentId ||
      mark.enteredBy !== actorId || mark.marksObtained !== payload.marksObtained || mark.isAbsent !== payload.isAbsent) invalid()
  return mark
}

export function validateMarkEntries(exam, roster, values, existingMarks) {
  if (!isRecord(exam) || !isId(exam._id) || exam.published || !Number.isSafeInteger(exam.maxMarks) ||
      !Array.isArray(roster) || !Array.isArray(existingMarks) || !isRecord(values)) {
    throw new ApiError('INVALID')
  }
  const rosterIds = new Set(roster.map(({ _id }) => _id))
  if (rosterIds.size !== roster.length || roster.some(({ _id }) => !isId(_id))) throw new ApiError('INVALID')
  const existing = new Set(existingMarks.filter(({ examId }) => examId === exam._id).map(({ studentId }) => studentId))
  const entries = []
  for (const studentId of rosterIds) {
    const value = values[studentId]
    if (!value || (value.marks === '' && !value.isAbsent)) continue
    const marksObtained = value.isAbsent ? 0 : Number(value.marks)
    if (existing.has(studentId) || !Number.isSafeInteger(marksObtained) || marksObtained < 0 || marksObtained > exam.maxMarks ||
        typeof value.isAbsent !== 'boolean' || (value.isAbsent && marksObtained !== 0)) throw new ApiError('INVALID')
    entries.push({ studentId, marksObtained, isAbsent: value.isAbsent })
  }
  if (entries.length < 1 || entries.length > 100 || new Set(entries.map(({ studentId }) => studentId)).size !== entries.length) {
    throw new ApiError('INVALID')
  }
  return { examId: exam._id, entries }
}

export function validateMarkCorrection(exam, mark, marksObtained, isAbsent, reason) {
  const clean = typeof reason === 'string' ? reason.trim() : ''
  if (!isRecord(exam) || exam.published || !isRecord(mark) || mark.examId !== exam._id ||
      !Number.isSafeInteger(marksObtained) || marksObtained < 0 || marksObtained > exam.maxMarks ||
      typeof isAbsent !== 'boolean' || (isAbsent && marksObtained !== 0) || !clean || clean.length > 180) {
    throw new ApiError('INVALID')
  }
  return { marksObtained, isAbsent, reason: clean }
}

export function reconcileMarkBatch(batch, marks) {
  const expected = new Map(batch.entries.map((entry) => [entry.studentId, entry]))
  const rows = marks.filter((mark) => mark.examId === batch.examId && expected.has(mark.studentId))
  const byStudent = new Map()
  for (const row of rows) byStudent.set(row.studentId, [...(byStudent.get(row.studentId) ?? []), row])
  const matching = []
  const conflicting = []
  const missing = []
  for (const [studentId, entry] of expected) {
    const found = byStudent.get(studentId) ?? []
    if (!found.length) missing.push(entry)
    else if (found.length !== 1 || found[0].enteredBy !== batch.actorId ||
      found[0].marksObtained !== entry.marksObtained || found[0].isAbsent !== entry.isAbsent ||
      (batch.confirmed?.some((row) => row.studentId === studentId && row._id !== found[0]._id))) conflicting.push(entry)
    else matching.push(found[0])
  }
  const known = new Set((batch.confirmed ?? []).map(({ studentId }) => studentId))
  const retryable = missing.filter(({ studentId }) => !known.has(studentId))
  return { kind: conflicting.length ? 'conflicting' : missing.length ? 'inconclusive' : 'matching', matching, conflicting, missing, retryable }
}

export function reconcileMarkCorrection(correction, marks) {
  const row = marks.find((mark) => mark._id === correction.markId)
  if (!row) return { kind: 'inconclusive' }
  if (row.examId !== correction.examId || row.studentId !== correction.studentId || row.enteredBy !== correction.actorId) {
    return { kind: 'conflicting', row }
  }
  return row.marksObtained === correction.marksObtained && row.isAbsent === correction.isAbsent
    ? { kind: 'matching', row } : { kind: 'conflicting', row }
}

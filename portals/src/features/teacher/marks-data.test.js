import test from 'node:test'
import assert from 'node:assert/strict'
import { reconcileMarkBatch, validateMarkEntries, validateMarkCorrection } from './marks-data.js'
import { workflowFixtures as f } from './tests/response-fixtures.js'

const roster = f.roster(f.cedar._id).map((row) => ({ _id: row.studentId._id, name: row.studentId.name, rollNo: row.rollNo }))
const exam = f.exam()

test('validates maximum marks and absent-zero entries against the authorized roster', () => {
  const payload = validateMarkEntries(exam, roster, {
    [roster[0]._id]: { marks: '100', isAbsent: false },
    [roster[1]._id]: { marks: '0', isAbsent: true },
  }, [])
  assert.deepEqual(payload, { examId: exam._id, entries: [
    { studentId: roster[0]._id, marksObtained: 100, isAbsent: false },
    { studentId: roster[1]._id, marksObtained: 0, isAbsent: true },
  ] })
})

test('rejects fractional, over-maximum, duplicate roster, and already-recorded mark entries', () => {
  assert.throws(() => validateMarkEntries(exam, roster, { [roster[0]._id]: { marks: '2.5', isAbsent: false } }, []))
  assert.throws(() => validateMarkEntries(exam, roster, { [roster[0]._id]: { marks: '101', isAbsent: false } }, []))
  assert.throws(() => validateMarkEntries(exam, [roster[0], roster[0]], { [roster[0]._id]: { marks: '1', isAbsent: false } }, []))
  assert.throws(() => validateMarkEntries(exam, roster, { [roster[0]._id]: { marks: '1', isAbsent: false } }, [f.mark({ studentId: roster[0]._id })]))
  assert.throws(() => validateMarkEntries(exam, roster, { [roster[0]._id]: { marks: '1', isAbsent: 1 } }, []))
})

test('requires a trimmed bounded correction reason and valid corrected score', () => {
  assert.deepEqual(validateMarkCorrection(exam, f.mark(), 0, true, '  Absent entry corrected  '), {
    marksObtained: 0, isAbsent: true, reason: 'Absent entry corrected',
  })
  assert.throws(() => validateMarkCorrection(exam, f.mark(), 101, false, 'Valid reason'))
  assert.throws(() => validateMarkCorrection(exam, f.mark(), 20, false, '   '))
  assert.throws(() => validateMarkCorrection(f.exam({ published: true }), f.mark(), 20, false, 'Valid reason'))
})

test('never retries records already confirmed by the original bulk response', () => {
  const batch = {
    examId: exam._id, actorId: f.teacherId,
    entries: [
      { studentId: roster[0]._id, marksObtained: 80, isAbsent: false },
      { studentId: roster[1]._id, marksObtained: 70, isAbsent: false },
    ],
    confirmed: [{ _id: f.markId, studentId: roster[0]._id }],
  }
  const result = reconcileMarkBatch(batch, [])
  assert.equal(result.kind, 'inconclusive')
  assert.deepEqual(result.retryable, [{ studentId: roster[1]._id, marksObtained: 70, isAbsent: false }])
})

test('accepts successive batches of at most 100 from a roster larger than 100', () => {
  const largeRoster = Array.from({ length: 101 }, (_, index) => ({
    _id: (1000 + index).toString(16).padStart(24, '0'), name: `Synthetic learner ${index + 1}`, rollNo: String(index + 1),
  }))
  const firstValues = Object.fromEntries(largeRoster.slice(0, 100).map((student) => [student._id, { marks: '50', isAbsent: false }]))
  const oversized = { ...firstValues, [largeRoster[100]._id]: { marks: '50', isAbsent: false } }
  assert.throws(() => validateMarkEntries(exam, largeRoster, oversized, []), { code: 'INVALID' })
  const first = validateMarkEntries(exam, largeRoster, firstValues, [])
  assert.equal(first.entries.length, 100)

  const firstRecords = first.entries.map((entry, index) => f.mark({
    _id: (2000 + index).toString(16).padStart(24, '0'), examId: exam._id, studentId: entry.studentId,
    marksObtained: entry.marksObtained, isAbsent: entry.isAbsent,
  }))
  const nextValues = { [largeRoster[100]._id]: { marks: '60', isAbsent: false } }
  const second = validateMarkEntries(exam, largeRoster, nextValues, firstRecords)
  assert.deepEqual(second.entries, [{ studentId: largeRoster[100]._id, marksObtained: 60, isAbsent: false }])
})


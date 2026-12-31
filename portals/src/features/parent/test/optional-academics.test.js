import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseExaminations, parseTeacherAllocations } from '../academicData.js'

const id = (number) => number.toString(16).padStart(24, '0')
const reference = (number, name) => ({ _id: id(number), name })
const science = reference(8, 'Science')
const maths = reference(9, 'Mathematics')
const teacher = reference(10, 'Sam Teacher')
const sameName = reference(11, teacher.name)
const allocation = { _id: id(1), sectionId: id(2), archived: false, teacherId: teacher, subjectId: science }
const exam = { _id: id(3), sectionId: id(2), archived: false, name: 'Synthetic assessment',
  date: '2028-02-29', maxMarks: 50, published: false, subjectId: science }
const invalid = { code: 'INVALID_RESPONSE' }

test('teacher allocations group by ID and deduplicate subjects by ID', () => {
  const data = [
    allocation,
    { ...allocation, _id: id(4) },
    { ...allocation, _id: id(5), subjectId: maths },
    { ...allocation, _id: id(6), teacherId: sameName },
    { ...allocation, _id: id(7), subjectId: reference(12, science.name) },
  ]
  assert.deepEqual(parseTeacherAllocations(data), {
    hasUnavailableTeachers: false,
    teachers: [
      { id: teacher._id, name: teacher.name, subjects: [
        { id: science._id, name: science.name }, { id: maths._id, name: maths.name },
        { id: id(12), name: science.name },
      ], hasUnavailableSubject: false },
      { id: sameName._id, name: sameName.name,
        subjects: [{ id: science._id, name: science.name }], hasUnavailableSubject: false },
    ],
  })
})

test('teacher allocation privacy, empty arrays and unavailable references', () => {
  assert.deepEqual(parseTeacherAllocations([]), { teachers: [], hasUnavailableTeachers: false })
  assert.deepEqual(parseTeacherAllocations([{ ...allocation, teacherId: null }]),
    { teachers: [], hasUnavailableTeachers: true })
  assert.deepEqual(parseTeacherAllocations([
    { ...allocation, archived: true },
    { ...allocation, subjectId: null, teacherId: { ...teacher, email: 'synthetic@school.test' } },
    { ...allocation, _id: id(9), teacherId: undefined },
  ]), {
    teachers: [{ id: teacher._id, name: teacher.name, subjects: [], hasUnavailableSubject: true }],
    hasUnavailableTeachers: true,
  })
})

test('teacher allocation validation rejects bad IDs, non-populated references, contradictions and mixed sections', () => {
  for (const patch of [
    { _id: 'invalid' }, { sectionId: 'invalid' }, { teacherId: { ...teacher, _id: 1 } },
    { teacherId: { ...teacher, name: '' } }, { teacherId: teacher._id },
    { subjectId: maths._id }, { subjectId: { ...maths, name: null } }, { archived: undefined },
  ]) assert.throws(() => parseTeacherAllocations([{ ...allocation, ...patch }]), invalid)
  assert.throws(() => parseTeacherAllocations([allocation, { ...allocation, sectionId: id(14) }]), invalid)
  assert.throws(() => parseTeacherAllocations([allocation, { ...allocation, teacherId: { ...teacher, name: 'Conflicting name' } }]), invalid)
  assert.throws(() => parseTeacherAllocations({ data: [] }), invalid)
})

test('schedule retains approved published and unpublished dates while projecting only schedule fields', () => {
  const published = { ...exam, _id: id(5), name: 'Published assessment', published: true, subjectId: null }
  assert.deepEqual(parseExaminations([{
    ...exam, marksObtained: 21, grade: 'F', publishedBy: id(15), createdAt: 'synthetic',
  }, { ...exam, archived: true }, published]), [
    { id: exam._id, name: exam.name, date: '2028-02-29', maxMarks: 50, published: false, subject: science.name },
    { id: published._id, name: published.name, date: '2028-02-29', maxMarks: 50, published: true, subject: null },
  ])
  assert.deepEqual(parseExaminations([]), [])
})

test('schedule rejects malformed rows, publication values, calendar dates and maximum marks', () => {
  for (const patch of [
    { name: undefined }, { name: ' ' }, { _id: 'invalid' }, { sectionId: 'invalid' }, { archived: 'false' },
    { date: '2027-02-29' }, { date: '2028-02-29T00:00:00Z' }, { date: '2028-04-31' },
    { maxMarks: '50' }, { maxMarks: 0 }, { maxMarks: 12.5 }, { maxMarks: 100_000_001 },
    { published: undefined }, { published: null }, { published: 'false' }, { subjectId: { _id: id(25) } },
  ]) assert.throws(() => parseExaminations([{ ...exam, ...patch }]), invalid)
  assert.throws(() => parseExaminations([exam, exam]), invalid)
  assert.throws(() => parseExaminations({ success: true, message: 'OK', data: [] }), invalid)
})

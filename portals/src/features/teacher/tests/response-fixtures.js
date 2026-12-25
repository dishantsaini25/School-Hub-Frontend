const success = (data) => ({ status: 200, body: { success: true, message: 'OK', data } })
const failure = (status, code, message) => ({
  status,
  body: { success: false, code, message, fieldErrors: {} },
})

const noCurrentSession = failure(404, 'NOT_FOUND', 'No current academic session')
const forbidden = failure(403, 'FORBIDDEN', 'Role denied')
const serverFailure = failure(500, 'INTERNAL', 'INTERNAL')

const id = (number) => number.toString(16).padStart(24, '0')
const classId = id(1)
const cedar = { _id: id(2), name: 'Section Cedar', classId }
const maple = { _id: id(3), name: 'Section Maple', classId }
const science = { _id: id(4), name: 'Science', classId }
const mathematics = { _id: id(5), name: 'Mathematics', classId }

function allocation(number, sectionId, subjectId) {
  return {
    _id: id(number),
    teacherId: id(6),
    sectionId,
    subjectId,
    archived: false,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
  }
}

const assigned = [
  allocation(7, cedar, science),
  allocation(8, cedar, mathematics),
  allocation(9, maple, science),
]

const missingSubject = { ...assigned[1] }
delete missingSubject.subjectId

export const dashboardResponses = {
  nonzero: success({ allocations: 3, pendingLeaves: 2, assignments: 7 }),
  zero: success({ allocations: 0, pendingLeaves: 0, assignments: 0 }),
  missingCount: success({ allocations: 3, assignments: 7 }),
  invalidCount: success({ allocations: 3, pendingLeaves: -1, assignments: '7' }),
  noCurrentSession,
  forbidden,
  serverFailure,
}

export const classesResponses = {
  assigned: success(assigned),
  empty: success([]),
  defensiveReferences: success([{ ...assigned[0], sectionId: null }, missingSubject, assigned[2]]),
  malformedPayload: success({ allocations: assigned }),
  noCurrentSession,
  forbidden,
  serverFailure,
}

const otherClassId = id(10)
const birch = { _id: id(11), name: 'Section Birch', classId: otherClassId }
const history = { _id: id(12), name: 'History', classId: otherClassId }
const students = [
  { _id: id(21), name: 'Example Learner One', code: 'EX-01' },
  { _id: id(22), name: 'Example Learner Two', code: 'EX-02' },
  { _id: id(23), name: 'Example Learner Three', code: 'EX-03' },
]
const sessionId = id(30)
const teacherId = id(6)
const otherTeacherId = id(14)
const assignmentId = id(80)
const submissionId = id(81)
const examId = id(82)
const markId = id(83)

function assignment(values = {}) {
  return {
    _id: assignmentId, sectionId: cedar._id, subjectId: science._id, teacherId,
    title: 'Example science task', description: 'Synthetic assignment description', maxMarks: 100,
    dueDate: '2026-12-20', status: 'draft', archived: false,
    createdAt: '2026-08-01T00:00:00.000Z', updatedAt: '2026-08-01T00:00:00.000Z',
    ...values,
  }
}

function submission(values = {}) {
  return {
    _id: submissionId, assignmentId, studentId: { _id: students[0]._id, name: students[0].name }, text: 'Synthetic submitted work', isLate: false,
    archived: false, createdAt: '2026-08-02T00:00:00.000Z', updatedAt: '2026-08-02T00:00:00.000Z',
    ...values,
  }
}

function exam(values = {}) {
  return {
    _id: examId, sectionId: cedar._id, subjectId: science._id, name: 'Synthetic science exam',
    date: '2026-12-21', maxMarks: 100, published: false, archived: false,
    ...values,
  }
}

function mark(values = {}) {
  return {
    _id: markId, examId, studentId: students[0]._id, marksObtained: 75, isAbsent: false,
    enteredBy: teacherId, archived: false, ...values,
  }
}

export const workflowFixtures = {
  classId, otherClassId, cedar, maple, birch, science, mathematics, history, students, sessionId, teacherId, otherTeacherId,
  assignmentId, submissionId, examId, markId, assignment, submission, exam, mark,
  allocations: [...assigned, allocation(13, birch, history)],
  classNames: [{ _id: classId, name: 'Example Grade A' }, { _id: otherClassId, name: 'Example Grade B' }],
  roster(sectionId) {
    const members = sectionId === cedar._id ? students.slice(0, 2) : students.slice(2)
    return members.map((studentId, index) => ({
      _id: id(40 + students.indexOf(studentId)), studentId, sectionId, sessionId, rollNo: String(index + 1), archived: false,
    }))
  },
  attendance(scope, studentId, status, identity = 60) {
    const { sectionId, subjectId, date, period } = scope
    return { _id: id(identity), studentId, sectionId, subjectId, date, period, status, markedBy: teacherId, archived: false }
  },
  timetable: [
    { _id: id(71), sessionId, teacherId, sectionId: maple._id, subjectId: science._id, day: 3, period: 2, room: 'Example Room B' },
    { _id: id(72), sessionId, teacherId, sectionId: cedar._id, subjectId: mathematics._id, day: 1, period: 4, room: 'Example Room C' },
    { _id: id(73), sessionId, teacherId, sectionId: cedar._id, subjectId: science._id, day: 1, period: 1, room: 'Example Room A' },
  ],
}

export const workflowSuccess = (data, status = 200) => ({ ...success(data), status })
export const workflowFailure = (status, code) => failure(status, code, 'Synthetic ' + code)

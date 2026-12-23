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

// Keep uncertain writes for the current signed-in account across academic routes.
const empty = Object.freeze([])
const operations = new Map()
const listeners = new Set()
let nextId = 0

export function subscribeMasterMutations(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getMasterMutations(owner) {
  return operations.get(owner) ?? empty
}

function publish(owner, values) {
  operations.set(owner, values)
  for (const listener of listeners) listener()
}

function naturalKey(kind, value) {
  if (!value) return null
  const fields = {
    sections: ['sessionId', 'classId', 'name'], subjects: ['classId', 'code'],
    enrollments: ['studentId', 'sessionId'], allocations: ['teacherId', 'sectionId', 'subjectId'],
    timetables: ['sectionId', 'day', 'period'], exams: ['sectionId', 'subjectId', 'name'],
  }[kind] ?? ['name']
  if (fields.some((field) => value[field] == null || !String(value[field]).trim())) return null
  return JSON.stringify(fields.map((field) => String(value[field]).trim().toLowerCase()))
}

export function relatedMasterMutations(values, context) {
  if (!context) return []
  const keysFor = (operation) => [
    naturalKey(operation.kind, operation.record),
    naturalKey(operation.kind, { ...operation.record, ...operation.changes }),
  ].filter(Boolean)
  const keys = keysFor(context)
  return values.filter((operation) => {
    if (operation.kind !== context.kind) return false
    if (operation.id && context.id && operation.id === context.id) return true
    return keysFor(operation).some((key) => keys.includes(key))
  })
}

// This check and insertion run synchronously before any network dispatch.
export function beginMasterMutation(owner, context, acknowledged = []) {
  const values = getMasterMutations(owner)
  const related = relatedMasterMutations(values, context)
  if (related.some((item) => item.status === 'pending' || !acknowledged.includes(item.operationId))) return null
  const operation = { ...context, operationId: ++nextId, status: 'pending' }
  // Acknowledging a retry does not establish the outcome of earlier writes.
  publish(owner, [...values, operation])
  return operation
}

export function updateMasterMutation(owner, operationId, changes) {
  publish(owner, getMasterMutations(owner).map((item) => item.operationId === operationId ? { ...item, ...changes } : item))
}

export function finishMasterMutation(owner, operationId) {
  publish(owner, getMasterMutations(owner).filter((item) => item.operationId !== operationId))
}

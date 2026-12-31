import { ApiError } from '../../shared/api/errors.js'
import { isId, isRecord } from './dashboard-data.js'

export function parseClassTeacherSections(data) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  const seen = new Set()
  return data.map((row) => {
    if (!isRecord(row) || !isId(row._id) || !isId(row.sessionId) || !isRecord(row.classId) ||
        !isId(row.classId._id) || typeof row.name !== 'string' || !row.name.trim() ||
        typeof row.classId.name !== 'string' || !row.classId.name.trim() || seen.has(row._id)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    seen.add(row._id)
    return { _id: row._id, name: row.name, sessionId: row.sessionId, classId: { _id: row.classId._id, name: row.classId.name } }
  })
}

export function dailyOptions(rows, selection) {
  const classes = new Map(rows.map(({ classId }) => [classId._id, classId.name]))
  const sections = rows.filter(({ classId }) => classId._id === selection.classId)
    .map(({ _id, name }) => ({ value: _id, label: name }))
  return {
    classes: Array.from(classes, ([value, label]) => ({ value, label })),
    sections,
    authorized: sections.some(({ value }) => value === selection.sectionId),
  }
}

export function parsePublicClasses(data) {
  if (!Array.isArray(data)) throw new ApiError('INVALID_RESPONSE')
  const names = new Map()
  for (const row of data) {
    if (!isRecord(row) || !isId(row._id) || typeof row.name !== 'string' || !row.name.trim() || names.has(row._id)) {
      throw new ApiError('INVALID_RESPONSE')
    }
    names.set(row._id, row.name)
  }
  return names
}

export function validAllocationPairs(allocations) {
  return allocations.filter(({ sectionId, subjectId }) =>
    sectionId && subjectId && sectionId.classId === subjectId.classId,
  )
}

export function matchesRosterSearch(student, search) {
  const query = search.trim().toLocaleLowerCase()
  return !query || [student.name, student.code, student.rollNo].some((value) =>
    String(value ?? '').toLocaleLowerCase().includes(query),
  )
}

export function academicOptions(allocations, selection, classNames) {
  const pairs = validAllocationPairs(allocations)
  const classIds = new Set(pairs.map(({ sectionId }) => sectionId.classId))
  const sections = new Map()
  const subjects = new Map()
  for (const { sectionId, subjectId } of pairs) {
    if (sectionId.classId !== selection.classId) continue
    sections.set(sectionId._id, sectionId.name)
    if (sectionId._id === selection.sectionId) subjects.set(subjectId._id, subjectId.name)
  }
  const options = (entries) => Array.from(entries, ([value, label]) => ({ value, label }))
  return {
    classes: Array.from(classIds, (value) => ({ value, label: classNames?.get(value) ?? `Class ID: ${value}` })),
    sections: options(sections),
    subjects: options(subjects),
    authorized: subjects.has(selection.subjectId),
  }
}

export function changeAcademicSelection(selection, field, value) {
  if (field === 'classId') return { ...selection, classId: value, sectionId: '', subjectId: '' }
  if (field === 'sectionId') return { ...selection, sectionId: value, subjectId: '' }
  return { ...selection, [field]: value }
}

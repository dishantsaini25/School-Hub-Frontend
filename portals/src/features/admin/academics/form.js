const idPattern = /^[a-f0-9]{24}$/
const datePattern = /^\d{4}-\d{2}-\d{2}$/

function isDate(value) {
  if (!datePattern.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export function initialMasterValues(kind, record = {}) {
  if (kind === 'sessions') return {
    name: record.name ?? '', startDate: record.startDate ?? '', endDate: record.endDate ?? '',
    isCurrent: Boolean(record.isCurrent),
  }
  if (kind === 'classes') return { name: record.name ?? '' }
  if (kind === 'sections') return {
    sessionId: record.sessionId ?? '', classId: record.classId ?? '', name: record.name ?? '',
    capacity: record.capacity == null ? '' : String(record.capacity), classTeacherId: record.classTeacherId ?? '',
  }
  if (kind === 'subjects') return {
    classId: record.classId ?? '', name: record.name ?? '', code: record.code ?? '',
  }
  return {}
}

export function validateMasterForm(kind, values) {
  const errors = {}
  const payload = {}
  const name = values.name?.trim() ?? ''
  if (!name || name.length > 180) errors.name = 'Enter a name of 1 to 180 characters.'
  else payload.name = name

  if (kind === 'sessions') {
    if (!isDate(values.startDate)) errors.startDate = 'Enter a valid start date.'
    else payload.startDate = values.startDate
    if (!isDate(values.endDate)) errors.endDate = 'Enter a valid end date.'
    else if (isDate(values.startDate) && values.endDate <= values.startDate)
      errors.endDate = 'End date must be later than start date.'
    else payload.endDate = values.endDate
    payload.isCurrent = values.isCurrent === true
  } else if (kind === 'sections') {
    for (const field of ['sessionId', 'classId', 'classTeacherId']) {
      if (!idPattern.test(values[field] ?? '')) errors[field] = 'Select a valid option.'
      else payload[field] = values[field]
    }
    const capacity = Number(values.capacity)
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100_000_000)
      errors.capacity = 'Enter a whole number from 1 to 100,000,000.'
    else payload.capacity = capacity
  } else if (kind === 'subjects') {
    if (!idPattern.test(values.classId ?? '')) errors.classId = 'Select a valid class.'
    else payload.classId = values.classId
    const code = values.code?.trim() ?? ''
    if (!code || code.length > 180) errors.code = 'Enter a code of 1 to 180 characters.'
    else payload.code = code
  } else if (kind !== 'classes') {
    errors.form = 'This academic record type is unavailable.'
  }

  return { errors, payload }
}

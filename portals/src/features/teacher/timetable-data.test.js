import assert from 'node:assert/strict'
import test from 'node:test'
import { parseAllocations } from './dashboard-data.js'
import { parsePublicClasses } from './academic-data.js'
import { groupTimetable, parseTimetable } from './timetable-data.js'
import { workflowFixtures as f } from './tests/response-fixtures.js'

test('validates timetable IDs, numeric day and period, required room and row identity', () => {
  const row = f.timetable[0]
  assert.equal(parseTimetable([row])[0].room, row.room)
  assert.deepEqual(parseTimetable([]), [])
  for (const data of [null, {}, [row, row], ...[
    { day: 0 }, { day: 7 }, { day: '1' }, { period: 0 }, { period: 9 }, { period: 1.5 },
    { room: '' }, { room: 7 }, { sectionId: 'bad' }, { teacherId: 'bad' }, { sessionId: null }, { subjectId: {} }, { _id: 'bad' }, { archived: true },
  ].map((patch) => [{ ...row, ...patch }])]) {
    assert.throws(() => parseTimetable(data), { code: 'INVALID_RESPONSE' })
  }
})

test('groups six neutral days, sorts periods and retains multiple distinct entries', () => {
  const duplicateSlot = { ...f.timetable[2], _id: f.sessionId }
  const days = groupTimetable(parseTimetable([...f.timetable, duplicateSlot]), parseAllocations(f.allocations), parsePublicClasses(f.classNames))
  assert.deepEqual(days.map(({ label }) => label), ['Day 1', 'Day 2', 'Day 3', 'Day 4', 'Day 5', 'Day 6'])
  assert.deepEqual(days[0].entries.map(({ period }) => period), [1, 1, 4])
  assert.equal(days[0].entries.length, 3)
  assert.deepEqual(days[1].entries, [])
  assert.equal(days[2].entries[0].room, f.timetable[0].room)
  const science = days[0].entries.find(({ _id }) => _id === f.timetable[2]._id)
  assert.deepEqual([science.className, science.sectionName, science.subjectName], [f.classNames[0].name, f.cedar.name, f.science.name])
})

test('resolves labels only through an exact allocation and retains truthful ID fallbacks', () => {
  const rows = parseTimetable(f.timetable)
  const [day] = groupTimetable(rows, [])
  assert.equal(day.entries[0].className, 'Class unavailable')
  assert.equal(day.entries[0].sectionName, `Section ID: ${f.cedar._id}`)
  assert.equal(day.entries[0].subjectName, `Subject ID: ${f.science._id}`)
  const [resolved] = groupTimetable(rows, parseAllocations(f.allocations))
  assert.equal(resolved.entries[0].className, `Class ID: ${f.classId}`)
  assert.equal(resolved.entries[0].subjectName, f.science.name)
  const [unrelated] = groupTimetable(rows, parseAllocations([f.allocations[2]]))
  assert.equal(unrelated.entries[0].subjectName, `Subject ID: ${f.science._id}`)
})

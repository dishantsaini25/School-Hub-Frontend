import { useCallback, useState } from 'react'
import { DataTable, SearchableSelect } from '../../../shared/components/ui/index.js'
import { readRoster } from '../api.js'
import { matchesRosterSearch, validAllocationPairs } from '../academic-data.js'
import { useTeacherRead } from '../useTeacherRead.js'
import StudentRosterFilter from './StudentRosterFilter.jsx'
import TeacherReadError from './TeacherReadError.jsx'

const columns = [
  { key: 'name', header: 'Student', rowHeader: true, render: ({ name }) => <span className="[overflow-wrap:anywhere]">{name}</span> },
  { key: 'code', header: 'Code', render: ({ code }) => <span className="whitespace-nowrap">{code || 'Unavailable'}</span> },
  { key: 'rollNo', header: 'Roll number' },
]

function Roster({ allocation }) {
  const { classId, sectionId, subjectId } = allocation
  const read = useCallback((signal) => readRoster({ classId, sectionId, subjectId }, signal), [classId, sectionId, subjectId])
  const roster = useTeacherRead(read)
  const [search, setSearch] = useState('')
  if (roster.status === 'error') return <TeacherReadError resource="student roster" error={roster.error} onRetry={roster.retry} />
  const students = roster.data ?? []
  const rows = students.filter((student) => matchesRosterSearch(student, search))
  return <div className="min-w-0 space-y-3">
    {students.length > 0 && <StudentRosterFilter value={search} onChange={setSearch} visible={rows.length} total={students.length} />}
    <DataTable caption="Allocated student roster" rows={rows} columns={columns} getRowId={(row) => row._id}
      loading={roster.status === 'loading'} emptyTitle={search.trim() ? 'No matching students' : 'No eligible students'}
      emptyDescription={search.trim() ? 'Try another name, code or roll number.' : 'There are no active students in this roster.'} />
  </div>
}

export default function ClassRoster({ allocations, classNames }) {
  const [selected, setSelected] = useState('')
  const [search, setSearch] = useState('')
  const options = validAllocationPairs(allocations).map(({ _id, sectionId, subjectId }) => ({
    value: _id, classId: sectionId.classId, sectionId: sectionId._id, subjectId: subjectId._id,
    label: `${classNames?.get(sectionId.classId) ?? `Class ID: ${sectionId.classId}`} · ${sectionId.name} · ${subjectId.name}`,
  }))
  const chosen = options.find(({ value }) => value === selected)
  if (!options.length) return null
  return <section aria-labelledby="teacher-student-roster" className="min-w-0 space-y-4 rounded-card border border-silver-linen bg-porcelain p-3 sm:p-5">
    <h2 id="teacher-student-roster" className="text-xl font-semibold">Student roster</h2>
    <div className="max-w-lg">
      <SearchableSelect label="Roster allocation" value={selected} search={search} selectedOption={chosen}
        options={options.filter(({ label }) => label.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))}
        onSearchChange={setSearch} onChange={(value) => { setSelected(value); setSearch('') }} />
    </div>
    {chosen && <Roster key={chosen.value} allocation={chosen} />}
  </section>
}

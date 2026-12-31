import { EmptyState } from '../../../shared/components/common/EmptyState.jsx'
import { DataTable } from '../../../shared/components/ui/index.js'
import { getChildTeachers } from '../api.js'
import ChildAcademicPage from '../components/ChildAcademicPage.jsx'

const columns = [
  { key: 'name', header: 'Teacher', rowHeader: true, render: ({ name }) => (
    <span className="block min-w-32 [overflow-wrap:anywhere]">{name}</span>
  ) },
  { key: 'subjects', header: 'Allocated subjects', render: ({ subjects, hasUnavailableSubject }) => (
    <ul className="min-w-36 space-y-1 [overflow-wrap:anywhere]">
      {subjects.map(({ id, name }) => <li key={id}>{name}</li>)}
      {hasUnavailableSubject && <li className="text-accessible-muted">Subject unavailable</li>}
    </ul>
  ) },
]

function TeacherDirectory({ teachers, hasUnavailableTeachers }) {
  if (!teachers.length) {
    return hasUnavailableTeachers ? <EmptyState title="Teacher details unavailable"
      description="The school has allocations for this child, but the teacher names are unavailable." />
      : <EmptyState title="No teachers listed" description="Teachers allocated to this child’s section will appear here." />
  }
  return <div className="min-w-0 space-y-3">
    <DataTable caption="Teacher allocations" columns={columns} rows={teachers} />
    {hasUnavailableTeachers && <p className="text-sm text-accessible-muted">Some teacher details are unavailable.</p>}
  </div>
}

export default function MyTeachersPage() {
  return <ChildAcademicPage title="My Teachers" load={getChildTeachers}>
    {(data) => <TeacherDirectory {...data} />}
  </ChildAcademicPage>
}

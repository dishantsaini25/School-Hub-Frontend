import { useSelector } from 'react-redux'
import { RoutePills } from '../../../shared/components/ui/index.js'
import { selectParentSession } from '../childSlice.js'
import { findLinkedChild } from '../hooks/useLinkedChildRead.js'
import { LinkedChildContext } from '../components/ChildContext.jsx'
import LinkedChildren from '../components/LinkedChildren.jsx'

const academicLinks = [
  { to: '/parent/attendance', label: 'Attendance' },
  { to: '/parent/timetable', label: 'Timetable' },
  { to: '/parent/examinations', label: 'Examinations' },
  { to: '/parent/results', label: 'Results' },
  { to: '/parent/teachers', label: 'My Teachers' },
]

function ChildDirectory({ linked }) {
  const session = useSelector(selectParentSession)
  const selectedId = useSelector((state) => state.child.selectedId)
  const selected = findLinkedChild(linked, session, selectedId)
  return <>
    <ul aria-label="Linked children" className="grid gap-4 sm:grid-cols-2">
      {linked.children.map(({ id, name, relation }) => (
        <li key={id} className={`min-w-0 space-y-1 break-words rounded-card border bg-porcelain p-4
          ${id === selected?.id ? 'border-scholar-teal' : 'border-silver-linen'}`}>
          {id === selected?.id && <p className="text-sm font-semibold text-scholar-teal">Selected</p>}
          <h2 className="text-lg font-semibold">{name}</h2>
          <p className="text-accessible-muted">{relation}</p>
        </li>
      ))}
    </ul>
    <LinkedChildContext linked={linked} heading={false} />
    {selected && <RoutePills label="Child academic views" links={academicLinks} />}
  </>
}

export default function ChildrenPage() {
  return (
    <LinkedChildren title="My Children">
      {(linked) => <ChildDirectory linked={linked} />}
    </LinkedChildren>
  )
}

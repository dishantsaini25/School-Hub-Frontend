import { Link } from 'react-router-dom'
import LinkedChildren from '../components/LinkedChildren.jsx'

export default function ChildrenPage() {
  return (
    <LinkedChildren title="My Children">
      {({ children }) => (
        <>
          <ul className="grid gap-4 sm:grid-cols-2">
            {children.map(({ id, name, relation }) => (
              <li key={id} className="min-w-0 break-words rounded-card border border-silver-linen bg-porcelain p-4 shadow-sm">
                <h2 className="text-lg font-semibold">{name}</h2>
                <p className="text-accessible-muted">{relation}</p>
              </li>
            ))}
          </ul>
          <nav aria-label="Child academic views" className="flex flex-wrap gap-x-5 gap-y-2">
            <Link className="font-semibold text-scholar-teal underline" to="/parent/attendance">Attendance</Link>
            <Link className="font-semibold text-scholar-teal underline" to="/parent/timetable">Timetable</Link>
            <Link className="font-semibold text-scholar-teal underline" to="/parent/results">Results</Link>
          </nav>
        </>
      )}
    </LinkedChildren>
  )
}

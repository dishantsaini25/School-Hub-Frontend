import { Input } from '../../../shared/components/ui/index.js'

export default function StudentRosterFilter({ value, onChange, visible, total }) {
  return <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
    <div className="w-full max-w-sm">
      <Input label="Find a student" type="search" value={value} onChange={(event) => onChange(event.target.value)}
        placeholder="Name, code or roll number" autoComplete="off" />
    </div>
    <p role="status" className="text-sm text-accessible-muted">Showing {visible} of {total} students</p>
  </div>
}

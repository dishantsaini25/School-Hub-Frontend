import { Button } from '../../../shared/components/ui/index.js'
import { readClasses, readClassNames } from '../api.js'
import { useTeacherRead } from '../useTeacherRead.js'
import AllocationTable from './AllocationTable.jsx'
import TeacherReadError from './TeacherReadError.jsx'
import ClassRoster from './ClassRoster.jsx'

export default function AssignedSections() {
  const classes = useTeacherRead(readClasses)
  const classNames = useTeacherRead(readClassNames)

  if (classes.status === 'error') {
    return <TeacherReadError resource="assigned sections and subjects" error={classes.error} onRetry={classes.retry} />
  }

  return <div className="min-w-0 space-y-5">
    {classNames.status === 'error' && <div className="flex flex-wrap items-center gap-2">
      <p className="text-sm text-accessible-muted">Class names are unavailable.</p>
      <Button variant="outline" onClick={classNames.retry}>Retry class names</Button>
    </div>}
    <AllocationTable rows={classes.data ?? []} classNames={classNames.data ?? new Map()} loading={classes.status === 'loading'} />
    {classes.status === 'ready' && <ClassRoster allocations={classes.data} classNames={classNames.data} />}
  </div>
}

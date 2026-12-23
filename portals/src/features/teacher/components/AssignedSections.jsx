import { readClasses } from '../api.js'
import { useTeacherRead } from '../useTeacherRead.js'
import AllocationTable from './AllocationTable.jsx'
import TeacherReadError from './TeacherReadError.jsx'

export default function AssignedSections() {
  const classes = useTeacherRead(readClasses)

  if (classes.status === 'error') {
    return <TeacherReadError resource="assigned sections and subjects" error={classes.error} onRetry={classes.retry} />
  }

  return <AllocationTable rows={classes.data ?? []} loading={classes.status === 'loading'} />
}

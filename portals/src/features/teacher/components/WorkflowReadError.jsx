import { Button } from '../../../shared/components/ui/index.js'
import TeacherReadError from './TeacherReadError.jsx'

export default function WorkflowReadError({ resource, read, retry = read.retry }) {
  const denied = read.error?.status === 403 || read.error?.code === 'FORBIDDEN'
  return <>
    <TeacherReadError resource={resource} error={read.error} onRetry={retry} />
    {denied && <Button variant="outline" onClick={retry}>Recheck access</Button>}
  </>
}

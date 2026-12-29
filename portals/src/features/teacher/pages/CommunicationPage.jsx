import { useSelector } from 'react-redux'
import ConversationWorkspace from '../../communication/ConversationWorkspace.jsx'
import WorkflowReadError from '../components/WorkflowReadError.jsx'

export default function CommunicationPage() {
  const actorId = useSelector((state) => state.auth.user?.id)
  return actorId && <ConversationWorkspace key={actorId} actorId={actorId} role="teacher" ReadError={WorkflowReadError} />
}

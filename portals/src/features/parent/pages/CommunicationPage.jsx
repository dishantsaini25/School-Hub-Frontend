import { useSelector } from 'react-redux'
import ParticipantCommunication from '../../communication/ParticipantCommunication.jsx'
import { Button } from '../../../shared/components/ui/index.js'
import { selectParentSession } from '../childSlice.js'
import LinkedChildren from '../components/LinkedChildren.jsx'
import { findLinkedChild } from '../hooks/useLinkedChildRead.js'

function ChildCommunication({ linked }) {
  const session = useSelector(selectParentSession)
  const { selectedId, selectionRevision } = useSelector((state) => state.child)
  const child = findLinkedChild(linked, session, selectedId)
  if (!child) return null
  return <div className="min-w-0 space-y-3">
    <Button variant="outline" onClick={linked.retry}>Refresh linked children</Button>
    <ParticipantCommunication key={`${session.userId}/${child.id}/${selectionRevision}`}
      actorId={session.userId} studentId={child.id} role="parent" />
  </div>
}

export default function CommunicationPage() {
  return <LinkedChildren title="Communication">{(linked) => <ChildCommunication linked={linked} />}</LinkedChildren>
}

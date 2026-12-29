import { useSelector } from 'react-redux'
import ParticipantCommunication from '../../communication/ParticipantCommunication.jsx'
import { isId } from '../../communication/data.js'

export default function CommunicationPage() {
  const actorId = useSelector((state) => state.auth.user?.id)
  return isId(actorId) && <ParticipantCommunication key={actorId} actorId={actorId} studentId={actorId} role="student" />
}

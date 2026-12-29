import { useCallback } from 'react'
import { readTeacherChoices } from './api.js'
import ConversationWorkspace from './ConversationWorkspace.jsx'
import ReadError from './ReadError.jsx'
import { useConversationRead } from './useConversationRead.js'

export default function ParticipantCommunication({ role, actorId, studentId }) {
  const read = useCallback((signal) => readTeacherChoices(role, studentId, signal), [role, studentId])
  const teachers = useConversationRead(read)

  return <ConversationWorkspace role={role} actorId={actorId} studentId={studentId} ReadError={ReadError} directory={teachers} />
}

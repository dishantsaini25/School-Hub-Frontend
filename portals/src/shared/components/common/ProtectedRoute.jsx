import { useEffect } from 'react'
import { useSelector } from 'react-redux'
import { Navigate, useOutletContext } from 'react-router-dom'
import SessionStatus from './SessionStatus.jsx'

export function SessionInitialization({ children }) {
  const initialize = useOutletContext()
  const status = useSelector((state) => state.auth.status)

  useEffect(() => {
    // Restoration belongs to the tab session and can finish after this route unmounts.
    if (status === 'initializing') void initialize()
  }, [initialize, status])

  return children
}

export default function ProtectedRoute({ children }) {
  const { status, user } = useSelector((state) => state.auth)

  if (status === 'initializing') {
    return (
      <SessionInitialization>
        <SessionStatus status={status} />
      </SessionInitialization>
    )
  }
  if (status !== 'authenticated' || !user) return <Navigate to="/login" replace />

  return children
}

import { useSelector } from 'react-redux'
import { Navigate } from 'react-router-dom'
import ProtectedRoute from './ProtectedRoute.jsx'

export default function RoleRoute({ role, children }) {
  const userRole = useSelector((state) => state.auth.user?.role)

  return (
    <ProtectedRoute>
      {userRole === role ? children : <Navigate to="/forbidden" replace />}
    </ProtectedRoute>
  )
}

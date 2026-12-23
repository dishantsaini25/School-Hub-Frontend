import { Route, Routes } from 'react-router-dom'
import StudentLayout from '../../layouts/StudentLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import DashboardPage from './pages/DashboardPage.jsx'

export default function StudentRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="student"><StudentLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

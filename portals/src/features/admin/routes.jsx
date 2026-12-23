import { Route, Routes } from 'react-router-dom'
import AdminLayout from '../../layouts/AdminLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import DashboardPage from './dashboard/pages/DashboardPage.jsx'

export default function AdminRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="admin"><AdminLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

import { Route, Routes } from 'react-router-dom'
import ParentLayout from '../../layouts/ParentLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import DashboardPage from './pages/DashboardPage.jsx'

export default function ParentRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="parent"><ParentLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

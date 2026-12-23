import { Route, Routes } from 'react-router-dom'
import TeacherLayout from '../../layouts/TeacherLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import DashboardPage from './pages/DashboardPage.jsx'

export default function TeacherRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="teacher"><TeacherLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

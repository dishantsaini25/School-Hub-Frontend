import { Route, Routes } from 'react-router-dom'
import AdminLayout from '../../layouts/AdminLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import AccountsPage from './accounts/AccountsPage.jsx'
import DashboardPage from './dashboard/pages/DashboardPage.jsx'
import ParentLinksPage from './parent-links/ParentLinksPage.jsx'

export default function AdminRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="admin"><AdminLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="users" element={<AccountsPage />} />
        <Route path="parent-links" element={<ParentLinksPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

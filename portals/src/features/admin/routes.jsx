import { lazy } from 'react'
import { Link, Route, Routes } from 'react-router-dom'
import AdminLayout from '../../layouts/AdminLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import AccountsPage from './accounts/AccountsPage.jsx'
import DashboardPage from './dashboard/pages/DashboardPage.jsx'
import ParentLinksPage from './parent-links/ParentLinksPage.jsx'
import CmsAdminPage from './cms/CmsAdminPage.jsx'
import AuditLogPage from './cms/AuditLogPage.jsx'
import OperationalRecordsPage from './workflows/OperationalRecordsPage.jsx'
import EnquiriesPage from './enquiries/EnquiriesPage.jsx'

const AnnouncementsPage = lazy(() => import('./announcements/AnnouncementsPage.jsx'))
const KnowledgePage = lazy(() => import('./knowledge/KnowledgePage.jsx'))

function AdminDashboard() {
  return <>
    <nav aria-label="Administration tools" className="mb-4 flex flex-wrap gap-4">
      <Link className="underline" to="/admin/enquiries">Enquiries</Link>
      <Link className="underline" to="/admin/cms/pages">Content management</Link>
      <Link className="underline" to="/admin/audit-logs">Audit logs</Link>
      <Link className="underline" to="/admin/workflows/fees">Fees and admissions</Link>
    </nav>
    <DashboardPage />
  </>
}

export default function AdminRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="admin"><AdminLayout /></RoleRoute>}>
        <Route path="dashboard" element={<AdminDashboard />} />
        <Route path="users" element={<AccountsPage />} />
        <Route path="parent-links" element={<ParentLinksPage />} />
        <Route path="enquiries" element={<EnquiriesPage />} />
        <Route path="announcements" element={<AnnouncementsPage />} />
        <Route path="knowledge" element={<KnowledgePage />} />
        <Route path="cms/:kind" element={<CmsAdminPage />} />
        <Route path="audit-logs" element={<AuditLogPage />} />
        <Route path="workflows/:kind" element={<OperationalRecordsPage />} />
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

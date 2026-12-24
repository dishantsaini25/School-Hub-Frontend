import { Route, Routes } from 'react-router-dom'
import AdminLayout from '../../../layouts/AdminLayout.jsx'
import NotFoundPage from '../../../shared/components/common/NotFoundPage.jsx'
import RoleRoute from '../../../shared/components/common/RoleRoute.jsx'
import WorkflowPlaceholder from '../../../shared/components/common/WorkflowPlaceholder.jsx'
import { academics } from '../../../shared/config/navigation.js'
import AcademicMasterPage from './AcademicMasterPage.jsx'

const masterPages = new Set(['sessions', 'classes', 'sections', 'subjects'])

export default function AcademicsRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="admin"><AdminLayout /></RoleRoute>}>
        {academics.map(({ path, label }) => (
          <Route key={path} path={path} element={masterPages.has(path)
            ? <AcademicMasterPage kind={path} />
            : <WorkflowPlaceholder title={label} />}
          />
        ))}
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

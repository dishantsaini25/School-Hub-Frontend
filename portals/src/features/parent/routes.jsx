import { Route, Routes } from 'react-router-dom'
import ParentLayout from '../../layouts/ParentLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import WorkflowPlaceholder from '../../shared/components/common/WorkflowPlaceholder.jsx'
import { navigation } from '../../shared/config/navigation.js'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import AttendancePage from './pages/AttendancePage.jsx'
import ChildrenPage from './pages/ChildrenPage.jsx'
import ResultsPage from './pages/ResultsPage.jsx'
import TimetablePage from './pages/TimetablePage.jsx'
import DashboardPage from './pages/DashboardPage.jsx'

const academicPages = {
  children: <ChildrenPage />,
  attendance: <AttendancePage />,
  timetable: <TimetablePage />,
  results: <ResultsPage />,
}

export default function ParentRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="parent"><ParentLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
        {navigation.parent.links.filter(({ path }) => path !== 'dashboard').map(({ path, label }) => (
          <Route key={path} path={path} element={academicPages[path] ?? <WorkflowPlaceholder title={label} />} />
        ))}
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

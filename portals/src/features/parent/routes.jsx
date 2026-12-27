import { Route, Routes } from 'react-router-dom'
import ParentLayout from '../../layouts/ParentLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import WorkflowPlaceholder from '../../shared/components/common/WorkflowPlaceholder.jsx'
import { navigation } from '../../shared/config/navigation.js'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import AssignmentsPage from './pages/AssignmentsPage.jsx'
import LeaveRequestsPage from './pages/LeaveRequestsPage.jsx'
import ProgressPage from './pages/ProgressPage.jsx'
import AttendancePage from './pages/AttendancePage.jsx'
import ChildrenPage from './pages/ChildrenPage.jsx'
import FeesPage from './pages/FeesPage.jsx'
import ReceiptsPage from './pages/ReceiptsPage.jsx'
import ResultsPage from './pages/ResultsPage.jsx'
import TimetablePage from './pages/TimetablePage.jsx'
import DashboardPage from './pages/DashboardPage.jsx'

const parentPages = {
  children: <ChildrenPage />,
  attendance: <AttendancePage />,
  timetable: <TimetablePage />,
  results: <ResultsPage />,
  fees: <FeesPage />,
  receipts: <ReceiptsPage />,
  progress: <ProgressPage />,
  assignments: <AssignmentsPage />,
  leaves: <LeaveRequestsPage />,
}

export default function ParentRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="parent"><ParentLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
        {navigation.parent.links.filter(({ path }) => path !== 'dashboard').map(({ path, label }) => (
          <Route key={path} path={path} element={parentPages[path] ?? <WorkflowPlaceholder title={label} />} />
        ))}
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

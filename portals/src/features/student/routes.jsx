import { lazy } from 'react'
import { Route, Routes } from 'react-router-dom'
import StudentLayout from '../../layouts/StudentLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import WorkflowPlaceholder from '../../shared/components/common/WorkflowPlaceholder.jsx'
import { navigation } from '../../shared/config/navigation.js'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import DashboardPage from './pages/DashboardPage.jsx'
import ProfilePage from './pages/ProfilePage.jsx'
import AssignmentsPage from './pages/AssignmentsPage.jsx'
import AcademicsPage from './pages/AcademicsPage.jsx'
import LeaveHistoryPage from './pages/LeaveHistoryPage.jsx'
import CommunicationPage from './pages/CommunicationPage.jsx'

const NotificationsPage = lazy(() => import('./pages/NotificationsPage.jsx'))

const pages = {
  notifications: <NotificationsPage />,
  profile: <ProfilePage />,
  communication: <CommunicationPage />,
  assignments: <AssignmentsPage />,
  attendance: <AcademicsPage kind="attendance" />,
  timetable: <AcademicsPage kind="timetable" />,
  examinations: <AcademicsPage kind="exams" />,
  results: <AcademicsPage kind="results" />,
  teachers: <AcademicsPage kind="teachers" />,
  resources: <AcademicsPage kind="resources" />,
}

export default function StudentRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="student"><StudentLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="report-card" element={<AcademicsPage kind="reportCard" />} />
        <Route path="leave-history" element={<LeaveHistoryPage />} />
        {navigation.student.links.filter(({ path }) => path !== 'dashboard').map(({ path, label }) => (
          <Route key={path} path={path} element={pages[path] ?? <WorkflowPlaceholder title={label} />}
          />
        ))}
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

import { lazy, useState } from 'react'
import { useSelector } from 'react-redux'
import { Route, Routes } from 'react-router-dom'
import { selectParentSession } from './childSlice.js'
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
import CommunicationPage from './pages/CommunicationPage.jsx'
import MyTeachersPage from './pages/MyTeachersPage.jsx'
import ExaminationsPage from './pages/ExaminationsPage.jsx'
import PolicyAssistancePage from './pages/PolicyAssistancePage.jsx'
import ProfilePage from './pages/ProfilePage.jsx'

const NotificationsPage = lazy(() => import('./pages/NotificationsPage.jsx'))

const parentPages = {
  notifications: <NotificationsPage />,
  children: <ChildrenPage />,
  attendance: <AttendancePage />,
  timetable: <TimetablePage />,
  results: <ResultsPage />,
  fees: <FeesPage />,
  receipts: <ReceiptsPage />,
  progress: <ProgressPage />,
  assignments: <AssignmentsPage />,
  communication: <CommunicationPage />,
  policy: <PolicyAssistancePage />,
  profile: <ProfilePage />,
}

export default function ParentRoutes() {
  const session = useSelector(selectParentSession)
  const [scope, setScope] = useState(() => ({ session, attempts: {} }))
  if (scope.session !== session) setScope({ session, attempts: {} })

  function saveAttempt(studentId, attempt) {
    setScope((previous) => previous.session === session
      ? { ...previous, attempts: { ...previous.attempts, [studentId]: attempt } }
      : previous)
  }

  const pages = { ...parentPages, leaves: <LeaveRequestsPage attempts={scope.attempts} saveAttempt={saveAttempt} /> }
  return (
    <Routes>
      <Route element={<RoleRoute role="parent"><ParentLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="teachers" element={<MyTeachersPage />} />
        <Route path="examinations" element={<ExaminationsPage />} />
        {navigation.parent.links.filter(({ path }) => path !== 'dashboard').map(({ path, label }) => (
          <Route key={path} path={path} element={pages[path] ?? <WorkflowPlaceholder title={label} />} />
        ))}
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

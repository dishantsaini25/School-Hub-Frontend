import { Route, Routes } from 'react-router-dom'
import TeacherLayout from '../../layouts/TeacherLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import WorkflowPlaceholder from '../../shared/components/common/WorkflowPlaceholder.jsx'
import { navigation } from '../../shared/config/navigation.js'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import DashboardPage from './pages/DashboardPage.jsx'
import MyClassesPage from './pages/MyClassesPage.jsx'
import ProfilePage from './pages/ProfilePage.jsx'
import AttendancePage from './pages/AttendancePage.jsx'
import TimetablePage from './pages/TimetablePage.jsx'
import AssignmentsPage from './pages/AssignmentsPage.jsx'
import AssignmentDetailsPage from './pages/AssignmentDetailsPage.jsx'
import ExamsPage from './pages/ExamsPage.jsx'

const descriptions = {
  leaves: 'Class teachers will be able to review pending leave requests here in a later release.',
  communication: 'Conversations with students and their linked parents will be available in a later release.',
  notifications: 'Your school and class notifications will be available here in a later release.',
}

export default function TeacherRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="teacher"><TeacherLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="classes" element={<MyClassesPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="attendance" element={<AttendancePage />} />
        <Route path="timetable" element={<TimetablePage />} />
        <Route path="assignments" element={<AssignmentsPage />} />
        <Route path="assignments/:id" element={<AssignmentDetailsPage />} />
        <Route path="exams" element={<ExamsPage />} />
        {navigation.teacher.links.filter(({ path }) => Object.hasOwn(descriptions, path)).map(({ path, label }) => (
          <Route key={path} path={path} element={<WorkflowPlaceholder title={label} description={descriptions[path]} />} />
        ))}
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

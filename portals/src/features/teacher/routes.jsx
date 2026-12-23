import { Route, Routes } from 'react-router-dom'
import TeacherLayout from '../../layouts/TeacherLayout.jsx'
import NotFoundPage from '../../shared/components/common/NotFoundPage.jsx'
import RoleRoute from '../../shared/components/common/RoleRoute.jsx'
import DashboardPage from './pages/DashboardPage.jsx'
import MyClassesPage from './pages/MyClassesPage.jsx'
import ProfilePage from './pages/ProfilePage.jsx'
import WorkflowPlaceholder from './pages/WorkflowPlaceholder.jsx'

const upcoming = [
  { path: 'attendance', title: 'Attendance', description: 'Daily and subject attendance entry will be available in a later release.' },
  { path: 'timetable', title: 'Timetable', description: 'Your teaching periods and rooms will be available here in a later release.' },
  { path: 'assignments', title: 'Assignments', description: 'Assignment management and submission review will be available in a later release.' },
  { path: 'exams', title: 'Examinations and Marks', description: 'Exam schedules and marks entry will be available in a later release.' },
  { path: 'leaves', title: 'Leave Requests', description: 'Class teachers will be able to review pending leave requests here in a later release.' },
  { path: 'communication', title: 'Communication', description: 'Conversations with students and their linked parents will be available in a later release.' },
  { path: 'notifications', title: 'Notifications', description: 'Your school and class notifications will be available here in a later release.' },
]

export default function TeacherRoutes() {
  return (
    <Routes>
      <Route element={<RoleRoute role="teacher"><TeacherLayout /></RoleRoute>}>
        <Route path="dashboard" element={<DashboardPage />} />
        <Route path="classes" element={<MyClassesPage />} />
        <Route path="profile" element={<ProfilePage />} />
        {upcoming.map(({ path, title, description }) => (
          <Route key={path} path={path} element={<WorkflowPlaceholder title={title} description={description} />} />
        ))}
      </Route>
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}

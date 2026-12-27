import { getChildResults } from '../api.js'
import ChildAcademicPage from '../components/ChildAcademicPage.jsx'
import PublishedResultsTable from '../components/PublishedResultsTable.jsx'

export default function ResultsPage() {
  return (
    <ChildAcademicPage title="Results" load={getChildResults}>
      {(data) => <PublishedResultsTable data={data} />}
    </ChildAcademicPage>
  )
}

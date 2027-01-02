import { PageHeader } from '../../../components/editorial.jsx'
import { AdmissionsForm } from '../../../components/admissions-form.jsx'

export const metadata = { title: 'Apply for admission', robots: { index: false, follow: false } }

export default function Apply() {
  return <>
    <PageHeader title="Apply for admission" description="All fields are required." />
    <AdmissionsForm />
  </>
}

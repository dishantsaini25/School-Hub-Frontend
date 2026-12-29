import { PageHeader } from '../../../components/editorial.jsx'
import { TrackApplication } from '../../../components/track-application.jsx'

export const metadata = { title: 'Track an application' }

export default function Track() {
  return <>
    <PageHeader title="Track an application" description="Enter the reference and tracking token you saved after applying." />
    <TrackApplication />
  </>
}

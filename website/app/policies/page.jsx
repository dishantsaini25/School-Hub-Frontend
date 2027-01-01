import PublishedInformation from '../../components/published-information.jsx'
import { institutionalMetadata } from '../../lib/config.js'

export const metadata = institutionalMetadata('School policies', '/policies')
export default function PoliciesPage() {
  return <PublishedInformation slug="policies" title={metadata.title} />
}

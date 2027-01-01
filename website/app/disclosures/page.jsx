import PublishedInformation from '../../components/published-information.jsx'
import { institutionalMetadata } from '../../lib/config.js'

export const metadata = institutionalMetadata('School disclosures', '/disclosures')
export default function DisclosuresPage() {
  return <PublishedInformation slug="disclosures" title={metadata.title} />
}

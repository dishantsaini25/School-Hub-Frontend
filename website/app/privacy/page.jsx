import PublishedInformation from '../../components/published-information.jsx'
import { institutionalMetadata } from '../../lib/config.js'

export const metadata = institutionalMetadata('Privacy', '/privacy')
export default function PrivacyPage() {
  return <PublishedInformation slug="privacy" title={metadata.title} />
}

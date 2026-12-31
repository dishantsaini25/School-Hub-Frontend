import { RoutePills } from '../../../shared/components/ui/index.js'
import { academics } from '../../../shared/config/navigation.js'

const links = academics.map(({ path, label }) => ({ to: `/admin/academics/${path}`, label }))

export default function AcademicPills() {
  return <RoutePills label="Academic management" links={links} />
}

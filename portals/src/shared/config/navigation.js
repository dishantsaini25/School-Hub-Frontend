import { portalRoles } from '../constants/roles.js'

export const navigation = Object.fromEntries(portalRoles.map((role) => [role, {
  label: role === 'admin' ? 'Administrator' : role[0].toUpperCase() + role.slice(1),
  dashboard: `/${role}/dashboard`,
}]))

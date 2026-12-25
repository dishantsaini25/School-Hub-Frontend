import { listAdminPage } from '../cms/api.js'
import { ApiError } from '../../../shared/api/errors.js'

const paths = { fees: '/admin/fee-structures', applications: '/admin/applications', invoices: '/admin/invoices' }

export function listOperationalRecords(kind, query, signal) {
  if (!Object.hasOwn(paths, kind)) throw new ApiError('INVALID_RESPONSE')
  return listAdminPage(paths[kind], query, signal)
}

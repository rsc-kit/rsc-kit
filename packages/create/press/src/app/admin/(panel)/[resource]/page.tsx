import { listSearch, resourceParams } from '@rsc-kit/press/admin'
import { panel } from '@/admin/panel'

export const params = resourceParams
export const searchParams = listSearch
// A stored page for each resource, so its heading is there at once.
export const generateStaticParams = panel.staticParams

export default panel.Index

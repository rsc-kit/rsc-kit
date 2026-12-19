import { listSearch, resourceParams } from '@rsc-kit/press/admin'
import { panel } from '@/admin/panel'

export const params = resourceParams
export const searchParams = listSearch
export const generateStaticParams = panel.staticParams

export default panel.Index

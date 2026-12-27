import { connection } from '@rsc-kit/core/request'

export const pageInfo = { liveOnly: true, section: 'slow' }

// Rendered per visitor, behind loading.tsx: the header does not wait for it.
export default async function SlowPage() {
  await connection()
  await new Promise((resolve) => setTimeout(resolve, 1500))

  return <h1>/info/slow</h1>
}

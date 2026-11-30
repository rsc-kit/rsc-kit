import { section } from '@rsc-kit/core/section'
import { cookies } from '../../../../../src/request'

/**
 * Declared shared, and it is not: it reads who is looking. Shared as it was,
 * every tab was shown the first visitor's name.
 */
export default section(
  'visitor',
  async function Visitor() {
    const name = (await cookies()).get('name')?.value ?? 'nobody'

    return <div id="visitor">visitor section for {name}</div>
  },
  { refreshOn: ['visitor'], shared: true },
)

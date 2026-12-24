import Link from '@rsc-kit/core/Link'
import { Mounts } from './Mounts'

export default function StrictPage() {
  return (
    <main>
      <Mounts name="first" />
      <Link href="/strict/next" prefetch={false}>
        Next
      </Link>
    </main>
  )
}

import Link from '@rsc-kit/core/Link'
import { OwnDialog } from '../../../components/OwnDialog'

export default function OwnDialogPage() {
  return (
    <main>
      <h1>Own dialog</h1>
      <OwnDialog />
      <Link href="/about">about</Link>
    </main>
  )
}

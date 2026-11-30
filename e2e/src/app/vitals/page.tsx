import Link from '@rsc-kit/core/Link'
import { Counter } from '../../components/Counter'

export default function Vitals() {
  return (
    <main>
      <h1>Vitals</h1>
      <p>A page measured as a visitor would measure it.</p>
      <Counter />
      <Link href="/vitals/next">Next</Link>
    </main>
  )
}

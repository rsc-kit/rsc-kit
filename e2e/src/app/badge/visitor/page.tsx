import { Suspense } from 'react'
import Link from '@rsc-kit/core/Link'
import { cookies } from '@rsc-kit/core/request'

async function Greeting() {
  const name = (await cookies()).get('name')?.value ?? 'stranger'

  return <p id="greeting">Hello, {name}</p>
}

// Reads a cookie under a boundary: the dev render badge names the read.
export default function VisitorPage() {
  return (
    <main>
      <h1>Visitor</h1>
      <Suspense fallback={<p>…</p>}>
        <Greeting />
      </Suspense>
      <Link href="/badge">Badge</Link>
    </main>
  )
}

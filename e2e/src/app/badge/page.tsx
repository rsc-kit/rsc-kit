import Link from '@rsc-kit/core/Link'

// Reads nothing from the request: the dev render badge says it is stored whole.
export default function BadgePage() {
  return (
    <main>
      <h1>Badge</h1>
      <Link href="/badge/visitor">Visitor</Link>
      <Link href="/badge/guarded">Guarded</Link>
    </main>
  )
}

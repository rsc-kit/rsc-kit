import { Suspense } from 'react'
import { connection } from '@rsc-kit/core/request'

// A page that writes its shell, then nothing for longer than Bun.serve()'s
// default idleTimeout (10 s): a slow backend call inside Suspense.
async function Quiet() {
  await connection()
  await new Promise((resolve) => setTimeout(resolve, 13_000))

  return <p id="quiet">arrived</p>
}

export default function QuietPage() {
  return (
    <main>
      <h1>Quiet</h1>
      <Suspense fallback={<p id="quiet-loading">waiting…</p>}>
        <Quiet />
      </Suspense>
    </main>
  )
}

import { Suspense } from 'react'
import { connection } from '@rsc-kit/core/request'

async function Time() {
  await connection()

  return <p id="time">{Date.now()}</p>
}

// Rendered per request: what the worker keeps of it is what was visited.
export default function NowPage() {
  return (
    <>
      <h1>Now</h1>
      <Suspense fallback={<p>…</p>}>
        <Time />
      </Suspense>
    </>
  )
}

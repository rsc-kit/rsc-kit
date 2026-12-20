import { Suspense } from 'react'
import { load } from '../../data'

// Right for a visitor whose backend is down, and wrong to store for everyone.
async function Plans() {
  try {
    return <p>{String(await load('Plans.all'))}</p>
  } catch {
    return <p>unavailable</p>
  }
}

export default function Page() {
  return (
    <Suspense fallback={<p>loading plans</p>}>
      <Plans />
    </Suspense>
  )
}

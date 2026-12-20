// Dynamic page: awaits a slow load(). The Suspense boundary comes from
// loading.tsx (the engine's `loadings` chain), which is the canonical shape.

import { load } from '../../data'
export default async function Slow3Page() {
  const data = (await load('slowData', 3000)) as { value: string }

  return (
    <main>
      <h1 id="slow3-content">{data.value}</h1>
    </main>
  )
}

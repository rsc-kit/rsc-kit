'use client'

import { useState } from 'react'

// Something to interact with, slowly: an interaction under 40ms is below what
// the browser reports, and there would be no INP to send.
export function Counter() {
  const [count, setCount] = useState(0)

  return (
    <button
      id="count"
      type="button"
      onClick={() => {
        const until = performance.now() + 80
        while (performance.now() < until);
        setCount((n) => n + 1)
      }}
    >
      Clicked {count}
    </button>
  )
}

'use client'

import { useState } from 'react'

// Its words arrive as a prop: the catalogue never reaches the browser.
export function Counter({ label }: { label: string }) {
  const [count, setCount] = useState(0)

  return <button id="counter" onClick={() => setCount(count + 1)}>{label}: {count}</button>
}

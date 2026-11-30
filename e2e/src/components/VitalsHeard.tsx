'use client'

import { useWebVitals } from '@rsc-kit/core/web-vitals'

// The hook's half, and the journey's way to know the library has loaded and is
// listening before it hides the page.
export function VitalsHeard() {
  useWebVitals((metric) => {
    const w = window as { __vitalsHeard?: string[] }
    ;(w.__vitalsHeard ??= []).push(metric.name)
  })

  return null
}

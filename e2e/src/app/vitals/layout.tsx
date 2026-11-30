import type { ReactNode } from 'react'
import { WebVitals } from '@rsc-kit/core/web-vitals'
import { VitalsHeard } from '../../components/VitalsHeard'

// Below the root rather than in it, so /about stays a page with no JavaScript.
export default function VitalsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <WebVitals endpoint="/api/vitals" />
      <VitalsHeard />
      {children}
    </>
  )
}

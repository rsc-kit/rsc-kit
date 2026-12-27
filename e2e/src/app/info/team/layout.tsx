import type { ReactNode } from 'react'
import { InfoHeader } from '../../../components/InfoHeader'

export default function TeamLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <InfoHeader id="team-header" />
      {children}
    </>
  )
}

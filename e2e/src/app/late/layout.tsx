import type { ReactNode } from 'react'
import { Late } from '../../components/Late'

export default function LateLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Late id="want-in-layout" />
    </>
  )
}

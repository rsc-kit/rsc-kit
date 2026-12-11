import { Suspense, type ReactNode } from 'react'
import { connection } from '@rsc-kit/core/request'

let renders = 0

// Above the team's own layout, as an app's sidebar is: a slug change does not
// render it again, so a rename that shows the name here asks for refresh('all').
async function Sidebar() {
  await connection()
  await new Promise((resolve) => setTimeout(resolve, 300))
  renders++

  return <aside id="sidebar">sidebar render #{renders}</aside>
}

export default function RenamedLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <Suspense fallback={<aside id="sidebar-skeleton">…</aside>}>
        <Sidebar />
      </Suspense>
      {children}
    </>
  )
}

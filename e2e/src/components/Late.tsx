'use client'

import { lazy, Suspense, useState } from 'react'

// A part of the page the app loads itself, when it is wanted: its file is
// asked for by the app's own import(), not by rsc-kit.
const LateNote = lazy(() => import('./LateNote'))

export function Late() {
  const [wanted, setWanted] = useState(false)

  return (
    <>
      <button id="want" onClick={() => setWanted(true)}>
        Show the late part
      </button>
      {wanted && (
        <Suspense fallback={null}>
          <LateNote />
        </Suspense>
      )}
    </>
  )
}

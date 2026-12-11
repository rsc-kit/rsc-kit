'use client'

import { useState } from 'react'
import { visit } from '@rsc-kit/core/router'

// What a rename form does once the action has saved the new name: go to the
// team's new address, saying it is the same page.
export function Rename({ team }: { team: string }) {
  const [typed, setTyped] = useState('')

  return (
    <>
      <input id="typed" value={typed} onChange={(e) => setTyped(e.target.value)} />
      <button id="rename" onClick={() => void visit(`/renamed/${team}-labs/settings`, { replace: true, moved: true })}>
        Rename
      </button>
      <button id="switch" onClick={() => void visit('/renamed/globex/settings', { replace: true })}>
        Switch team
      </button>
    </>
  )
}

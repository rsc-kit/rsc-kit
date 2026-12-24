'use client'

import { useEffect } from 'react'

const log = (what: string) => ((window as { __mounts?: string[] }).__mounts ??= []).push(what)

/** Says when its effect runs and is cleaned up: StrictMode does both once more as it mounts. */
export function Mounts({ name }: { name: string }) {
  useEffect(() => {
    log(`${name} on`)

    return () => {
      log(`${name} off`)
    }
  }, [name])

  return <p id="mounts">{name}</p>
}

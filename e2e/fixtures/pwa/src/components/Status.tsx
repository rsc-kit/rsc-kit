'use client'

import { useState } from 'react'
import { useAppUpdate } from '@rsc-kit/core/useAppUpdate'
import { useInstall } from '@rsc-kit/core/install'
import { useOffline } from '@rsc-kit/core/useOnline'

declare const __RELEASE__: string

// The release is in here as well as in the layout: a deploy that changed no
// client code leaves the pages already open alone, by design.
export function Status() {
  const [count, setCount] = useState(0)
  const offline = useOffline()
  const { updated } = useAppUpdate()
  const { canInstall, installed, ios } = useInstall()

  return (
    <>
      <button id="count" data-release={__RELEASE__} onClick={() => setCount(count + 1)}>
        {count}
      </button>
      <p id="connection">{offline ? 'offline' : 'online'}</p>
      <p id="update">{updated ? 'a new version' : 'current'}</p>
      <p id="install">{JSON.stringify({ canInstall, installed, ios })}</p>
    </>
  )
}

'use client'

import { useState } from 'react'
import { usePageInfo } from '@rsc-kit/core/usePageInfo'

/** A layout's header, which stays mounted: the count says so. */
export function InfoHeader({ id = 'info-header' }: { id?: string }) {
  const { liveOnly = false, section = 'none' } = usePageInfo()
  const [count, setCount] = useState(0)

  return (
    <header id={id} data-section={section}>
      <button disabled={liveOnly}>{liveOnly ? 'Live only' : 'Live or test'}</button>
      <button className="count" onClick={() => setCount(count + 1)}>
        {count}
      </button>
    </header>
  )
}

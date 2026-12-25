'use client'

import { useEvents } from '@rsc-kit/core/useEvents'

export function Stream() {
  const { latest } = useEvents('/api/live')

  return <p id="stream">{latest?.n ?? 'none'}</p>
}

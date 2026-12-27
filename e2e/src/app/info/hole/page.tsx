import { Suspense } from 'react'
import { connection } from '@rsc-kit/core/request'
import { InfoHeader } from '../../../components/InfoHeader'

export const pageInfo = { section: 'hole' }

async function PerVisitor() {
  await connection()

  return <InfoHeader id="hole-header" />
}

export default function HolePage() {
  return (
    <>
      <h1>/info/hole</h1>
      <Suspense fallback={<p>…</p>}>
        <PerVisitor />
      </Suspense>
    </>
  )
}

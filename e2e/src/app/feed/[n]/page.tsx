import { Suspense } from 'react'
import Link from '@rsc-kit/core/Link'
import { cookies } from '@rsc-kit/core/request'

async function Read({ params }: { params: Promise<{ n: string }> }) {
  await cookies()

  return <h1>Row {(await params).n}</h1>
}

export default function FeedRow({ params }: { params: Promise<{ n: string }> }) {
  return (
    <main>
      <Suspense fallback={<p>loading</p>}>
        <Read params={params} />
      </Suspense>
      <Link href="/feed">feed</Link>
    </main>
  )
}

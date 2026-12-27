import { Suspense } from 'react'

export const pageInfo = { liveOnly: true, section: 'order' }

async function Order({ params }: { params: Promise<{ id: string }> }) {
  return <h1>/info/order/{(await params).id}</h1>
}

// Stored once for every id, so the path is not known when the header is
// rendered. The page is, and its pageInfo with it.
export default function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<p>…</p>}>
      <Order params={params} />
    </Suspense>
  )
}

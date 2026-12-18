import { Suspense } from 'react'
import { postedFromPage } from '../../../actions'

async function OrderNumber({ params }: { params: Promise<{ order: string }> }) {
  const { order } = await params

  return <h1 id="host-guard-order">order {order}</h1>
}

export default function HostGuardOrderPage({ params }: { params: Promise<{ order: string }> }) {
  return (
    <Suspense fallback={<p>loading</p>}>
      <OrderNumber params={params} />
      {/* The action the engine's tests post to this page. */}
      <form id="posted-from-page" action={postedFromPage as never} />
    </Suspense>
  )
}

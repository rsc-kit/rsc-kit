import { Suspense, type ReactNode } from 'react'

async function TeamName({ params }: { params: Promise<{ team: string }> }) {
  const { team } = await params

  return <h1 id="team-name">{team}</h1>
}

// A team's own layout: its value is in the chain, so another slug renders it again.
export default function TeamLayout({ params, children }: { params: Promise<{ team: string }>; children: ReactNode }) {
  return (
    <>
      <Suspense fallback={<h1 id="team-name-skeleton">…</h1>}>
        <TeamName params={params} />
      </Suspense>
      {children}
    </>
  )
}

import { Suspense } from 'react'
import { Rename } from './Rename'

type Params = Promise<{ team: string }>

// The slow section a rename must not take back to its skeleton: the dashboard's
// "Delete team", which waits on what is left in the team.
async function Remaining({ params }: { params: Params }) {
  const { team } = await params
  await new Promise((resolve) => setTimeout(resolve, 600))

  return <p id="remaining">{team} has 3 projects left</p>
}

async function Form({ params }: { params: Params }) {
  const { team } = await params

  return <Rename team={team} />
}

export default function Settings({ params }: { params: Params }) {
  return (
    <main>
      <Suspense fallback={<p id="form-skeleton">…</p>}>
        <Form params={params} />
      </Suspense>
      <Suspense fallback={<p id="remaining-skeleton">…</p>}>
        <Remaining params={params} />
      </Suspense>
    </main>
  )
}

import { Suspense } from 'react'
import { z } from 'zod'
import type { PageRefreshOn } from '@rsc-kit/core/section'
import Apps from './apps.section'

export const params = z.object({ team: z.string().regex(/^[a-z0-9-]+$/) })

/**
 * The page as a whole - its heading, the team's name - refreshes when the
 * team changes. Typed from the schema above: params.team is a string, parsed.
 */
export const refreshOn: PageRefreshOn<'/teams/[team]'> = ({ params }) => [`team:${params.team}`]

// Synchronous, so the shell paints at once; the team is read under Suspense.
export default function TeamPage({ params }: PageProps<'/teams/[team]'>) {
  return (
    <main>
      <Suspense fallback={<h1>Team</h1>}>
        <Team params={params} />
      </Suspense>
    </main>
  )
}

async function Team({ params }: Pick<PageProps<'/teams/[team]'>, 'params'>) {
  const { team } = await params

  return (
    <>
      <h1>Team {team}</h1>
      <Apps team={team} />
    </>
  )
}

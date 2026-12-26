import { cookies } from '@rsc-kit/core/request'
import type { Tenant } from '@rsc-kit/press'
import type { PanelUser } from '@rsc-kit/press/admin'

/**
 * The example's stand-in for an app's auth. A real app answers these from
 * its session: the user it signed in, the teams they belong to, the one they
 * last chose, through its auth library.
 */
export const teams: Tenant[] = [
  { id: 'acme', name: 'Acme Inc', description: 'Enterprise' },
  { id: 'globex', name: 'Globex', description: 'Startup' },
  { id: 'initech', name: 'Initech', description: 'Free' },
]

/**
 * Demo only: every visitor is signed in as Ada, with no session behind it, so
 * the whole panel is open to anyone who can reach it. A real app returns the
 * user its session names, and null when there is none.
 */
export async function currentUser(): Promise<PanelUser | null> {
  return { name: 'Ada Lovelace', email: 'ada@example.com' }
}

/**
 * The team in the visitor's cookie, or their first one. Demo only: a real app
 * looks the id up among the signed-in user's own teams, since the cookie is
 * the visitor's to write.
 */
export async function currentTeam(): Promise<Tenant | null> {
  const id = (await cookies()).get('team')?.value

  return teams.find((team) => team.id === id) ?? teams[0] ?? null
}

/** Where each team works: its dates are typed and shown on its own clock. A team made since is in the server's zone. */
const zones: Record<string, string> = { acme: 'America/Jamaica', globex: 'Europe/Berlin', initech: 'Asia/Kolkata' }

export const zoneOf = (team: Tenant | null) => (team ? zones[team.id] : null)

/** Called by the panel's switcher, in a server action - which is what lets it set a cookie. */
export async function chooseTeam(id: string): Promise<void> {
  ;(await cookies()).set('team', id, { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 365 })
}

/** Demo only: a team kept in memory until the server restarts. A real app stores it, the user its member. */
export async function createTeam(name: string, description?: string): Promise<Tenant> {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'team'
  let id = base

  for (let n = 2; teams.some((team) => team.id === id); n++) id = `${base}-${n}`

  const team: Tenant = { id, name, ...(description ? { description } : {}) }

  teams.push(team)

  return team
}

export async function updateTeam(
  id: string,
  values: { name: string; description?: string | undefined },
): Promise<void> {
  const team = teams.find((candidate) => candidate.id === id)

  if (!team) return

  team.name = values.name
  if (values.description) team.description = values.description
  else delete team.description
}

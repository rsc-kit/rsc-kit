// refreshOn's types, as a page and a section write them. Compiled by the
// typecheck, never run: a wrong type here fails `bun run typecheck`.

import { section, type PageRefreshOn, type RefreshOnList } from '../../src/js/section'

// A page that does not name its route: a record of strings.
export const untyped: PageRefreshOn = ({ params }) => [`team:${params.team}`]

// A section's own props stay its own.
export const repos = section('repos', async ({ team }: { team: string }) => team, {
  refreshOn: ({ team, params }) => [`team:${team}`, `x:${params.anything}`],
})

export const names: RefreshOnList<{ team: string }> = ['a', 'b']

// A section whose props have no params is still given the page's, as strings.
export const site = section('stock', async () => null, {
  refreshOn: ({ params }) => {
    const value: string | undefined = params.site

    return [`warehouse:${value ?? 'main'}`]
  },
})

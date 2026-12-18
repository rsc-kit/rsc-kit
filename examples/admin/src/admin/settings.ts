import * as z from 'zod'

/** The store's settings: one record, not a resource - so a page of the app's own, linked from the sidebar. */
export const settingsForm = z.object({
  storeName: z.string().min(2, 'At least two characters'),
  supportEmail: z.email('An email address'),
})

export type Settings = z.infer<typeof settingsForm>

/** Kept in memory per team for the demo. A real app keeps them in its database. */
const stored = new Map<string, Settings>()

export const settingsOf = (team: string): Settings =>
  stored.get(team) ?? { storeName: 'My store', supportEmail: 'help@example.com' }
export const keepSettings = (team: string, settings: Settings) => void stored.set(team, settings)

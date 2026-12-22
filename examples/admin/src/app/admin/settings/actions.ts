'use server'

import { currentTeam } from '@/admin/session'
import { keepSettings, settingsForm } from '@/admin/settings'
import { authedClient } from '@/lib/action-client'

export const saveSettings = authedClient.input(settingsForm).handler(async ({ input }) => {
  const team = await currentTeam()

  if (team) keepSettings(team.id, input)
})

import { currentTeam } from '@/admin/session'
import { settingsOf } from '@/admin/settings'
import { SettingsForm } from './settings-form'

// A page of the app's own inside the panel's folder: panel.Layout draws the
// sidebar around it and panel.middleware guards it, as they do the panel's
// pages. The sidebar links to it from definePanel's nav.
export default async function SettingsPage() {
  const team = await currentTeam()

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground">The store's details, for {team?.name ?? 'this team'}.</p>
      </div>
      <SettingsForm settings={settingsOf(team?.id ?? '')} />
    </div>
  )
}

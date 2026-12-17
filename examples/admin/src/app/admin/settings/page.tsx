import { Suspense } from 'react'
import { currentTeam } from '@/admin/session'
import { settingsOf } from '@/admin/settings'
import { Skeleton } from '@/components/ui/skeleton'
import { SettingsForm } from './settings-form'

// A page of the app's own inside the panel's folder: panel.Layout draws the
// sidebar around it and panel.middleware guards it, as they do the panel's
// pages. The sidebar links to it from definePanel's nav.
export default function SettingsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-xl font-semibold">Settings</h1>
        <p className="text-sm text-muted-foreground">The store's details, for the team you are in.</p>
      </div>
      {/* The team is the visitor's cookie: read under Suspense, so the rest is a shell the build stores. */}
      <Suspense fallback={<Skeleton className="h-40 w-full max-w-md rounded-xl" />}>
        <TeamSettings />
      </Suspense>
    </div>
  )
}

async function TeamSettings() {
  const team = await currentTeam()

  return <SettingsForm settings={settingsOf(team?.id ?? '')} />
}

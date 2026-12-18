'use client'

import { Form } from '@rsc-kit/core/form'
import { Button } from '@/components/ui/button'
import type { Settings } from '@/admin/settings'
import { saveSettings } from './actions'

/** Core's <Form>, as any page of the app's own would use it. */
export function SettingsForm({ settings }: { settings: Settings }) {
  return (
    <Form<Settings> action={saveSettings} className="flex max-w-md flex-col gap-4">
      {({ pending, error, recentlySucceeded }) => (
        <>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Store name
            <input
              name="storeName"
              defaultValue={settings.storeName}
              className="h-8 rounded-lg border border-input bg-transparent px-2.5 font-normal"
            />
            {error('storeName') && <span className="text-destructive">{error('storeName')}</span>}
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Support email
            <input
              name="supportEmail"
              type="email"
              defaultValue={settings.supportEmail}
              className="h-8 rounded-lg border border-input bg-transparent px-2.5 font-normal"
            />
            {error('supportEmail') && <span className="text-destructive">{error('supportEmail')}</span>}
          </label>
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={pending}>
              Save settings
            </Button>
            {recentlySucceeded && <span className="text-sm text-muted-foreground">Saved.</span>}
          </div>
        </>
      )}
    </Form>
  )
}

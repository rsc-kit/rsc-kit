import type { ComponentType } from 'react'
import type { PanelLink } from './admin/panel.js'
import { isRange, satisfies } from './range.js'
import type { Resource, Tenant } from './resource.js'
import { version } from './version.js'

/** What happened to a record, told to every plugin after it happened. */
export interface RecordChange {
  /** The panel's path: '/admin'. */
  panel: string
  resource: string
  id: string
  change: 'created' | 'updated' | 'deleted'
  /** What was saved, as the schema parsed it. Absent for a delete. */
  values?: Record<string, unknown>
  /** Whose record it was, in a panel with tenants. */
  tenant: Tenant | null
}

export interface Widget {
  title: string
  description?: string
  component: ComponentType<{ tenant: Tenant | null }>
}

/**
 * A plugin adds to a panel; it never changes the panel's own code. Everything
 * here is what an app could write itself - a plugin is the same thing in a
 * package, so it can be installed, versioned and sold.
 */
export interface PanelPlugin {
  /** Unique within a panel; a package's name is a good one. */
  name: string
  /** Resources the panel shows as if the app had defined them. */
  resources?: Resource[]
  /**
   * Server components rendered on the dashboard, each in a card, after the
   * counts. A widget is told the tenant, so it shows that tenant's numbers.
   */
  widgets?: Widget[]
  /**
   * Called after a save or a delete has succeeded. A plugin that throws is
   * logged and does not undo the change or fail the request: the record is
   * already written, and the person saving it is not the plugin's audience.
   */
  onChange?: (change: RecordChange) => void | Promise<void>
  /**
   * Links in the panel's sidebar, after the panel's own `nav` and in the
   * order the plugins were given, read as the panel's are: a relative href
   * is under the panel - at the visitor's tenant in a panel under
   * '/[team]/admin' - and one starting with / or a scheme is as it is. A
   * visitor the panel's authorize refuses sees none of them.
   *
   * The page a link opens is the app's to mount, as any page under the
   * panel's folder is: the plugin exports it, and the app's
   * src/app/admin/reports/page.tsx is `export { default } from 'the-plugin/reports'`.
   */
  nav?: PanelLink[]
  /**
   * The versions of press it was written for, as a package.json range:
   * '^0.65', '>=0.65.0 <0.70.0', '^0.65 || ^1'. definePanel refuses to start
   * with a plugin whose range the installed press is not in, rather than
   * leave it to fail on the first page that reaches what changed.
   */
  press?: string
}

/**
 * Typed, and nothing more: a plugin is a plain object. Export a function that
 * takes the plugin's options and returns one, so an app writes
 * plugins: [auditLog({ keep: 500 })].
 */
export function definePlugin<Plugin extends PanelPlugin>(plugin: Plugin): Plugin {
  return plugin
}

/**
 * Refuses a plugin written for another press, and a range that does not read
 * as one. A prerelease of press is below its release: 0.66.0-rc.1 is not in
 * '^0.66'. See range.ts for what a range may say.
 */
export function supported(plugin: PanelPlugin, running: string = version): void {
  const range = plugin.press

  if (range === undefined) return
  if (typeof range !== 'string' || !isRange(range)) {
    throw new Error(
      `[press] the plugin ${plugin.name} says it needs press ${JSON.stringify(range)}, which is not a range press reads: ` +
        "'^0.65', '~0.65.1', '>=0.65.0', '0.65.2', joined with ||",
    )
  }
  if (!satisfies(running, range)) throw new Error(`[press] ${plugin.name} needs press ${range}; this is ${running}`)
}

/** Every plugin's onChange, in the order the plugins were given. */
export async function tell(plugins: PanelPlugin[], change: RecordChange): Promise<void> {
  for (const plugin of plugins) {
    try {
      await plugin.onChange?.(change)
    } catch (error) {
      console.error(
        `[press] the plugin ${plugin.name} failed on ${change.change} of ${change.resource} ${change.id}`,
        error,
      )
    }
  }
}

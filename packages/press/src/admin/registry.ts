import { refuse } from '@rsc-kit/core/action'
import { callPlugin, manifestProblems, resourcesOf, wantsChange } from '../installable.js'
import type { Installs } from '../installable.js'
import type { PanelPlugin, RecordChange } from '../plugin.js'
import type { Messages } from './messages.js'
import { tell } from '../plugin.js'
import { fieldsOf, granted, mayCreate } from '../resource.js'
import type {
  Field,
  FieldOverride,
  FormSchema,
  Operation,
  RecordPermission,
  Resource,
  SourceContext,
  Tenant,
  ValuesOf,
} from '../resource.js'
import type { Facts } from '../conditions.js'
import type { SignInSetup } from '../auth/contract.js'
import type { Team } from '../auth/team.js'

/** Turned away: a refusal with 403, so a page answers 403 and a form shows the message. */
export function notAllowed(message: string): never {
  return refuse(message, undefined, { status: 403 })
}

/**
 * The url's own segments a panel was reached under: a panel at '/[team]/admin'
 * visited at /acme/admin has { team: 'acme' }. Empty for a panel whose path
 * has none.
 */
export type PanelParams = Record<string, string>

/** A tenant's form: its schema, as a resource's, and what the schema cannot say about each field. */
interface TenantForm<Schema extends FormSchema = FormSchema> {
  /** The page's heading, and the switcher's link to it. */
  title?: string
  /**
   * Any Standard Schema of an object: it checks every submission, on the
   * server, and its output is the values create() and update() are handed.
   */
  form: Schema
  /**
   * Labels, descriptions and controls the schema cannot say. A file or image
   * field's storage is `put`, uploaded with the form: one with `presign` is
   * for a resource's form.
   */
  fields?: Partial<Record<keyof ValuesOf<Schema> & string, FieldOverride>>
}

/**
 * A page where a signed-in visitor creates a tenant: their first, or another.
 * Mounted by the app at `path`, outside the panel's folder - a visitor with
 * no tenant has no panel to be in.
 */
export interface TenantRegistration<Schema extends FormSchema = FormSchema> extends TenantForm<Schema> {
  /**
   * Where the app mounted `panel.RegisterTenant`: '/teams/new'. Outside the
   * panel's path, and without the tenant's segment; any other segment of the
   * panel's path it has is filled from the url as the panel's is.
   */
  path: string
  /** Create it, the visitor its member, and answer it: the visitor lands in it. */
  create(values: ValuesOf<Schema>): Tenant | Promise<Tenant>
  /**
   * Whether this visitor may create one. Asked by the page, the switcher's
   * link and the action alike; only a literal true allows, and one that
   * throws refuses. Anyone the panel lets in, unless said.
   */
  authorize?: () => boolean | Promise<boolean>
}

/** The current tenant's own settings: a page under the panel, at `${path}/tenant`. */
export interface TenantProfile<Schema extends FormSchema = FormSchema> extends TenantForm<Schema> {
  /** The tenant's values as the form starts from them. */
  values(tenant: Tenant): Partial<ValuesOf<Schema>> | Promise<Partial<ValuesOf<Schema>>>
  /** Save them. The tenant is the visitor's current one, never one the browser named. */
  update(tenant: Tenant, values: ValuesOf<Schema>): void | Promise<void>
  /** Whether this visitor may edit this tenant: only a literal true allows. Anyone in it, unless said. */
  authorize?: (tenant: Tenant) => boolean | Promise<boolean>
}

interface TenancyOf<Register extends FormSchema, Profile extends FormSchema> {
  /** What a tenant is called in the switcher: 'Team', 'Store', 'Workspace'. */
  label?: string
  /** The tenants this visitor belongs to. */
  tenants: () => Tenant[] | Promise<Tenant[]>
  /**
   * A page to create a tenant. A signed-in visitor with none is sent there
   * instead of the panel's 404, and the switcher offers it.
   */
  register?: TenantRegistration<Register>
  /** A page to edit the current tenant, linked from the switcher. */
  profile?: TenantProfile<Profile>
}

/**
 * Tenants: whose records the panel is showing. Either the url says - the
 * panel's path has the segment, and `param` names it - or the app remembers,
 * in its session or a cookie, and the panel asks it. A tenant the url names
 * is a claim like any other: it is one of `tenants()` or the panel is a 404.
 */
export type Tenancy<Register extends FormSchema = FormSchema, Profile extends FormSchema = FormSchema> = TenancyOf<
  Register,
  Profile
> &
  (
    | {
        /**
         * The path segment that is the tenant's id: 'team' in '/[team]/admin'.
         * The switcher goes to the other tenant's url; there is nothing to remember.
         */
        param: string
        current?: never
        switch?: never
      }
    | {
        param?: never
        /** The one they are working in. Null - none chosen, or no longer theirs - is a 404. */
        current: (params: PanelParams) => Tenant | null | Promise<Tenant | null>
        /** Remember the visitor's choice. Runs in a server action, so it may set a cookie. */
        switch: (id: string) => void | Promise<void>
      }
  )

interface OrganizationForm<Schema extends FormSchema> extends Omit<TenantForm<Schema>, 'form'> {
  /** Any Standard Schema of an object. A name and nothing else, unless given. */
  form?: Schema
  /**
   * The organization Better Auth is handed, from what the form said: `name`,
   * `logo`, `slug` and any additionalFields of the plugin's schema. The form's
   * own values, unless given.
   */
  organization?: (values: ValuesOf<Schema>) => Record<string, unknown> | Promise<Record<string, unknown>>
}

/** A page where a signed-in visitor creates an organization, its owner. */
export interface OrganizationRegistration<Schema extends FormSchema = FormSchema> extends OrganizationForm<Schema> {
  /** Where the app mounted `panel.RegisterTenant`: '/teams/new'. Outside the panel's path. */
  path: string
  create?: never
  /** Whether this visitor may create one, after the plugin's allowUserToCreateOrganization. */
  authorize?: () => boolean | Promise<boolean>
}

/** The current organization's settings, for a member whose role may update it. */
export interface OrganizationProfile<Schema extends FormSchema = FormSchema> extends OrganizationForm<Schema> {
  /** The form's values from the organization's row, which has every field unless given. */
  values?: (organization: Record<string, any>) => Partial<ValuesOf<Schema>> | Promise<Partial<ValuesOf<Schema>>>
  update?: never
  /** Whether this visitor may edit it, after Better Auth's own organization update permission. */
  authorize?: (tenant: Tenant) => boolean | Promise<boolean>
}

/**
 * Tenants that are Better Auth's organizations: a tenancy with no tenants(),
 * in a panel whose auth has the organization plugin. A tenant's id is the
 * organization's. The current one is the session's, or with `param` the url's.
 */
export interface OrganizationTenancy<
  Register extends FormSchema = FormSchema,
  Profile extends FormSchema = FormSchema,
> {
  /** What a tenant is called in the switcher: 'Team', 'Store', 'Workspace'. */
  label?: string
  tenants?: never
  current?: never
  switch?: never
  /** The path segment that is the organization's id, for a panel at '/[team]/admin'. */
  param?: string
  /** A page to create one. A signed-in visitor with none is sent there, and the switcher offers it. */
  register?: OrganizationRegistration<Register>
  /** A page to edit the current one, linked from the switcher. */
  profile?: OrganizationProfile<Profile>
}

/**
 * What the panel's authorize is asked beside the panel itself: one resource,
 * and what the visitor would do with it. 'view' is the resource being in the
 * panel at all - its link, its pages, its dashboard card; 'action' is a bulk,
 * row or resource action, by name.
 */
export type PanelQuestion =
  | { resource: string; operation: 'view' | Operation | 'export' }
  | { resource: string; operation: 'action'; action: string }

/** The question, and the tenant it is asked in: null in a panel without tenants. */
export type PanelAsk = PanelQuestion & { tenant: Tenant | null }

/**
 * Whether this request may use the panel - asked with no ask on every page
 * and action - and, with one, whether it may do that to that resource. An
 * authorize that ignores the second argument answers the same for both.
 */
export type Authorize = (params: PanelParams, ask?: PanelAsk) => boolean | Promise<boolean>

/** One visit's authorize, its params and tenant filled in: true only for a literal true. */
export type Asker = (ask: PanelQuestion) => Promise<boolean>

export function askerOf(panel: Pick<PanelVisit, 'authorize' | 'params'>, tenant: Tenant | null): Asker {
  return async (ask) => (await panel.authorize(panel.params, { ...ask, tenant })) === true
}

/**
 * The resource with the panel's authorize put in front of each of its own
 * permissions: create, update and delete, each action's, export's. Every place
 * that draws a button or runs one already asks those, so this is the one
 * place the panel's answer goes in - and it is asked first, so a resource's
 * can is never reached for a visitor the panel turned away.
 */
export function guarded(resource: Resource, ask: Asker): Resource {
  const name = resource.name
  const behind =
    (own: RecordPermission | undefined, question: PanelQuestion) =>
    async (context: SourceContext, row?: unknown): Promise<boolean> =>
      (await ask(question)) && (await granted(own, context, row))
  const action = (named: string): PanelQuestion => ({ resource: name, operation: 'action', action: named })

  return {
    ...resource,
    can: {
      // Its words for no are kept: the panel's own no comes before them, and says nothing.
      create: async (context) =>
        (await ask({ resource: name, operation: 'create' })) &&
        mayCreate({ readOnly: false, can: resource.can }, context),
      update: behind(resource.can.update, { resource: name, operation: 'update' }),
      delete: behind(resource.can.delete, { resource: name, operation: 'delete' }),
    },
    // The panel's own Delete is a delete, asked as one.
    bulkActions: resource.bulkActions.map((bulk) => ({
      ...bulk,
      can: behind(bulk.can, bulk.name === 'delete' ? { resource: name, operation: 'delete' } : action(bulk.name)),
    })),
    rowActions: resource.rowActions.map((row) => ({ ...row, can: behind(row.can, action(row.name)) })),
    resourceActions: resource.resourceActions.map((each) => ({ ...each, can: behind(each.can, action(each.name)) })),
    export: resource.export && {
      ...resource.export,
      can: behind(resource.export.can, { resource: name, operation: 'export' }),
    },
  }
}

/** The resources this visitor may see: authorize asked { operation: 'view' } of each. */
export async function viewable(resources: Resource[], ask: Asker): Promise<Resource[]> {
  const seen = await Promise.all(resources.map((resource) => ask({ resource: resource.name, operation: 'view' })))

  return resources.filter((_, index) => seen[index])
}

/** What an action needs of a panel: its resources, who may use them, and whose rows they are. */
export interface PanelHandle {
  /** As defined: '/admin', or '/[team]/admin'. */
  path: string
  resources: Resource[]
  authorize: Authorize
  plugins: PanelPlugin[]
  tenancy: Tenancy | null
  signOut: (() => void | Promise<void>) | null
  /** Its sign-in pages on Better Auth, or null when the app signs people in itself. */
  auth: SignInSetup | null
  /** The team page's organization on Better Auth, or null when the panel has no such page. */
  team: Team | null
  /** Plugins installed while it runs, or null when the panel takes none. */
  installs: Installs | null
  /** The words it draws for a visit with these params: English, with the app's over it. */
  messages: (params: PanelParams) => Promise<Messages>
  /** The app's facts for a form's conditions, asked as the visitor; none when it gave none. */
  facts: (context: SourceContext) => Promise<Facts>
  /** The time zone its dates are in for this visit: the panel's, or the server's. */
  timeZone: (context: SourceContext) => Promise<string>
}

/** A panel as one request reached it: where, and the url's segments there. */
export interface PanelVisit extends PanelHandle {
  /** The path with its segments filled in: '/acme/admin'. */
  at: string
  params: PanelParams
}

const SEGMENT = /^\[([a-z][a-zA-Z0-9]*)\]$/

/** The names of a path's dynamic segments: ['team'] for '/[team]/admin'. */
export function segmentsOf(path: string): string[] {
  return path.split('/').flatMap((part) => {
    const named = SEGMENT.exec(part)

    return named ? [named[1]!] : []
  })
}

/**
 * The path with its segments filled in, or null when one is missing or could
 * not be a segment - empty, or holding a slash that would make it two.
 */
export function pathAt(path: string, params: Record<string, unknown>): string | null {
  const parts: string[] = []

  for (const part of path.split('/')) {
    const named = SEGMENT.exec(part)

    if (!named) {
      parts.push(part)
      continue
    }

    const value = params[named[1]!]

    if (typeof value !== 'string' || value === '' || value.includes('/')) return null

    parts.push(encodeURIComponent(value))
  }

  return parts.join('/')
}

/** The segments a concrete path fills a panel's path with, or null when it is not that panel's. */
export function paramsAt(path: string, at: string): PanelParams | null {
  const pattern = path.split('/')
  const given = at.split('/')

  if (pattern.length !== given.length) return null

  const params: PanelParams = {}

  for (const [index, part] of pattern.entries()) {
    const named = SEGMENT.exec(part)
    const value = given[index]!

    if (!named) {
      if (part !== value) return null
      continue
    }

    try {
      params[named[1]!] = decodeURIComponent(value)
    } catch {
      return null
    }

    if (params[named[1]!] === '') return null
  }

  return params
}

/**
 * The panel's resources for this request: its own, then each installed
 * plugin's for this tenant. A plugin whose manifest no longer fits - the app
 * renamed a resource it reads, or added one with its name - is left out and
 * said so, rather than failing every page.
 */
export async function resourcesFor(panel: PanelHandle, context: SourceContext, ask: Asker): Promise<Resource[]> {
  return (await unguarded(panel, context)).map((resource) => guarded(resource, ask))
}

/**
 * The same, with no one's permissions in front: what a relation reads its
 * choices and titles from. A resource the visitor may not open still names
 * the category a product is in.
 */
export async function unguarded(panel: PanelHandle, context: SourceContext): Promise<Resource[]> {
  if (!panel.installs) return panel.resources

  const host = panel.resources.map((resource) => resource.name)
  const installed: Resource[] = []
  const taken = new Set(host)

  for (const installation of await panel.installs.store.list(context.tenant)) {
    const problems = manifestProblems(installation.manifest, installation.manifestUrl, host)
    const names = installation.manifest.resources.map((resource) => resource.name)

    if (problems.length > 0 || names.some((name) => taken.has(name))) {
      console.error(
        `[press] the installed plugin ${installation.manifest.name} is left out: ${problems.join('; ') || 'a resource name is taken'}`,
      )
      continue
    }

    names.forEach((name) => taken.add(name))
    installed.push(...resourcesOf(installation, panel.installs?.allow))
  }

  return [...panel.resources, ...installed]
}

/**
 * A change, told to the build-time plugins and to each installed plugin that
 * asked for it. An installed plugin is told within three seconds or not at
 * all: it is somebody else's server, and the person saving is not waiting
 * for it.
 */
export async function tellAll(panel: PanelHandle, change: RecordChange, context: SourceContext): Promise<void> {
  await tell(panel.plugins, change)

  if (!panel.installs) return

  const listening = (await panel.installs.store.list(context.tenant)).filter((installation) =>
    wantsChange(installation, change),
  )

  await Promise.all(
    listening.map((installation) =>
      callPlugin(
        installation,
        { type: 'change', change: { ...change, tenant: context.tenant } },
        context,
        panel.installs?.allow,
        3000,
      ).catch((error: unknown) =>
        console.error(
          `[press] the installed plugin ${installation.manifest.name} was not told of ${change.change} ${change.resource} ${change.id}`,
          error,
        ),
      ),
    ),
  )
}

/**
 * Panels by path. An action receives a path, not a panel - only what can be
 * serialised crosses to the browser and back - so the panel is looked up here.
 * On globalThis because a dev server can evaluate this module more than once,
 * and a second copy of the map would hold no panels.
 */
const KEY = Symbol.for('@rsc-kit/press.panels')
const panels: Map<string, PanelHandle> = ((globalThis as Record<symbol, unknown>)[KEY] ??= new Map()) as Map<
  string,
  PanelHandle
>

export function registerPanel(panel: PanelHandle): void {
  panels.set(panel.path, panel)

  const login = panel.auth?.pages?.login

  if (login) {
    const taken = signIns.get(login)

    if (taken && taken.path !== panel.path)
      throw new Error(`[press] the panels at ${taken.path} and ${panel.path} both sign in at ${login}`)

    signIns.set(login, panel)
  }
}

/** Panels by where they sign in: a sign-in action is bound to its login page's path. */
const SIGN_INS = Symbol.for('@rsc-kit/press.sign-ins')
const signIns: Map<string, PanelHandle> = ((globalThis as Record<symbol, unknown>)[SIGN_INS] ??= new Map()) as Map<
  string,
  PanelHandle
>

/** The panel that signs in at this login path, with its auth. */
export function signInAt(login: string): PanelHandle & { auth: SignInSetup } {
  const panel = signIns.get(login)

  if (!panel?.auth) throw new Error(`[press] no panel signs in at ${login}`)

  return panel as PanelHandle & { auth: SignInSetup }
}

/**
 * The panel an action was bound under. A panel at '/[team]/admin' binds its
 * actions to the url it was visited at - /acme/admin - so the action knows
 * which team without asking anything the browser could change unseen: the
 * tenant it names is checked against the visitor's own, as on a page.
 */
export function panelAt(at: string): PanelVisit {
  const exact = panels.get(at)

  if (exact && segmentsOf(exact.path).length === 0) return { ...exact, at, params: {} }

  for (const panel of panels.values()) {
    const params = segmentsOf(panel.path).length > 0 ? paramsAt(panel.path, at) : null

    if (params) return { ...panel, at, params }
  }

  throw new Error(`[press] no panel at ${at}; definePanel({ path: ${JSON.stringify(at)} }) has not run`)
}

/** The panel defined at this path, its segments unfilled: for a page outside it, which is at no tenant's. */
export const panelNamed = (path: string): PanelHandle | undefined => panels.get(path)

/** A tenant form's fields, worked out once. */
const tenantFields = new WeakMap<TenantForm, Field[]>()

export function fieldsOfTenant(form: TenantForm): Field[] {
  let fields = tenantFields.get(form)

  if (!fields) tenantFields.set(form, (fields = fieldsOf(form.form, form.fields ?? {})))

  return fields
}

/** An app's answer, true only when it said true: a false, a maybe, or a throw is a no. */
async function saidYes(ask: () => unknown): Promise<boolean> {
  try {
    return (await ask()) === true
  } catch (error) {
    console.error('[press] an authorize threw, and was taken as a no:', error)

    return false
  }
}

/** The panel whose registration page is at this url, as a visit to it: its params are the panel's others. */
export function registrationAt(at: string): PanelVisit | null {
  for (const panel of panels.values()) {
    const register = panel.tenancy?.register

    if (!register) continue

    const params = segmentsOf(register.path).length > 0 ? paramsAt(register.path, at) : register.path === at ? {} : null

    if (params) return { ...panel, at, params }
  }

  return null
}

/** Whether this visitor may create a tenant here: let into the panel, and the registration's authorize says yes. */
export async function mayRegister(panel: PanelVisit): Promise<boolean> {
  const register = panel.tenancy?.register

  if (!register) return false
  if (!(await saidYes(() => panel.authorize(panel.params)))) return false

  return saidYes(() => (register.authorize ? register.authorize() : true))
}

/** Whether this visitor may edit their current tenant: one of theirs, and the profile's authorize says yes. */
export async function mayEditTenant(panel: PanelVisit, tenant: Tenant): Promise<boolean> {
  const profile = panel.tenancy?.profile

  if (!profile) return false

  return saidYes(() => (profile.authorize ? profile.authorize(tenant) : true))
}

/**
 * Who is asking, as a data source is told. In a panel with tenants, the
 * current tenant must be one of the visitor's - an app whose current() reads
 * a cookie would otherwise hand anyone the tenant the cookie names.
 */
export async function contextOf(panel: PanelVisit): Promise<SourceContext | null> {
  const context = await tenantOf(panel)

  return context && { ...context, timeZone: await panel.timeZone(context) }
}

async function tenantOf(panel: PanelVisit): Promise<SourceContext | null> {
  const { tenancy } = panel

  if (!tenancy) return { tenant: null }

  if (tenancy.param !== undefined) {
    const named = panel.params[tenancy.param]
    const tenant = (await tenancy.tenants()).find((candidate) => candidate.id === named)

    return tenant ? { tenant } : null
  }

  const tenant = await tenancy.current(panel.params)

  if (!tenant) return null

  const theirs = await tenancy.tenants()

  return theirs.some((candidate) => candidate.id === tenant.id) ? { tenant } : null
}

/**
 * The resource and its context, once the visitor is allowed into the panel -
 * and allowed to change it. With every resource the visitor has, so an action
 * that needs another - a relation's - does not ask what is installed again.
 */
export async function allowedResource(
  path: string,
  name: string,
): Promise<{ resource: Resource; context: SourceContext; resources: Resource[] }> {
  const panel = panelAt(path)

  if (!(await panel.authorize(panel.params))) notAllowed('[press] not allowed')

  return resourceIn(panel, name)
}

/**
 * The same, for a panel whose authorize has already said yes - an action's
 * guard asks it once. Each refusal is one: the visitor may not change this.
 */
export async function resourceIn(
  panel: PanelVisit,
  name: string,
  { acting = false }: { acting?: boolean } = {},
): Promise<{ resource: Resource; context: SourceContext; resources: Resource[] }> {
  const context = await contextOf(panel)

  if (!context) notAllowed("[press] no tenant chosen, or not one of this visitor's")

  const ask = askerOf(panel, context.tenant)
  const resources = await resourcesFor(panel, context, ask)
  const resource = resources.find((candidate) => candidate.name === name)

  if (!resource) notAllowed(`[press] no resource ${name} in the panel at ${panel.path}`)

  // One the visitor may not see is one they may not change - whatever its own can says.
  if (!(await ask({ resource: name, operation: 'view' }))) notAllowed(`[press] not allowed to use ${name}`)

  // A row or resource action is not an edit: a read-only list may have them.
  if (resource.readOnly && !acting) notAllowed(`[press] ${name} is read-only`)

  return { resource, context, resources }
}

/** Whether an href is written from the site's root or in full, rather than under the panel. */
export const outside = (href: string) => href.startsWith('/') || /^[a-z][a-z\d+.-]*:/i.test(href)

/** An href as an app writes it for its panel: 'settings' is under it, '/help' and 'https://…' as they are. */
export const hrefUnder = (base: string, href: string) =>
  outside(href) ? href : `${base === '/' ? '' : base}/${href.replace(/^\.\//, '')}`

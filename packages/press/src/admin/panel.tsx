import { Suspense } from 'react'
import type { ComponentType, ReactNode } from 'react'
import { cache } from '@rsc-kit/core/cache'
import { notFound } from '@rsc-kit/core/not-found'
import { redirect } from '@rsc-kit/core/redirect'
import { connection, url } from '@rsc-kit/core/request'
import { section } from '@rsc-kit/core/section'
import {
  bulkRecords,
  deleteRecord,
  installPlugin,
  fetchRecordUpload,
  keepRecordUpload,
  previewRecord,
  formSummary,
  quickCreateRecord,
  resourceAction,
  resourceActionInput,
  reviewPlugin,
  rowAction,
  rowActionInput,
  registerTenant,
  filterChoices,
  relationChoices,
  actionChoices,
  saveRecord,
  secretCopied,
  signOut,
  signRecordUpload,
  switchTenant,
  uninstallPlugin,
  updateTenant,
} from './actions.js'
import {
  confirmBySigningIn,
  confirmIdentity,
  confirmIdentityWithPasskey,
  identityPasskeyOptions,
} from '../auth/actions.js'
import { digestOf, fetchManifest, RESERVED, scopeWords } from '../installable.js'
import type { Installs } from '../installable.js'
import { supported } from '../plugin.js'
import type { PanelPlugin } from '../plugin.js'
import {
  askerOf,
  contextOf,
  fieldsOfTenant,
  hrefUnder,
  mayEditTenant,
  mayRegister,
  outside,
  paramsAt,
  pathAt,
  registerPanel,
  registrationAt,
  resourcesFor,
  segmentsOf,
  unguarded,
  viewable,
} from './registry.js'
import type { Asker, Authorize } from './registry.js'
import type { OrganizationTenancy, PanelHandle, PanelParams, PanelVisit, Tenancy } from './registry.js'
import {
  allows,
  amountOf,
  browserChecks,
  copyOf,
  namedBy,
  countOf,
  currencyOf,
  filterQuery,
  granted,
  humanize,
  mayCreate,
  SINGLE,
  narrowedBy,
  opens,
  quickable,
  limitedIn,
  onRows,
  relationsIn,
  relatedRows,
  actionFields,
  carrying,
  rowsStarted,
  settled,
  startsOf,
  asksForData,
  withData,
  takesAddress,
  uploadsItself,
  versionOf,
} from '../resource.js'
import { flat, nest } from '../values.js'
import type { Facts } from '../conditions.js'
import type {
  BrowserChecks,
  Column,
  FetchChoices,
  Field,
  Filter,
  FormSchema,
  OfferedChoices,
  Option,
  Permission,
  QuickCreate,
  RelatedRecords,
  Resource,
  ResourceAction,
  RowAction,
  SourceContext,
  SummaryOf,
  Tenant,
} from '../resource.js'
import { answersOnly, choicesOf, heldIn, holds, narrowingOf, searchedBy } from './relations.js'
import type { UploadActions } from '../uploads.js'
import type { AdminTheme, NavItem, PanelUser, PluginsProps, TableProps, TableRowData } from './theme.js'
import { format, merged, nouns } from './messages.js'
import type { Messages } from './messages.js'
import type { ListSearch, PluginsSearch } from './url.js'

import { cursorHref } from './url.js'
import { here, knownZone } from '../dates.js'
import { authPages, Meanwhile } from './auth-pages.js'
import { answered, posted } from './posted.js'
import { checkPages, hasSecurity } from '../auth/contract.js'
import type { SignInLimit, SignInPages, SignInSetup, WaysIn } from '../auth/contract.js'
import { fromBetterAuth, isBetterAuth } from '../auth/better-auth.js'
import type { BetterAuthInstance, SignInMethod } from '../auth/better-auth.js'
import { builtInLimit } from '../auth/limit.js'
import type { LimitStore } from '@rsc-kit/core/rate-limit'
import { tenancyOf } from '../auth/organizations.js'
import { teamPages } from './team-pages.js'
import { teamOf } from '../auth/team.js'
import type { TeamOptions } from '../auth/team.js'
import { elsewhere, signedIn, withTo } from '../auth/session.js'
import { editable, valuesFor } from '../forms/blueprint.js'
export { listSearch, pluginsSearch, recordParams, resourceParams } from './url.js'

export interface PanelDefinition<Register extends FormSchema = FormSchema, Profile extends FormSchema = FormSchema> {
  /**
   * Where the panel's routes are: the folder under src/app it is mounted in.
   * A segment in brackets is the url's - '/[team]/admin' - and is handed to
   * authorize, and to tenancy, which can take the tenant from it.
   */
  path?: string
  title?: string
  /** The sidebar's mark beside the title, in a panel without tenants. */
  logo?: ComponentType<{ className?: string }>
  resources: Resource[]
  /**
   * What draws the panel: import { shadcn } from '@rsc-kit/press/shadcn', or
   * any object that fulfils AdminTheme. The panel decides what is shown and
   * who may see it; the theme only draws.
   */
  theme: AdminTheme
  /**
   * Whether this request may use the panel. Runs on every page and on every
   * save, delete and switch - an action is reachable without the page that
   * rendered it, so a guard on the pages alone would not be one. A refusal is
   * a 404. The panel has no login of its own: this asks the app's.
   *
   * Asked again with a second argument about one resource - { resource,
   * operation: 'view' | 'create' | 'update' | 'delete' | 'export' } or
   * { resource, operation: 'action', action }, each with the tenant it is
   * asked in - before that resource's own can. One policy for every resource:
   *
   *     authorize: async (params, ask) => {
   *       const user = await currentUser()
   *       return !!user && (!ask || user.may(ask.operation, ask.resource))
   *     }
   *
   * An authorize that takes no second argument answers the same for both.
   */
  authorize?: Authorize
  /**
   * Who is signed in, and the ways in: the app's betterAuth() instance, each
   * method on when Better Auth has it on. authorize becomes signed in - then
   * the one given here, if any - and user and signOut default to its. A panel
   * signed in some other way leaves this out and gives those three.
   */
  auth?: BetterAuthInstance
  /**
   * Where the app mounted panel.Login: with auth, under the panel unless said -
   * '/admin/login' for a panel at '/admin'. A path is anywhere else: '/login'.
   * A visitor not signed in is sent there and back; with `false` there is no
   * login page, and they are turned away.
   *
   * A page under the panel is a route group beside the panel's, so the
   * panel's guard does not stand in front of it: the panel's files in
   * src/app/admin/(panel)/, the sign-in pages in src/app/admin/(auth)/.
   */
  login?: string | boolean
  /** Where the app mounted panel.Register: `true` for '<path>/register'. Leave it out for no sign-up page. */
  register?: string | boolean
  /** Where the app mounted panel.ResetPassword: `true` for '<path>/reset-password'. Leave it out for no reset page. */
  resetPassword?: string | boolean
  /**
   * The app mounted panel.Profile, as src/app/admin/profile/page.tsx: the
   * visitor changes their own name and password there - and their email, with
   * betterAuth({ user: { changeEmail: { enabled: true } } }) - and the user
   * menu links to it. Needs auth.
   */
  profile?: boolean
  /** Ways in Better Auth has on that this panel leaves out: ['passkeys']. */
  signInExcept?: SignInMethod[]
  /**
   * A rate limit on the sign-in actions, needed with auth: Better Auth's does
   * not count calls from the server. `{ store }` is press's own limits,
   * counted there - memoryStore() for one server, or a store several share;
   * an object with attempt() is the app's own; false is none.
   */
  signInLimit?: { store: LimitStore } | SignInLimit | false
  /** Who is signed in, for the sidebar's footer. */
  user?: () => PanelUser | null | Promise<PanelUser | null>
  /** Sign the visitor out. Runs in a server action; the visitor lands on /, or the login page with auth. */
  signOut?: () => void | Promise<void>
  /**
   * Whose records the panel shows: a switcher in the sidebar, and a tenant on
   * every data source call. With no tenants() they are the visitor's
   * organizations, from Better Auth's organization plugin.
   */
  tenancy?: Tenancy<Register, Profile> | OrganizationTenancy<Register, Profile>
  /**
   * The app mounted panel.Team, as src/app/admin/team/page.tsx, and
   * panel.Invitation, outside the panel: members, their roles and
   * invitations, from Better Auth's organization plugin. The team is the
   * current tenant's, or `organization`'s in a panel with no tenancy.
   *
   *     team: { invitation: '/invite' }
   */
  team?: TeamOptions
  /** Packages that add resources, dashboard widgets and reactions to changes. */
  plugins?: PanelPlugin[]
  /**
   * Plugins a person installs from the panel while it runs, with no rebuild:
   * a manifest url, reviewed, then installed for the current tenant. Mounted
   * as src/app/admin/plugins/page.tsx. See installable.ts for what they can
   * and cannot reach.
   */
  installs?: Installs
  /**
   * Links of the app's own in the sidebar, after the resources: a page it
   * mounted inside the panel's folder - src/app/admin/settings/page.tsx -
   * which the panel's layout and middleware already cover.
   *
   *     nav: [{ label: 'Settings', href: 'settings', icon: Settings }]
   *
   * A relative href is under the panel, at the visitor's tenant in a panel
   * under '/[team]/admin'; one starting with / or a scheme is as it is.
   */
  nav?: PanelLink[]
  /**
   * A component of the app's own at the end of the header, on every page: a
   * test mode switch, a help button. Drawn for a visitor who may use the
   * panel, handed the tenant they are in.
   */
  header?: ComponentType<{ tenant: Tenant | null }>
  /** The light/dark switch in the header. On unless the app has its own. */
  modeToggle?: boolean
  /**
   * Ask before a link, signing out or a closed tab loses what was typed in a
   * record's form. On unless `false`.
   */
  unsavedChanges?: boolean
  /**
   * What a field's condition may read besides the form's own fields:
   * `{ mode: 'test' }`, read by `{ fact: 'mode', is: 'test' }`. Asked as the
   * visitor each time a form is drawn and each time one is saved, so the
   * two agree.
   */
  facts?: (context: SourceContext) => Facts | Promise<Facts>
  /**
   * The time zone the panel's dates are in: a date and time field is typed and
   * shown in it, a date column shows an instant's day in it, and each source
   * is handed it as `context.timeZone`. One name, or asked as the visitor:
   *
   *     timeZone: ({ tenant }) => zoneOf(tenant),
   *
   * The server's (`TZ`, else UTC) when it is left out or answers nothing.
   */
  timeZone?: string | ((context: SourceContext) => string | null | undefined | Promise<string | null | undefined>)
  /**
   * The words the panel draws of its own - New product, Save changes, the
   * table's Search and Page 1 of 3, every toast - in the app's language.
   * Any of `english`'s keys; a key left out stays English. What the app
   * named, a resource's label or a field's, is already the app's.
   *
   * Or a function of the url's params, for a panel under a locale segment:
   *
   *     path: '/[locale]/admin',
   *     messages: async ({ locale }) => (await import(`../messages/${locale}.json`)).default.press,
   *
   * Asked once per request and once per action. The layout waits for it, so
   * it reads the params and nothing of the request: a panel whose language
   * follows a cookie has a shell the build cannot store. Put the locale in
   * the url, as the internationalisation guide does.
   */
  messages?: Partial<Messages> | ((params: PanelParams) => Partial<Messages> | Promise<Partial<Messages>>)
}

/** The limit the sign-in actions ask: press's own, or the app's. */
function limitOf(given: { store: LimitStore } | SignInLimit): SignInLimit {
  return 'attempt' in given ? given : builtInLimit(given.store)
}

/** A link of the app's own in the panel's sidebar. */
export interface PanelLink {
  label: string
  /** 'settings' is under the panel; '/help' or 'https://…' is as it is. */
  href: string
  icon?: ComponentType
  /** The heading it is under in the sidebar, with every link and resource that says the same. */
  group?: string
  /**
   * Whether this visitor is shown it: yes, no, or asked as the panel is
   * drawn. It hides the link, and does not guard the page - its own
   * middleware.ts does that.
   */
  can?: Permission
}

/**
 * A type, not an interface: section() takes props that are a record, and an interface has no index signature.
 * A page whose route exports no searchParams schema is handed a URLSearchParams, so that is the default: `never`
 * told the app's typecheck the edit page could not be rendered at all.
 */
type Props<P, S = URLSearchParams> = {
  params: Promise<P>
  searchParams: Promise<S>
}

/** The create page reads ?from= for a Duplicate: its route exports no searchParams, so they arrive as URLSearchParams. */
/** A record a visitor may open: their view of its resource, and the record. */
interface Shown {
  resource: Resource
  context: SourceContext
  record: Record<string, unknown>
}

type CreateProps = { params: Promise<{ resource: string }>; searchParams?: Promise<unknown> }

/**
 * A panel: its resources, and the pages that show them, already bound to it.
 * The app mounts each in a route file of its own, because the engine finds
 * routes, url schemas and sections by their files:
 *
 *     src/app/admin/middleware.ts                      export default panel.middleware
 *     src/app/admin/layout.tsx                         export default panel.Layout
 *     src/app/admin/page.tsx                           export default panel.Dashboard
 *     src/app/admin/[resource]/page.tsx                export const params = resourceParams
 *                                                      export const searchParams = listSearch
 *                                                      export default panel.Index
 *     src/app/admin/[resource]/admin-table.section.tsx export default panel.Table
 *     src/app/admin/[resource]/new/page.tsx            export const params = resourceParams
 *                                                      export default panel.Create
 *     src/app/admin/[resource]/[id]/page.tsx           export const params = recordParams
 *                                                      export default panel.Edit
 */
export function definePanel<Register extends FormSchema = FormSchema, Profile extends FormSchema = FormSchema>(
  definition: PanelDefinition<Register, Profile>,
) {
  const path = definition.path ?? '/admin'
  const title = definition.title ?? 'Admin'
  const plugins = definition.plugins ?? []

  // First: a plugin written for another press may fail every check after this one, and say less.
  for (const plugin of plugins) supported(plugin)

  const resources = [...definition.resources, ...plugins.flatMap((plugin) => plugin.resources ?? [])]
  const handed = definition.auth ?? null
  const pages = {
    // On unless turned off: a panel that signs people in has somewhere to do it.
    ...pageAt(path, 'login', definition.login ?? handed !== null),
    ...pageAt(path, 'register', definition.register),
    ...pageAt(path, 'resetPassword', definition.resetPassword),
  }

  if (!handed && (Object.keys(pages).length > 0 || definition.signInExcept || definition.signInLimit))
    throw new Error(`[press] definePanel's login, register and resetPassword are pages of its auth: give auth too`)

  if (handed && !isBetterAuth(handed))
    throw new Error(
      `[press] definePanel's auth is the app's betterAuth() instance; a panel signed in some other way leaves auth out and gives authorize, user and signOut`,
    )

  if (!handed && definition.profile)
    throw new Error(
      `[press] definePanel's profile page changes the account its auth signs in: give auth too, or a page of your own in nav`,
    )

  // Never a default: a panel anyone may guess at, or one counting in memory
  // where that does not hold, looks exactly like one that is limited.
  const limit = definition.signInLimit

  if (
    handed &&
    limit !== false &&
    typeof (limit && 'attempt' in limit ? limit.attempt : limit?.store?.increment) !== 'function'
  )
    throw new Error(
      "[press] definePanel's auth needs a signInLimit, or passwords can be guessed without end: signInLimit: { store: memoryStore() }, with memoryStore from @rsc-kit/core/rate-limit, for one server; a store they share for several, or on Cloudflare Workers; false for no limit",
    )

  const { profile: account, ...ways } = handed
    ? fromBetterAuth(handed, pages, definition.signInExcept, !!limit)
    : ({} as WaysIn)
  const auth: SignInSetup | null = handed && {
    ...ways,
    // Off, its actions are refused too: nothing the app did not mount is reachable.
    ...(definition.profile && account ? { profile: account } : {}),
    pages,
    ...(limit ? { limit: limitOf(limit) } : {}),
  }
  const ownAuthorize = definition.authorize ?? (() => true)
  // Signed in first, then the app's: one that ignores the second argument
  // answers the same for both, as it did.
  const authorize: Authorize = auth
    ? async (params, ask) => (await signedIn(auth)) !== null && ownAuthorize(params, ask)
    : ownAuthorize
  const userOf =
    definition.user ??
    (auth
      ? async (): Promise<PanelUser | null> => {
          const user = await signedIn(auth)

          return (
            user && {
              name: user.name,
              ...(user.email ? { email: user.email } : {}),
              ...(user.image ? { avatar: user.image } : {}),
            }
          )
        }
      : undefined)
  const signOutOf = definition.signOut ?? (auth ? () => auth.signOut() : undefined)
  const tenancy = definition.tenancy ? tenancyOf(definition.tenancy as Tenancy | OrganizationTenancy, handed) : null
  const team = definition.team
    ? teamOf(definition.team, path, tenancy, !(definition.tenancy as Tenancy | undefined)?.tenants, handed)
    : null
  const installs = definition.installs ?? null
  const theme = definition.theme
  /** The panel's own resources and its plugins'; any other is one a tenant installed. */
  const own = new Set(resources.map((resource) => resource.name))

  if (!/^(\/([a-z0-9-]+|\[[a-z][a-zA-Z0-9]*\]))+$/.test(path)) {
    throw new Error(`[press] a panel's path is where its routes are, with no trailing slash: ${JSON.stringify(path)}`)
  }

  const segments = segmentsOf(path)
  // The panel's own pages are under [resource] and [id]: a segment of the
  // same name above them would be one param for two things.
  const clash = segments.find((name, index) => name === 'resource' || name === 'id' || segments.indexOf(name) !== index)

  if (clash)
    throw new Error(`[press] a panel's path cannot have a second [${clash}]; [resource] and [id] are the panel's own`)

  if (tenancy) {
    const remembered = tenancy.param === undefined

    if (!remembered && (tenancy.current !== undefined || tenancy.switch !== undefined)) {
      throw new Error(
        `[press] a tenancy whose param names the tenant has no current() or switch(): the url is both; say one or the other`,
      )
    }
    if (!remembered && !segments.includes(tenancy.param)) {
      throw new Error(
        `[press] tenancy.param is ${JSON.stringify(tenancy.param)}, which is not a segment of the panel's path ${path}`,
      )
    }
    if (remembered && (typeof tenancy.current !== 'function' || typeof tenancy.switch !== 'function')) {
      throw new Error(
        `[press] a tenancy takes param - the url segment that names the tenant - or current() and switch()`,
      )
    }

    const { register, profile } = tenancy

    if (register) {
      const at = register.path

      if (typeof register.create !== 'function' || !register.form)
        throw new Error(`[press] tenancy.register takes a form schema and create()`)
      if (typeof at !== 'string' || !/^(\/([a-z0-9-]+|\[[a-z][a-zA-Z0-9]*\]))+$/.test(at))
        throw new Error(
          `[press] tenancy.register.path is where the app mounted panel.RegisterTenant, with no trailing slash: ${JSON.stringify(at)}`,
        )
      // A visitor with no tenant is sent there, so it is a page the panel's
      // guard does not stand in front of - and one no url of the panel's can
      // be. '/admin/new' beside '/admin/[team]' is the panel at a team named
      // new: that team's dashboard, or the page, whichever the router chose.
      const shadowed = shadows(path, at)

      if (shadowed !== null)
        throw new Error(
          `[press] tenancy.register.path ${at} is also a url of the panel at ${path}${shadowed}, ` +
            `whose guard turns away a visitor with no tenant; mount it where the panel's path cannot reach - '/teams/new', say`,
        )
      if (!remembered && segmentsOf(at).includes(tenancy.param))
        throw new Error(`[press] tenancy.register.path ${at} names the tenant, which it is there to create`)

      const unknown = segmentsOf(at).find((name) => !segments.includes(name))

      if (unknown)
        throw new Error(`[press] tenancy.register.path has [${unknown}], which the panel's path ${path} does not`)
    }

    if (profile && (typeof profile.update !== 'function' || typeof profile.values !== 'function' || !profile.form))
      throw new Error(`[press] tenancy.profile takes a form schema, values() and update()`)

    // Its form is drawn before anyone's request is read, so there is nobody to ask it for.
    if (register && asksForData(fieldsOfTenant(register)))
      throw new Error("[press] tenancy.register has a custom field with data; a new tenant's form has none to ask")

    // A file uploads with the form; one the browser sends ahead, to a
    // presigned url, needs a sign and keep of its own that a resource has.
    for (const [which, form] of [
      ['register', register],
      ['profile', profile],
    ] as const) {
      if (form && uploadsItself(fieldsOfTenant(form)))
        throw new Error(
          `[press] tenancy.${which} has a field whose storage uploads from the browser (presign, or a custom field's upload); a tenant's form uploads with the form - give its storage put`,
        )
    }
  }

  const names = resources.map((resource) => resource.name)

  if (auth) {
    checkPages(auth.pages)

    for (const [which, at] of Object.entries(auth.pages)) {
      const shadowed = at ? shadows(path, at) : null

      // Under a panel whose path names a tenant, the page would be one
      // tenant's - and a sign-in action is bound to one path.
      if (shadowed)
        throw new Error(
          `[press] definePanel's ${which} page ${at} is the panel at ${path}${shadowed}; mount it where no tenant is named - '/login', say`,
        )
      if (shadowed === null) continue

      // Under the panel, beside its pages: a url one of them already has would be two pages at once.
      const first = at!.slice(path.length).split('/')[1]
      const taken =
        first === undefined
          ? 'the dashboard'
          : names.includes(first)
            ? `the ${first} resource`
            : ['security', 'profile', 'tenant', 'team', 'plugins'].includes(first)
              ? `the panel's ${first} page`
              : null

      if (taken)
        throw new Error(
          `[press] definePanel's ${which} page ${at} is ${taken}'s url in the panel at ${path}; mount it at ${path}/${which === 'resetPassword' ? 'reset-password' : which}, or outside - '/login', say`,
        )
    }

    const needed = [
      ...(pages.login ? (['SignIn', 'TwoFactorChallenge'] as const) : []),
      ...(pages.register ? (['SignUp'] as const) : []),
      ...(pages.resetPassword ? (['PasswordReset'] as const) : []),
      ...(hasSecurity(auth) ? (['Security'] as const) : []),
      ...(auth.profile ? (['Profile'] as const) : []),
    ]
    const missing = needed.filter((name) => typeof theme[name] !== 'function' && typeof theme[name] !== 'object')

    if (missing.length > 0)
      throw new Error(
        `[press] this theme draws no sign-in pages (${missing.join(', ')}); use shadcn, draw them, or give login: false`,
      )
  }

  const twice = names.find((name, index) => names.indexOf(name) !== index)

  if (twice) throw new Error(`[press] two resources are named ${twice}; a name is a url segment`)

  const reserved = installs ? names.find((name) => RESERVED.includes(name)) : undefined

  if (reserved)
    throw new Error(`[press] a panel that takes installs has a plugins page, so no resource may be named ${reserved}`)

  if (tenancy?.profile && names.includes('tenant'))
    throw new Error(
      `[press] a panel with tenancy.profile has its page at ${path}/tenant, so no resource may be named tenant`,
    )

  if (team && names.includes('team'))
    throw new Error(`[press] a panel with team has its page at ${path}/team, so no resource may be named team`)
  if (team && (!theme.Team || !theme.Invitation))
    throw new Error(
      `[press] this theme draws no team page (Team, Invitation); use shadcn, draw them, or leave team out`,
    )

  // Asked of the account its auth signs in, and installed ones say nothing of it.
  const askers = resources.filter(
    ({ confirmIdentity, bulkActions, rowActions, resourceActions }) =>
      confirmIdentity.length > 0 ||
      [...bulkActions, ...rowActions, ...resourceActions].some((action) => action.confirmIdentity),
  )

  if (askers.length > 0 && !auth)
    throw new Error(
      `[press] ${askers[0]!.name} has confirmIdentity, which asks for the password, code or passkey the panel's auth signs in with: give definePanel auth`,
    )

  if (hasSecurity(auth) && names.includes('security'))
    throw new Error(
      `[press] a panel signing in with passkeys or two-factor has its security page at ${path}/security, so no resource may be named security`,
    )

  if (auth?.profile && names.includes('profile'))
    throw new Error(
      `[press] a panel with profile has the visitor's own page at ${path}/profile, so no resource may be named profile`,
    )

  const pluginNames = plugins.map((plugin) => plugin.name)
  const pluginTwice = pluginNames.find((name, index) => pluginNames.indexOf(name) !== index)

  if (pluginTwice) throw new Error(`[press] the plugin ${pluginTwice} is installed twice`)

  // A relation names a resource by its url segment. Checked here, once every
  // resource is known, so a misspelt one fails at startup and not on the
  // first form that needs its choices.
  const single = new Set(resources.filter((resource) => resource.single).map((resource) => resource.name))

  for (const resource of resources) {
    const columns = [...resource.columns, ...(resource.view?.columns ?? [])]
    const asked = [...resource.rowActions, ...resource.resourceActions].flatMap((action) => actionFields(action))
    const named = [...resource.relations, ...relationsIn(asked), ...columns.map((column) => column.relation)]

    for (const relation of named) {
      if (relation !== undefined && !names.includes(relation)) {
        throw new Error(`[press] ${resource.name} relates to ${relation}, which is not a resource of this panel`)
      }
      if (relation !== undefined && single.has(relation))
        throw new Error(`[press] ${resource.name} relates to ${relation}, which is one record of settings and no list`)
    }

    onRows(resource.name, resource.fields, false)
    for (const field of limitedIn([...resource.fields, ...asked])) answersOnly(resource.name, field, resources)

    for (const { resource: other } of resource.related) {
      if (!names.includes(other))
        throw new Error(`[press] ${resource.name}'s related ${other} is not a resource of this panel`)
      if (single.has(other))
        throw new Error(`[press] ${resource.name}'s related ${other} is one record of settings and no list`)
    }
  }

  // The words: fixed when the panel was given an object or nothing, so the
  // layout draws at once; asked per visit when it was given a function.
  const given = definition.messages
  const fixed = typeof given === 'function' ? null : merged(given)
  const wordsAt = async (params: PanelParams): Promise<Messages> =>
    fixed ?? merged(await (given as Exclude<typeof given, Partial<Messages> | undefined>)(params))

  const facts = async (context: SourceContext): Promise<Facts> => (await definition.facts?.(context)) ?? {}
  const { timeZone } = definition
  const always = typeof timeZone === 'string' ? knownZone(timeZone) : null
  const zoneOf = async (context: SourceContext): Promise<string> => {
    if (always !== null || typeof timeZone !== 'function') return always ?? here()

    const asked = await timeZone(context)

    return asked ? knownZone(asked) : here()
  }
  const handle: PanelHandle = {
    path,
    resources,
    authorize,
    plugins,
    tenancy,
    signOut: signOutOf ?? null,
    auth,
    team,
    installs,
    messages: wordsAt,
    facts,
    timeZone: zoneOf,
  }

  registerPanel(handle)

  /** A url of the panel, under where this visit is. Typed routes are the app's; the panel's are its own. */
  const to = (base: string, ...parts: string[]) => [base, ...parts].join('/')
  const duplicateHref = (base: string, resource: Resource, id: string) =>
    `${to(base, resource.name, 'new')}?${new URLSearchParams({ from: id })}`
  // The app's links, then each plugin's in the order the plugins were given.
  const links = [...(definition.nav ?? []), ...plugins.flatMap((plugin) => plugin.nav ?? [])]
  const hrefOf = (base: string, link: PanelLink) => hrefUnder(base, link.href)
  /** The links this visitor may see. */
  const linksFor = cache(async (context: SourceContext) => {
    const may = await Promise.all(links.map((link) => granted(link.can, context)))

    return links.filter((_, index) => may[index])
  })

  /**
   * Where this visit is: the panel's path with the url's segments filled in.
   * Every page, the layout and the middleware are handed the params, and each
   * asks this - a url whose segments do not make a path is not the panel's.
   */
  async function baseOf(params?: Promise<Record<string, unknown>> | Record<string, unknown>): Promise<string> {
    if (segments.length === 0) return path

    return pathAt(path, (await params) ?? {}) ?? notFound()
  }

  /** The panel as this visit reached it, for the registry's checks. */
  const visitAt = (base: string): PanelVisit => ({ ...handle, at: base, params: paramsAt(path, base) ?? {} })

  /**
   * A related resource's rows as choices: its key saved, its title shown.
   * Every row, scoped to the visitor's tenant like any list - so a belongsTo
   * is for a resource with a select's worth of rows: categories, teams,
   * plans. Memoised per render, so two fields naming the same resource list
   * it once. A table's column does not come here: it shows the titles of the
   * rows on its page, and asks for those.
   */
  function choices(context: SourceContext, resources: Resource[], kept: Map<string, string[]> = new Map()) {
    const listed = new Map<string, Promise<Record<string, unknown>[]>>()

    // A relation narrowed by `where` carries, on each option, the condition
    // its row meets: { country_id: 'country' } makes a Lyon row's option
    // { when: 'country', is: 'fr' }. The browser offers it only then.
    return async ({ relation, where, only }: Pick<Field, 'relation' | 'where' | 'only'>): Promise<Option[]> => {
      const name = relation!
      const related = resources.find((resource) => resource.name === name)!
      let found = listed.get(name)

      if (!found) {
        found = related.source
          .list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, context)
          .then(({ rows }) => rows)
        listed.set(name, found)
      }

      const narrowing = Object.entries(where ?? {})

      const offered = (await found).filter(
        (row) => holds(row, only) || kept.get(name)?.includes(String(row[related.key])),
      )

      return offered.map((row) => ({
        value: String(row[related.key]),
        label: String(row[related.title]),
        ...(narrowing.length > 0
          ? { visible: { all: narrowing.map(([column, field]) => ({ when: field, is: String(row[column] ?? '') })) } }
          : {}),
      }))
    }
  }

  /** The form's fields, each relation given its choices - a block's too: the create form's, or the edit form's. */
  async function fieldsFor(
    base: string,
    resource: Resource,
    context: SourceContext,
    record: Record<string, unknown> | null = null,
    { inSheet = false, starting = record }: { inSheet?: boolean; starting?: Record<string, unknown> | null } = {},
  ): Promise<Field[]> {
    const editing = record !== null
    const id = record === null ? null : String(record[resource.key])
    const others = await related(context)
    // What the form starts on: offered whatever the search, so a control can name it.
    const held = heldIn(resource.fields, starting)
    // What the record being edited names: offered though `only` leaves it out. A copy is a new record, so it has none.
    const kept = heldIn(resource.fields, record)
    const of = choices(context, others, kept)
    const begun = flat(resource.fields, starting ?? {})
    const searched = searchedIn(others, context, { held, kept }, (at) =>
      relationChoices.bind(null, base, resource.name, at, id),
    )
    const filled = (fields: Field[], top = false, at = ''): Promise<Field[]> =>
      Promise.all(
        fields.map(async (field) => {
          // Narrowed rows of a resource that pages on the server: those for
          // the record's values now, the rest asked as the fields change.
          const fetched = top ? narrowedBy(field, others, resource.name) : null

          // A + for a relation to a resource created in a sheet - not from
          // inside a sheet, which would open one over another.
          const quick =
            top && !inSheet && field.relation
              ? await quickOf(
                  base,
                  others.find((other) => other.name === field.relation),
                  context,
                  'pick',
                )
              : null
          const plus = quick ? { quick } : {}

          if (fetched) {
            const values = Object.values(field.where!).map((name) => String(begun[name] ?? ''))
            const filters = narrowingOf(field, values)

            return {
              ...field,
              ...(filters
                ? await choicesOf(fetched, context, {
                    filters,
                    picked: held.get(field.relation!) ?? [],
                    kept: kept.get(field.relation!) ?? [],
                    only: field.only,
                  })
                : { options: [], more: false }),
              fetchChoices: relationChoices.bind(null, base, resource.name, field.name, id),
              ...plus,
            }
          }

          if (field.relation)
            return {
              ...field,
              ...((await searched(field, at + field.name)) ?? { options: await of(field) }),
              ...plus,
            }
          if (field.blocks)
            return carrying(field, {
              ...field,
              blocks: await Promise.all(
                field.blocks.map(async (block) => ({
                  ...block,
                  fields: await filled(block.fields, false, `${at}${field.name}.${block.name}.`),
                })),
              ),
            })

          return field
        }),
      )

    // Facts and editing settled here, as the save settles them.
    const asked = await withData(resource.fields, { record, tenant: context.tenant })

    const fields = settled(await filled(asked, true), {
      editing,
      facts: await facts(context),
      zone: context.timeZone,
    })

    return rowsStarted(resource.schema, fields)
  }

  /** An action's input, as its sheet draws it: a relation's rows to choose from, and the panel's facts settled. */
  async function inputFor(
    base: string,
    resource: Resource,
    kind: 'row' | 'resource',
    action: Pick<RowAction, 'name' | 'input' | 'fields'>,
    context: SourceContext,
  ): Promise<Field[]> {
    const others = await related(context)
    const of = choices(context, others)
    const searched = searchedIn(others, context, { held: new Map(), kept: new Map() }, (at) =>
      actionChoices.bind(null, base, resource.name, kind, action.name, at),
    )
    const fields = await Promise.all(
      (await withData(actionFields(action), { record: null, tenant: context.tenant })).map(async (field) =>
        // Which rows depends on the one the sheet is opened from, so they are asked for then.
        field.ofRow
          ? {
              ...field,
              options: [],
              fetchChoices: actionChoices.bind(null, base, resource.name, kind, action.name, field.name),
            }
          : field.relation
            ? {
                ...field,
                ...((await searched(field, field.name)) ?? { options: await of(field) }),
              }
            : field,
      ),
    )

    return rowsStarted(
      action.input!,
      settled(fields, { editing: false, facts: await facts(context), zone: context.timeZone }),
    )
  }

  /** A resource's create form for a sheet, where it offers one and the visitor may create there. */
  async function quickOf(
    base: string,
    resource: Resource | undefined,
    context: SourceContext,
    from: 'list' | 'pick',
  ): Promise<QuickCreate | null> {
    if (!resource?.quickCreate || !(await allows(resource, 'create', context))) return null

    const fields = await fieldsFor(base, resource, context, null, { inSheet: true })
    const messages = await words(base)
    const named = nouns(resource.singular, resource.label)

    // A blueprint's fields are checked when the panel first draws.
    quickable(resource.name, fields)

    const checks = browserChecks(resource.schema, fields, false)

    return {
      ...(resource.summary ? { summary: { update: formSummary.bind(null, base, resource.name, null) } } : {}),
      title: format(messages.newRecord, named),
      submit: format(messages.createSubmit, named),
      fields,
      start: startsOf(resource.schema, fields),
      action: quickCreateRecord.bind(null, base, resource.name, from),
      ...(checks ? { checks } : {}),
    }
  }

  /** What a resource's form checks before it is sent: in the browser, and with the server as fields are left where the resource says. */
  function formChecks(
    resource: Resource,
    schema: Resource['schema'],
    fields: Field[],
    editing: boolean,
  ): { precognitive?: true | string[]; checks?: BrowserChecks } {
    const checks = browserChecks(schema, fields, editing)

    return {
      ...(resource.precognitive
        ? { precognitive: resource.precognitive === true ? true : namedBy(fields, resource.precognitive) }
        : {}),
      ...(checks ? { checks } : {}),
    }
  }

  /** Above a form's buttons: the resource's summary of what it opens with, and what asks for the next. */
  function summaryOf(
    base: string,
    resource: Resource,
    context: SourceContext,
    fields: Field[],
    values: Record<string, unknown>,
    record: Record<string, unknown> | null,
    id: string | null,
  ): { summary?: SummaryOf } {
    const { summary } = resource

    if (!summary) return {}

    // Its own boundary: the form does not wait for what is worked out from it.
    async function First() {
      return (await summary!({ values: nest(fields, values, new FormData()), record, tenant: context.tenant })) ?? null
    }

    return {
      summary: {
        first: (
          <Suspense fallback={null}>
            <First />
          </Suspense>
        ),
        update: formSummary.bind(null, base, resource.name, id),
      },
    }
  }

  /** The actions a form's controls upload with, for a form with a field that does. */
  function uploadsOf(base: string, resource: Resource, id: string | null): { uploads?: UploadActions } {
    const addressed = takesAddress(resource.fields)

    if (!addressed && !uploadsItself(resource.fields)) return {}

    return {
      uploads: {
        sign: signRecordUpload.bind(null, base, resource.name, id),
        keep: keepRecordUpload.bind(null, base, resource.name, id),
        ...(addressed ? { fetch: fetchRecordUpload.bind(null, base, resource.name, id) } : {}),
      },
    }
  }

  // What every part of one visit asks: may this visitor be here, in which
  // tenant, with which resources. The middleware, the layout's four parts,
  // the page and its table each asked the app again; they share one answer
  // per request now. An action asks for itself, through the registry, and
  // the engine forgets what a request cached before it renders what an
  // action changed - so a switch or an install is seen by the page after it.
  const allowed = cache(async (base: string) => authorize(visitAt(base).params))
  const visitor = cache(async (base: string) => ((await allowed(base)) ? contextOf(visitAt(base)) : null))
  // The panel's authorize, asked about one resource: once per question per request.
  const asker = cache((base: string, tenant: Tenant | null): Asker => {
    const ask = askerOf(visitAt(base), tenant)
    const asked = new Map<string, Promise<boolean>>()

    return (question) => {
      const key = JSON.stringify(question)

      if (!asked.has(key)) asked.set(key, ask(question))

      return asked.get(key)!
    }
  })
  // The resources this visitor may see, each permission behind authorize.
  const available = cache(async (base: string, context: SourceContext) =>
    viewable(await resourcesFor(handle, context, asker(base, context.tenant)), asker(base, context.tenant)),
  )
  // Every resource, for a relation's choices and titles.
  const related = cache((context: SourceContext) => unguarded(handle, context))
  // The words for this visit, asked once per request however many parts draw.
  const words = cache(async (base: string) => wordsAt(visitAt(base).params))

  /**
   * The panel's door: a refusal is a 404, so the panel's existence is not
   * shown. Per request, always - authorize is about this visitor and the rows
   * are live - so the build stores the skeleton and never runs either.
   */
  async function enter(base: string): Promise<SourceContext>
  async function enter(base: string, name: string): Promise<{ resource: Resource; context: SourceContext }>
  async function enter(base: string, name?: string) {
    await connection()

    const context = (await visitor(base)) ?? (await turnedAway(base))

    if (name === undefined) return context

    return {
      resource: (await available(base, context)).find((resource) => resource.name === name) ?? notFound(),
      context,
    }
  }

  /**
   * The panel's guard, mounted as src/app/admin/middleware.ts. It runs before
   * anything is sent, so its refusals are real 404s: a visitor authorize turns
   * away, no tenant or another's, a resource the panel does not have, a record
   * that is not there - or not this tenant's. The pages check again, inside
   * their boundaries, where a refusal can no longer change the status.
   */
  async function middleware(params: Record<string, string | undefined> = {}) {
    const base = await baseOf(params)
    const context = (await visitor(base)) ?? (await turnedAway(base))

    // The tenant's settings: refused here, before the page's heading is sent.
    if (params.resource === undefined && tenancy?.profile && (await at(to(base, 'tenant')))) {
      if (!(await mayEditTenant(visitAt(base), context.tenant!))) notFound()
    }

    if (params.resource === undefined && team && (await at(to(base, 'team')))) {
      if (!(await team.organizationOf(context.tenant))) notFound()
    }

    if (params.resource === undefined && !hasSecurity(auth) && (await at(to(base, 'security')))) notFound()
    if (params.resource === undefined && auth && !auth.profile && (await at(to(base, 'profile')))) notFound()

    if (params.resource === undefined) return

    const resource =
      (await available(base, context)).find((candidate) => candidate.name === params.resource) ?? notFound()

    // One record at the resource's own url: nothing under it, and that page
    // is the form, or the values, of a visitor who may see either.
    if (resource.single) {
      if (params.id !== undefined || (await creating(base, resource.name))) notFound()
      if (!(await opens(resource, context, await resource.source.find(SINGLE, context)))) notFound()

      return
    }

    // A new page has the list's params, so it is told apart by its url. Its
    // heading is in the stored shell, sent before the form decides anything:
    // one this visitor may not create with is refused here, not halfway down.
    if (params.id === undefined && (await creating(base, resource.name))) {
      const may = await mayCreate(resource, context)

      // The list says why beside its New, greyed.
      if (typeof may === 'string') redirect(to(base, resource.name) as never)
      if (!may) notFound()
    }

    if (params.id === undefined) return

    // A record is its form, or its view: one this visitor may neither edit
    // nor be shown is not theirs to open.
    const row = await resource.source.find(params.id, context)

    if (!row || !(await opens(resource, context, row))) notFound()
  }

  /** Whether this request is for a resource's new page. */
  async function creating(base: string, name: string): Promise<boolean> {
    return at(to(base, name, 'new'))
  }

  /** Whether this request is for that url. */
  async function at(pathname: string): Promise<boolean> {
    const asked = await url()

    return asked !== null && new URL(asked, 'http://press.invalid').pathname === pathname
  }

  /** Where a visitor creates a tenant from this visit, if the registration lets them; null otherwise. */
  const registration = cache(async (base: string): Promise<string | null> => {
    const register = tenancy?.register

    if (!register) return null

    const params: PanelParams = { ...visitAt(base).params }

    if (tenancy.param !== undefined) delete params[tenancy.param]

    const href = pathAt(register.path, params)
    const visit = href === null ? null : registrationAt(href)

    return visit && (await mayRegister(visit)) ? href : null
  })

  /**
   * A visitor not signed in, in a panel with auth: the login page, told to
   * send them back here. Anyone else the panel turns away is a 404.
   *
   * A visitor the panel has no tenant to show: the registration page, for one
   * with no tenant at all whom it lets create one. Anyone else - turned
   * away by authorize, at another's tenant, or with tenants and none chosen -
   * is the 404 they always were.
   */
  async function turnedAway(base: string): Promise<never> {
    const login = auth?.pages?.login

    // A panel with no login page turns them away as one without auth does.
    if (auth && login && (await signedIn(auth)) === null) await toLogin(auth, login)

    if (tenancy?.register && (await allowed(base)) === true && (await tenancy.tenants()).length === 0) {
      const href = await registration(base)

      if (href !== null) redirect(href as never)
    }

    notFound()
  }

  /** The url the visitor asked for, or null outside a request. */
  async function asked(): Promise<URL | null> {
    const given = await url()

    return given === null ? null : new URL(given, 'http://press.invalid')
  }

  /**
   * A visitor not signed in, sent to sign in and back. Unless they are at a
   * sign-in page already: a guard standing in front of one sends them to
   * themselves, a redirect loop the browser gives up on. That is a page in
   * the panel's folder, under its middleware.ts and layout - said here, the
   * one place that sees it, since nothing reads the app's folders.
   */
  async function toLogin(setup: SignInSetup, login: string): Promise<never> {
    const here = await asked()

    if (here && Object.values(setup.pages).includes(here.pathname))
      throw new Error(
        `[press] ${here.pathname} is a sign-in page of the panel at ${path}, and a guard that turns away a visitor not signed in stood in front of it - ` +
          `the panel's middleware.ts or layout, or panel.auth. Put the panel's files in a route group, src/app${path}/(panel)/, ` +
          `and the sign-in pages beside it in src/app${path}/(auth)/ with panel.guest as their middleware.ts`,
      )

    redirect(withTo(login, here && `${here.pathname}${here.search}`) as never)
  }

  function authOf(guard: 'auth' | 'guest'): SignInSetup {
    if (!auth)
      throw new Error(`[press] panel.${guard} asks who is signed in, and this panel has no auth: give definePanel auth`)

    return auth
  }

  /**
   * Signed in, or sent to the login page and back: a middleware.ts for a
   * page of the app's own that is not the panel's -
   *
   *     export default panel.auth
   *
   * With no login page, turned away as the panel turns them away.
   */
  async function authGuard(): Promise<void> {
    const setup = authOf('auth')

    if ((await signedIn(setup)) !== null) return

    const login = setup.pages.login

    if (!login) notFound()

    await toLogin(setup, login)
  }

  /**
   * Not signed in, or sent where they were going - the `?to` they came with,
   * else the panel: the sign-in pages' middleware.ts, so a signed-in visitor
   * never sees a login form -
   *
   *     export default panel.guest
   *
   * It runs before anything is sent, so the redirect is a real one. The
   * pages make the same check, for an app that mounts them without it.
   */
  async function guestGuard(): Promise<void> {
    const setup = authOf('guest')

    if ((await signedIn(setup)) === null) return

    redirect(elsewhere(handle, (await asked())?.searchParams ?? null) as never)
  }

  /** What the layout hands each of its parts: the url's params, still to come. */
  type Place = { place: Promise<Record<string, unknown>> | undefined }

  /** The sidebar's header: the tenant switcher, or the panel's name. */
  async function Tenants({ place }: Place) {
    await connection()

    const base = await baseOf(place)
    const context = tenancy ? await visitor(base) : null
    const messages = await words(base)

    if (!tenancy || !context?.tenant) return brand(base, messages)

    const register = await registration(base)
    const profile = tenancy.profile && (await mayEditTenant(visitAt(base), context.tenant))

    return (
      <theme.TenantSwitcher
        tenants={await tenancy.tenants()}
        current={context.tenant}
        label={tenancy.label ?? messages.tenants}
        choose={switchTenant.bind(null, base)}
        {...(register !== null
          ? { register: { href: register, label: tenancy.register!.title ?? messages.newTenant } }
          : {})}
        {...(profile
          ? { profile: { href: to(base, 'tenant'), label: tenancy.profile!.title ?? messages.tenantProfile } }
          : {})}
        messages={messages}
      />
    )
  }

  function brand(base: string, messages: Messages) {
    const Logo = definition.logo

    return <theme.Brand href={base} title={title} messages={messages} {...(Logo ? { logo: <Logo /> } : {})} />
  }

  async function Brand({ place }: Place) {
    const base = await baseOf(place)

    return brand(base, await words(base))
  }

  async function User({ place }: Place) {
    await connection()

    const base = await baseOf(place)
    const user = (await allowed(base)) ? await userOf?.() : null

    if (!user) return null

    const messages = await words(base)

    return (
      <theme.UserMenu
        user={user}
        messages={messages}
        {...(signOutOf ? { signOut: signOut.bind(null, base) } : {})}
        {...(auth?.profile ? { profile: { href: to(base, 'profile'), label: messages.profile } } : {})}
        {...(hasSecurity(auth) ? { security: { href: to(base, 'security'), label: messages.security } } : {})}
      />
    )
  }

  /** The app's own part of the header, for a visitor who may be here. */
  async function Header({ place }: Place) {
    await connection()

    const context = await visitor(await baseOf(place))
    const Own = definition.header

    return Own && context ? <Own tenant={context.tenant} /> : null
  }

  /** A resource's or an action's own icon, drawn; the theme draws a default for one without. */
  function iconOf({ icon: Icon }: { icon?: ComponentType<{ className?: string }> }) {
    return Icon ? { icon: <Icon /> } : {}
  }

  /** The sidebar's links: the panel's resources, then the tenant's installed ones, then Team and Plugins. */
  function navOf(listed: Resource[], shown: PanelLink[], base: string, messages: Messages, teamed: boolean): NavItem[] {
    return [
      { href: base, label: messages.dashboard, kind: 'dashboard', exact: true },
      ...listed
        .filter(({ nav }) => nav)
        .map((resource): NavItem => ({
          href: to(base, resource.name),
          label: resource.label,
          kind: own.has(resource.name) ? 'resource' : 'installed',
          ...iconOf(resource),
          ...(resource.group ? { group: resource.group } : {}),
        })),
      ...shown.map((link): NavItem => ({
        href: hrefOf(base, link),
        label: link.label,
        kind: 'link',
        ...(link.icon ? { icon: <link.icon /> } : {}),
        ...(link.group ? { group: link.group } : {}),
      })),
      ...(teamed ? [{ href: to(base, 'team'), label: messages.team, kind: 'team' } as const] : []),
      ...(installs ? [{ href: to(base, 'plugins'), label: messages.plugins, kind: 'plugins' } as const] : []),
    ]
  }

  /**
   * The sidebar's links, for a visitor the panel lets in. The middleware is
   * the door, but a layout is also drawn around a not-found.tsx the app put
   * beside it, and by an app that never mounted the middleware: a visitor
   * authorize refuses is then shown a sidebar with no links, not the name of
   * every resource. So the links wait for the answer, and nothing that names
   * a resource is in what shows meanwhile.
   */
  async function Nav({ place }: Place) {
    await connection()

    const base = await baseOf(place)
    const context = await visitor(base)
    const messages = await words(base)

    return (
      <theme.Nav
        items={
          context
            ? navOf(
                await available(base, context),
                await linksFor(context),
                base,
                messages,
                team !== null && (await team.organizationOf(context.tenant)) !== null,
              )
            : []
        }
        messages={messages}
      />
    )
  }

  function crumbsOf(listed: Resource[], shown: PanelLink[], base: string, messages: Messages) {
    return (
      <theme.Breadcrumbs
        root={base}
        title={title}
        labels={{
          ...(installs ? { plugins: messages.plugins } : {}),
          ...(tenancy?.profile ? { tenant: tenancy.profile.title ?? messages.tenantProfile } : {}),
          ...(team ? { team: messages.team } : {}),
          ...(hasSecurity(auth) ? { security: messages.security } : {}),
          ...(auth?.profile ? { profile: messages.profile } : {}),
          // A link under the panel names its page: Admin / Settings.
          ...Object.fromEntries(
            shown.filter((link) => !outside(link.href)).map((link) => [link.href.split('/')[0]!, link.label]),
          ),
          ...Object.fromEntries(listed.map((resource) => [resource.name, resource.label])),
        }}
        views={listed.filter((resource) => resource.view).map((resource) => resource.name)}
        messages={messages}
      />
    )
  }

  /** The breadcrumbs name resources too, so they wait as the links do. */
  async function Crumbs({ place }: Place) {
    await connection()

    const base = await baseOf(place)
    const context = await visitor(base)
    const messages = await words(base)

    return context ? (
      crumbsOf(await available(base, context), await linksFor(context), base, messages)
    ) : (
      <theme.Breadcrumbs root={base} title={title} labels={{}} messages={messages} />
    )
  }

  type Framed = { children: ReactNode; params?: Promise<Record<string, unknown>> }

  /**
   * The layout. With words the panel was given as they are, it draws at
   * once, as it always has; with a function of the params it waits for
   * them, since the Shell's own words - the sidebar's, the mode switch's -
   * are outside every boundary.
   */
  function Layout(props: Framed) {
    return fixed ? frame(props, fixed) : <Translated {...props} />
  }

  async function Translated(props: Framed) {
    return frame(props, await words(await baseOf(props.params)))
  }

  function frame({ children, params }: Framed, messages: Messages) {
    // The crumbs before they know the resources. A path with a segment has no
    // root to link until the params are read, so it shows none meanwhile.
    const crumbsMeanwhile =
      segments.length === 0 ? <theme.Breadcrumbs root={path} title={title} labels={{}} messages={messages} /> : null

    return (
      <theme.Shell
        title={title}
        modeToggle={definition.modeToggle !== false}
        messages={messages}
        brand={
          tenancy ? (
            <Suspense fallback={<theme.Loading kind="menu" />}>
              <Tenants place={params} />
            </Suspense>
          ) : segments.length === 0 ? (
            brand(path, messages)
          ) : (
            <Suspense fallback={<theme.Loading kind="menu" />}>
              <Brand place={params} />
            </Suspense>
          )
        }
        nav={
          <Suspense fallback={<theme.Loading kind="menu" />}>
            <Nav place={params} />
          </Suspense>
        }
        user={
          userOf ? (
            <Suspense fallback={<theme.Loading kind="menu" />}>
              <User place={params} />
            </Suspense>
          ) : null
        }
        header={
          definition.header ? (
            <Suspense fallback={null}>
              <Header place={params} />
            </Suspense>
          ) : null
        }
        crumbs={
          <Suspense fallback={crumbsMeanwhile}>
            <Crumbs place={params} />
          </Suspense>
        }
      >
        {children}
        {askers.length > 0 && theme.ConfirmIdentity && (
          <Suspense fallback={null}>
            <Identity place={params} />
          </Suspense>
        )}
      </theme.Shell>
    )
  }

  /** What asks who the visitor is, on every page an action could be refused on. */
  async function Identity({ place }: Place) {
    await connection()

    const base = await baseOf(place)
    const Asks = theme.ConfirmIdentity

    if (!auth || !Asks || !(await allowed(base))) return null

    return (
      <Asks
        action={confirmIdentity.bind(null, base)}
        {...(auth.passkeys
          ? {
              passkey: {
                options: identityPasskeyOptions.bind(null, base),
                verify: confirmIdentityWithPasskey.bind(null, base),
              },
            }
          : {})}
        {...(auth.pages.login ? { signIn: confirmBySigningIn.bind(null, base) } : {})}
      />
    )
  }

  async function DashboardBody({ params }: { params?: Promise<Record<string, unknown>> }) {
    const base = await baseOf(params)
    const context = await enter(base)
    const messages = await words(base)
    const counts = await Promise.all(
      (await available(base, context))
        .filter(({ nav, single }) => nav && !single)
        .map(async (resource) => {
          // An installed plugin is somebody else's server: one that is down
          // leaves its card blank, not the dashboard broken.
          const total = await countOf(resource.source, context).catch((error: unknown) => {
            console.error(`[press] counting ${resource.name} failed`, error)

            return null
          })

          return {
            name: resource.name,
            label: resource.label,
            href: to(base, resource.name),
            total,
            locale: resource.locale ?? messages.locale,
            ...iconOf(resource),
          }
        }),
    )

    return (
      <theme.Dashboard
        counts={counts}
        messages={messages}
        widgets={plugins.flatMap((plugin) =>
          (plugin.widgets ?? []).map(({ title: widgetTitle, description, component: Widget }, index) => ({
            key: `${plugin.name}:${index}`,
            title: widgetTitle,
            ...(description ? { description } : {}),
            content: <Widget tenant={context.tenant} />,
          })),
        )}
      />
    )
  }

  /**
   * The dashboard's heading, in the stored shell. Its description names the
   * tenant, which is the visitor's, so with tenancy it waits on its own.
   */
  async function DashboardPage({ params }: { params?: Promise<Record<string, unknown>> }) {
    const base = await baseOf(params)
    const messages = await words(base)

    return (
      <theme.Page
        title={messages.dashboard}
        description={
          tenancy ? (
            <Suspense fallback={null}>
              <DashboardDescription base={base} />
            </Suspense>
          ) : (
            messages.dashboardDescription
          )
        }
        messages={messages}
      >
        <Suspense fallback={<theme.Loading kind="cards" />}>
          <DashboardBody {...(params ? { params } : {})} />
        </Suspense>
      </theme.Page>
    )
  }

  async function DashboardDescription({ base }: { base: string }) {
    const context = await enter(base)
    const messages = await words(base)

    return context.tenant
      ? format(messages.dashboardTenantDescription, { tenant: context.tenant.name })
      : messages.dashboardDescription
  }

  /**
   * The table, as a section: a delete refreshes it and nothing else. A
   * refresh renders it with the page's params and searchParams, and nothing
   * else - which is why it is bound to the panel here rather than handed one
   * as a prop.
   */
  /**
   * What a row's cells show: a relation column the related row's title, so
   * what the visitor reads is what they search, sort and export. Only the
   * related rows these rows name are asked for, once per related resource
   * however many columns name it. A source that cannot find many is listed
   * whole, as it always was.
   */
  async function titlesFor(
    columns: Column[],
    rows: Record<string, unknown>[],
    context: SourceContext,
  ): Promise<(column: Column, value: unknown) => unknown> {
    const named = new Map<string, Set<string>>()

    for (const column of columns.filter((candidate) => candidate.relation !== undefined)) {
      const ids = named.get(column.relation!) ?? new Set<string>()

      for (const row of rows) {
        const value: unknown = row[column.key]

        // A select of several names a row per pick.
        for (const one of Array.isArray(value) ? value : [value])
          if (one !== null && one !== undefined) ids.add(String(one))
      }

      named.set(column.relation!, ids)
    }

    const resources = await related(context)
    const titles = new Map(
      await Promise.all(
        [...named].map(async ([name, ids]) => {
          const related = resources.find((candidate) => candidate.name === name)!
          // No row names one, so there is nothing to find - and a query for no ids is one most databases refuse.
          const found =
            related.source.findMany && ids.size === 0 ? [] : await relatedRows(related.source, [...ids], context)

          return [name, new Map(found.map((row) => [String(row[related.key]), String(row[related.title])]))] as const
        }),
      ),
    )

    const titleOf = (column: Column, value: unknown) =>
      (value === null || value === undefined || column.relation === undefined
        ? undefined
        : titles.get(column.relation)?.get(String(value))) ?? value

    return (column, value) =>
      Array.isArray(value) && column.relation !== undefined
        ? value.map((one) => titleOf(column, one)).join(', ')
        : titleOf(column, value)
  }

  /**
   * The resource's filters with a relation's choices filled in: the related
   * resource's rows, listed as the visitor, by title - the same rows its form's
   * select offers.
   */
  async function filtersFor(
    base: string,
    resource: Resource,
    context: SourceContext,
    chosen: Record<string, string>,
  ): Promise<Filter[]> {
    return Promise.all(
      resource.filters.map(async (filter) => {
        if (filter.type !== 'select' || !filter.relation) return filter

        const relation = (await related(context)).find((candidate) => candidate.name === filter.relation)

        if (!relation)
          throw new Error(
            `[press] ${resource.name}: the filter ${filter.key} names ${filter.relation}, which is not a resource of this panel`,
          )

        // A table in the browser matches the titles it holds, so it is given them all.
        if (resource.mode === 'client')
          return { ...filter, options: await choices(context, [relation])({ relation: relation.name }) }

        const picked = chosen[filter.key]
        const { options, more } = await choicesOf(relation, context, picked ? { picked: [picked] } : {})

        return more
          ? { ...filter, options, more, fetchChoices: filterChoices.bind(null, base, resource.name, filter.key) }
          : { ...filter, options }
      }),
    )
  }

  /**
   * A resource's list as CSV, mounted as src/app/admin/[resource]/export/route.ts:
   * export const GET = panel.export. Every row the list's search, filters
   * and sort match, not one page. It runs the panel's middleware as the
   * pages do, and asks again here: a refusal, or a resource with no export,
   * is a 404.
   */
  async function exportList(
    request: Request,
    { params }: { params: Promise<Record<string, unknown>> },
  ): Promise<Response> {
    const base = await baseOf(params)
    const { resource, context } = await enter(base, String((await params).resource))

    if (!resource.export || !(await granted(resource.export.can, context))) notFound()

    const asked = new URL(request.url).searchParams
    const q = asked.get('q') || undefined
    const sort = resource.columns.some((column) => column.sortable && column.key === asked.get('sort'))
      ? asked.get('sort')!
      : undefined
    const { rows } = await resource.source.list(
      {
        ...(q ? { q } : {}),
        ...(sort ? { sort } : {}),
        dir: asked.get('dir') === 'desc' ? 'desc' : 'asc',
        page: 1,
        perPage: null,
        ...filterQuery(resource.filters, Object.fromEntries(asked)),
        searchable: resource.columns.filter((column) => column.searchable).map((column) => column.key),
      },
      context,
    )
    const shown = await titlesFor(resource.columns, rows, context)
    const lines = [
      resource.columns.map((column) => csvCell(column.label)),
      ...rows.map((row) =>
        resource.columns.map((column) => csvCell(plain(amountOf(column, shown(column, row[column.key]), row)))),
      ),
    ]
    const filename = (resource.export.filename ?? resource.name).replace(/[^\w.-]+/g, '-')

    // A byte-order mark, so a spreadsheet reads it as UTF-8 rather than guessing.
    return new Response(`\uFEFF${lines.map((line) => line.join(',')).join('\r\n')}\r\n`, {
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="${filename}.csv"`,
        'cache-control': 'private, no-store',
      },
    })
  }

  async function TableBody({ params, searchParams }: Props<{ resource: string }, ListSearch>) {
    const base = await baseOf(params)
    const { resource, context } = await enter(base, (await params).resource)

    if (resource.single) notFound()

    const messages = await words(base)
    const search = await searchParams
    const { q, sort, dir, page, cursor, ...rest } = search
    // The url's values, as the table shows them; the source is told them by type.
    const filters: Record<string, string> = Object.fromEntries(
      Object.entries(rest).flatMap(([key, value]) =>
        typeof value === 'string' && value !== '' && resource.filters.some((filter) => filter.key === key)
          ? [[key, value]]
          : [],
      ),
    )
    const told = filterQuery(resource.filters, filters)
    const sortable = resource.columns.some((column) => column.sortable && column.key === sort) ? sort : undefined
    const server = resource.mode === 'server'
    const searchable = resource.columns.filter((column) => column.searchable).map((column) => column.key)
    const listed = await resource.source.list(
      server
        ? {
            ...(q ? { q } : {}),
            ...(sortable ? { sort: sortable } : {}),
            dir,
            page,
            ...(cursor ? { cursor } : {}),
            perPage: resource.perPage,
            ...told,
            searchable,
          }
        : { dir: 'asc', page: 1, perPage: null, filters: {}, searchable },
      context,
    )
    const { rows } = listed
    const total = typeof listed.total === 'number' ? listed.total : null
    // What this visitor may do here, asked once for the page: what they may
    // not is not drawn, and is refused if it is sent anyway.
    const [mayEdit, mayDelete, bulkOffered] = await Promise.all([
      Promise.all(rows.map((row) => allows(resource, 'update', context, row))),
      Promise.all(rows.map((row) => allows(resource, 'delete', context, row))),
      resource.readOnly
        ? []
        : Promise.all(
            resource.bulkActions.map(async (action) => ((await granted(action.can, context)) ? [action] : [])),
          ).then((each) => each.flat()),
    ])
    const deletes = mayDelete.includes(true)
    const bulkShown = [
      ...bulkOffered.map(({ name, label, icon, destructive, confirm }) => ({
        name,
        label,
        ...(icon ? iconOf({ icon }) : {}),
        destructive: destructive ?? false,
        ...(confirm ? { confirm } : {}),
      })),
      ...(deletes ? [{ name: 'delete', label: messages.delete, destructive: true }] : []),
    ]
    // A page of a list paged by cursor: the pager asks for the cursor it was
    // handed, with the search, filters and sort the visitor is on.
    const cursorUrl = (at: string | null | undefined) =>
      at
        ? cursorHref(
            to(base, resource.name),
            { ...(q ? { q } : {}), ...(sortable ? { sort: sortable } : {}), dir, filters },
            at,
          )
        : null
    const cursors =
      server && 'next' in listed ? { prev: cursorUrl(listed.prev), next: cursorUrl(listed.next) } : undefined

    const shown = await titlesFor(resource.columns, rows, context)
    // Each row's own actions: those this visitor may run, and whose when says
    // yes for the row. Asked again when one runs.
    const rowOffered = await rowActionsFor(resource, context)
    const mayExport = resource.export !== null && (await granted(resource.export.can, context))
    const mayDuplicate = resource.duplicate !== null && (await allows(resource, 'create', context))

    const drawn: TableRowData[] = await Promise.all(
      rows.map(async (row, index) => {
        const id = String(row[resource.key])
        const at = to(base, resource.name, encodeURIComponent(id))
        const { offered, inputs } = await offeredOn(rowOffered, row, context)

        return {
          id,
          cells: Object.fromEntries(
            await Promise.all(
              resource.columns.map(
                async (column) =>
                  [
                    column.key,
                    await draw(theme, column, shown(column, row[column.key]), row, messages, context.timeZone),
                  ] as const,
              ),
            ),
          ),
          values: Object.fromEntries(
            resource.columns.map((column) => [
              column.key,
              plain(amountOf(column, shown(column, row[column.key]), row)),
            ]),
          ),
          ...(mayEdit[index] ? { edit: at } : resource.view ? { view: at } : {}),
          ...(mayDelete[index] ? { remove: true } : {}),
          ...(mayDuplicate ? { duplicate: duplicateHref(base, resource, id) } : {}),
          ...(rowOffered.length > 0 ? { actions: offered.map((action) => action.name) } : {}),
          ...(Object.keys(inputs).length > 0 ? { inputs } : {}),
        }
      }),
    )
    const listQuery = new URLSearchParams({
      ...(q ? { q } : {}),
      ...(sortable ? { sort: sortable } : {}),
      dir,
      ...filters,
    }).toString()

    return (
      <theme.Table
        mode={resource.mode}
        href={to(base, resource.name)}
        columns={resource.columns.map(({ key, label, sortable: canSort, searchable: canSearch, visible }) => ({
          key,
          label,
          sortable: canSort,
          searchable: canSearch,
          visible,
        }))}
        rows={drawn}
        total={total}
        {...(cursors ? { cursors } : {})}
        perPage={resource.perPage}
        query={{ q: q ?? '', ...(sortable ? { sort: sortable } : {}), dir, page, filters }}
        filters={await filtersFor(base, resource, context, filters)}
        noun={{ one: resource.singular, many: resource.label }}
        messages={messages}
        {...(bulkShown.length > 0
          ? { bulk: { actions: bulkShown, run: bulkRecords.bind(null, base, resource.name) } }
          : {})}
        {...(deletes
          ? {
              remove: deleteRecord.bind(null, base, resource.name, 'list'),
              ...(resource.deleteConfirm ? { removeConfirm: resource.deleteConfirm } : {}),
            }
          : {})}
        {...(rowOffered.length > 0
          ? {
              rowActions: await actionsOf(base, resource, rowOffered, context, 'list'),
            }
          : {})}
        {...(mayExport ? { export: `${to(base, resource.name, 'export')}?${listQuery}` } : {})}
      />
    )
  }

  const Table = section('admin-table', TableBody)

  /** The row actions this visitor may run, on whichever row: each row's `when` is asked apart. */
  async function rowActionsFor(resource: Resource, context: SourceContext): Promise<RowAction[]> {
    return (
      await Promise.all(
        resource.rowActions.map(async (action) => ((await granted(action.can, context)) ? [action] : [])),
      )
    ).flat()
  }

  /** Those offered on this row, with a sheet's words and starting values for it from the actions that say them. */
  async function offeredOn(actions: RowAction[], row: Record<string, unknown>, context: SourceContext) {
    const offered = (
      await Promise.all(
        actions.map(async (action) => (!action.when || (await action.when(row, context)) ? [action] : [])),
      )
    ).flat()
    const inputs = Object.fromEntries(
      await Promise.all(
        offered
          .filter((action) => action.input && (action.describe || action.values))
          .map(
            async (action) =>
              [
                action.name,
                {
                  ...(action.describe ? { description: await action.describe(row, context) } : {}),
                  ...(action.values ? { values: (await action.values(row, context)) as Record<string, unknown> } : {}),
                },
              ] as const,
          ),
      ),
    )

    return { offered, inputs }
  }

  /** The form an action asks for its input with, and what it starts on. */
  async function asksFor(
    base: string,
    resource: Resource,
    kind: 'row' | 'resource',
    action: Pick<RowAction, 'name' | 'input' | 'fields'>,
    context: SourceContext,
  ) {
    if (!action.input) return {}

    const fields = await inputFor(base, resource, kind, action, context)

    return { fields, start: startsOf(action.input, fields) }
  }

  /** Row actions as the browser is given them, bound to the page they are run from. */
  async function actionsOf(
    base: string,
    resource: Resource,
    actions: RowAction[],
    context: SourceContext,
    from: 'list' | 'record',
  ): Promise<NonNullable<TableProps['rowActions']>> {
    return {
      actions: await Promise.all(
        actions.map(async (action) => ({
          name: action.name,
          label: action.label,
          ...iconOf(action),
          destructive: action.destructive ?? false,
          ...(action.confirm ? { confirm: action.confirm } : {}),
          ...(await asksFor(base, resource, 'row', action, context)),
        })),
      ),
      run: rowAction.bind(null, base, resource.name, from),
      ...(actions.some((action) => action.input)
        ? { submit: rowActionInput.bind(null, base, resource.name, from) }
        : {}),
    }
  }

  async function IndexBody({ params, searchParams }: Props<{ resource: string }, ListSearch>) {
    const base = await baseOf(params)
    const name = (await params).resource
    const resource = await named(base, name)

    if (resource.single) return <SettingsPage base={base} resource={resource} />

    return (
      <theme.Page
        title={resource.label}
        {...(resource.description ? { description: resource.description } : {})}
        buttons={
          <Suspense fallback={null}>
            <IndexButtons base={base} name={name} />
          </Suspense>
        }
        messages={await words(base)}
      >
        <Suspense fallback={<theme.Loading kind="rows" />}>
          <Table params={params} searchParams={searchParams} />
        </Suspense>
      </theme.Page>
    )
  }

  /** A resource of one record: its heading, and its form where a list would be. */
  async function SettingsPage({ base, resource }: { base: string; resource: Resource }) {
    const { name } = resource
    const params = Promise.resolve({ resource: name, id: SINGLE })

    return (
      <theme.Page
        title={resource.label}
        {...(resource.description ? { description: resource.description } : {})}
        buttons={
          resource.resourceActions.length > 0 ? (
            <Suspense fallback={null}>
              <IndexButtons base={base} name={name} />
            </Suspense>
          ) : null
        }
        messages={await words(base)}
      >
        <Suspense fallback={<theme.Loading kind="fields" />}>
          <EditBody params={params} at={base} />
        </Suspense>
        {resource.content && (
          <Suspense fallback={null}>
            <RecordExtra base={base} name={name} id={SINGLE} />
          </Suspense>
        )}
      </theme.Page>
    )
  }

  /** New and the resource's actions: what this visitor may do here. */
  async function IndexButtons({ base, name }: { base: string; name: string }) {
    const { resource, context } = await enter(base, name)
    const may = await mayCreate(resource, context)
    const messages = await words(base)
    const named = nouns(resource.singular, resource.label)
    const quick = may === true ? await quickOf(base, resource, context, 'list') : null
    const quickly = quick ? { quick } : {}
    const actionsOffered = (
      await Promise.all(
        resource.resourceActions.map(async (action) => ((await granted(action.can, context)) ? [action] : [])),
      )
    ).flat()

    return (
      <theme.IndexButtons
        {...(may
          ? {
              create: {
                href: to(base, resource.name, 'new'),
                label: format(messages.newRecord, named),
                ...(typeof may === 'string' ? { blocked: may } : {}),
                ...quickly,
              },
            }
          : {})}
        {...(actionsOffered.length > 0
          ? {
              actions: {
                actions: await Promise.all(
                  actionsOffered.map(async (action) => ({
                    name: action.name,
                    label: action.label,
                    ...iconOf(action),
                    destructive: action.destructive ?? false,
                    ...(action.confirm ? { confirm: action.confirm } : {}),
                    ...(await asksOnce(base, resource, action, context)),
                  })),
                ),
                run: resourceAction.bind(null, base, resource.name),
              },
            }
          : {})}
        messages={messages}
      />
    )
  }

  /** A resource action's sheet: its form, on what the schema and `values` start it with, posted to the action. */
  async function asksOnce(base: string, resource: Resource, action: ResourceAction, context: SourceContext) {
    const asks = await asksFor(base, resource, 'resource', action, context)

    if (!asks.fields) return {}

    return {
      input: {
        title: action.label,
        submit: action.label,
        fields: asks.fields,
        start: { ...asks.start, ...(await action.values?.(context)) },
        action: resourceActionInput.bind(null, base, resource.name, action.name),
        ...(action.description ? { description: action.description } : {}),
      } satisfies QuickCreate,
    }
  }

  /**
   * The list pages' urls, for `[resource]/page.tsx`'s generateStaticParams:
   * each of the panel's own resources, so its heading is stored at build. A
   * panel whose path has segments cannot list them, and stores one shell.
   */
  const staticParams = () => (segments.length === 0 ? resources.map((resource) => ({ resource: resource.name })) : [])

  /**
   * A resource by its name in the url. One of the panel's own needs nobody's
   * cookie, so with the url listed (panel.staticParams) a heading made from
   * it is drawn at build into the stored shell: the middleware has let the
   * visitor in before that shell is sent. One a tenant installed is found as
   * the visitor.
   */
  async function named(base: string, name: string): Promise<Resource> {
    return resources.find((candidate) => candidate.name === name) ?? (await enter(base, name)).resource
  }

  async function CreatePage({ params, searchParams }: CreateProps) {
    const base = await baseOf(params)
    const name = (await params).resource
    const resource = await named(base, name)
    const messages = await words(base)
    const created = format(messages.createDescription, nouns(resource.singular, resource.label))

    return (
      <theme.Page
        title={format(messages.newRecord, nouns(resource.singular, resource.label))}
        // A duplicate says which record it copies: that is in the query, so
        // it replaces the plain description once the request is read.
        description={
          resource.duplicate ? (
            <Suspense fallback={created}>
              <CreateDescription base={base} name={name} searchParams={searchParams} />
            </Suspense>
          ) : (
            created
          )
        }
        messages={messages}
      >
        <Suspense fallback={<theme.Loading kind="fields" />}>
          <CreateBody params={params} searchParams={searchParams} />
        </Suspense>
      </theme.Page>
    )
  }

  async function CreateDescription({
    base,
    name,
    searchParams,
  }: {
    base: string
    name: string
    searchParams: CreateProps['searchParams']
  }) {
    const original = await duplicatedOf(base, name, fromOf(await searchParams))
    const { resource } = await enter(base, name)
    const messages = await words(base)

    return original
      ? format(messages.duplicateDescription, { title: String(original[resource.title]) })
      : format(messages.createDescription, nouns(resource.singular, resource.label))
  }

  async function CreateBody({ params, searchParams }: CreateProps) {
    const base = await baseOf(params)
    const { resource, context } = await enter(base, (await params).resource)

    if (!(await allows(resource, 'create', context))) notFound()

    const messages = await words(base)
    const named = nouns(resource.singular, resource.label)
    const original = await duplicatedOf(base, resource.name, fromOf(await searchParams))
    const search = await searchParams
    const fields = await fieldsFor(base, resource, context, null, {
      starting: original ?? { ...startsOf(resource.schema, resource.fields), ...askedIn(resource.fields, search) },
    })
    const starts = startsOf(resource.schema, fields)
    // A copy starts where its original says nothing for it to: in what is not copied.
    const left = original ? namedBy(fields, resource.duplicate!.except ?? []) : []
    const values = original
      ? {
          ...Object.fromEntries(Object.entries(starts).filter(([name]) => left.includes(name))),
          ...copyOf(fields, original, resource.duplicate!.except),
        }
      : { ...starts, ...startingOf(fields, search) }

    return (
      <theme.Form
        action={saveRecord.bind(null, base, resource.name, null, null)}
        fields={fields}
        values={values}
        record={null}
        {...summaryOf(base, resource, context, fields, values, null, null)}
        {...uploadsOf(base, resource, null)}
        {...(resource.sections.length > 0 ? { sections: resource.sections } : {})}
        {...(resource.steps ? { steps: resource.steps } : {})}
        {...formChecks(resource, resource.schema, fields, false)}
        submit={format(messages.createSubmit, named)}
        cancel={to(base, resource.name)}
        unsavedChanges={definition.unsavedChanges !== false}
        messages={messages}
      />
    )
  }

  /**
   * The record a page is of, found once by its title, its buttons, its form
   * and what is listed under it - and whether this visitor edits it there or
   * is shown it. Null where they may do neither.
   */
  const opened = cache(async (base: string, name: string, id: string) => {
    const { resource, context } = await enter(base, name)
    const record = (await resource.source.find(id, context)) as Record<string, unknown> | null

    if (!record) return null

    const editing = await allows(resource, 'update', context, record)

    return editing || resource.view ? { resource, context, record, editing } : null
  })

  async function EditPage(props: Props<{ resource: string; id: string }>) {
    const { params } = props
    const { resource: name, id } = await params
    const base = await baseOf(params)
    const resource = await named(base, name)
    const messages = await words(base)

    return (
      <theme.Page
        title={
          <Suspense fallback={null}>
            <RecordTitle base={base} name={name} id={id} />
          </Suspense>
        }
        // Edit this product - which only a record that may be shown instead has to be read to say.
        description={
          resource.view ? (
            <Suspense fallback={null}>
              <RecordDescription base={base} name={name} id={id} />
            </Suspense>
          ) : (
            format(messages.editDescription, nouns(resource.singular, resource.label))
          )
        }
        buttons={
          <Suspense fallback={null}>
            <RecordButtons base={base} name={name} id={id} />
          </Suspense>
        }
        messages={messages}
      >
        <Suspense fallback={<theme.Loading kind="fields" />}>
          <EditBody params={params} />
        </Suspense>
        {resource.content && (
          <Suspense fallback={null}>
            <RecordExtra base={base} name={name} id={id} />
          </Suspense>
        )}
        {resource.related.map((related) => (
          <Suspense key={`${related.resource}.${related.by}`} fallback={null}>
            <RelatedBody base={base} name={name} id={id} related={related} />
          </Suspense>
        ))}
      </theme.Page>
    )
  }

  /** The resource's own content under the form or the values: what a visitor who opened the record may see. */
  async function RecordExtra({ base, name, id }: { base: string; name: string; id: string }) {
    const found = await opened(base, name, id)

    if (!found) return null

    const { resource, record, context, editing } = found

    return (await resource.content?.({ record, tenant: context.tenant, editing })) ?? null
  }

  async function RecordTitle({ base, name, id }: { base: string; name: string; id: string }) {
    const found = await opened(base, name, id)

    return found ? String(found.record[found.resource.title]) : null
  }

  async function RecordDescription({ base, name, id }: { base: string; name: string; id: string }) {
    const found = await opened(base, name, id)

    if (!found?.editing) return null

    return format((await words(base)).editDescription, nouns(found.resource.singular, found.resource.label))
  }

  /** What may be done with the record: its row actions and Delete, as its row's menu offers them, Duplicate and Preview. */
  async function RecordButtons({ base, name, id }: { base: string; name: string; id: string }) {
    const found = await opened(base, name, id)

    if (!found) return null

    const { resource, context, record, editing } = found
    const { offered, inputs } = await offeredOn(await rowActionsFor(resource, context), record, context)

    return (
      <theme.RecordButtons
        id={id}
        noun={{ one: resource.singular, many: resource.label }}
        {...(editing && resource.preview?.(record)
          ? { preview: previewRecord.bind(null, base, resource.name, id) }
          : {})}
        {...(resource.duplicate && (await allows(resource, 'create', context))
          ? { duplicate: duplicateHref(base, resource, id) }
          : {})}
        {...(offered.length > 0
          ? { actions: await actionsOf(base, resource, offered, context, 'record'), inputs }
          : {})}
        {...((await allows(resource, 'delete', context, record))
          ? {
              remove: deleteRecord.bind(null, base, resource.name, 'record'),
              ...(resource.deleteConfirm ? { removeConfirm: resource.deleteConfirm } : {}),
            }
          : {})}
        messages={await words(base)}
      />
    )
  }

  /** The record's fields, read and not filled in, for a visitor who may not edit it. */
  async function ViewBody({ base, resource, context, record }: { base: string } & Shown) {
    const { columns } = resource.view!
    const messages = await words(base)
    const shown = await titlesFor(columns, [record], context)

    return (
      <theme.View
        entries={await Promise.all(
          columns.map(async (column) => ({
            key: column.key,
            label: column.label,
            value: await draw(theme, column, shown(column, record[column.key]), record, messages, context.timeZone),
          })),
        )}
        messages={messages}
      />
    )
  }

  /**
   * Another resource's records that name this one: the first few, each a
   * link to its own page, New with this one chosen, and all of them in that
   * resource's list, filtered. Nothing for a visitor who may not see that
   * resource, and the rows are the ones its own source gives them.
   */
  async function RelatedBody({
    base,
    name,
    id,
    related,
  }: {
    base: string
    name: string
    id: string
    related: RelatedRecords
  }) {
    const found = await opened(base, name, id)

    if (!found) return null

    const { context, record } = found
    const other = (await available(base, context)).find((candidate) => candidate.name === related.resource)

    if (!other) return null

    const limit = related.limit ?? 5
    const value = String(record[found.resource.key])
    const server = other.mode === 'server'

    // Without the filter the source would answer with everyone's.
    if (server && !other.filters.some((filter) => filter.key === related.by && filter.type === 'select'))
      throw new Error(
        `[press] ${name}'s related ${other.name} are those whose ${related.by} is it, so ${other.name} needs that filter: filters: [{ key: '${related.by}', type: 'relation' }]`,
      )

    const listed = await other.source.list(
      {
        dir: 'asc',
        page: 1,
        perPage: server ? limit : null,
        searchable: [],
        ...(server ? filterQuery(other.filters, { [related.by]: value }) : { filters: {} }),
      },
      context,
    )
    const all = server ? listed.rows : listed.rows.filter((row) => String(row[related.by] ?? '') === value)
    const rows = all.slice(0, limit)
    const messages = await words(base)
    // The column that says which record this is says the same on every row.
    const columns = other.columns.filter((column) => column.visible && column.key !== related.by)
    const shown = await titlesFor(columns, rows, context)
    const query = new URLSearchParams({ [related.by]: value }).toString()

    return (
      <theme.Related
        title={related.label ?? other.label}
        noun={{ one: other.singular, many: other.label }}
        columns={columns.map(({ key, label }) => ({ key, label }))}
        rows={await Promise.all(
          rows.map(async (row) => {
            const key = String(row[other.key])

            return {
              id: key,
              cells: Object.fromEntries(
                await Promise.all(
                  columns.map(
                    async (column) =>
                      [
                        column.key,
                        await draw(theme, column, shown(column, row[column.key]), row, messages, context.timeZone),
                      ] as const,
                  ),
                ),
              ),
              ...((await opens(other, context, row)) ? { href: to(base, other.name, encodeURIComponent(key)) } : {}),
            }
          }),
        )}
        total={server ? (typeof listed.total === 'number' ? listed.total : null) : all.length}
        {...(other.filters.some((filter) => filter.key === related.by)
          ? { all: `${to(base, other.name)}?${query}` }
          : {})}
        {...((await allows(other, 'create', context)) ? { create: `${to(base, other.name, 'new')}?${query}` } : {})}
        messages={messages}
      />
    )
  }

  /** The form, or the values. `at` is the panel's url where the params are not the page's own. */
  async function EditBody({ params, at }: { params: Promise<{ resource: string; id: string }>; at?: string }) {
    const { resource: name, id } = await params
    const base = at ?? (await baseOf(params))
    const found = (await opened(base, name, id)) ?? notFound()

    if (!found.editing) return <ViewBody base={base} {...found} />

    const { resource, context, record } = found

    // Only the form's fields reach the browser, not every column the record has.
    const editFields = await fieldsFor(base, resource, context, record)
    const values = valuesFor(editFields, record, true)
    const version = versionOf(resource, record)
    const messages = await words(base)

    return (
      <theme.Form
        action={saveRecord.bind(null, base, resource.name, id, version ?? null)}
        {...(version === undefined ? {} : { version })}
        fields={editable(editFields, record)}
        values={values}
        record={id}
        {...summaryOf(base, resource, context, editFields, values, record, id)}
        {...uploadsOf(base, resource, id)}
        {...(resource.sections.length > 0 ? { sections: resource.sections } : {})}
        {...(resource.single && resource.steps ? { steps: resource.steps } : {})}
        {...formChecks(resource, resource.schema, editable(editFields), true)}
        submit={resource.submit ?? messages.saveChanges}
        {...(resource.single ? {} : { cancel: to(base, resource.name) })}
        unsavedChanges={definition.unsavedChanges !== false}
        messages={messages}
      />
    )
  }

  /** duplicated(), once a render: the create page's description and its form both ask. */
  const duplicatedOf = cache(async (base: string, name: string, from: string | null) => {
    const { resource, context } = await enter(base, name)

    return duplicated(resource, from, context)
  })

  /**
   * The record a Duplicate starts from: one the visitor may see, of a
   * resource that offers Duplicate. Anything else - another tenant's, one
   * gone since, an id typed by hand - starts an empty form, so ?from= reads
   * nothing the visitor could not open.
   */
  async function duplicated(
    resource: Resource,
    from: string | null,
    context: SourceContext,
  ): Promise<Record<string, unknown> | null> {
    // Entering the resource was the visitor's view of it, and find is theirs: scoped to their tenant.
    if (!from || !resource.duplicate) return null

    return ((await resource.source.find(from, context)) as Record<string, unknown> | null) ?? null
  }

  /** The installed plugins, a manifest under review, and the form to start one. */
  async function PluginsBody({
    params,
    searchParams,
  }: {
    params?: Promise<Record<string, unknown>>
    searchParams: Promise<PluginsSearch>
  }) {
    const base = await baseOf(params)
    const context = await enter(base)

    if (!installs) notFound()

    const allowed = !installs.manage || (await installs.manage())
    const messages = await words(base)
    const { review } = await searchParams
    const installed = await installs.store.list(context.tenant)
    const labelOf = (name: string) => resources.find((resource) => resource.name === name)?.label ?? name
    let reviewing: PluginsProps['reviewing'] = null

    // Once installed, the review is over: the install re-renders this url in place, ?review= and all.
    if (review && allowed && !installed.some((installation) => installation.manifestUrl === review)) {
      try {
        const manifest = await fetchManifest(
          review,
          handle.installs?.allow,
          resources.map((resource) => resource.name),
        )

        reviewing = {
          label: manifest.label,
          ...(manifest.version ? { version: manifest.version } : {}),
          description: manifest.description ?? new URL(manifest.endpoint).host,
          adds: manifest.resources.map((resource) => resource.label ?? humanize(resource.name)),
          can: manifest.scopes.length === 0 ? [] : scopeWords(manifest, labelOf, messages.pluginScopeRead),
          endpoint: manifest.endpoint,
          install: installPlugin.bind(null, base, review, await digestOf(manifest)),
          cancel: to(base, 'plugins'),
        }
      } catch (error) {
        reviewing = { problem: error instanceof Error ? error.message : messages.manifestUnreadable }
      }
    }

    return (
      <theme.Plugins
        description={
          context.tenant
            ? format(messages.pluginsTenantDescription, { tenant: context.tenant.name })
            : messages.pluginsDescription
        }
        allowed={allowed}
        messages={messages}
        review={reviewPlugin.bind(null, base)}
        reviewing={reviewing}
        installed={installed.map((installation) => ({
          id: installation.id,
          label: installation.manifest.label,
          description: installation.manifest.description ?? new URL(installation.manifest.endpoint).host,
          resources: installation.manifest.resources.map((resource) => resource.label ?? humanize(resource.name)),
          scopes: installation.manifest.scopes,
          ...(allowed ? { uninstall: uninstallPlugin.bind(null, base, installation.id) } : {}),
          ...(allowed && !installation.secretSeen
            ? {
                secret: {
                  installation: installation.id,
                  secret: installation.secret,
                  copied: secretCopied.bind(null, base, installation.id),
                },
              }
            : {}),
        }))}
      />
    )
  }

  // The pages read their url above everything they show, so each waits inside
  // a boundary of its own: the build stores the theme's Loading as the page's
  // shell, and a page that awaited params above every boundary would fail it.
  // A panel cannot put a loading.tsx beside the app's route files; this is that.
  function Dashboard(props: { params?: Promise<Record<string, unknown>> } = {}) {
    return (
      <Suspense fallback={<theme.Loading kind="dashboard" />}>
        <DashboardPage {...props} />
      </Suspense>
    )
  }

  function Index(props: Props<{ resource: string }, ListSearch>) {
    return (
      <Suspense fallback={<theme.Loading kind="table" />}>
        <IndexBody {...props} />
      </Suspense>
    )
  }

  function Create(props: CreateProps) {
    return (
      <Suspense fallback={<theme.Loading kind="form" />}>
        <CreatePage {...props} />
      </Suspense>
    )
  }

  function Edit(props: Props<{ resource: string; id: string }>) {
    return (
      <Suspense fallback={<theme.Loading kind="form" />}>
        <EditPage {...props} />
      </Suspense>
    )
  }

  function Plugins(props: { params?: Promise<Record<string, unknown>>; searchParams: Promise<PluginsSearch> }) {
    return (
      <Suspense fallback={<theme.Loading kind="form" />}>
        <PluginsBody {...props} />
      </Suspense>
    )
  }

  /**
   * The page where a visitor creates a tenant, mounted at tenancy.register.path
   * - outside the panel, which a visitor with no tenant cannot enter, so it
   * draws no sidebar: put it in a layout of the app's own. A visitor the
   * registration does not allow is a 404, like the panel.
   */
  function RegisterTenant(props: { params?: Promise<Record<string, unknown>> } = {}) {
    const register = tenancy?.register

    // The frame, the heading and the form are every visitor's: only whether
    // this one may use it, and where Cancel goes, wait for the request.
    if (register && fixed)
      return tenantFrame(
        fixed,
        <Suspense fallback={<Meanwhile>{tenantForm(register, fixed)}</Meanwhile>}>
          <RegisterTenantBody {...props} />
        </Suspense>,
      )

    return (
      <Suspense fallback={<theme.Loading kind="form" />}>
        <RegisterTenantBody {...props} framed />
      </Suspense>
    )
  }

  function tenantFrame(messages: Messages, children: ReactNode) {
    const Bare = theme.Bare ?? (({ children }: { children: ReactNode }) => children)

    return (
      <Bare modeToggle={definition.modeToggle !== false} messages={messages}>
        <theme.Page
          title={tenancy?.register?.title ?? messages.newTenant}
          description={messages.newTenantDescription}
          messages={messages}
        >
          {children}
        </theme.Page>
      </Bare>
    )
  }

  /** The form a tenant is made with; with no visit, as it is before the request is read. */
  function tenantForm(
    register: NonNullable<Tenancy['register']>,
    messages: Messages,
    visit?: { href: string; cancel: string },
  ) {
    const fields = rowsStarted(register.form, settled(fieldsOfTenant(register), { editing: false, facts: {} }))
    const checks = browserChecks(register.form, fields, false)

    return (
      <theme.Form
        action={registerTenant.bind(null, visit?.href ?? register.path)}
        fields={fields}
        values={startsOf(register.form, fields)}
        record={null}
        {...(checks ? { checks } : {})}
        submit={messages.newTenantSubmit}
        cancel={visit?.cancel ?? '/'}
        unsavedChanges={visit !== undefined && definition.unsavedChanges !== false}
        messages={messages}
      />
    )
  }

  async function RegisterTenantBody({
    params,
    framed = false,
  }: {
    params?: Promise<Record<string, unknown>>
    framed?: boolean
  }) {
    await connection()

    const register = tenancy?.register ?? notFound()
    const href = pathAt(register.path, (await params) ?? {}) ?? notFound()
    const visit = registrationAt(href)

    if (auth?.pages.login && (await signedIn(auth)) === null) await toLogin(auth, auth.pages.login)
    if (!visit || visit.path !== path || !(await mayRegister(visit))) notFound()

    const messages = await wordsAt(visit.params)
    const form = tenantForm(register, messages, { href, cancel: await leaving(visit.params) })

    return framed ? tenantFrame(messages, form) : form
  }

  /** Where cancelling a registration goes: back into the panel, for a visitor with a tenant to be in; else home. */
  async function leaving(params: PanelParams): Promise<string> {
    if (!tenancy) return '/'
    if (tenancy.param === undefined) {
      const base = pathAt(path, params)

      return base !== null && (await visitor(base)) ? base : '/'
    }

    const first = (await tenancy.tenants())[0]

    return (first && pathAt(path, { ...params, [tenancy.param]: first.id })) || '/'
  }

  /**
   * The current tenant's settings, mounted as src/app/admin/tenant/page.tsx:
   * inside the panel, behind its guard. A visitor the profile does not allow
   * is a 404.
   */
  function TenantProfile(props: { params?: Promise<Record<string, unknown>> } = {}) {
    return (
      <Suspense fallback={<theme.Loading kind="form" />}>
        <TenantProfileBody {...props} />
      </Suspense>
    )
  }

  async function TenantProfileBody({ params }: { params?: Promise<Record<string, unknown>> }) {
    const base = await baseOf(params)
    const context = await enter(base)
    const profile = tenancy?.profile ?? notFound()
    const tenant = context.tenant ?? notFound()

    if (!(await mayEditTenant(visitAt(base), tenant))) notFound()

    const messages = await words(base)
    const values = await profile.values(tenant)
    const asked = await withData(fieldsOfTenant(profile), { record: values, tenant })
    const fields = editable(
      rowsStarted(profile.form, settled(asked, { editing: true, facts: await facts(context), zone: context.timeZone })),
      values,
    )
    const checks = browserChecks(profile.form, fields, true)

    return (
      <theme.Page
        title={profile.title ?? messages.tenantProfile}
        description={format(messages.tenantProfileDescription, { tenant: tenant.name })}
        messages={messages}
      >
        <theme.Form
          action={updateTenant.bind(null, base)}
          fields={fields}
          values={valuesFor(fields, values)}
          record={tenant.id}
          {...(checks ? { checks } : {})}
          submit={messages.saveChanges}
          cancel={base}
          unsavedChanges={definition.unsavedChanges !== false}
          messages={messages}
        />
      </theme.Page>
    )
  }

  /**
   * The panel's actions, called as its pages call them: the panel's authorize,
   * the action's can and when, its input's schema, then run. For an app's own
   * tests, inside a request for the visitor acting. Each answers as an action
   * does - data, validationErrors or serverError - and a panel whose path has
   * segments is told which one: `{ at: '/teams/acme/admin' }`. act.signIn
   * is the sign-in pages' actions, the same way.
   *
   * create and update post a form's fields as the page does: a value left out
   * is a field left empty - an update sends the whole form, not a patch - and
   * a list's rows are given as an array of values. A save or a delete that
   * worked answers { redirected }, where the page would go.
   */
  const formOf = (input: FormData | Record<string, unknown>, resource?: string) =>
    input instanceof FormData ? input : posted(input, resources.find(({ name }) => name === resource)?.fields)
  const act = {
    create: (resource: string, input: FormData | Record<string, unknown>, at = path) =>
      answered(() => saveRecord(at, resource, null, null, formOf(input, resource))),
    update: (resource: string, id: string, input: FormData | Record<string, unknown>, at = path) =>
      answered(async () => saveRecord(at, resource, id, await versionAt(at, resource, id), formOf(input, resource))),
    delete: (resource: string, id: string, at = path) => answered(() => deleteRecord(at, resource, 'record', id)),
    row: (resource: string, action: string, id: string, input?: FormData | Record<string, unknown>, at = path) =>
      input === undefined
        ? rowAction(at, resource, 'list', action, id)
        : rowActionInput(at, resource, 'list', action, id, formOf(input)),
    resource: (resource: string, action: string, input?: FormData | Record<string, unknown>, at = path) =>
      input === undefined
        ? resourceAction(at, resource, action)
        : resourceActionInput(at, resource, action, formOf(input)),
    bulk: (resource: string, action: string, ids: string[], at = path) => bulkRecords(at, resource, action, ids),
  }

  /**
   * The version the edit page's form would carry, so a test's update is of the
   * record as it is now. No tenant, or no record, is the save's to refuse.
   */
  async function versionAt(at: string, name: string, id: string): Promise<string | null> {
    const resource = resources.find((candidate) => candidate.name === name)

    if (!resource?.version) return null

    const context = await contextOf(visitAt(at))
    const row = context && (await resource.source.find(id, context))

    return (row && versionOf(resource, row as Record<string, unknown>)) ?? null
  }

  const { signIn, ...signInPages } = authPages({
    handle,
    theme,
    modeToggle: definition.modeToggle !== false,
    baseOf,
    enter: (base) => enter(base),
    words,
    fixed,
  })

  const { Team, Invitation } = teamPages({
    handle,
    theme,
    modeToggle: definition.modeToggle !== false,
    baseOf,
    enter: (base) => enter(base),
    words,
    toLogin,
  })

  return {
    path,
    resources,
    middleware,
    auth: authGuard,
    guest: guestGuard,
    export: exportList,
    act: { ...act, signIn },
    staticParams,
    Layout,
    Dashboard,
    Index,
    Table,
    Create,
    Edit,
    Plugins,
    RegisterTenant,
    TenantProfile,
    Team,
    Invitation,
    ...signInPages,
  }
}

/**
 * A sign-in page as the definition gave it: a path, kept; `true`, under the
 * panel; `false`, none. A panel whose path names a tenant has no single url
 * under it, so its pages are given as paths.
 */
function pageAt(path: string, which: keyof SignInPages, given: string | boolean | undefined): SignInPages {
  if (given === undefined || given === false) return {}
  if (given !== true) return { [which]: given }

  if (segmentsOf(path).length > 0)
    throw new Error(
      `[press] definePanel's ${which}: true ${which === 'login' ? '- what auth gives a panel unless you say - ' : ''}would put it under ${path}, which names a segment of the url; give it a path of its own - '/${which === 'resetPassword' ? 'reset-password' : which}', say`,
    )

  return { [which]: `${path === '/' ? '' : path}/${which === 'resetPassword' ? 'reset-password' : which}` }
}

/**
 * Whether a url pattern is also one of the panel's urls - its path, or a page
 * under it - with each of the panel's segments taking whatever the url has
 * there: how a team could be named so its url is that page. Null when not;
 * else the segments it would fill, said for the error: ' with [team] = new'.
 */
function shadows(panelPath: string, at: string): string | null {
  const panel = panelPath.split('/')
  const given = at.split('/')

  if (given.length < panel.length) return null

  const filled: string[] = []

  for (const [index, part] of panel.entries()) {
    const there = given[index]!

    if (part.startsWith('[')) {
      if (there !== part) filled.push(`${part} = ${there}`)
      continue
    }
    if (part !== there) return null
  }

  return filled.length > 0 ? ` with ${filled.join(', ')}` : ''
}

export type Panel = ReturnType<typeof definePanel>

/** A cell: the column's own cell(), the theme's drawing of its format, or the value as text. */
async function draw(
  theme: AdminTheme,
  column: Column,
  value: unknown,
  row: unknown,
  messages: Messages,
  timeZone?: string,
): Promise<ReactNode> {
  if (column.cell) return column.cell(value, row)
  if (column.format === 'text' || column.format === 'relation')
    return Array.isArray(value) ? value.join(', ') : String(value ?? '')

  // Nothing to format is left to the theme, which says so in its own way. No is an answer.
  const empty = value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)

  if (column.format !== 'boolean' && empty) return null

  const currency = currencyOf(column, row)

  return (
    <theme.Cell
      format={column.format}
      value={amountOf(column, value, row)}
      locale={column.locale ?? messages.locale}
      messages={messages}
      {...(currency ? { currency } : {})}
      {...(timeZone ? { timeZone } : {})}
    />
  )
}

/** A value the browser can sort and search by. */
/**
 * One CSV cell. Quoted where it has to be; and a cell a spreadsheet would run
 * as a formula - starting =, +, -, @ - is written as text, since a record's
 * values are whatever someone typed.
 */
function csvCell(value: string | number | boolean | null): string {
  if (value === null) return ''
  if (typeof value !== 'string') return String(value)

  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value

  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

function plain(value: unknown): string | number | boolean | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') return value
  if (Array.isArray(value)) return value.map((one) => String(plain(one) ?? '')).join(', ')

  return String(value)
}

/** The record a create page is told to start from: ?from=. */
const fromOf = (search: unknown): string | null => asked(search, 'from')

/** One value of a create page's url, as URLSearchParams or as an app's own schema read it. */
function asked(search: unknown, name: string): string | null {
  const value =
    search instanceof URLSearchParams
      ? search.get(name)
      : typeof search === 'object' && search !== null
        ? (search as Record<string, unknown>)[name]
        : null

  return typeof value === 'string' && value !== '' ? value : null
}

/**
 * What a create form starts with, from its url: a relation already chosen -
 * ?customerId=3, as New under a customer says it. Relations alone, and only a
 * choice the visitor is offered: a link cannot fill in the rest of a form.
 */
function startingOf(fields: Field[], search: unknown): Record<string, unknown> {
  const values = askedIn(fields, search)

  return Object.fromEntries(
    fields.flatMap((field) =>
      field.options?.some((option) => option.value === values[field.name]) ? [[field.name, values[field.name]]] : [],
    ),
  )
}

/** The relations a create page's url names: ?customerId=3. What the visitor wrote, and not yet known to be offered. */
function askedIn(fields: Field[], search: unknown): Record<string, string> {
  return Object.fromEntries(
    fields.flatMap((field) => {
      const value = field.relation && !field.multiple ? asked(search, field.name) : null

      return value === null ? [] : [[field.name, value]]
    }),
  )
}

/**
 * A relation to a resource with more rows than a select should hold: its first
 * ones, the ones the form holds, and the way to search the rest. Null for one
 * whose rows are all sent, and for one narrowed in the browser, which needs
 * them. Listed once however many fields name the resource.
 */
function searchedIn(
  resources: Resource[],
  context: SourceContext,
  { held, kept }: Record<'held' | 'kept', Map<string, string[]>>,
  search: (at: string) => FetchChoices,
) {
  const asked = new Map<string, Promise<OfferedChoices>>()

  return async (field: Field, at: string): Promise<Partial<Field> | null> => {
    const related = resources.find((resource) => resource.name === field.relation)

    if (!related || field.where || !searchedBy(related)) return null

    const same = JSON.stringify([related.name, field.only])
    const found =
      asked.get(same) ??
      choicesOf(related, context, {
        picked: held.get(related.name) ?? [],
        kept: kept.get(related.name) ?? [],
        only: field.only,
      })

    asked.set(same, found)

    const { options, more } = await found

    return more ? { options, more, fetchChoices: search(at) } : { options }
  }
}

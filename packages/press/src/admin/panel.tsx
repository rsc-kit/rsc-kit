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
  keepRecordUpload,
  previewRecord,
  quickCreateRecord,
  resourceAction,
  reviewPlugin,
  rowAction,
  rowActionInput,
  registerTenant,
  relationChoices,
  saveRecord,
  secretCopied,
  signOut,
  signRecordUpload,
  switchTenant,
  uninstallPlugin,
  updateTenant,
} from './actions.js'
import { digestOf, fetchManifest, RESERVED, scopeWords } from '../installable.js'
import type { Installs } from '../installable.js'
import { supported } from '../plugin.js'
import type { PanelPlugin } from '../plugin.js'
import {
  allowOf,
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
  countOf,
  currencyOf,
  filterQuery,
  granted,
  humanize,
  narrowedBy,
  narrowedChoices,
  quickable,
  relatedRows,
  rowActionFields,
  settled,
  asksForData,
  withData,
  uploadsItself,
} from '../resource.js'
import type { Facts } from '../conditions.js'
import type {
  BrowserChecks,
  Column,
  Field,
  Filter,
  FormSchema,
  Option,
  Permission,
  QuickCreate,
  Resource,
  RowAction,
  SourceContext,
} from '../resource.js'
import type { UploadActions } from '../uploads.js'
import type { AdminTheme, NavItem, PanelUser, PluginsProps, TableRowData } from './theme.js'
import { format, merged, nouns } from './messages.js'
import type { Messages } from './messages.js'
import type { ListSearch, PluginsSearch } from './url.js'

import { cursorHref } from './url.js'
import { authPages, Meanwhile } from './auth-pages.js'
import { checkPages, hasSecurity } from '../auth/contract.js'
import type { SignInLimit, SignInPages, SignInSetup, WaysIn } from '../auth/contract.js'
import { fromBetterAuth, isBetterAuth } from '../auth/better-auth.js'
import type { BetterAuthInstance, SignInMethod } from '../auth/better-auth.js'
import { builtInLimit } from '../auth/limit.js'
import type { LimitStore } from '@rsc-kit/core/rate-limit'
import { tenancyOf } from '../auth/organizations.js'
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
   * { resource, operation: 'action', action } - before that resource's own
   * can. One policy for every resource:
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
   * A rate limit on the sign-in actions; Better Auth's does not count calls
   * from the server. `true` is press's own limits, counted in this process's
   * memory; `{ store }` counts them where several servers can; an object with
   * attempt() is the app's own.
   */
  signInLimit?: true | { store: LimitStore } | SignInLimit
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
function limitOf(given: true | { store: LimitStore } | SignInLimit): SignInLimit {
  if (given === true) return builtInLimit()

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

  const { profile: account, ...ways } = handed
    ? fromBetterAuth(handed, pages, definition.signInExcept, definition.signInLimit !== undefined)
    : ({} as WaysIn)
  const auth: SignInSetup | null = handed && {
    ...ways,
    // Off, its actions are refused too: nothing the app did not mount is reachable.
    ...(definition.profile && account ? { profile: account } : {}),
    pages,
    ...(definition.signInLimit ? { limit: limitOf(definition.signInLimit) } : {}),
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
            : ['security', 'profile', 'tenant', 'plugins'].includes(first)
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
  for (const resource of resources) {
    const named = [...resource.relations, ...resource.columns.map((column) => column.relation)]

    for (const relation of named) {
      if (relation !== undefined && !names.includes(relation)) {
        throw new Error(`[press] ${resource.name} relates to ${relation}, which is not a resource of this panel`)
      }
    }
  }

  // The words: fixed when the panel was given an object or nothing, so the
  // layout draws at once; asked per visit when it was given a function.
  const given = definition.messages
  const fixed = typeof given === 'function' ? null : merged(given)
  const wordsAt = async (params: PanelParams): Promise<Messages> =>
    fixed ?? merged(await (given as Exclude<typeof given, Partial<Messages> | undefined>)(params))

  const facts = async (context: SourceContext): Promise<Facts> => (await definition.facts?.(context)) ?? {}
  const handle: PanelHandle = {
    path,
    resources,
    authorize,
    plugins,
    tenancy,
    signOut: signOutOf ?? null,
    auth,
    installs,
    messages: wordsAt,
    facts,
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
  function choices(context: SourceContext, resources: Resource[]) {
    const listed = new Map<string, Promise<Record<string, unknown>[]>>()

    // A relation narrowed by `where` carries, on each option, the condition
    // its row meets: { country_id: 'country' } makes a Lyon row's option
    // { when: 'country', is: 'fr' }. The browser offers it only then.
    return async (name: string, where?: Record<string, string>): Promise<Option[]> => {
      const related = resources.find((resource) => resource.name === name)!
      let found = listed.get(name)

      if (!found) {
        found = related.source
          .list({ dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] }, context)
          .then(({ rows }) => rows)
        listed.set(name, found)
      }

      const narrowing = Object.entries(where ?? {})

      return (await found).map((row) => ({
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
    inSheet = false,
  ): Promise<Field[]> {
    const editing = record !== null
    const others = await related(context)
    const of = choices(context, others)
    const filled = (fields: Field[], top = false): Promise<Field[]> =>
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
            const values = Object.values(field.where!).map((name) =>
              record?.[name] === undefined || record[name] === null ? '' : String(record[name]),
            )

            return {
              ...field,
              options: await narrowedChoices(field, fetched, values, context),
              fetchChoices: relationChoices.bind(null, base, resource.name, field.name, editing ? 'edit' : 'create'),
              ...plus,
            }
          }

          if (field.relation) return { ...field, options: await of(field.relation, field.where), ...plus }
          if (field.blocks)
            return {
              ...field,
              blocks: await Promise.all(
                field.blocks.map(async (block) => ({ ...block, fields: await filled(block.fields) })),
              ),
            }

          return field
        }),
      )

    // Facts and editing settled here, as the save settles them.
    const asked = await withData(resource.fields, { record, tenant: context.tenant })

    return settled(await filled(asked, true), {
      editing,
      facts: await facts(context),
    })
  }

  /** A row action's input, as its sheet draws it: a relation's rows to choose from, and the panel's facts settled. */
  async function inputFor(action: RowAction, context: SourceContext): Promise<Field[]> {
    const of = choices(context, await related(context))
    const fields = await Promise.all(
      (await withData(rowActionFields(action), { record: null, tenant: context.tenant })).map(async (field) =>
        field.relation ? { ...field, options: await of(field.relation, field.where) } : field,
      ),
    )

    return settled(fields, { editing: false, facts: await facts(context) })
  }

  /** A resource's create form for a sheet, where it offers one and the visitor may create there. */
  async function quickOf(
    base: string,
    resource: Resource | undefined,
    context: SourceContext,
    from: 'list' | 'pick',
  ): Promise<QuickCreate | null> {
    if (!resource?.quickCreate || !(await allows(resource, 'create', context))) return null

    const fields = await fieldsFor(base, resource, context, null, true)
    const messages = await words(base)
    const named = nouns(resource.singular, resource.label)

    // A blueprint's fields are checked when the panel first draws.
    quickable(resource.name, fields)

    const checks = browserChecks(resource.schema, fields, false)

    return {
      title: format(messages.newRecord, named),
      submit: format(messages.createSubmit, named),
      fields,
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

    return { ...(resource.precognitive ? { precognitive: resource.precognitive } : {}), ...(checks ? { checks } : {}) }
  }

  /** The actions a form's controls upload with, for a form with a field that does. */
  function uploadsOf(base: string, resource: Resource, id: string | null): { uploads?: UploadActions } {
    if (!uploadsItself(resource.fields)) return {}

    return {
      uploads: {
        sign: signRecordUpload.bind(null, base, resource.name, id),
        keep: keepRecordUpload.bind(null, base, resource.name, id),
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
  const asker = cache((base: string): Asker => {
    const ask = askerOf(visitAt(base))
    const asked = new Map<string, Promise<boolean>>()

    return (question) => {
      const key = JSON.stringify(question)

      if (!asked.has(key)) asked.set(key, ask(question))

      return asked.get(key)!
    }
  })
  // The resources this visitor may see, each permission behind authorize.
  const available = cache(async (base: string, context: SourceContext) =>
    viewable(await resourcesFor(handle, context, asker(base)), asker(base)),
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

    if (params.resource === undefined && !hasSecurity(auth) && (await at(to(base, 'security')))) notFound()
    if (params.resource === undefined && auth && !auth.profile && (await at(to(base, 'profile')))) notFound()

    if (params.resource === undefined) return

    const resource =
      (await available(base, context)).find((candidate) => candidate.name === params.resource) ?? notFound()

    // A new page has the list's params, so it is told apart by its url. Its
    // heading is in the stored shell, sent before the form decides anything:
    // one this visitor may not create with is refused here, not halfway down.
    if (
      params.id === undefined &&
      (await creating(base, resource.name)) &&
      !(await allows(resource, 'create', context))
    )
      notFound()

    // An edit page changes a record: one this visitor may not edit is not
    // theirs to open.
    if (params.id !== undefined && !(await allows(resource, 'update', context))) notFound()

    if (params.id !== undefined && !(await resource.source.find(params.id, context))) notFound()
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

  /** A resource's own icon, drawn; the theme draws a default for one without. */
  function iconOf(resource: Resource) {
    const Icon = resource.icon

    return Icon ? { icon: <Icon /> } : {}
  }

  /** The sidebar's links: the panel's resources, then the tenant's installed ones, then Plugins. */
  function navOf(listed: Resource[], shown: PanelLink[], base: string, messages: Messages): NavItem[] {
    return [
      { href: base, label: messages.dashboard, kind: 'dashboard', exact: true },
      ...listed.map((resource): NavItem => ({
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
        items={context ? navOf(await available(base, context), await linksFor(context), base, messages) : []}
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
          ...(hasSecurity(auth) ? { security: messages.security } : {}),
          ...(auth?.profile ? { profile: messages.profile } : {}),
          // A link under the panel names its page: Admin / Settings.
          ...Object.fromEntries(
            shown.filter((link) => !outside(link.href)).map((link) => [link.href.split('/')[0]!, link.label]),
          ),
          ...Object.fromEntries(listed.map((resource) => [resource.name, resource.label])),
        }}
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
        crumbs={
          <Suspense fallback={crumbsMeanwhile}>
            <Crumbs place={params} />
          </Suspense>
        }
      >
        {children}
      </theme.Shell>
    )
  }

  async function DashboardBody({ params }: { params?: Promise<Record<string, unknown>> }) {
    const base = await baseOf(params)
    const context = await enter(base)
    const messages = await words(base)
    const counts = await Promise.all(
      (await available(base, context)).map(async (resource) => {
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
    resource: Resource,
    rows: Record<string, unknown>[],
    context: SourceContext,
  ): Promise<(column: Column, value: unknown) => unknown> {
    const named = new Map<string, Set<string>>()

    for (const column of resource.columns.filter((candidate) => candidate.relation !== undefined)) {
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
  async function filtersFor(resource: Resource, context: SourceContext): Promise<Filter[]> {
    return Promise.all(
      resource.filters.map(async (filter) => {
        if (filter.type !== 'select' || !filter.relation) return filter

        const relation = (await related(context)).find((candidate) => candidate.name === filter.relation)

        if (!relation)
          throw new Error(
            `[press] ${resource.name}: the filter ${filter.key} names ${filter.relation}, which is not a resource of this panel`,
          )

        const { rows } = await relation.source.list(
          { dir: 'asc', page: 1, perPage: null, filters: {}, searchable: [] },
          context,
        )

        return {
          ...filter,
          options: rows.map((row) => ({ value: String(row[relation.key]), label: String(row[relation.title]) })),
        }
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
    const shown = await titlesFor(resource, rows, context)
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
      allows(resource, 'update', context),
      allows(resource, 'delete', context),
      resource.readOnly
        ? []
        : Promise.all(
            resource.bulkActions.map(async (action) => ((await granted(action.can, context)) ? [action] : [])),
          ).then((each) => each.flat()),
    ])
    const bulkShown = [
      ...bulkOffered.map(({ name, label, destructive, confirm }) => ({
        name,
        label,
        destructive: destructive ?? false,
        ...(confirm ? { confirm } : {}),
      })),
      ...(mayDelete ? [{ name: 'delete', label: messages.delete, destructive: true }] : []),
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

    const shown = await titlesFor(resource, rows, context)
    // Each row's own actions: those this visitor may run, and whose when says
    // yes for the row. Asked again when one runs.
    const rowOffered = (
      await Promise.all(
        resource.rowActions.map(async (action) => ((await granted(action.can, context)) ? [action] : [])),
      )
    ).flat()
    const mayExport = resource.export !== null && (await granted(resource.export.can, context))
    const mayDuplicate = resource.duplicate !== null && (await allows(resource, 'create', context))

    const drawn: TableRowData[] = await Promise.all(
      rows.map(async (row) => {
        const id = String(row[resource.key])
        const offered = (
          await Promise.all(
            rowOffered.map(async (action) => (!action.when || (await action.when(row, context)) ? [action] : [])),
          )
        ).flat()
        // A sheet's words and starting values for this row, from the actions that say them.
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
                      ...(action.values
                        ? { values: (await action.values(row, context)) as Record<string, unknown> }
                        : {}),
                    },
                  ] as const,
              ),
          ),
        )

        return {
          id,
          cells: Object.fromEntries(
            await Promise.all(
              resource.columns.map(
                async (column) =>
                  [column.key, await draw(theme, column, shown(column, row[column.key]), row, messages)] as const,
              ),
            ),
          ),
          values: Object.fromEntries(
            resource.columns.map((column) => [
              column.key,
              plain(amountOf(column, shown(column, row[column.key]), row)),
            ]),
          ),
          ...(mayEdit ? { edit: to(base, resource.name, encodeURIComponent(id)) } : {}),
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
        filters={await filtersFor(resource, context)}
        noun={{ one: resource.singular, many: resource.label }}
        messages={messages}
        {...(bulkShown.length > 0
          ? { bulk: { actions: bulkShown, run: bulkRecords.bind(null, base, resource.name) } }
          : {})}
        {...(mayDelete
          ? {
              remove: deleteRecord.bind(null, base, resource.name),
              ...(resource.deleteConfirm ? { removeConfirm: resource.deleteConfirm } : {}),
            }
          : {})}
        {...(rowOffered.length > 0
          ? {
              rowActions: {
                actions: await Promise.all(
                  rowOffered.map(async (action) => ({
                    name: action.name,
                    label: action.label,
                    destructive: action.destructive ?? false,
                    ...(action.confirm ? { confirm: action.confirm } : {}),
                    ...(action.input ? { fields: await inputFor(action, context) } : {}),
                  })),
                ),
                run: rowAction.bind(null, base, resource.name),
                ...(rowOffered.some((action) => action.input)
                  ? { submit: rowActionInput.bind(null, base, resource.name) }
                  : {}),
              },
            }
          : {})}
        {...(mayExport ? { export: `${to(base, resource.name, 'export')}?${listQuery}` } : {})}
      />
    )
  }

  const Table = section('admin-table', TableBody)

  async function IndexBody({ params, searchParams }: Props<{ resource: string }, ListSearch>) {
    const base = await baseOf(params)
    const name = (await params).resource
    const resource = await named(base, name)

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

  /** New and the resource's actions: what this visitor may do here. */
  async function IndexButtons({ base, name }: { base: string; name: string }) {
    const { resource, context } = await enter(base, name)
    const mayCreate = await allows(resource, 'create', context)
    const messages = await words(base)
    const named = nouns(resource.singular, resource.label)
    const quick = mayCreate ? await quickOf(base, resource, context, 'list') : null
    const quickly = quick ? { quick } : {}
    const actionsOffered = (
      await Promise.all(
        resource.resourceActions.map(async (action) => ((await granted(action.can, context)) ? [action] : [])),
      )
    ).flat()

    return (
      <theme.IndexButtons
        {...(mayCreate
          ? { create: { href: to(base, resource.name, 'new'), label: format(messages.newRecord, named), ...quickly } }
          : {})}
        {...(actionsOffered.length > 0
          ? {
              actions: {
                actions: actionsOffered.map(({ name, label, destructive, confirm }) => ({
                  name,
                  label,
                  destructive: destructive ?? false,
                  ...(confirm ? { confirm } : {}),
                })),
                run: resourceAction.bind(null, base, resource.name),
              },
            }
          : {})}
        messages={messages}
      />
    )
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
    const fields = await fieldsFor(base, resource, context)
    const original = await duplicatedOf(base, resource.name, fromOf(await searchParams))

    return (
      <theme.Form
        action={saveRecord.bind(null, base, resource.name, null)}
        fields={fields}
        values={original ? copyOf(fields, original, resource.duplicate!.except) : {}}
        record={null}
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

  /** The record an edit page is of: found once, by its title, its buttons and its form. */
  const edited = cache(async (base: string, name: string, id: string) => {
    const { resource, context } = await enter(base, name)

    return (await allows(resource, 'update', context)) ? await resource.source.find(id, context) : null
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
        description={format(messages.editDescription, nouns(resource.singular, resource.label))}
        buttons={
          <Suspense fallback={null}>
            <EditButtons base={base} name={name} id={id} />
          </Suspense>
        }
        messages={messages}
      >
        <Suspense fallback={<theme.Loading kind="fields" />}>
          <EditBody {...props} />
        </Suspense>
      </theme.Page>
    )
  }

  async function RecordTitle({ base, name, id }: { base: string; name: string; id: string }) {
    const record = await edited(base, name, id)

    return record ? String(record[(await named(base, name)).title]) : null
  }

  async function EditButtons({ base, name, id }: { base: string; name: string; id: string }) {
    const record = await edited(base, name, id)

    if (!record) return null

    const { resource, context } = await enter(base, name)

    return (
      <theme.FormButtons
        {...(resource.preview?.(record) ? { preview: previewRecord.bind(null, base, resource.name, id) } : {})}
        {...(resource.duplicate && (await allows(resource, 'create', context))
          ? { duplicate: duplicateHref(base, resource, id) }
          : {})}
        messages={await words(base)}
      />
    )
  }

  async function EditBody({ params }: Props<{ resource: string; id: string }>) {
    const { resource: name, id } = await params
    const base = await baseOf(params)
    const { resource, context } = await enter(base, name)
    const record = (await edited(base, name, id)) ?? notFound()

    // Only the form's fields reach the browser, not every column the record has.
    const editFields = await fieldsFor(base, resource, context, record)
    const messages = await words(base)

    return (
      <theme.Form
        action={saveRecord.bind(null, base, resource.name, id)}
        fields={editable(editFields, record)}
        values={valuesFor(editFields, record, true)}
        record={id}
        {...uploadsOf(base, resource, id)}
        {...(resource.sections.length > 0 ? { sections: resource.sections } : {})}
        {...formChecks(resource, resource.schema, editable(editFields), true)}
        submit={messages.saveChanges}
        cancel={to(base, resource.name)}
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
          allowOf(handle),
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
    const fields = settled(fieldsOfTenant(register), { editing: false, facts: {} })
    const checks = browserChecks(register.form, fields, false)

    return (
      <theme.Form
        action={registerTenant.bind(null, visit?.href ?? register.path)}
        fields={fields}
        values={{}}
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
    const fields = editable(settled(asked, { editing: true, facts: await facts(context) }), values)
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
   */
  const act = {
    row: (resource: string, action: string, id: string, input?: FormData | Record<string, unknown>, at = path) =>
      input === undefined
        ? rowAction(at, resource, action, id)
        : rowActionInput(at, resource, action, id, input instanceof FormData ? input : posted(input)),
    resource: (resource: string, action: string, at = path) => resourceAction(at, resource, action),
    bulk: (resource: string, action: string, ids: string[], at = path) => bulkRecords(at, resource, action, ids),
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

/** Values as a form posts them: a toggle sent when on, a list as its items, nothing for null. */
function posted(values: Record<string, unknown>): FormData {
  const form = new FormData()

  for (const [name, value] of Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item === null || item === undefined || item === false) continue
      form.append(name, item === true ? 'on' : item instanceof Blob ? item : String(item))
    }
  }

  return form
}

export type Panel = ReturnType<typeof definePanel>

/** A cell: the column's own cell(), the theme's drawing of its format, or the value as text. */
async function draw(
  theme: AdminTheme,
  column: Column,
  value: unknown,
  row: unknown,
  messages: Messages,
): Promise<ReactNode> {
  if (column.cell) return column.cell(value, row)
  if (column.format === 'text' || column.format === 'relation')
    return Array.isArray(value) ? value.join(', ') : String(value ?? '')

  const currency = currencyOf(column, row)

  return (
    <theme.Cell
      format={column.format}
      value={amountOf(column, value, row)}
      locale={column.locale ?? messages.locale}
      messages={messages}
      {...(currency ? { currency } : {})}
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

/** The record a create page is told to start from: ?from=, as URLSearchParams or as an app's own schema read it. */
function fromOf(search: unknown): string | null {
  const from =
    search instanceof URLSearchParams
      ? search.get('from')
      : typeof search === 'object' && search !== null
        ? (search as { from?: unknown }).from
        : null

  return typeof from === 'string' && from !== '' ? from : null
}

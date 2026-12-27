import type { ComponentType, ReactNode } from 'react'
import type {
  BrowserChecks,
  Field,
  Filter,
  Format,
  FormSection,
  QuickCreate,
  SummaryOf,
  StepsOption,
  TableMode,
  Tenant,
} from '../resource.js'
import type { UploadActions } from '../uploads.js'
import type { Messages } from './messages.js'

/**
 * What a theme draws for an admin panel. The panel decides everything else:
 * who may see a page, which rows, which tenant, what a button does. A theme
 * is handed the result as props and draws it.
 *
 * Every prop is data, a server action already bound to its record, or an
 * element already drawn - never a component. A theme's component may be a
 * client component, and a component cannot cross to the browser; the
 * element it draws can.
 *
 * The panel owns the Suspense boundaries, because it knows which parts read
 * the request; a theme draws what shows meanwhile, as `Loading`.
 *
 * Every word a theme draws of its own - Cancel, Delete, Page 2 of 5 - is in
 * `messages`, which every component is handed but Loading: English, or the
 * app's language when it gave the panel one. Loading is drawn before the
 * url is read, so before the panel can know which language; it is always
 * inside the Shell, which is handed them, and a theme that labels it reads
 * them from wherever its Shell put them - shadcn's, a context its client
 * components read. A theme that draws no words of its own ignores them.
 */
export interface AdminTheme {
  /** The frame every page sits in: navigation, header, the page itself. */
  Shell: ComponentType<ShellProps>
  /**
   * The frame of a page the panel draws outside its Shell - the sign-in
   * pages, and the one that creates a tenant for a visitor with none to be
   * in: no sidebar, the page alone. Its children are drawn as they are
   * without one. An app's own replaces shadcn's whole - a two-column sign-in,
   * say - around shadcn's BareProviders, not around its Bare.
   */
  Bare?: ComponentType<BareProps>
  /** The panel's name and mark, where a panel with tenants has its switcher. */
  Brand: ComponentType<BrandProps>
  TenantSwitcher: ComponentType<TenantSwitcherProps>
  /** The panel's links, lit up for the page the visitor is on - which only the browser knows. */
  Nav: ComponentType<{ items: NavItem[]; messages: Messages }>
  /** Where the visitor is, read from the url: Admin / Products / Edit. */
  Breadcrumbs: ComponentType<BreadcrumbsProps>
  UserMenu: ComponentType<UserMenuProps>

  /**
   * Every page's heading over what it shows: the dashboard, a list, a create
   * or edit form. The heading comes from the panel's definition, so it is in
   * the stored shell; what waits on the visitor arrives in its slots.
   */
  Page: ComponentType<PageProps>
  /** The dashboard's cards and widgets, under its heading. */
  Dashboard: ComponentType<DashboardProps>
  /** New and the resource's own actions, beside the list page's heading: they wait on who the visitor is. */
  IndexButtons: ComponentType<IndexButtonsProps>
  /** A resource's rows: searching, sorting, paging, filters and bulk actions, in either mode. */
  Table: ComponentType<TableProps>
  /** A create or edit page's form, under its heading. */
  Form: ComponentType<FormProps>
  /** A record's page for a visitor who may not edit it: its fields to read, in the Form's place. */
  View: ComponentType<ViewProps>
  /** Another resource's records that name this one, under its form or its view. */
  Related: ComponentType<RelatedProps>
  /** What may be done with a record, beside its page's heading: its actions, Duplicate, Preview and Delete. */
  RecordButtons: ComponentType<RecordButtonsProps>
  Plugins: ComponentType<PluginsProps>

  /** A value in a column with a format: money, a badge, yes or no, a date. A column's own cell() is drawn instead. */
  Cell: ComponentType<CellProps>
  /** What shows while a page, or a part of the shell, waits for the request. */
  Loading: ComponentType<LoadingProps>

  // The sign-in pages, for a panel with an `auth`. Each is
  // drawn in SignInPage, in Bare. A theme without them cannot
  // draw a panel that signs people in, and definePanel says so.

  /**
   * A sign-in page's heading and the form under it: shadcn's is one card
   * around both. Without one, Page draws it.
   */
  SignInPage?: ComponentType<SignInPageProps>
  /** The login form: a password, a passkey, a button per OAuth provider - whichever the panel has. */
  SignIn?: ComponentType<SignInProps>
  /** The second step after a password, for a user with two-factor on. */
  TwoFactorChallenge?: ComponentType<TwoFactorChallengeProps>
  /**
   * Beside every page of a panel where something says confirmIdentity: what
   * asks who the visitor is, and runs the action again. Without it, such an
   * action only says that they must sign in again.
   */
  ConfirmIdentity?: ComponentType<ConfirmIdentityProps>
  /** The sign-up form. */
  SignUp?: ComponentType<SignUpProps>
  /** Asking for a reset link, or - with the link's token - choosing the new password. */
  PasswordReset?: ComponentType<PasswordResetProps>
  /**
   * The mark on an OAuth provider's button, drawn by the panel and handed to
   * SignIn and SignUp as each button's icon. Without one the buttons are
   * their names alone.
   */
  ProviderIcon?: ComponentType<ProviderIconProps>
  /** The signed-in visitor's two-factor and passkeys, on the panel's security page. */
  Security?: ComponentType<SecurityProps>
  /** The signed-in visitor's own name, email and password, for a panel with `profile`. */
  Profile?: ComponentType<ProfileProps>
  /** Who is in the visitor's team and who is invited, for a panel with `team`. */
  Team?: ComponentType<TeamProps>
  /** An invitation's buttons, under its heading, for a panel with `team`. */
  Invitation?: ComponentType<InvitationProps>
}

/** What a theme's own words are, for this visit: every component is handed them but Loading. */
export interface Worded {
  messages: Messages
}

/** What shows while a page, or a part of the shell, waits for the request. No messages: see AdminTheme. */
export interface LoadingProps {
  /**
   * dashboard, table, form: a whole page, heading and all - what shows when
   * not even the url is known yet. Under a heading already drawn: rows, the
   * search box and the rows; cards, the dashboard's; fields, a form's.
   */
  kind: 'dashboard' | 'table' | 'form' | 'rows' | 'cards' | 'fields' | 'menu'
}

export interface BareProps extends Worded {
  /** The light and dark switch's stored choice, applied before the first paint: off when the app has its own. */
  modeToggle: boolean
  children: ReactNode
}

export interface ShellProps extends Worded {
  title: string
  /** The Brand, or the TenantSwitcher. */
  brand: ReactNode
  /** The Nav. */
  nav: ReactNode
  /** The UserMenu, in a panel that knows who is signed in. */
  user: ReactNode | null
  /** The Breadcrumbs. */
  crumbs: ReactNode
  /** The panel's `header`, drawn, in a panel given one. */
  header: ReactNode | null
  /** The light and dark switch: off when the app has its own. */
  modeToggle: boolean
  children: ReactNode
}

export interface BrandProps extends Worded {
  href: string
  title: string
  /** The app's mark, drawn; absent when the panel was given none. */
  logo?: ReactNode
}

export interface TenantSwitcherProps extends Worded {
  tenants: Tenant[]
  current: Tenant
  /** What the tenants are called: the tenancy's label, else messages.tenants. */
  label: string
  choose: (id: string) => Promise<unknown>
  /** A link to create a tenant, for a visitor the registration allows; absent otherwise. */
  register?: { href: string; label: string }
  /** A link to the current tenant's settings, for a visitor the profile allows; absent otherwise. */
  profile?: { href: string; label: string }
}

export interface NavItem {
  href: string
  label: string
  /**
   * What the link leads to, for the theme's default icon. `installed` is a
   * resource a plugin installed while the panel ran.
   */
  kind: 'dashboard' | 'resource' | 'installed' | 'plugins' | 'link' | 'team'
  /** The resource's own icon, drawn. */
  icon?: ReactNode
  /** The heading it is under, shared by every item that says the same; none for one above them all. */
  group?: string
  /** Exact for the dashboard, so it is not lit up on every page below it. */
  exact?: boolean
}

export interface BreadcrumbsProps extends Worded {
  /** The panel's path. */
  root: string
  title: string
  /** Each first segment's label: { products: 'Products' }. */
  labels: Record<string, string>
  /** The resources whose record page may be a view, so Edit is not always what it is. */
  views?: string[]
}

export interface PanelUser {
  name: string
  email?: string
  avatar?: string
}

export interface UserMenuProps extends Worded {
  user: PanelUser
  signOut?: () => Promise<unknown>
  /** A link to the security page, in a panel that signs in with passkeys or two-factor. */
  security?: { href: string; label: string }
  /** A link to the profile page, in a panel with one. */
  profile?: { href: string; label: string }
}

export interface CellProps extends Worded {
  format: Exclude<Format, 'text' | 'relation'>
  /** Money is in its currency's major unit, however the row keeps it; null where the row has none. */
  value: unknown
  /** The column's, or its resource's, else messages.locale: write money and dates in it. */
  locale?: string
  /** A money column's ISO 4217 currency. 'USD' when it does not say. */
  currency?: string
  /** The zone to show an instant's day in: the panel's `timeZone`, or the server's. */
  timeZone?: string
}

/**
 * A page: its heading, and what it shows under it. A title or description
 * that waits on the visitor - a record's name, a tenant's - is handed still
 * to come, in a boundary of its own.
 */
export interface PageProps extends Worded {
  title: ReactNode
  description?: ReactNode
  /** IndexButtons or RecordButtons, still to come: beside the heading. */
  buttons?: ReactNode
  children: ReactNode
}

export interface DashboardProps extends Worded {
  counts: {
    name: string
    label: string
    href: string
    /** Null when the source could not be counted: an installed plugin's server that is down. */
    total: number | null
    /** The resource's locale, else messages.locale: to write the count in. */
    locale?: string
    icon?: ReactNode
  }[]
  /** Each plugin widget, already rendered for this tenant. */
  widgets: { key: string; title: string; description?: string; content: ReactNode }[]
}

export interface IndexButtonsProps extends Worded {
  /**
   * The new-record link, absent for a read-only resource. With quick - a
   * resource with quickCreate - it opens the create form in a sheet, and is
   * still the link without JavaScript. With blocked, there can be no more
   * now: the button is drawn disabled, and the words beside it say why.
   */
  create?: { href: string; label: string; quick?: QuickCreate; blocked?: string }
  /** Buttons for the resource's own actions, beside New. */
  actions?: {
    /** confirm: what a destructive one asks under its question, where the resource says. */
    actions: {
      name: string
      label: string
      icon?: ReactNode
      destructive: boolean
      confirm?: string
      /** One that asks for input: its form, for a sheet the button opens, posted to the action it carries. run refuses it. */
      input?: QuickCreate
    }[]
    run: (action: string) => Promise<unknown>
  }
}

/** A column as the browser needs it: what to call it, and what it may do. The cells come drawn. */
export interface TableColumn {
  key: string
  label: string
  sortable: boolean
  searchable: boolean
  visible: boolean
}

/**
 * A row, drawn on the server: each cell is already the element it shows -
 * a money format, a badge, a column's own cell() - and `values` are the raw
 * values the browser sorts and searches by in a client-mode table.
 */
export interface TableRowData {
  id: string
  cells: Record<string, ReactNode>
  values: Record<string, string | number | boolean | null>
  edit?: string
  /** Its page, for a visitor who is shown the record and may not edit it: a resource with a view. */
  view?: string
  /** Whether this visitor may delete it. */
  remove?: true
  /** The create form filled from this row: a resource with duplicate, for a visitor who may create. */
  duplicate?: string
  /** The names of the table's rowActions this row is offered: those whose when says yes. */
  actions?: string[]
  /** For a row action with input that says describe or values: its sheet's description and the values its form starts with, for this row. */
  inputs?: Record<string, { description?: string; values?: Record<string, unknown> }>
}

/** A bulk action as the table offers it; the work is the server's. */
export interface TableBulkAction {
  name: string
  label: string
  /** The action's own icon, drawn. */
  icon?: ReactNode
  destructive: boolean
  /** What it asks under its question, in place of "This cannot be undone.", where the resource says. */
  confirm?: string
  /** A row action's input: the form its sheet draws, posted to the table's rowActions.submit. */
  fields?: Field[]
  /** What that form starts with, under what a row's `inputs` say: its schema's defaults. */
  start?: Record<string, unknown>
}

/** What a server-mode table is showing: the url's state, as the page read it. */
export interface TableQuery {
  q: string
  sort?: string
  dir: 'asc' | 'desc'
  page: number
  filters: Record<string, string>
}

export interface TableProps extends Worded {
  /**
   *   server  the url is the state. Typing, a filter, a header and the pager
   *           each visit a url, the page asks the source for one page, and a
   *           link works with no javascript and can be shared.
   *   client  every row arrived at once; search, filters, sort and the pager
   *           happen in the browser, with no request.
   */
  mode: TableMode
  /** The list's url, which a server-mode table visits with its state. */
  href: string
  columns: TableColumn[]
  rows: TableRowData[]
  /** Every row the query matches, or null from a source that pages by cursor and does not count. */
  total: number | null
  /**
   * A list paged by cursor: the urls of the pages either side, null at an
   * end. Present, the pager follows these and there are no page numbers.
   */
  cursors?: { prev: string | null; next: string | null }
  perPage: number
  query: TableQuery
  filters: Filter[]
  noun: { one: string; many: string }
  /** Ticking rows, and what can be done to them. Absent for a read-only resource. */
  bulk?: { actions: TableBulkAction[]; run: (action: string, ids: string[]) => Promise<unknown> }
  /**
   * Deletes one row by its id. One action for the table rather than one bound
   * per row, so a page of rows sends one reference. Absent for a read-only resource.
   */
  remove?: (id: string) => Promise<unknown>
  /** What a delete asks under its question, a row's or the ticked rows', where the resource says. */
  removeConfirm?: string
  /** A row's own actions: each row's `actions` names which of these it is offered. */
  rowActions?: {
    actions: TableBulkAction[]
    run: (action: string, id: string) => Promise<unknown>
    /** An action with fields: its form, for the row - bound in the browser as submit.bind(null, action, id). */
    submit?: (action: string, id: string, form: FormData) => Promise<unknown>
  }
  /** The CSV of this list as it is filtered, searched and sorted: a plain link, it is a download. */
  export?: string
}

export interface FormProps extends Worded {
  /** Saves the record. A refusal is a 422 whose messages belong under their fields. */
  action: (form: FormData) => Promise<unknown>
  /** Each field, a relation's with its choices. */
  fields: Field[]
  /** The record's values; empty on a create page. */
  values: Record<string, unknown>
  /** The key of the record being edited; null on a create page. A custom field is handed it. */
  record: string | null
  /**
   * What the record's `version` column held when `action` was bound to it;
   * absent where the resource has none. A page drawn again brings a newer
   * one, bound into a newer `action`: a form keeps the one it opened with
   * while something typed in it is unsaved, or a save would go over what the
   * visitor never saw.
   */
  version?: string
  /**
   * For a control that uploads as a file is chosen - a field with `direct`, a
   * custom field's `upload`. Absent when the form has none.
   */
  uploads?: UploadActions
  /** Headings over the fields, as the resource says them; absent for one plain list. */
  sections?: FormSection[]
  /** The sections one at a time, a Next between them: the create page of a resource with `steps`, or settings with them. `{ server: false }`: Next checks in the browser alone. */
  steps?: StepsOption
  /**
   * The fields checked with the server as they are left: every one, or those
   * named. Absent when the form is checked with the server only when sent,
   * and at a step's Next.
   */
  precognitive?: true | string[]
  /**
   * What the browser checks the values against before anything is sent:
   * useBrowserCheck() from `@rsc-kit/press/shadcn` makes it the Standard
   * Schema to hand `<Form schema>`. Absent when the schema cannot describe
   * itself, or the form has nothing the browser can check.
   */
  checks?: BrowserChecks
  /**
   * Above the buttons: `first` as the form opens, then what `update` answers
   * of the form as it changes - FormSummary from `@rsc-kit/press/shadcn`
   * does the asking. Absent where the resource has none.
   */
  summary?: SummaryOf
  /** The submit button's words: Create product, Save changes. */
  submit: string
  /** Where cancelling goes; absent where the form is the page, and there is nowhere to go back to. */
  cancel?: string
  /** Whether to ask before a link or a closed tab loses what was typed. Off when the panel says so. */
  unsavedChanges: boolean
}

export interface ViewProps extends Worded {
  /** Each field's label and its value, already drawn. */
  entries: { key: string; label: string; value: ReactNode }[]
}

export interface RelatedProps extends Worded {
  title: string
  noun: { one: string; many: string }
  columns: { key: string; label: string }[]
  /** href: the record's page, for a visitor who may open it. */
  rows: { id: string; cells: Record<string, ReactNode>; href?: string }[]
  /** Every one that names the record, not only the rows here; null from a source that does not count. */
  total: number | null
  /** The other resource's list, only these in it. Absent where it has no filter for them. */
  all?: string
  /** Its create page with this record chosen, for a visitor who may create one. */
  create?: string
}

export interface RecordButtonsProps extends Worded {
  /** The record's key, which `actions` and `remove` are run with. */
  id: string
  noun: { one: string; many: string }
  /** The row actions this record is offered. */
  actions?: NonNullable<TableProps['rowActions']>
  /** An action with input's sheet, for this record: see TableRowData. */
  inputs?: NonNullable<TableRowData['inputs']>
  /** Deletes the record and goes to the list, for a visitor who may. */
  remove?: (id: string) => Promise<unknown>
  /** What a delete asks under its question, where the resource says. */
  removeConfirm?: string
  /**
   * Turns on draft mode and goes to the record on the site. Only for a
   * resource that says where its records are seen.
   */
  preview?: () => Promise<unknown>
  /** Where Duplicate goes: the create form filled from this record. */
  duplicate?: string
}

export interface PluginsProps extends Worded {
  description: string
  /** Whether this visitor may install and uninstall; one who may not sees what is installed. */
  allowed: boolean
  /** Reads a manifest url, sent as the field `manifest`, and puts it under review. */
  review: (form: FormData) => Promise<unknown>
  /** A manifest under review, or why it cannot be installed. */
  reviewing: null | { problem: string } | PluginReview
  installed: InstalledPlugin[]
}

export interface PluginReview {
  label: string
  version?: string
  /** Its description, or its server's host. */
  description: string
  /** The labels of the resources it adds. */
  adds: string[]
  /** What it may reach, in words; empty when it reaches nothing beyond its own records. */
  can: string[]
  endpoint: string
  install: () => Promise<unknown>
  /** Where cancelling the review goes. */
  cancel: string
}

export interface InstalledPlugin {
  id: string
  label: string
  description: string
  /** The labels of the resources it added. */
  resources: string[]
  scopes: string[]
  /** Absent for a visitor who may not uninstall. */
  uninstall?: () => Promise<unknown>
  /**
   * What the plugin needs to tell this panel's calls from anyone else's,
   * shown until someone confirms they copied it.
   */
  secret?: { installation: string; secret: string; copied: () => Promise<unknown> }
}

/** A form posted to a server action: what `<Form action>` takes. */
type Posted = (form: FormData) => Promise<unknown>

/** What a passkey ceremony sends back to the server: the browser's answer, as JSON. */
export interface PasskeyAnswer {
  response: Record<string, unknown>
  /** Where to go after signing in. */
  to?: string | null
  /** A new passkey's name. */
  name?: string | null
}

/** An OAuth provider's button. Its form posts `to`, and the action sends the visitor to the provider. */
export interface ProviderButton {
  id: string
  label: string
  action: Posted
  /** The provider's mark, drawn by the theme's ProviderIcon; absent in a theme without one. */
  icon?: ReactNode
}

export interface ProviderIconProps {
  /** The provider's id in the auth: google, github, microsoft. */
  id: string
  /** Its name, as the button says it: Google. */
  label: string
}

/** What a sign-in page is about, over its form: signing in, signing up, a code, a new password. */
export interface SignInPageProps extends Worded {
  title: string
  description: string
  children: ReactNode
}

export interface SignInProps extends Worded {
  /** Where the visitor goes after signing in, posted with every form as `to`; null for the panel. */
  to: string | null
  /**
   * Why the visitor is back at the login page from a provider, in the
   * panel's words: the `?error=` an OAuth sign-in returned with, said for
   * the codes press knows and as oauthFailed for the rest - never the url's
   * own text.
   */
  error?: string
  /** Email and password: posts email, password, remember and to. forgot is the reset page's url, where there is one. */
  password?: { action: Posted; forgot?: string }
  /** The sign-up page's url, where there is one. */
  register?: string
  /**
   * A passkey: `options()` answers the challenge for the browser's
   * navigator.credentials.get(), and `verify()` sends its answer back, signs
   * the visitor in and redirects. The ceremony is the browser's alone.
   */
  passkey?: { options: () => Promise<unknown>; verify: (answer: PasskeyAnswer) => Promise<unknown> }
  providers?: ProviderButton[]
  /**
   * How this browser signed in last - 'password', 'passkey' or a provider's
   * id - with Better Auth's lastLoginMethod() plugin; absent without it, or
   * on a first visit.
   */
  lastUsed?: string
}

export interface TwoFactorChallengeProps extends Worded {
  to: string | null
  /** Posts code, method ('totp' or 'recovery'), trust and to. */
  action: Posted
  /** The login page again, to start over. */
  restart: string
}

export interface SignUpProps extends Worded {
  /** Where the visitor goes after signing up, posted as `to`; null for the panel. */
  to: string | null
  /** Posts name, email, password, confirm and to. */
  action: Posted
  /** The login page's url. */
  login: string
  providers?: ProviderButton[]
}

export interface PasswordResetProps extends Worded {
  /** The token a reset link carried: present, the form chooses a new password; null, it asks for a link. */
  token: string | null
  /** Posts email, for a link; or token, password and confirm. */
  action: Posted
  login: string
}

export interface ProfileProps extends Worded {
  /** Who is signed in. */
  user: PanelUser
  /** Posts name, and email when there is `email`. */
  save: Posted
  /** Whether the email may be changed here. Shown and not editable when not. */
  email: boolean
  /** Posts password - the current one - newPassword and confirm. Left out for a visitor who has no password. */
  password?: Posted
  /** Where the visitor is signed in, this browser first. Left out when Better Auth keeps no list. */
  devices?: {
    list: {
      id: string
      /** 'Chrome on Mac', in the panel's words. */
      name: string
      current: boolean
      /** The day it was last used, written out. */
      lastUsed: string | null
    }[]
    signOut: (id: string) => Promise<unknown>
    signOutOthers: () => Promise<unknown>
  }
}

export interface TeamProps extends Worded {
  members: {
    id: string
    name: string
    email: string
    avatar?: string
    role: { value: string; label: string }
    /** The visitor themselves. */
    you: boolean
    /** Whether the visitor may give them another role. */
    change: boolean
    /** Whether the visitor may remove them. */
    remove: boolean
  }[]
  /** How many there are, which may be more than are listed. */
  total: number
  /** The roles the visitor may give. */
  roles: { value: string; label: string }[]
  changeRole: (id: string, role: string) => Promise<unknown>
  remove: (id: string) => Promise<unknown>
  /** Takes the visitor out. Left out for the only owner, whom a team cannot be without. */
  leave?: { team: string; action: () => Promise<unknown> }
  /** Posts email and role. Left out, as the rest are, for a visitor who may not invite. */
  invite?: Posted
  /** Those not answered yet. */
  invitations?: {
    id: string
    email: string
    role: string
    /** The invitation's link, from the site's root. */
    href: string
    expired: boolean
    /** The day it expires, or did, written out. */
    expires: string
  }[]
  resend?: (id: string) => Promise<unknown>
  cancel?: (id: string) => Promise<unknown>
}

/** An invitation opened from its link: open, another person's, or neither when it is no longer one. */
export interface InvitationProps extends Worded {
  accept?: () => Promise<unknown>
  decline?: () => Promise<unknown>
  /** Signs out, and comes back here once signed in as someone else. */
  another?: () => Promise<unknown>
}

/**
 * How the visitor says who they are, once an action's `refusal` is
 * `{ confirmIdentity: { code, password, passkey } }` - the ways this visitor
 * has. None of the three is `signIn`'s to do.
 */
export interface ConfirmIdentityProps {
  /** Posts method - 'password' with password, 'totp' or 'recovery' with code. */
  action: Posted
  /** The browser's ceremony, where the panel signs in with passkeys. */
  passkey?: { options: () => Promise<unknown>; verify: (answer: PasskeyAnswer) => Promise<unknown> }
  /** Signs out and goes to the login page. Posts to, the page to come back to. */
  signIn?: Posted
}

export interface SecurityProps extends Worded {
  twoFactor?: {
    enabled: boolean
    /**
     * Posts password; answers `{ data: { uri, secret, recoveryCodes } }` - the
     * otpauth:// uri an authenticator app opens, its secret to type in, and
     * the recovery codes, shown once.
     */
    enable: Posted
    /** Posts code: the first from the app, which turns two-factor on. */
    confirm: Posted
    /** Posts password. */
    disable: Posted
  }
  passkeys?: {
    list: { id: string; name: string; createdAt: string | null }[]
    /** The challenge for navigator.credentials.create(). */
    options: () => Promise<unknown>
    /** The browser's answer, and a name for it. */
    add: (answer: PasskeyAnswer) => Promise<unknown>
    remove: (id: string) => Promise<unknown>
  }
}

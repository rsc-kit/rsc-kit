import type { ReactNode } from 'react'
import Link from '@rsc-kit/core/Link'
import { Copy, LayoutDashboard, Plus, Table2 } from 'lucide-react'
import { counted, english, format, nouns } from '../admin/messages.js'
import { here } from '../dates.js'
import { SECTION } from './columns.js'
import { DataTable } from './data-table.js'
import { filterParts, formParts } from './parts.js'
import type {
  BrandProps,
  CellProps,
  DashboardProps,
  FormProps,
  IndexButtonsProps,
  PageProps,
  LoadingProps,
  PluginsProps,
  RecordButtonsProps,
  RelatedProps,
  ShellProps,
  TableProps,
  ViewProps,
  BareProps,
} from '../admin/theme.js'
import { Badge } from './components/ui/badge.js'
import { Button } from './components/ui/button.js'
import { LinkButton } from './link-button.js'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from './components/ui/card.js'
import { Separator } from './components/ui/separator.js'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from './components/ui/sidebar.js'
import { Skeleton } from './components/ui/skeleton.js'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table.js'
import { TooltipProvider } from './components/ui/tooltip.js'
import { FlashToasts } from './flash-toasts.js'
import { InlineCode } from './inline-code.js'
import { InputAction } from './input-action.js'
import { QuickCreateLink } from './quick-create.js'
import { Busy, PressMessages } from './messages.js'
import { ModeToggle } from './mode-toggle.js'
import { ActionButton, ManifestForm, SecretField } from './plugin-forms.js'
import { RecordActions } from './record-actions.js'
import { ResourceForm } from './resource-form.js'
import { Short } from './short.js'

/**
 * What Bare gives its page without Bare's layout: the panel's words for its
 * client components, the stored light or dark choice, tooltips and the flash
 * toasts. An app's own Bare draws its layout inside it -
 *
 *     export function SignInFrame(props: BareProps) {
 *       return (
 *         <BareProviders {...props}>
 *           <div className="grid min-h-svh lg:grid-cols-2">…{props.children}…</div>
 *         </BareProviders>
 *       )
 *     }
 *
 * - and is given as the theme's: { ...shadcn, Bare: SignInFrame }.
 */
export function BareProviders({ modeToggle, messages, children }: BareProps) {
  return (
    <PressMessages messages={messages}>
      <InlineCode modeToggle={modeToggle}>
        <TooltipProvider>
          {children}
          <FlashToasts />
        </TooltipProvider>
      </InlineCode>
    </PressMessages>
  )
}

/** A page with no sidebar, centred: its words and the stored light or dark choice, as the Shell gives them. */
export function Bare({ children, ...props }: BareProps) {
  return (
    <BareProviders {...props}>
      <main className="mx-auto flex min-h-svh w-full max-w-xl flex-col justify-center gap-6 p-6">{children}</main>
    </BareProviders>
  )
}

/**
 * shadcn's sidebar layout: the sidebar, a header with the trigger and
 * breadcrumbs, the page. Its client components - the table, the fields,
 * the mode switch - read the panel's words from the PressMessages around it.
 */
export function Shell({ title, brand, nav, user, crumbs, header, modeToggle, messages, children }: ShellProps) {
  return (
    <PressMessages messages={messages}>
      <InlineCode modeToggle={modeToggle}>
        <TooltipProvider>
          <SidebarProvider>
            <Sidebar collapsible="icon">
              <SidebarHeader>{brand}</SidebarHeader>
              <SidebarContent>
                <SidebarGroup>
                  <SidebarGroupLabel>{title}</SidebarGroupLabel>
                  <SidebarGroupContent>
                    <SidebarMenu>{nav}</SidebarMenu>
                  </SidebarGroupContent>
                </SidebarGroup>
              </SidebarContent>
              {user && <SidebarFooter>{user}</SidebarFooter>}
              <SidebarRail />
            </Sidebar>
            {/* min-w-0: a table wider than the page scrolls in its own box, not the page with the header. */}
            <SidebarInset className="min-w-0">
              <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
                <SidebarTrigger className="-ml-1" />
                <Separator orientation="vertical" className="mr-2 data-vertical:h-4 data-vertical:self-center" />
                {crumbs}
                <div className="ml-auto flex items-center gap-2">
                  {header}
                  {modeToggle && <ModeToggle />}
                </div>
              </header>
              <main className="flex flex-1 flex-col gap-6 p-4 md:p-6">{children}</main>
            </SidebarInset>
          </SidebarProvider>
          <FlashToasts />
        </TooltipProvider>
      </InlineCode>
    </PressMessages>
  )
}

export function Brand({ href, title, logo }: BrandProps) {
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton size="lg" render={<Link href={href as never} />}>
          <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground [&_svg]:size-4">
            {logo ?? <LayoutDashboard />}
          </div>
          <span className="truncate font-semibold">{title}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}

function Heading({ title, description, action }: { title: ReactNode; description?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 sm:flex-nowrap">
      <div className="min-w-0 space-y-1">
        {/* A title still to come - a record's - holds its line meanwhile. */}
        <h1 className="min-h-8 text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {/* A long description wraps before the buttons do, and many buttons wrap before the heading is squeezed out. */}
      {action && <div className="sm:max-w-3/5 sm:shrink-0">{action}</div>}
    </div>
  )
}

export function Page({ title, description, buttons, children }: PageProps) {
  return (
    <>
      <Heading title={title} description={description} action={buttons} />
      {children}
    </>
  )
}

export function Dashboard({ counts, widgets, messages }: DashboardProps) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {counts.map(({ name, label, href, total, locale, icon }) => (
          <Link
            key={name}
            href={href as never}
            className="rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Card className="transition-colors hover:bg-muted/50">
              <CardHeader>
                <CardDescription>{label}</CardDescription>
                <CardTitle className="text-3xl font-semibold tabular-nums">
                  {total === null ? '—' : total.toLocaleString(locale ?? messages.locale)}
                </CardTitle>
                <CardAction className="text-muted-foreground [&_svg]:size-4">{icon ?? <Table2 />}</CardAction>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
      {widgets.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          {widgets.map(({ key, title, description: about, content }) => (
            <Card key={key}>
              <CardHeader>
                <CardTitle>{title}</CardTitle>
                {about && <CardDescription>{about}</CardDescription>}
              </CardHeader>
              <CardContent>{content}</CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  )
}

export function IndexButtons({ create, actions, messages }: IndexButtonsProps) {
  const offered = actions?.actions ?? []

  if (!create && offered.length === 0) return null

  const buttons = (
    <div className="flex flex-wrap items-center gap-2 sm:justify-end">
      {offered.map((action) =>
        action.input ? (
          <InputAction
            key={action.name}
            label={action.label}
            icon={action.icon}
            input={{ ...action.input, ...(action.destructive ? { destructive: true } : {}) }}
          />
        ) : (
          // A form each, so it runs before the page has javascript.
          <ActionButton
            key={action.name}
            action={actions!.run.bind(null, action.name)}
            label={action.label}
            {...(action.icon ? { icon: action.icon } : {})}
            busy={messages.working}
            variant="outline"
            {...(action.destructive
              ? {
                  confirm: {
                    title: format(messages.confirmResourceAction, { label: action.label }),
                    description: action.confirm ?? messages.confirmUndone,
                    cancel: messages.cancel,
                  },
                }
              : {})}
          />
        ),
      )}
      {create &&
        (create.blocked ? (
          <Button disabled>
            <Plus />
            {create.label}
          </Button>
        ) : create.quick ? (
          <QuickCreateLink href={create.href} label={create.label} quick={create.quick} />
        ) : (
          <LinkButton href={create.href as never}>
            <Plus />
            {create.label}
          </LinkButton>
        ))}
    </div>
  )

  if (!create?.blocked) return buttons

  // Under the buttons and no wider than a few of them, so the words do not push them off the heading's row.
  return (
    <div className="flex flex-col gap-2 sm:max-w-xs sm:items-end">
      {buttons}
      <p className="text-sm text-muted-foreground sm:text-right">{create.blocked}</p>
    </div>
  )
}

export function Form(form: FormProps) {
  return <ResourceForm {...form} {...{ parts: formParts(form.fields) }} />
}

type Optional = 'messages' | 'query' | 'filters' | 'total'

/** A panel's list, and any page's: what only a panel has to say has a default. */
export function ListTable({
  messages = english,
  query = { q: '', dir: 'asc', page: 1, filters: {} },
  filters = [],
  total = null,
  ...table
}: Omit<TableProps, Optional> & Partial<Pick<TableProps, Optional>>) {
  return (
    <DataTable
      {...table}
      messages={messages}
      query={query}
      filters={filters}
      total={total}
      {...{ parts: filterParts(filters) }}
    />
  )
}

export function View({ entries }: ViewProps) {
  return (
    <Card>
      <CardContent className={SECTION}>
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-[minmax(8rem,auto)_1fr] @4xl/section:grid-cols-[repeat(2,minmax(8rem,auto)_1fr)]">
          {entries.map(({ key, label, value }) => (
            <div key={key} className="grid gap-1 sm:col-span-2 sm:grid-cols-subgrid">
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="min-w-0 text-sm break-words">
                {value === '' || value === null || value === undefined ? '—' : value}
              </dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}

export function Related({ title, noun, columns, rows, total, all, create, messages }: RelatedProps) {
  const named = nouns(noun.one, noun.many)

  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {total !== null && total > 0 && (
          <CardDescription>{format(messages.count, counted(total, noun.one, noun.many))}</CardDescription>
        )}
        <CardAction className="flex gap-2">
          {all && rows.length > 0 && (
            <LinkButton variant="ghost" size="sm" href={all as never}>
              {messages.viewAll}
            </LinkButton>
          )}
          {create && (
            <LinkButton variant="outline" size="sm" href={create as never}>
              <Plus />
              {format(messages.newRecord, named)}
            </LinkButton>
          )}
        </CardAction>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{format(messages.noRecords, named)}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map((column) => (
                  <TableHead key={column.key}>{column.label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  {columns.map((column, index) => (
                    <TableCell key={column.key}>
                      {/* The first cell is the row's link, so the row is not one link around several cells. */}
                      {index === 0 && row.href ? (
                        <Link
                          href={row.href as never}
                          className="font-medium underline-offset-4 outline-none hover:underline focus-visible:underline"
                        >
                          <Short>{row.cells[column.key] || row.id}</Short>
                        </Link>
                      ) : (
                        <Short>{row.cells[column.key]}</Short>
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  )
}

// Beside the heading, apart from the form: they are about what is saved, so
// none is a way to submit what is being typed.
export function RecordButtons({ preview, duplicate, messages, ...record }: RecordButtonsProps) {
  if (!preview && !duplicate && !record.actions && !record.remove) return null

  return (
    <div className="flex flex-wrap items-center gap-2">
      {duplicate && (
        <LinkButton variant="outline" href={duplicate as never}>
          <Copy />
          {messages.duplicate}
        </LinkButton>
      )}
      {preview && (
        <ActionButton action={preview} label={messages.preview} busy={messages.opening} variant="outline" leaves />
      )}
      {(record.actions || record.remove) && <RecordActions {...record} messages={messages} />}
    </div>
  )
}

export function Plugins({ description, allowed, review, reviewing, installed, messages }: PluginsProps) {
  return (
    <>
      <Heading title={messages.plugins} description={description} />
      {reviewing && 'problem' in reviewing && (
        <Card>
          <CardHeader>
            <CardTitle>{messages.pluginRefused}</CardTitle>
            <CardDescription>{reviewing.problem}</CardDescription>
          </CardHeader>
        </Card>
      )}
      {reviewing && 'install' in reviewing && (
        <Card>
          <CardHeader>
            <CardTitle>
              {format(messages.pluginInstall, { plugin: reviewing.label })}
              {reviewing.version && <span className="ml-2 font-normal text-muted-foreground">{reviewing.version}</span>}
            </CardTitle>
            <CardDescription>{reviewing.description}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm">
            <div className="grid gap-1">
              <span className="font-medium">{messages.pluginAdds}</span>
              <span className="text-muted-foreground">{reviewing.adds.join(', ')}</span>
            </div>
            <div className="grid gap-1">
              <span className="font-medium">{messages.pluginCan}</span>
              {reviewing.can.length === 0 ? (
                <span className="text-muted-foreground">{messages.pluginSeesNothing}</span>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
                  {reviewing.can.map((words) => (
                    <li key={words}>{words}</li>
                  ))}
                </ul>
              )}
            </div>
            <div className="grid gap-1">
              <span className="font-medium">{messages.pluginRunsAt}</span>
              <code className="font-mono text-xs text-muted-foreground">{reviewing.endpoint}</code>
            </div>
          </CardContent>
          <CardFooter className="gap-2">
            <ActionButton action={reviewing.install} label={messages.install} busy={messages.installing} />
            <LinkButton variant="ghost" size="sm" href={reviewing.cancel as never}>
              {messages.cancel}
            </LinkButton>
          </CardFooter>
        </Card>
      )}
      {installed.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          {installed.map((plugin) => (
            <Card key={plugin.id}>
              <CardHeader>
                <CardTitle>{plugin.label}</CardTitle>
                <CardDescription>{plugin.description}</CardDescription>
                {plugin.uninstall && (
                  <CardAction>
                    <ActionButton
                      action={plugin.uninstall}
                      label={messages.uninstall}
                      busy={messages.removing}
                      variant="outline"
                    />
                  </CardAction>
                )}
              </CardHeader>
              <CardContent className="grid gap-4">
                <div className="flex flex-wrap gap-1.5">
                  {plugin.resources.map((label) => (
                    <Badge key={label} variant="secondary">
                      {label}
                    </Badge>
                  ))}
                  {plugin.scopes.map((scope) => (
                    <Badge key={scope} variant="outline">
                      {scope}
                    </Badge>
                  ))}
                </div>
                {plugin.secret && (
                  <div className="grid gap-3 rounded-lg border p-3">
                    <p className="text-sm">{messages.pluginSecretHelp}</p>
                    <SecretField installation={plugin.secret.installation} secret={plugin.secret.secret} />
                    <div>
                      <ActionButton
                        action={plugin.secret.copied}
                        label={messages.secretCopied}
                        busy={messages.saving}
                        variant="outline"
                      />
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {allowed && !(reviewing && 'install' in reviewing) && (
        <Card>
          <CardHeader>
            <CardTitle>{messages.installAPlugin}</CardTitle>
            <CardDescription>
              {installed.length === 0 ? messages.nothingInstalled : messages.addAnother}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ManifestForm action={review} />
          </CardContent>
        </Card>
      )}
    </>
  )
}

// One formatter per locale and currency, made the first time a cell asks:
// a table of fifty prices is one Intl.NumberFormat, not fifty.
const formats = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>()

function formatter<T extends Intl.NumberFormat | Intl.DateTimeFormat>(key: string, make: () => T): T {
  if (!formats.has(key)) formats.set(key, make())

  return formats.get(key) as T
}

const money = (locale: string, currency: string) =>
  formatter(`money:${locale}:${currency}`, () => new Intl.NumberFormat(locale, { style: 'currency', currency }))
// Keyed by zone, the server's included: a formatter made without one keeps the TZ it was made in.
const date = (locale: string, zone: string) =>
  formatter(`date:${locale}:${zone}`, () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: zone }))
const moment = (locale: string, zone: string) =>
  formatter(
    `datetime:${locale}:${zone}`,
    () => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }),
  )

export function Cell({ format: shape, value, locale, currency = 'USD', timeZone, messages }: CellProps) {
  locale ??= messages.locale

  switch (shape) {
    case 'money':
      return value === null || value === undefined || value === '' ? null : (
        <span className="tabular-nums">{money(locale, currency).format(Number(value))}</span>
      )
    case 'badge':
      return value === null || value === undefined || value === '' ? null : (
        <span className="flex max-w-xs flex-wrap gap-1">
          {(Array.isArray(value) ? value : [value]).map((one) => (
            <Badge key={String(one)} variant="outline">
              {String(one)}
            </Badge>
          ))}
        </span>
      )
    case 'color':
      return value === null || value === undefined || value === '' ? null : (
        <span className="flex items-center gap-2">
          <span aria-hidden className="size-4 shrink-0 rounded border" style={{ backgroundColor: String(value) }} />
          <span className="font-mono text-xs">{String(value)}</span>
        </span>
      )
    case 'image': {
      const src = Array.isArray(value) ? value[0] : value

      // The row's title says what it is of, so the picture is not read out.
      return typeof src !== 'string' || src === '' ? null : (
        <img src={src} alt="" loading="lazy" decoding="async" className="size-10 rounded-md border object-cover" />
      )
    }
    case 'boolean':
      return <Badge variant={value ? 'default' : 'outline'}>{value ? messages.yes : messages.no}</Badge>
    case 'date':
    case 'datetime': {
      const at = value instanceof Date ? value : new Date(String(value))
      // A plain date is that day wherever the server is: read as midnight
      // UTC, it is shown in UTC, or a server behind UTC shows the day before.
      const plain = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      // One with no time in it has none to show.
      const written = shape === 'date' || plain ? date : moment

      return Number.isNaN(at.getTime()) ? (
        String(value ?? '')
      ) : (
        <time dateTime={plain ? value : at.toISOString()}>
          {written(locale, plain ? 'UTC' : (timeZone ?? here())).format(at)}
        </time>
      )
    }
  }
}

export function Loading({ kind }: LoadingProps) {
  if (kind === 'menu') return <SidebarMenuSkeleton showIcon />

  return (
    <Busy className="flex flex-col gap-6">
      {(kind === 'dashboard' || kind === 'table' || kind === 'form') && (
        <div className="space-y-2">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-4 w-72" />
        </div>
      )}
      {(kind === 'dashboard' || kind === 'cards') && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-28 rounded-xl" />
          ))}
        </div>
      )}
      {(kind === 'table' || kind === 'rows') && (
        <>
          <Skeleton className="h-8 w-full sm:max-w-xs" />
          <Skeleton className="h-80 w-full rounded-lg" />
        </>
      )}
      {(kind === 'form' || kind === 'fields') && <Skeleton className="h-96 w-full rounded-xl" />}
    </Busy>
  )
}

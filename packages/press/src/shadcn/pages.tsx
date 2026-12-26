import type { ReactNode } from 'react'
import Link from '@rsc-kit/core/Link'
import { Copy, LayoutDashboard, Plus, Table2 } from 'lucide-react'
import { format } from '../admin/messages.js'
import { here } from '../dates.js'
import type {
  BrandProps,
  CellProps,
  DashboardProps,
  FormButtonsProps,
  FormProps,
  IndexButtonsProps,
  PageProps,
  LoadingProps,
  PluginsProps,
  ShellProps,
  BareProps,
} from '../admin/theme.js'
import { Badge } from './components/ui/badge.js'
import { Button } from './components/ui/button.js'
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
import { TooltipProvider } from './components/ui/tooltip.js'
import { FlashToasts } from './flash-toasts.js'
import { InlineCode } from './inline-code.js'
import { QuickCreateLink } from './quick-create.js'
import { Busy, PressMessages } from './messages.js'
import { ModeToggle } from './mode-toggle.js'
import { ActionButton, ManifestForm, SecretField } from './plugin-forms.js'
import { ResourceForm } from './resource-form.js'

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
export function Shell({ title, brand, nav, user, crumbs, modeToggle, messages, children }: ShellProps) {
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
            <SidebarInset>
              <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
                <SidebarTrigger className="-ml-1" />
                <Separator orientation="vertical" className="mr-2 data-vertical:h-4 data-vertical:self-center" />
                {crumbs}
                <div className="ml-auto">{modeToggle && <ModeToggle />}</div>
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
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-1">
        {/* A title still to come - a record's - holds its line meanwhile. */}
        <h1 className="min-h-8 text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {action}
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

  return (
    <div className="flex flex-wrap items-center gap-2">
      {offered.map((action) => (
        // A form each, so it runs before the page has javascript.
        <ActionButton
          key={action.name}
          action={actions!.run.bind(null, action.name)}
          label={action.label}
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
      ))}
      {create &&
        (create.quick ? (
          <QuickCreateLink href={create.href} label={create.label} quick={create.quick} />
        ) : (
          <Button nativeButton={false} render={<Link href={create.href as never} />}>
            <Plus />
            {create.label}
          </Button>
        ))}
    </div>
  )
}

export function Form(form: FormProps) {
  return <ResourceForm {...form} />
}

// Beside the heading, apart from the form: it shows what is saved, so it is
// not a way to submit what is being typed.
export function FormButtons({ preview, duplicate, messages }: FormButtonsProps) {
  if (!preview && !duplicate) return null

  return (
    <div className="flex flex-wrap items-center gap-2">
      {duplicate && (
        <Button variant="outline" nativeButton={false} render={<Link href={duplicate as never} />}>
          <Copy />
          {messages.duplicate}
        </Button>
      )}
      {preview && (
        <ActionButton action={preview} label={messages.preview} busy={messages.opening} variant="outline" leaves />
      )}
    </div>
  )
}

export function Plugins({ description, allowed, review, reviewing, installed, messages }: PluginsProps) {
  return (
    <>
      <Heading title={messages.plugins} description={description} />
      {reviewing && 'problem' in reviewing && (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle>{messages.pluginRefused}</CardTitle>
            <CardDescription>{reviewing.problem}</CardDescription>
          </CardHeader>
        </Card>
      )}
      {reviewing && 'install' in reviewing && (
        <Card className="max-w-2xl">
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
            <Button variant="ghost" size="sm" nativeButton={false} render={<Link href={reviewing.cancel as never} />}>
              {messages.cancel}
            </Button>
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
        <Card className="max-w-2xl">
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

export function Cell({ format: shape, value, locale, currency = 'USD', messages }: CellProps) {
  locale ??= messages.locale

  switch (shape) {
    case 'money':
      return value === null || value === undefined || value === '' ? null : (
        <span className="tabular-nums">{money(locale, currency).format(Number(value))}</span>
      )
    case 'badge':
      return value === null || value === undefined || value === '' ? null : (
        <Badge variant="outline">{String(value)}</Badge>
      )
    case 'boolean':
      return <Badge variant={value ? 'default' : 'outline'}>{value ? messages.yes : messages.no}</Badge>
    case 'date': {
      const at = value instanceof Date ? value : new Date(String(value))
      // A plain date is that day wherever the server is: read as midnight
      // UTC, it is shown in UTC, or a server behind UTC shows the day before.
      const plain = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)

      return Number.isNaN(at.getTime()) ? (
        String(value ?? '')
      ) : (
        <time dateTime={plain ? value : at.toISOString()}>{date(locale, plain ? 'UTC' : here()).format(at)}</time>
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
      {(kind === 'form' || kind === 'fields') && <Skeleton className="h-96 w-full max-w-2xl rounded-xl" />}
    </Busy>
  )
}

'use client'

import { lazy, Suspense, useEffect, useId, useMemo, useState, useTransition } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import Link from '@rsc-kit/core/Link'
import { visit } from '@rsc-kit/core/router'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  Download,
  Eye,
  MoreHorizontal,
  Pencil,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import type { Filter } from '../resource.js'
import type { TableBulkAction, TableProps, TableRowData } from '../admin/theme.js'
import { Button, buttonVariants } from './components/ui/button.js'
import { LinkButton } from './link-button.js'
import { Checkbox } from './components/ui/checkbox.js'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/ui/dropdown-menu.js'
import { Input } from './components/ui/input.js'
import { Short } from './short.js'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './components/ui/table.js'
import { counted, format, nouns } from '../admin/messages.js'
import { useRun } from './refused.js'
import type { Messages } from '../admin/messages.js'

// What only some tables use loads when one does: a filter's select for a
// resource with filters, the confirmation the first time something asks for
// one. The filters have no Suspense boundary, so a server render waits for
// them and the HTML is whole; the dialog is never drawn on the server.
const TableFilter = lazy(() => import('./table-filter.js').then((module) => ({ default: module.TableFilter })))
const ConfirmDialog = lazy(() => import('./table-confirm.js').then((module) => ({ default: module.ConfirmDialog })))
// A row action's input: its form in a sheet, as a quick create's is.
const InputSheet = lazy(() => import('./quick-create.js').then((module) => ({ default: module.QuickCreateSheet })))

/** What is asked before it happens: one row's delete, or an action over the ticked rows. */
export type Confirming =
  { id: string } | { action: TableBulkAction; ids: string[] } | { action: TableBulkAction; row: string }

interface Changes {
  q?: string
  sort?: { key: string; desc: boolean } | null
  page?: number
  filters?: Record<string, string>
}

/**
 * Every resource's table. One component for both modes, so a table looks and
 * behaves the same wherever its rows are searched:
 *
 *   server  the url is the state. Typing, a filter, a header and the pager
 *           each visit a url, the page asks the source for one page, and a
 *           link works with no javascript and can be shared.
 *   client  every row arrived at once; search, filters, sort and the pager
 *           happen here, with no request.
 *
 * Sorting, paging and hiding columns are a few lines over an array, written
 * here rather than taken from a table library that was most of this file's
 * weight in every list page's JavaScript.
 */
export function DataTable({
  mode,
  href,
  columns,
  rows,
  total,
  cursors,
  perPage,
  query,
  filters,
  noun,
  bulk,
  remove,
  removeConfirm,
  rowActions,
  export: exported,
  messages,
}: TableProps) {
  const server = mode === 'server'
  const named = nouns(noun.one, noun.many)
  const [q, setQ] = useState(query.q)
  const [chosen, setChosen] = useState<Record<string, string>>(query.filters)
  // On a phone the filters are behind a button, so the search keeps its line.
  const [filtering, setFiltering] = useState(false)
  const filtersId = useId()
  const urlSort = query.sort ? { key: query.sort, desc: query.dir === 'desc' } : null
  const [sorting, setSorting] = useState(urlSort)
  const [hidden, setHidden] = useState<ReadonlySet<string>>(
    () => new Set(columns.filter((column) => !column.visible).map((column) => column.key)),
  )
  const [pageIndex, setPageIndex] = useState(0)
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  // The dialog stays mounted once asked for, so it can animate closed.
  const [asked, setAsked] = useState(false)
  const [deleting, runDelete] = useRun()
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [running, run] = useRun()
  // The row action whose form is open, and the row it is for. Kept once
  // opened, so the sheet can animate closed.
  const [inputting, setInputting] = useState<{
    action: TableBulkAction
    row: string
    input: NonNullable<TableRowData['inputs']>[string] | undefined
  } | null>(null)
  const [inputOpen, setInputOpen] = useState(false)

  // New rows - another page, a search, the table after an action - start
  // with nothing ticked: a selection is of rows the visitor can see.
  useEffect(() => setSelected(new Set()), [rows])
  const [visiting, startVisit] = useTransition()
  // Typed, and not searched for yet.
  const [waiting, setWaiting] = useState(false)
  // A server-mode table's sort is the url's, except while a visit is on its
  // way: then it is the one asked for, so a filter chosen meanwhile keeps it.
  const sort = server && !visiting ? urlSort : sorting

  const confirm = (next: Confirming) => {
    setAsked(true)
    setConfirming(next)
  }

  // Server mode: the url this state names. Empty values are left out, so a
  // cleared search is the plain list url and not ?q=.
  const urlFor = (changes: Changes) => {
    const next = { q, sort, filters: chosen, page: 1, ...changes }
    const search = new URLSearchParams()

    if (next.q) search.set('q', next.q)
    if (next.sort) search.set('sort', next.sort.key)
    if (next.sort?.desc) search.set('dir', 'desc')
    if (next.page > 1) search.set('page', String(next.page))
    for (const [key, value] of Object.entries(next.filters)) if (value) search.set(key, value)

    const qs = search.toString()

    return qs ? `${href}?${qs}` : href
  }

  /** Every visit the table makes. It carries what is typed, so a search still waiting is not made after it. */
  const go = (url: string, sorted = sort) => {
    setWaiting(false)
    setSorting(sorted)
    startVisit(() => visit(url as never, { replace: true, preserveScroll: true }).catch(() => {}))
  }

  // Typing searches after a pause, not per keystroke; the page resets to the first.
  useEffect(() => {
    if (!waiting) return

    const timer = setTimeout(() => go(urlFor({})), 300)

    return () => clearTimeout(timer)
  }, [waiting, q])

  /** A link of the table's own: a plain click is a visit like the others, any other is the browser's. */
  const follow = (event: MouseEvent, url: string, sorted = sort) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return

    event.preventDefault()
    go(url, sorted)
  }

  // The pager's links are the pages of the list on screen, which is about to
  // be another one. A link still, so the keyboard keeps its place.
  const leaving = visiting || waiting
  const pager = {
    'aria-disabled': leaving || undefined,
    onClick: (event: MouseEvent, url: string) => {
      if (leaving) event.preventDefault()
      else follow(event, url)
    },
  }

  // Client mode: search and filters, then the sort, before the pager takes its page.
  const visible = useMemo(() => {
    if (server) return rows

    const needle = q.trim().toLowerCase()
    const searchable = columns.filter((column) => column.searchable).map((column) => column.key)
    const found = rows.filter(
      (row) =>
        Object.entries(chosen).every(
          ([key, value]) =>
            !value ||
            matches(
              filters.find((filter) => filter.key === key),
              row.values[key],
              value,
            ),
        ) &&
        (!needle ||
          searchable.some((key) =>
            String(row.values[key] ?? '')
              .toLowerCase()
              .includes(needle),
          )),
    )

    if (!sorting) return found

    const { key, desc } = sorting

    return found.sort((a, b) => (desc ? -1 : 1) * compare(a.values[key], b.values[key]))
  }, [server, rows, q, chosen, columns, sorting, filters])

  const pageCount = server
    ? Math.max(1, Math.ceil((total ?? 0) / perPage))
    : Math.max(1, Math.ceil(visible.length / perPage))
  // A search that leaves fewer pages than the one being shown shows the last.
  const index = Math.min(pageIndex, pageCount - 1)
  const pageRows = server ? rows : visible.slice(index * perPage, (index + 1) * perPage)
  const shownColumns = columns.filter((column) => !hidden.has(column.key))

  const onPage = pageRows.map((row) => row.id)
  const ticked = onPage.filter((id) => selected.has(id))
  const allTicked = onPage.length > 0 && ticked.length === onPage.length

  const tick = (ids: string[], on: boolean) =>
    setSelected((current) => {
      const next = new Set(current)

      for (const id of ids) on ? next.add(id) : next.delete(id)

      return next
    })

  const runBulk = (action: TableBulkAction, ids: string[]) =>
    // A refusal keeps the rows ticked, to try again or untick the one in the way.
    run(
      () => bulk?.run(action.name, ids),
      () => setConfirming(null),
      () => setSelected(new Set()),
    )

  const runRow = (action: TableBulkAction, id: string) =>
    run(
      () => rowActions?.run(action.name, id),
      () => setConfirming(null),
    )

  /** The row's own actions, in the order the resource lists them. */
  const offeredTo = (row: TableRowData) =>
    (rowActions?.actions ?? []).filter((action) => row.actions?.includes(action.name))

  const searchable = columns.some((column) => column.searchable)
  const hasActions = rows.some(
    (row) => row.edit || row.view || row.duplicate || row.remove || offeredTo(row).length > 0,
  )
  const page = server ? query.page : index + 1
  const filtersOn = filters.filter((filter) => chosen[filter.key]).length
  // A list paged by cursor may not be counted: then it says nothing of how many.
  const count = server ? total : visible.length

  return (
    <div className="group/table flex flex-col gap-4" aria-busy={visiting || undefined}>
      <div className="flex flex-wrap items-center gap-2">
        {searchable && (
          // A form, so Enter searches and a server-mode search works before
          // the page has javascript: it is a GET of the list url.
          <form
            action={href}
            method="get"
            className="relative min-w-0 flex-1 basis-32 sm:max-w-xs"
            onSubmit={(event) => {
              event.preventDefault()
              // Not again for a search already on its way.
              if (server && (waiting || !visiting)) go(urlFor({}))
            }}
          >
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              name="q"
              type="search"
              placeholder={format(messages.search, named)}
              aria-label={format(messages.searchLabel, named)}
              className="pl-8"
              value={q}
              onChange={(event) => {
                setQ(event.target.value)
                if (server) setWaiting(true)
                else setPageIndex(0)
              }}
            />
          </form>
        )}
        {filters.length > 0 && (
          <>
            <Button
              variant="outline"
              className="sm:hidden"
              aria-expanded={filtering}
              aria-controls={filtersId}
              onClick={() => setFiltering(!filtering)}
            >
              <SlidersHorizontal />
              <span className="sr-only">{messages.filters}</span>
              {filtersOn > 0 && <span className="tabular-nums">{filtersOn}</span>}
            </Button>
            {/* From sm up the wrapper is not a box: each filter sits in the row itself. */}
            <div
              id={filtersId}
              className={`${filtering ? 'grid' : 'hidden'} order-last w-full grid-cols-2 gap-2 sm:contents`}
            >
              {filters.map((filter) => (
                <TableFilter
                  key={filter.key}
                  filter={filter}
                  value={chosen[filter.key] ?? ''}
                  messages={messages}
                  onChange={(value) => {
                    const next = { ...chosen, [filter.key]: value }

                    setChosen(next)
                    if (server) go(urlFor({ filters: next }))
                    else setPageIndex(0)
                  }}
                />
              ))}
            </div>
          </>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" className="ml-auto" />}>
            <Columns3 />
            <span className="hidden sm:inline">{messages.columns}</span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuGroup>
              <DropdownMenuLabel>{messages.showColumns}</DropdownMenuLabel>
              {columns.map((column) => (
                <DropdownMenuCheckboxItem
                  key={column.key}
                  checked={!hidden.has(column.key)}
                  onCheckedChange={(value) =>
                    setHidden((current) => {
                      const next = new Set(current)

                      value ? next.delete(column.key) : next.add(column.key)

                      return next
                    })
                  }
                >
                  {column.label}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {exported && (
          // A plain link: it is a download, which a client-side visit cannot be.
          <a data-slot="button" className={buttonVariants({ variant: 'outline' })} href={exported} download>
            <Download />
            <span className="hidden sm:inline">{messages.export}</span>
          </a>
        )}
      </div>

      {/* Dimmed while the next rows are on their way, after a moment: a quick answer changes nothing but the rows. */}
      <div className="overflow-hidden rounded-lg border transition-opacity delay-100 group-has-[a[data-pending]]/table:opacity-60 group-aria-busy/table:opacity-60">
        <Table>
          <TableHeader className="bg-muted/50">
            <TableRow>
              {bulk && (
                <TableHead className="w-10">
                  <Checkbox
                    aria-label={format(messages.selectPage, named)}
                    checked={allTicked}
                    indeterminate={ticked.length > 0 && !allTicked}
                    disabled={onPage.length === 0}
                    onCheckedChange={() => tick(onPage, !allTicked)}
                  />
                </TableHead>
              )}
              {shownColumns.map((column) => {
                const sorted = sort?.key === column.key ? (sort.desc ? 'desc' : 'asc') : false
                const next = { key: column.key, desc: sorted === 'asc' }
                const Arrow = sorted === 'asc' ? ArrowUp : sorted === 'desc' ? ArrowDown : ArrowUpDown

                return (
                  <TableHead
                    key={column.key}
                    aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}
                  >
                    {!column.sortable ? (
                      column.label
                    ) : server ? (
                      <LinkButton
                        variant="ghost"
                        size="sm"
                        className="-ml-2.5 h-8"
                        href={urlFor({ sort: next }) as never}
                        onClick={(event) => follow(event, urlFor({ sort: next }), next)}
                      >
                        {column.label}
                        <Arrow className={sorted ? undefined : 'text-muted-foreground/60'} />
                      </LinkButton>
                    ) : (
                      <Button variant="ghost" size="sm" className="-ml-2.5 h-8" onClick={() => setSorting(next)}>
                        {column.label}
                        <Arrow className={sorted ? undefined : 'text-muted-foreground/60'} />
                      </Button>
                    )}
                  </TableHead>
                )
              })}
              {hasActions && (
                <TableHead className="w-12">
                  <span className="sr-only">{messages.actions}</span>
                </TableHead>
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageRows.length ? (
              pageRows.map((row) => (
                <TableRow key={row.id} data-state={selected.has(row.id) ? 'selected' : undefined}>
                  {bulk && (
                    <TableCell>
                      <Checkbox
                        aria-label={messages.selectRow}
                        checked={selected.has(row.id)}
                        onCheckedChange={(on) => tick([row.id], on)}
                      />
                    </TableCell>
                  )}
                  {shownColumns.map((column) => (
                    <TableCell key={column.key}>
                      <Short>{row.cells[column.key]}</Short>
                    </TableCell>
                  ))}
                  {hasActions && (
                    <TableCell className="text-right">
                      <RowActions
                        row={row}
                        actions={offeredTo(row)}
                        busy={running}
                        messages={messages}
                        onAction={(action) => {
                          // Its form is what asks: a destructive one with input is not asked twice.
                          if (action.fields && rowActions?.submit) {
                            setInputting({ action, row: row.id, input: row.inputs?.[action.name] })
                            setInputOpen(true)
                          } else if (action.destructive) confirm({ action, row: row.id })
                          else runRow(action, row.id)
                        }}
                        {...(remove && row.remove ? { onDelete: () => confirm({ id: row.id }) } : {})}
                      />
                    </TableCell>
                  )}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  colSpan={shownColumns.length + (hasActions ? 1 : 0) + (bulk ? 1 : 0)}
                  className="h-24 text-center text-muted-foreground"
                >
                  {format(messages.noRecords, named)}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      <div className="flex items-center justify-between gap-2">
        {/* The ticked rows' actions take the count's place, below the table:
            above it they would push the rows down under the next click. */}
        {bulk && ticked.length > 0 ? (
          <div role="toolbar" aria-label={messages.selectedRows} className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">{format(messages.selected, { count: ticked.length })}</span>
            {bulk.actions.map((action) => (
              <Button
                key={action.name}
                size="sm"
                variant={action.destructive ? 'destructive' : 'outline'}
                disabled={running}
                onClick={() => (action.destructive ? confirm({ action, ids: ticked }) : runBulk(action, ticked))}
              >
                {action.name === 'delete' ? <Trash2 /> : action.icon}
                {action.label}
              </Button>
            ))}
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={messages.clearSelection}
              disabled={running}
              onClick={() => setSelected(new Set())}
            >
              <X />
            </Button>
          </div>
        ) : count === null ? (
          <span />
        ) : (
          <p className="text-sm text-muted-foreground">{format(messages.count, counted(count, noun.one, noun.many))}</p>
        )}
        <div className="flex items-center gap-2">
          {!cursors && (
            <span className="text-sm text-muted-foreground">{format(messages.page, { page, pages: pageCount })}</span>
          )}
          {server && cursors ? (
            <>
              <Pager {...pager} to={cursors.prev} label={messages.previousPage}>
                <ChevronLeft />
              </Pager>
              <Pager {...pager} to={cursors.next} label={messages.nextPage}>
                <ChevronRight />
              </Pager>
            </>
          ) : server ? (
            <>
              <Pager {...pager} to={page > 1 ? urlFor({ page: page - 1 }) : null} label={messages.previousPage}>
                <ChevronLeft />
              </Pager>
              <Pager {...pager} to={page < pageCount ? urlFor({ page: page + 1 }) : null} label={messages.nextPage}>
                <ChevronRight />
              </Pager>
            </>
          ) : (
            <>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={messages.previousPage}
                disabled={index === 0}
                onClick={() => setPageIndex(index - 1)}
              >
                <ChevronLeft />
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                aria-label={messages.nextPage}
                disabled={index >= pageCount - 1}
                onClick={() => setPageIndex(index + 1)}
              >
                <ChevronRight />
              </Button>
            </>
          )}
        </div>
      </div>

      {inputting && rowActions?.submit && (
        <Suspense fallback={null}>
          <InputSheet
            key={`${inputting.action.name} ${inputting.row}`}
            quick={{
              title: inputting.action.label,
              submit: inputting.action.label,
              ...(inputting.action.destructive ? { destructive: true } : {}),
              fields: inputting.action.fields ?? [],
              ...(inputting.action.start ? { start: inputting.action.start } : {}),
              action: rowActions.submit.bind(null, inputting.action.name, inputting.row),
              ...(inputting.input?.description ? { description: inputting.input.description } : {}),
            }}
            values={inputting.input?.values ?? {}}
            row={inputting.row}
            open={inputOpen}
            onOpenChange={setInputOpen}
          />
        </Suspense>
      )}

      {asked && (
        <Suspense fallback={null}>
          <ConfirmDialog
            confirming={confirming}
            noun={noun}
            busy={deleting || running}
            messages={messages}
            {...(removeConfirm ? { removeConfirm } : {})}
            onCancel={() => setConfirming(null)}
            onConfirm={() => {
              if (confirming && 'ids' in confirming) return runBulk(confirming.action, confirming.ids)
              if (confirming && 'row' in confirming) return runRow(confirming.action, confirming.row)

              if (confirming)
                runDelete(
                  () => remove?.(confirming.id),
                  () => setConfirming(null),
                )
            }}
          />
        </Suspense>
      )}
    </div>
  )
}

function Pager({
  to,
  label,
  onClick,
  children,
  ...disabled
}: {
  to: string | null
  label: string
  onClick: (event: MouseEvent, to: string) => void
  'aria-disabled'?: true | undefined
  children: ReactNode
}) {
  if (!to) {
    return (
      <Button variant="outline" size="icon-sm" aria-label={label} disabled>
        {children}
      </Button>
    )
  }

  return (
    <LinkButton
      variant="outline"
      size="icon-sm"
      aria-label={label}
      href={to as never}
      onClick={(event) => onClick(event, to)}
      {...disabled}
    >
      {children}
    </LinkButton>
  )
}

function RowActions({
  row,
  actions,
  busy,
  messages,
  onAction,
  onDelete,
}: {
  row: TableRowData
  actions: TableBulkAction[]
  busy: boolean
  messages: Messages
  onAction: (action: TableBulkAction) => void
  onDelete?: () => void
}) {
  // One without an icon lines up with the ones that have one.
  const iconed = !!(row.edit || row.view || row.duplicate || onDelete) || actions.some((action) => action.icon)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={messages.actions} />}>
        <MoreHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {row.edit && (
          <DropdownMenuItem render={<Link href={row.edit as never} />}>
            <Pencil />
            {messages.edit}
          </DropdownMenuItem>
        )}
        {row.view && (
          <DropdownMenuItem render={<Link href={row.view as never} />}>
            <Eye />
            {messages.view}
          </DropdownMenuItem>
        )}
        {row.duplicate && (
          <DropdownMenuItem render={<Link href={row.duplicate as never} />}>
            <Copy />
            {messages.duplicate}
          </DropdownMenuItem>
        )}
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.name}
            disabled={busy}
            // Red is Delete's alone: a destructive one asks, in red.
            {...(iconed && !action.icon ? { inset: true } : {})}
            onClick={() => onAction(action)}
          >
            {action.icon}
            {action.label}
          </DropdownMenuItem>
        ))}
        {(row.edit || row.view || row.duplicate || actions.length > 0) && onDelete && <DropdownMenuSeparator />}
        {onDelete && (
          <DropdownMenuItem variant="destructive" onClick={onDelete}>
            <Trash2 />
            {messages.delete}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * A client-mode table's filter, in the browser, as a source would on the
 * server. A relation's cell holds the related row's title, so its choice is
 * matched by the option's label.
 */
function matches(filter: Filter | undefined, cell: unknown, value: string): boolean {
  if (!filter) return true
  if (filter.type === 'text')
    return String(cell ?? '')
      .toLowerCase()
      .includes(value.toLowerCase())

  if (filter.type === 'dateRange') {
    const day = typeof cell === 'string' && /^\d{4}-\d{2}-\d{2}/.test(cell) ? cell.slice(0, 10) : null
    const [from = '', to = ''] = value.split('..')

    return day !== null && (!from || day >= from) && (!to || day <= to)
  }

  const expected = filter.relation ? filter.options.find((option) => option.value === value)?.label : value

  return String(cell) === expected
}

function compare(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a === null || a === undefined) return 1
  if (b === null || b === undefined) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)

  return String(a).localeCompare(String(b), undefined, { numeric: true })
}

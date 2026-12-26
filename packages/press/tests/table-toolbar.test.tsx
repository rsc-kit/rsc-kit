// The row above a table. On a phone the filters are behind a button, so the
// search, that button and the columns share one line however many there are;
// from sm up the button goes and each filter sits in the row itself.

import { describe, expect, test } from 'bun:test'
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server'
import { english } from '../src/admin/messages'
import type { TableProps } from '../src/admin/theme'
import type { Filter } from '../src/resource'
import { DataTable } from '../src/shadcn/data-table'
import { Cell } from '../src/shadcn/pages'

const filters = [
  { key: 'type', label: 'Type', type: 'select', options: [{ value: 'support', label: 'Support' }] },
  { key: 'status', label: 'Status', type: 'select', options: [{ value: 'open', label: 'Open' }] },
] as Filter[]

/** The table's HTML once its filters, which load lazily, are in it. */
async function drawn(props: Partial<TableProps>, chosen: Record<string, string> = {}): Promise<string> {
  const stream = await renderToReadableStream(
    <DataTable
      mode="client"
      href="/admin/messages"
      columns={[{ key: 'name', label: 'Name', sortable: true, searchable: true, visible: true }]}
      rows={[]}
      total={0}
      perPage={10}
      query={{ q: '', dir: 'asc', page: 1, filters: chosen }}
      filters={filters}
      noun={{ one: 'Message', many: 'Messages' }}
      messages={english}
      {...props}
    />,
  )

  await stream.allReady

  return new Response(stream).text()
}

/** The Filters button's tag and what is in it, or undefined when there is none. */
const button = (html: string) =>
  html.match(/<button[^>]*aria-controls="[^"]*"[^>]*>(?:(?!<\/button>).)*Filters.*?<\/button>/s)?.[0]

test('a cell too long for its column is cut short, with all of it on hover', async () => {
  const long = 'Everything this key may do, one after the other, as nobody would read it'
  const html = await drawn({
    rows: [
      { id: '1', title: 'One', cells: { name: long }, values: { name: long } },
      { id: '2', title: 'Two', cells: { name: 'Ada' }, values: { name: 'Ada' } },
    ] as never,
    total: 2,
  })

  expect(html).toContain(`<span class="block max-w-xs truncate" title="${long}">${long}</span>`)
  expect(html).not.toContain('title="Ada"')
})

test('an array in a badge column is a badge for each', () => {
  const html = renderToStaticMarkup(<Cell format="badge" value={['red', 'blue']} messages={english} />)

  expect(html.match(/data-slot="badge"/g)).toHaveLength(2)
  expect(html).not.toContain('red,blue')
})

describe('the filters above a table', () => {
  test('start closed on a phone, behind a button that names what it opens', async () => {
    const html = await drawn({})
    const opens = button(html)
    const id = opens?.match(/aria-controls="([^"]*)"/)?.[1]
    const box = html.match(new RegExp(`<div id="${id}" class="([^"]*)"`))?.[1]?.split(' ')

    expect(opens).toContain('aria-expanded="false"')
    expect(opens).toMatch(/class="[^"]*sm:hidden/)
    // Hidden on a phone, and no box at all from sm up: the filters are in the row.
    expect(box).toContain('hidden')
    expect(box).toContain('sm:contents')
    expect(html).toContain('aria-label="Type"')
    expect(html).toContain('aria-label="Status"')
  })

  test('are counted on the button while one is chosen', async () => {
    expect(button(await drawn({}))).not.toContain('tabular-nums')
    expect(button(await drawn({}, { type: 'support' }))).toMatch(/tabular-nums">1</)
    expect(button(await drawn({}, { type: 'support', status: 'open' }))).toMatch(/tabular-nums">2</)
  })

  test('have no button when the resource has none', async () => {
    expect(button(await drawn({ filters: [] }))).toBeUndefined()
  })
})

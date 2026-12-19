// A page's heading is the panel's definition - a resource's label and
// description, the words for New and Edit - so it is drawn before anyone is
// asked who the visitor is, and the build stores it in the page's shell. What
// waits on the visitor - the buttons, the rows, a record, a tenant's name -
// arrives in boundaries of its own under it.

import { describe, expect, test } from 'bun:test'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { definePanel } from '../src/admin/panel'
import type { PageProps } from '../src/admin/theme'
import { defineResource } from '../src/resource'
import { memorySource } from '../src/memory'
import { draw, text } from './draw'
import { theme } from './theme'

type Thing = { id: number; name: string }

const form = z.object({ name: z.string() })

function shop(path: string, panelPath = path) {
  const asked: string[] = []
  const headings: PageProps[] = []
  const things = defineResource<Thing>()({
    name: 'things',
    label: 'Things',
    description: 'Everything on the shelf.',
    key: 'id',
    title: 'name',
    source: memorySource<Thing, z.infer<typeof form>>([{ id: 1, name: 'Lamp' }], 'id', (id, values) => ({
      id,
      ...values,
    })),
    table: (col) => [col.text('name')],
    form,
  })
  const panel = definePanel({
    // The heading alone: its slots are boundaries, and are not walked here.
    theme: { ...theme, Page: (props) => (headings.push(props), null) },
    path: panelPath,
    resources: [things],
    authorize: () => (asked.push('authorize'), true),
    user: () => (asked.push('user'), null),
  })

  return { panel, asked, headings }
}

const at = <T,>(url: string, run: () => Promise<T>) =>
  withRequest(new Request(`http://panel.test${url}`), () => withCache(run))

describe("a page's heading", () => {
  test("is the resource's own on a list, a new and an edit page, drawn before the visitor is asked about", async () => {
    const { panel, asked, headings } = shop('/h-pages')
    const params = Promise.resolve({ resource: 'things' })
    const searchParams = Promise.resolve({ dir: 'asc', page: 1 })

    await at('/h-pages/things', () => draw(panel.Index({ params, searchParams } as never)))
    await at('/h-pages/things/new', () => draw(panel.Create({ params, searchParams } as never)))
    await at('/h-pages/things/1', () =>
      draw(panel.Edit({ params: Promise.resolve({ resource: 'things', id: '1' }), searchParams } as never)),
    )

    expect(headings.map((heading) => [heading.title, heading.description])).toEqual([
      ['Things', 'Everything on the shelf.'],
      ['New thing', 'Add a thing to things.'],
      // The record's title is the record's: it waits, in a boundary of its own.
      [expect.anything(), 'Edit this thing.'],
    ])
    expect(asked).toEqual([])
    expect(await at('/h-pages/things/1', () => text(headings[2]!.title))).toBe('Lamp')
  })

  test("is the dashboard's, with no tenancy to name", async () => {
    const { panel, asked, headings } = shop('/h-dash')

    await at('/h-dash', () => draw(panel.Dashboard()))

    expect(headings[0]!.title).toBe('Dashboard')
    expect(typeof headings[0]!.description).toBe('string')
    expect(asked).toEqual([])
  })
})

describe('panel.staticParams', () => {
  test("lists a list page for each of the panel's resources, so each is stored with its heading", () => {
    expect(shop('/h-static').panel.staticParams()).toEqual([{ resource: 'things' }])
  })

  test('lists none under a path with segments, whose urls it cannot know', () => {
    expect(shop('/h-team', '/[team]/h-team').panel.staticParams()).toEqual([])
  })
})

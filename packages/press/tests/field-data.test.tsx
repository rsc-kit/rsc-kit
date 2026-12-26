// Two things a resource says that the panel used to leave to a workaround:
// what a custom field's component needs from the server, and what a delete
// takes with it.

import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { withCache } from '@rsc-kit/core/cache'
import { withRequest } from '@rsc-kit/core/request'
import { draw, handed } from './draw'
import { theme } from './theme'
import { definePanel } from '../src/admin/panel'
import type { FormProps, TableProps } from '../src/admin/theme'
import { defineBlock } from '../src/blocks'
import { defineBlueprint } from '../src/forms/blueprint'
import { memorySource } from '../src/memory'
import { defineResource, settled, withData } from '../src/resource'
import type { CustomFieldProps, FieldData, FieldDataAbout, ResourceDefinition, Tenant } from '../src/resource'
import { CustomField } from '../src/shadcn/field-custom'

type Price = { id: number; name: string; rate: string; secretCost: number }

const acme: Tenant = { id: 'acme', name: 'Acme' }
const form = z.object({ name: z.string(), rate: z.string() })

function RatePicker({ value, data }: CustomFieldProps<string, { rates: string[] }>) {
  return <i data-picked={value}>{data.rates.join(',')}</i>
}

const prices = (data: FieldData, more: Partial<ResourceDefinition<Price, typeof form>> = {}) =>
  defineResource<Price>()({
    name: 'prices',
    key: 'id',
    title: 'name',
    source: memorySource<Price, z.infer<typeof form>>(
      [{ id: 1, name: 'Basic', rate: 'vat', secretCost: 7 }],
      'id',
      (id, values) => ({ id, secretCost: 0, ...values }),
    ),
    table: (col) => [col.text('name')],
    form,
    fields: { rate: { type: 'custom', component: RatePicker, data } },
    ...more,
  })

const panelOf = (path: string, resource: ReturnType<typeof prices>) =>
  definePanel({
    theme,
    path,
    resources: [resource],
    tenancy: { tenants: () => [acme], current: () => acme, switch: () => {} },
  })

const visit = <T,>(url: string, run: () => Promise<T>) =>
  withRequest(new Request(`http://panel.test${url}`), () => withCache(run))

describe("a custom field's data", () => {
  test('is asked with the record and the tenant, and reaches the form as an answer, not a function', async () => {
    const asked: FieldDataAbout[] = []
    const panel = panelOf(
      '/fd-edit',
      prices(async (about) => (asked.push(about), { rates: ['vat', 'gst'] })),
    )
    const props = await visit('/fd-edit/prices/1', () =>
      handed<FormProps>(
        theme.Form,
        createElement(panel.Edit as never, { params: Promise.resolve({ resource: 'prices', id: '1' }) }),
      ),
    )
    const field = props.fields.find((candidate) => candidate.name === 'rate')!

    expect(asked).toEqual([{ record: { id: 1, name: 'Basic', rate: 'vat', secretCost: 7 }, tenant: acme }])
    expect(field.data).toEqual({ rates: ['vat', 'gst'] })
    expect(Object.values(props.values)).not.toContain(7)
  })

  test('is asked with no record for a new one', async () => {
    const asked: FieldDataAbout[] = []
    const panel = panelOf(
      '/fd-new',
      prices((about) => (asked.push(about), { rates: [] })),
    )

    await visit('/fd-new/prices/new', () =>
      draw(
        createElement(panel.Create as never, {
          params: Promise.resolve({ resource: 'prices' }),
          searchParams: Promise.resolve({}),
        }),
      ),
    )

    expect(asked).toEqual([{ record: null, tenant: acme }])
  })

  test('is handed to the component', () => {
    const field = { ...prices(() => null).fields.find(({ name }) => name === 'rate')!, data: { rates: ['vat', 'gst'] } }

    expect(renderToStaticMarkup(<CustomField id="f" field={field} value="vat" error={undefined} />)).toContain(
      '<i data-picked="vat">vat,gst</i>',
    )
  })

  test('is asked inside a block, and still after a condition is settled', async () => {
    const row = defineBlock({
      name: 'row',
      form: z.object({ rate: z.string() }),
      fields: { rate: { type: 'custom', component: RatePicker, data: () => ({ rates: ['vat'] }) } },
      render: () => null,
    })
    const blocky = defineResource<{ id: number; body: unknown[] }>()({
      name: 'blocky',
      key: 'id',
      title: 'id',
      source: memorySource<any, any>([], 'id', (id, values) => ({ id, ...values })),
      table: () => [],
      form: z.object({ body: z.array(z.any()) }),
      fields: { body: { type: 'blocks', blocks: [row] } },
    })
    const drawn = await withData(settled(blocky.fields, { editing: false, facts: {} }), { record: null, tenant: null })

    expect(drawn[0]!.blocks![0]!.fields[0]!.data).toEqual({ rates: ['vat'] })
  })

  test("reaches a blueprint's form on a page of the app's", async () => {
    const BlueprintForm = () => null
    const blueprint = defineBlueprint({
      name: 'fd-rate',
      form: z.object({ rate: z.string() }),
      theme: { BlueprintForm } as never,
      fields: { rate: { type: 'custom', component: RatePicker, data: async () => ({ rates: ['gst'] }) } },
      handle: () => {},
    } as never) as unknown as { Form: (props: object) => null }
    const props = await handed<FormProps>(BlueprintForm, createElement(blueprint.Form, {}))

    expect(props.fields[0]!.data).toEqual({ rates: ['gst'] })
  })

  test('is refused for a field press draws, and when it is not a function', () => {
    const define = (override: object) => () => prices(() => null, { fields: { rate: override } })

    expect(define({ type: 'textarea', data: () => 1 })).toThrow("data is for a custom field's component")
    expect(define({ type: 'custom', component: RatePicker, data: { rates: [] } })).toThrow('data is a function')
  })
})

describe('what a delete asks', () => {
  const tableOf = (path: string, resource: ReturnType<typeof prices>) => {
    const panel = panelOf(path, resource)

    return visit(`${path}/prices`, () =>
      handed<TableProps>(
        theme.Table,
        createElement(panel.Table as never, {
          params: Promise.resolve({ resource: 'prices' }),
          searchParams: Promise.resolve({ dir: 'asc', page: 1 }),
        }),
      ),
    )
  }

  test("is the resource's words where it says them, and press's own where it does not", async () => {
    const said = await tableOf(
      '/dc-said',
      prices(() => null, { deleteConfirm: 'Its invoices keep their amounts.' }),
    )

    expect(said.removeConfirm).toBe('Its invoices keep their amounts.')
    expect(
      await tableOf(
        '/dc-none',
        prices(() => null),
      ),
    ).not.toHaveProperty('removeConfirm')
  })

  test('is not handed to a visitor who may not delete', async () => {
    const table = await tableOf(
      '/dc-no',
      prices(() => null, { deleteConfirm: 'Gone.', can: { delete: false } }),
    )

    expect(table).not.toHaveProperty('removeConfirm')
  })
})

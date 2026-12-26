// What a form's conditions draw before anyone types: a field hidden, greyed
// out, or asked for, as the values it starts with say. The same states are
// read again from the form's controls as the visitor types.

import { describe, expect, test } from 'bun:test'
import { renderToReadableStream, renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { defineBlock } from '../src/blocks'
import { fieldsOf, settled } from '../src/resource'
import { Unseen } from '../src/shadcn/fields'
import { ResourceForm } from '../src/shadcn/resource-form'

const invoice = z.object({
  method: z.string(),
  due: z.string().optional(),
  card: z.string().optional(),
  memo: z.string().optional(),
})
const fields = fieldsOf(invoice, {
  due: { required: { when: 'method', is: 'send' } },
  card: { disabled: { when: 'method', is: 'send' } },
  memo: { visible: { all: [{ when: 'method', is: 'send' }, { when: 'due' }] } },
})
const draw = (values: Record<string, unknown>) =>
  renderToStaticMarkup(
    <ResourceForm
      action={async () => undefined}
      fields={fields}
      values={values}
      submit="Save"
      cancel="/admin/invoices"
    />,
  )
/** The opening tag of the fieldset around a field's control. */
const around = (html: string, name: string) => {
  const start = html.lastIndexOf('<fieldset', html.indexOf(`name="${name}"`))

  return html.slice(start, html.indexOf('>', start) + 1)
}
const control = (html: string, name: string) =>
  /<input[^>]*name="([^"]+)"[^>]*>/g.exec(html.slice(html.indexOf(`field-${name}"`) - 200))?.[0] ?? ''

describe('a form drawn with conditions', () => {
  test('asks for a field while its condition holds, and not otherwise', () => {
    expect(control(draw({ method: 'send' }), 'due')).toContain('required')
    expect(control(draw({ method: 'charge' }), 'due')).not.toContain('required')
  })

  test('greys out a disabled field without hiding it', () => {
    const disabled = around(draw({ method: 'send' }), 'card')

    expect(disabled).toContain('disabled')
    expect(disabled).not.toContain('hidden')
    expect(around(draw({ method: 'charge' }), 'card')).not.toContain('disabled')
  })

  test('shows what a field locked on an edit asks for, by what the record has', () => {
    const link = fieldsOf(invoice, {
      method: { disabled: { editing: true } },
      memo: { visible: { when: 'method', is: 'send' } },
    })
    const memo = (editing: boolean, method: string) =>
      around(
        renderToStaticMarkup(
          <ResourceForm
            action={async () => undefined}
            fields={settled(link, { editing, facts: {} })}
            values={{ method }}
            submit="Save"
            cancel="/admin/invoices"
          />,
        ),
        'memo',
      )

    expect(memo(true, 'send')).not.toContain('hidden')
    expect(memo(true, 'charge')).toContain('hidden')
  })

  test('hides a field until all of its condition holds', () => {
    expect(around(draw({ method: 'send' }), 'memo')).toContain('hidden')
    expect(around(draw({ method: 'send', due: '2027-01-01' }), 'memo')).not.toContain('hidden')
  })
})

describe('a block drawn with conditions', () => {
  const figure = defineBlock({
    name: 'figure',
    form: z.object({ style: z.string(), caption: z.string().optional(), credit: z.string().optional() }),
    fields: {
      caption: { visible: { when: 'style', is: 'photo' } },
      credit: { required: { when: 'style', is: 'photo' } },
    },
    render: () => null,
  })
  const page = z.object({ body: z.array(z.object({ type: z.string(), data: z.record(z.string(), z.unknown()) })) })
  const fields = fieldsOf(page, { body: { blocks: [figure] } })
  // The blocks field is loaded lazily: wait for all of it.
  const drawn = renderToReadableStream(
    <ResourceForm
      action={async () => undefined}
      fields={fields}
      values={{
        body: [
          { type: 'figure', data: { style: 'photo' } },
          { type: 'figure', data: { style: 'plain' } },
        ],
      }}
      submit="Save"
      cancel="/admin/pages"
    />,
  ).then(async (stream) => (await stream.allReady, new Response(stream).text()))

  test("reads its own fields, not another block's", async () => {
    const html = await drawn

    expect(around(html, 'body.0.caption')).not.toContain('hidden')
    expect(around(html, 'body.1.caption')).toContain('hidden')
  })

  test('asks for a field as its own block says', async () => {
    const html = await drawn

    expect(control(html, 'body.0.credit')).toContain('required')
    expect(control(html, 'body.1.credit')).not.toContain('required')
  })
})

test('a refusal of a hidden field is said, and one on screen is left to the field', () => {
  const states = {
    hidden: new Set(['memo']),
    disabled: new Set<string>(),
    required: new Set<string>(),
    withheld: new Map(),
  }
  const said = (refused: string) =>
    renderToStaticMarkup(
      <Unseen fields={fields} states={states} error={(name) => (name === refused ? 'Not this one.' : undefined)} />,
    )

  expect(said('memo')).toContain('Memo: Not this one.')
  expect(said('due')).toBe('')
})

test('a placeholder is drawn in the empty control', () => {
  const html = renderToStaticMarkup(
    <ResourceForm
      action={async () => undefined}
      fields={fieldsOf(z.object({ name: z.string() }), { name: { placeholder: 'Ground shipping' } })}
      values={{}}
      submit="Save"
      cancel="/admin/rates"
    />,
  )

  expect(control(html, 'name')).toContain('placeholder="Ground shipping"')
})

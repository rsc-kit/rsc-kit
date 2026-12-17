// What a form's conditions draw before anyone types: a field hidden, greyed
// out, or asked for, as the values it starts with say. The same states are
// read again from the form's controls as the visitor types.

import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import * as z from 'zod'
import { fieldsOf } from '../src/resource'
import { ResourceForm } from '../src/shadcn/resource-form'

const invoice = z.object({ method: z.string(), due: z.string().optional(), card: z.string().optional(), memo: z.string().optional() })
const fields = fieldsOf(invoice, {
  due: { required: { when: 'method', is: 'send' } },
  card: { disabled: { when: 'method', is: 'send' } },
  memo: { visible: { all: [{ when: 'method', is: 'send' }, { when: 'due' }] } },
})
const draw = (values: Record<string, unknown>) => renderToStaticMarkup(<ResourceForm action={async () => undefined} fields={fields} values={values} submit="Save" cancel="/admin/invoices" />)
/** The opening tag of the fieldset around a field's control. */
const around = (html: string, name: string) => {
  const start = html.lastIndexOf('<fieldset', html.indexOf(`name="${name}"`))

  return html.slice(start, html.indexOf('>', start) + 1)
}
const control = (html: string, name: string) => /<input[^>]*name="(\w+)"[^>]*>/g.exec(html.slice(html.indexOf(`id="field-${name}"`) - 200))?.[0] ?? ''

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

  test('hides a field until all of its condition holds', () => {
    expect(around(draw({ method: 'send' }), 'memo')).toContain('hidden')
    expect(around(draw({ method: 'send', due: '2027-01-01' }), 'memo')).not.toContain('hidden')
  })
})

import { describe, expect, test } from 'bun:test'
import { renderToString } from 'react-dom/server'
import type { CustomFieldProps, Field } from '../src/resource'
import { CustomField } from '../src/shadcn/field-custom'
import { FormFields } from '../src/shadcn/record-key'

function Heading({ values }: CustomFieldProps<string>) {
  return <p>{`About ${String(values.name)}, ${typeof values.stock}`}</p>
}

const field = (name: string, type: Field['type'], extra: Partial<Field> = {}): Field =>
  ({ name, label: name, type, required: false, ...extra }) as Field

describe("a custom field's values", () => {
  test('are what the form opened with until the form is in the page', () => {
    const fields = [field('name', 'text'), field('stock', 'number'), field('blurb', 'custom', { component: Heading })]
    const html = renderToString(
      <FormFields value={{ fields, values: { name: 'Desk lamp', stock: 7 } }}>
        <CustomField id="blurb" field={fields[2]!} value={undefined} error={undefined} />
      </FormFields>,
    )

    expect(html).toContain('About Desk lamp, number')
  })
})

import { describe, expect, test } from 'bun:test'
import { createRef } from 'react'
import { renderToString } from 'react-dom/server'
import { FormValues, useFormValues } from '../src/client'
import type { Field } from '../src/resource'

const field = (name: string, type: Field['type'] = 'text'): Field => ({ name, label: name, type, required: false }) as Field

function Shows() {
  const { name, stock } = useFormValues<{ name: string; stock: number }>()

  return <p>{`${name} ${stock}`}</p>
}

describe('useFormValues()', () => {
  test('is what the form opened with before the form is in the page, and on the server', () => {
    const html = renderToString(
      <FormValues form={createRef()} fields={[field('name'), field('stock', 'number')]} values={{ name: 'Desk lamp', stock: 7 }}>
        <Shows />
      </FormValues>,
    )

    expect(html).toContain('Desk lamp 7')
  })

  test('is only for a component inside a press form', () => {
    expect(() => renderToString(<Shows />)).toThrow('useFormValues() is only for a component inside a press form')
  })
})

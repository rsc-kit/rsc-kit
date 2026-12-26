// The controls a form or a table is about to draw are named by the server, so
// the browser loads them at once rather than finding each as it renders.

import { describe, expect, test } from 'bun:test'
import type { Field, Filter } from '../src/resource'
import { filterParts, formParts } from '../src/shadcn/parts'

const names = (parts: unknown[]) => parts.map((part) => (part as { name: string }).name).sort()
const field = (name: string, type: Field['type'], more: Partial<Field> = {}): Field =>
  ({ name, type, label: name, ...more }) as Field
const many = Array.from({ length: 51 }, (_, i) => ({ value: String(i), label: String(i) }))

describe('the parts of a form', () => {
  test('are each kind of control it draws, once, and none for a text field', () => {
    expect(names(formParts([field('a', 'text'), field('b', 'textarea')]))).toEqual([])
    expect(names(formParts([field('a', 'number'), field('b', 'number'), field('c', 'toggle')]))).toEqual([
      'NumberControl',
      'SwitchControl',
    ])
  })

  test('include the search of a select with more than it lists', () => {
    expect(names(formParts([field('a', 'select', { options: many.slice(1) })]))).toEqual(['SelectControl'])
    expect(names(formParts([field('a', 'select', { options: many })]))).toEqual(['Picker', 'SelectControl'])
    expect(names(formParts([field('a', 'select', { options: many, multiple: true })]))).toEqual([
      'MultiplePicker',
      'SelectControl',
    ])
  })

  test("include a list's own fields", () => {
    const list = field('rows', 'list', {
      blocks: [{ name: 'row', label: 'Row', fields: [field('on', 'toggle')] }],
    } as never)

    expect(names(formParts([list]))).toEqual(['BlocksField', 'SwitchControl'])
  })
})

test('a table names its filters, and their search when one has more than it lists', () => {
  const filter = (options: typeof many) => ({ key: 'status', label: 'Status', options }) as unknown as Filter

  expect(filterParts([])).toEqual([])
  expect(names(filterParts([filter(many.slice(1))]))).toEqual(['TableFilter'])
  expect(names(filterParts([filter(many)]))).toEqual(['Picker', 'TableFilter'])
})

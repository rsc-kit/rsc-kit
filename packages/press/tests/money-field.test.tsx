import { describe, expect, test } from 'bun:test'
import { renderToString } from 'react-dom/server'
import { z } from 'zod'
import { fieldsOf, parse } from '../src/resource.js'
import { shifted } from '../src/money.js'
import { MoneyControl } from '../src/shadcn/field-money.js'

const form = (entries: Record<string, string>) => {
  const data = new FormData()

  for (const [name, value] of Object.entries(entries)) data.append(name, value)

  return data
}

const schema = z.object({
  currency: z.enum(['usd', 'jpy', 'kwd']).optional(),
  amount: z.number().int().min(50),
})
const fields = fieldsOf(schema, { amount: { type: 'money', currency: { field: 'currency' }, minorUnits: true } })

describe('a money field', () => {
  test('is saved in the smallest unit of the currency beside it', async () => {
    const save = (amount: string, currency: string) =>
      parse({ schema, fields }, form({ amount, currency }), { current: null })

    expect(await save('12.34', 'usd')).toMatchObject({ ok: true, values: { amount: 1234 } })
    expect(await save('1.1', 'usd')).toMatchObject({ values: { amount: 110 } })
    expect(await save('1200', 'jpy')).toMatchObject({ values: { amount: 1200 } })
    expect(await save('1.234', 'kwd')).toMatchObject({ values: { amount: 1234 } })
  })

  test('an amount finer than the currency, below the limit, or in no currency is refused', async () => {
    const save = (entries: Record<string, string>) => parse({ schema, fields }, form(entries), { current: null })

    for (const entries of [
      { amount: '12.345', currency: 'usd' },
      { amount: '0.49', currency: 'usd' },
      { amount: '12.34', currency: '' },
      { amount: '12.34', currency: 'not one' },
    ])
      expect(await save(entries)).toMatchObject({ ok: false, errors: { amount: [expect.any(String)] } })
  })

  test("a currency that cannot be changed is the record's, whatever a post says", async () => {
    const locked = fieldsOf(schema, {
      currency: { disabled: { editing: true } },
      amount: { type: 'money', currency: { field: 'currency' }, minorUnits: true },
    })
    const current = { currency: 'jpy', amount: 900 }

    expect(await parse({ schema, fields: locked }, form({ amount: '1200' }), { current })).toMatchObject({
      values: { amount: 1200 },
    })
    expect(
      await parse({ schema, fields: locked }, form({ amount: '1200', currency: 'usd' }), { current }),
    ).toMatchObject({ values: { amount: 1200 } })
  })

  test("in a list each row's amount is in the row's currency", async () => {
    const prices = z.object({ prices: z.array(schema) })
    const fields = fieldsOf(prices, {
      prices: {
        fields: { amount: { type: 'money', currency: { field: 'currency' }, minorUnits: true } },
      },
    })

    expect(
      await parse(
        { schema: prices, fields },
        form({
          'prices.0.$type': 'row',
          'prices.0.currency': 'usd',
          'prices.0.amount': '5',
          'prices.1.$type': 'row',
          'prices.1.currency': 'jpy',
          'prices.1.amount': '500',
        }),
        { current: null },
      ),
    ).toMatchObject({ ok: true, values: { prices: [{ amount: 500 }, { amount: 500 }] } })
  })

  test('kept as it is written when it is not in minor units', async () => {
    const schema = z.object({ price: z.number() })
    const fields = fieldsOf(schema, { price: { type: 'money', currency: 'USD' } })

    expect(await parse({ schema, fields }, form({ price: '12.34' }), { current: null })).toMatchObject({
      values: { price: 12.34 },
    })
  })

  test('is drawn as it is written, beside its currency, before any JavaScript', () => {
    const input = (value: unknown, currency: string) =>
      renderToString(<MoneyControl id="amount" field={fields[1]!} value={value} currency={currency} invalid={false} />)

    const dollars = input(1200, 'usd')

    expect(dollars).toContain('value="12"')
    expect(dollars).toContain('min="0.5"')
    expect(dollars).toContain('step="0.01"')
    expect(dollars).toContain('>USD<')
    expect(input(1200, 'jpy')).toContain('value="1200"')
    expect(input(undefined, '')).toContain('value=""')
  })

  test('says what is wrong with its definition', () => {
    const one = (override: object) => () => fieldsOf(z.object({ price: z.number() }), { price: override })

    expect(one({ type: 'money' })).toThrow('needs currency')
    expect(one({ type: 'money', currency: 'dollars' })).toThrow('not a currency code')
    expect(one({ type: 'money', currency: { field: 'currency' } })).toThrow('no other field of that name')
    expect(one({ minorUnits: true })).toThrow('has no currency or minorUnits')
  })

  test('moves the point without the errors of multiplying', () => {
    expect(shifted('1.1', 2)).toBe(110)
    expect(shifted(1234, -2)).toBe(12.34)
    expect(shifted('1e3', 2)).toBe(100000)
  })
})

import { describe, expect, test } from 'bun:test'
import { renderToString } from 'react-dom/server'
import { z } from 'zod'
import { fieldsOf, parse } from '../src/resource.js'
import { shifted } from '../src/money.js'
import { english } from '../src/admin/messages.js'
import { browserCheck } from '../src/shadcn/browser-check.js'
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

  test("a row's amount can be in the currency of the form it is in", async () => {
    const invoice = z.object({
      currency: z.enum(['usd', 'jpy']).optional(),
      lines: z.array(z.object({ amount: z.number().int() })),
    })
    const overrides = {
      lines: { fields: { amount: { type: 'money', currency: { form: 'currency' }, minorUnits: true } } },
    } as const
    const lines = { 'lines.0.$type': 'row', 'lines.0.amount': '12' }
    const fields = fieldsOf(invoice, overrides)

    for (const [currency, amount] of [
      ['usd', 1200],
      ['jpy', 12],
    ] as const)
      expect(await parse({ schema: invoice, fields }, form({ currency, ...lines }), { current: null })).toMatchObject({
        ok: true,
        values: { lines: [{ amount }] },
      })

    // One that cannot be changed is the record's, whatever a post says.
    expect(
      await parse(
        {
          schema: invoice,
          fields: fieldsOf(invoice, { ...overrides, currency: { disabled: { editing: true } } }),
        },
        form({ currency: 'usd', ...lines }),
        { current: { currency: 'jpy', lines: [] } },
      ),
    ).toMatchObject({ values: { lines: [{ amount: 12 }] } })
  })

  test("a row's currency from the form is one the form has, and only for a row", () => {
    const amount = { type: 'money', currency: { form: 'currency' } } as const

    expect(() =>
      fieldsOf(z.object({ lines: z.array(z.object({ amount: z.number() })) }), { lines: { fields: { amount } } }),
    ).toThrow("in the currency of the form's currency")
    expect(() => fieldsOf(z.object({ currency: z.string(), amount: z.number() }), { amount })).toThrow(
      "{ field: 'currency' }",
    )
  })

  test('the browser reads an amount in the currency nobody can change, which a form does not post', async () => {
    const fields = fieldsOf(z.object({ currency: z.string(), amount: z.number().int() }), {
      currency: { disabled: { when: 'amount' } },
      amount: { type: 'money', currency: { field: 'currency' }, minorUnits: true },
    } as never)
    const check = (held?: () => FormData) =>
      browserCheck(
        {
          editing: true,
          schema: { type: 'object', properties: { amount: { type: 'integer' } } },
        } as never,
        () => form({ amount: '12.34' }),
        fields,
        english,
        held,
      )

    const shown = () => form({ amount: '12.34', currency: 'usd' })

    expect(await check(shown)['~standard'].validate({})).not.toHaveProperty('issues')
    // Without them the amount is in no currency, so this would say a number is not one.
    expect(await check()['~standard'].validate({})).toHaveProperty('issues')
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

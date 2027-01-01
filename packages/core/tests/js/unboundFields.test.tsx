/**
 * defaultValues with a value, and a plain input that starts blank beside it.
 */

import { registerDom } from './dom'

registerDom()

import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import Form, { useField, useForm } from '../../src/js/Form'

const action = async () => ({})
const env = import.meta.env as Record<string, string | undefined>
const before = env.DEV

let warn: ReturnType<typeof spyOn>
let unmount = () => {}

beforeEach(() => {
  env.DEV = 'true'
  warn = spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  act(() => unmount())
  warn.mockRestore()
  if (before === undefined) delete env.DEV
  else env.DEV = before
})

async function said(node: ReactNode): Promise<string[]> {
  const root = createRoot(document.body.appendChild(document.createElement('div')))

  unmount = () => root.unmount()
  await act(async () => root.render(node))

  return warn.mock.calls.map((call: unknown[]) => String(call[0]))
}

function Bound({ name }: { name: string }) {
  return <input {...useForm<Record<string, string>>().field(name)} />
}

function Alone({ name }: { name: string }) {
  return <input {...useField(name).field} />
}

test('names the plain fields that start without their value, once', async () => {
  const form = (
    <Form action={action} defaultValues={{ name: 'Ada', billing: { email: 'a@b.c' }, plan: 'pro', about: 'Hi' }}>
      <input name="name" />
      <input name="billing[email]" />
      <textarea name="about" />
      <select name="plan">
        <option value="free">Free</option>
        <option value="pro">Pro</option>
      </select>
    </Form>
  )
  const lines = await said(form)

  expect(lines).toHaveLength(1)
  expect(lines[0]).toContain('defaultValues has a value for name, billing[email], about, plan that')
  expect(lines[0]).toContain("{...field('name')}")

  act(() => unmount())
  expect(await said(form)).toHaveLength(1)
})

test('says nothing about a field that is bound, filled itself, or has nothing to show', async () => {
  const lines = await said(
    <Form
      action={action}
      defaultValues={{ a: 'x', b: 'x', c: 3, d: 'x', e: 'x', f: '', g: null, h: true, i: 'later', j: 'pro' }}
    >
      {({ field }) => (
        <>
          <input {...field('a')} />
          <Bound name="b" />
          <Alone name="c" />
          <input name="d" defaultValue="mine" />
          <input type="hidden" name="e" value="x" />
          <input name="f" />
          <input name="g" />
          <input type="checkbox" name="h" />
          <select {...field('i')}>
            <option value="now">Now</option>
          </select>
          <select name="j" defaultValue="pro">
            <option value="free">Free</option>
            <option value="pro">Pro</option>
          </select>
          <input name="other" />
        </>
      )}
    </Form>,
  )

  expect(lines).toEqual([])
})

test('says nothing outside development', async () => {
  env.DEV = ''

  const lines = await said(
    <Form action={action} defaultValues={{ quiet: 'Ada' }}>
      <input name="quiet" />
    </Form>,
  )

  expect(lines).toEqual([])
})

/**
 * useField() in the server's html.
 *
 * It rendered every field empty there, whatever the form started with, so an
 * edit form showed blanks until its javascript arrived - and kept them without.
 */

import { registerDom } from './dom'

registerDom()

import { act, Suspense, use, type ReactNode } from 'react'
import { createRoot, hydrateRoot } from 'react-dom/client'
import { renderToReadableStream, renderToString } from 'react-dom/server.browser'
import { afterEach, expect, spyOn, test } from 'bun:test'
import Form, { useField, useFormStore } from '../../src/js/Form'
import type { FormStore } from '../../src/js/formStore'

const action = async () => ({})

const renders: string[] = []

function Input({ name, store }: { name: string; store?: FormStore }) {
  const { field } = useField(name, store)

  renders.push(`${name}=${field.value}`)

  // And as text: React does not compare an input's value as it hydrates.
  return (
    <>
      <input {...field} />
      <b>{field.value}</b>
    </>
  )
}

const values = (html: string) => [...html.matchAll(/value="([^"]*)"/g)].map((match) => match[1])

const edit = (
  <Form action={action} defaultValues={{ name: 'Ada', billing: { email: 'ada@example.com' }, seats: 3 }}>
    <Input name="name" />
    <Input name="billing.email" />
    <Input name="seats" />
    <Input name="unknown" />
  </Form>
)

test("is what the form starts with, in the server's html", () => {
  expect(values(renderToString(edit))).toEqual(['Ada', 'ada@example.com', '3', ''])
})

test('reads a store made above the form there too', () => {
  function Page() {
    const store = useFormStore({ title: 'Draft' })

    return (
      <>
        <Input name="title" store={store} />
        <Form action={action} store={store}>
          <Input name="title" />
        </Form>
      </>
    )
  }

  expect(values(renderToString(<Page />))).toEqual(['Draft', 'Draft'])
})

let logged: { mockRestore(): void } | undefined

afterEach(() => logged?.mockRestore())

async function hydrated(tree: ReactNode, html: string, before?: (host: HTMLElement) => void) {
  const host = document.createElement('div')
  const errors: unknown[] = []

  host.innerHTML = html
  document.body.append(host)
  before?.(host)
  renders.length = 0

  // An attribute that differs is only logged, not reported as recoverable.
  logged = spyOn(console, 'error').mockImplementation((...args) => {
    // The server's renderer and the browser's share this process, here only.
    if (!String(args[0]).startsWith('Detected multiple renderers')) errors.push(args)
  })

  await act(async () => void hydrateRoot(host, tree, { onRecoverableError: (error) => errors.push(error) }))

  return { host, errors }
}

test('hydrates without a mismatch, and without a blank in between', async () => {
  const { host, errors } = await hydrated(edit, renderToString(edit))

  expect(errors).toEqual([])
  expect([...host.querySelectorAll('input')].map((input) => input.value)).toEqual(['Ada', 'ada@example.com', '3', ''])
  expect(renders.filter((line) => line.startsWith('name='))).not.toContain('name=')
})

test('a part hydrated after the value changed matches its html, then shows the change', async () => {
  let arrive = () => {}
  let waiting: Promise<void> | null = null
  let change: (next: string) => void = () => {}

  function Late({ children }: { children: ReactNode }) {
    if (waiting) use(waiting)

    return children
  }

  function Early() {
    change = useField('name').field.onChange

    return null
  }

  const tree = (
    <Form action={action} defaultValues={{ name: 'Ada' }}>
      <Early />
      <Suspense fallback={null}>
        <Late>
          <Input name="name" />
        </Late>
      </Suspense>
    </Form>
  )
  const stream = await renderToReadableStream(tree)
  await stream.allReady
  const html = await new Response(stream).text()

  expect(values(html)).toEqual(['Ada'])

  waiting = new Promise((resolve) => (arrive = resolve))

  const { host, errors } = await hydrated(tree, html)

  await act(async () => change('Grace'))
  await act(async () => arrive())

  expect(errors).toEqual([])
  expect(host.querySelector('input')!.value).toBe('Grace')
  expect(host.querySelector('b')!.textContent).toBe('Grace')
})

test('what was typed before the javascript arrived is kept, by field() and useField()', async () => {
  const tree = (
    <Form
      action={action}
      defaultValues={{
        name: 'Ada',
        billing: { email: 'ada@example.com' },
        plan: 'free',
        seats: 3,
        left: 'alone',
        note: '',
      }}
    >
      {({ field }) => (
        <>
          <input {...field('name')} />
          <Input name="billing.email" />
          <select {...field('plan')}>
            <option>free</option>
            <option>pro</option>
          </select>
          <textarea {...field('note')} />
          <input {...field('left')} />
          <output>{typeof field('seats').value}</output>
          <input type="hidden" name="seats" value={field('seats').value} />
        </>
      )}
    </Form>
  )
  const { host, errors } = await hydrated(tree, renderToString(tree), (at) => {
    at.querySelector<HTMLInputElement>('[name=name]')!.value = 'Grace'
    at.querySelector<HTMLInputElement>('[name="billing.email"]')!.value = 'grace@example.com'
    at.querySelector('select')!.value = 'pro'
    at.querySelector('textarea')!.value = 'hi'
  })
  const shown = (name: string) => host.querySelector<HTMLInputElement>(`[name="${name}"]`)!.value

  expect(errors).toEqual([])
  expect(shown('name')).toBe('Grace')
  expect(shown('billing.email')).toBe('grace@example.com')
  expect(host.querySelector('b')!.textContent).toBe('grace@example.com')
  expect(shown('plan')).toBe('pro')
  expect(shown('note')).toBe('hi')
  expect(shown('left')).toBe('alone')
  // Not touched, so still the number it was given rather than its text.
  expect(host.querySelector('output')!.textContent).toBe('number')
})

test('a form made in the browser starts from its defaults, whatever its select shows first', async () => {
  const host = document.createElement('div')
  document.body.append(host)

  await act(async () =>
    createRoot(host).render(
      <Form action={action} defaultValues={{ plan: 'pro' }}>
        {({ field }) => (
          <select {...field('plan')}>
            <option>free</option>
            <option>pro</option>
          </select>
        )}
      </Form>,
    ),
  )

  expect(host.querySelector('select')!.value).toBe('pro')
})

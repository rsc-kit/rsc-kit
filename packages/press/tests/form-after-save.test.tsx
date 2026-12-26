import { afterAll, beforeAll, expect, test } from 'bun:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act, useState } from 'react'
import { z } from 'zod'
import { fieldsOf } from '../src/resource.js'

// Every file here runs in one process, and the others render on the server:
// the document is there for this file and no longer.
beforeAll(() => {
  GlobalRegistrator.register({ url: 'https://example.test/' })
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

afterAll(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: false })
  await GlobalRegistrator.unregister()
})

const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)))

test('a save that stays on the page leaves the form on what was saved', async () => {
  const { createRoot } = await import('react-dom/client')
  const { ResourceForm } = await import('../src/shadcn/resource-form.js')
  const fields = fieldsOf(z.object({ price: z.number() }), {})
  const posts: unknown[] = []

  // As afterSave: 'edit' does: the page comes back with the record as stored.
  function Page() {
    const [price, setPrice] = useState(12)

    return (
      <ResourceForm
        action={async (form) => {
          posts.push(form.get('price'))
          setPrice(Number(form.get('price')))
        }}
        fields={fields}
        values={{ price }}
        submit="Save"
        cancel="/"
      />
    )
  }

  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<Page />))
  await wait(50)

  const price = () => host.querySelector<HTMLInputElement>('input[name=price]')!
  const shown = () => host.querySelector<HTMLInputElement>('input[id$="field-price"]')!
  const save = async () => {
    await act(async () => host.querySelector<HTMLButtonElement>('button[type=submit]')!.click())
    await wait(50)
  }

  expect(price().value).toBe('12')

  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(shown(), '19.99')
    shown().dispatchEvent(new Event('input', { bubbles: true }))
  })
  await save()

  expect(posts).toEqual(['19.99'])
  expect(price().value).toBe('19.99')
  expect(shown().value).toBe('19.99')

  // And again: the old value does not go back.
  await save()
  expect(posts).toEqual(['19.99', '19.99'])

  await act(async () => root.unmount())
  host.remove()
})

test("a destructive action's sheet has a destructive button, and another's does not", async () => {
  const { createRoot } = await import('react-dom/client')
  const { ResourceForm } = await import('../src/shadcn/resource-form.js')
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  const drawnWith = async (destructive: boolean) => {
    await act(async () =>
      root.render(
        <ResourceForm
          action={async () => {}}
          fields={fieldsOf(z.object({ when: z.string() }), {})}
          values={{}}
          submit="Stop"
          destructive={destructive}
          sheet={{ onCancel: () => {}, onSuccess: () => {} }}
        />,
      ),
    )

    return host.querySelector('button[type=submit]')!.className
  }

  expect(await drawnWith(true)).toContain('text-destructive')
  expect(await drawnWith(false)).not.toContain('text-destructive')

  await act(async () => root.unmount())
  host.remove()
})

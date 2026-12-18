// What the forms audit found, each as the test that failed before its fix.
import { registerDom } from './dom'
registerDom()
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'bun:test'
import Form from '../../src/js/Form'
import { Honeypot } from '../../src/js/Honeypot'
import { useAction } from '../../src/js/useAction'
import { z } from 'zod'

const mount = async (node: React.ReactNode) => {
  const host = document.createElement('div')
  document.body.append(host)
  await act(async () => {
    createRoot(host).render(node)
  })
  return host
}
const FE = () => (window as any).FocusEvent
const leave = (input: HTMLElement, next: HTMLElement) =>
  act(async () => {
    input.dispatchEvent(new (FE())('focusout', { bubbles: true, relatedTarget: next }))
    await new Promise((r) => setTimeout(r, 5))
  })
const submit = (host: HTMLElement) =>
  act(async () => {
    host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await new Promise((r) => setTimeout(r, 5))
  })
const tick = (ms = 5) =>
  act(async () => {
    await new Promise((r) => setTimeout(r, ms))
  })

const itemsSchema = z.object({
  items: z.array(z.object({ name: z.string().min(3, 'Too short') })),
  address: z.object({ city: z.string().min(3, 'City too short') }),
})

test('a field named with brackets is checked and read under either spelling', async () => {
  let f: any
  const calls: FormData[] = []
  const host = await mount(
    <Form
      action={async (d: FormData) => {
        calls.push(d)
        return {}
      }}
      schema={itemsSchema as never}
    >
      {(s) => {
        f = s
        return (
          <>
            <input name="items[0].name" defaultValue="x" />
            <input name="address[city]" defaultValue="y" />
            <input name="other" />
          </>
        )
      }}
    </Form>,
  )
  const [a, b, c] = [...host.querySelectorAll('input')] as HTMLInputElement[]
  await leave(a, c)
  await leave(b, c)
  expect(f.error('items[0].name')).toBe('Too short')
  expect(f.error('items.0.name')).toBe('Too short')
  expect(f.error('address[city]')).toBe('City too short')
  expect(f.valid('items[0].name')).toBe(false)
  await submit(host)
  expect(f.error('items[0].name')).toBe('Too short')
  expect(calls.length).toBe(0)
})

test('the button pressed is a field of the post', async () => {
  let got: any = null
  const host = await mount(
    <Form
      action={async (d: FormData) => {
        got = Object.fromEntries(d.entries())
        return {}
      }}
    >
      <input name="title" defaultValue="t" />
      <button type="submit" name="intent" value="delete">
        Delete
      </button>
    </Form>,
  )
  const form = host.querySelector('form')!
  const btn = host.querySelector('button')!
  const SE = (window as any).SubmitEvent
  await act(async () => {
    form.dispatchEvent(new SE('submit', { bubbles: true, cancelable: true, submitter: btn }))
    await new Promise((r) => setTimeout(r, 5))
  })
  expect(got.intent).toBe('delete')
})

test('a GET form with a repeated name keeps every value', async () => {
  const seen: string[] = []
  ;(window as any).__rsc_navigate = (p: string) => {
    seen.push(p)
    return Promise.resolve()
  }
  const host = await mount(
    <Form action="/search">
      <input name="tag" defaultValue="react" />
      <input name="tag" defaultValue="vite" />
      <input name="q" defaultValue="x" />
    </Form>,
  )
  await submit(host)
  expect(seen[0]).toBe('/search?tag=react&tag=vite&q=x')
})

test("an older submit's answer does not write over a newer one's", async () => {
  let f: any
  let n = 0
  const order: string[] = []
  const action = async (d: FormData) => {
    const mine = ++n
    await new Promise((r) => setTimeout(r, mine === 1 ? 60 : 5))
    order.push('answer' + mine)
    return mine === 1 ? { validationErrors: { title: ['stale error from submit 1'] } } : {}
  }
  const host = await mount(
    <Form action={action} resetOnSuccess={false}>
      {(s) => {
        f = s
        return <input name="title" defaultValue="t" />
      }}
    </Form>,
  )
  await submit(host)
  await submit(host)
  await tick(120)
  expect(f.error('title')).toBeUndefined()
})

test('a strict schema is not shown the honeypot', async () => {
  let f: any
  let ran = 0
  const host = await mount(
    <Form
      action={async () => {
        ran++
        return {}
      }}
      schema={z.strictObject({ email: z.string().email() }) as never}
    >
      {(s) => {
        f = s
        return (
          <>
            <input name="email" defaultValue="a@b.co" />
            <Honeypot />
          </>
        )
      }}
    </Form>,
  )
  await submit(host)
  expect(ran).toBe(1)
})

test('a transform keeps the honeypot in the post', async () => {
  let got: any = null
  const host = await mount(
    <Form
      action={async (d: FormData) => {
        got = Object.fromEntries(d.entries())
        return {}
      }}
      transform={(d: any) => ({ email: String(d.email).trim() })}
    >
      <input name="email" defaultValue=" a@b.co " />
      <Honeypot />
    </Form>,
  )
  ;(host.querySelector('input[name=homepage]') as HTMLInputElement).value = 'http://spam'
  await submit(host)
  expect(got).toEqual({ email: 'a@b.co', '$rsc:trap': 'homepage', homepage: 'http://spam' })
})

test("useAction: an older call's answer does not replace a newer one's", async () => {
  let api: any
  const action = async (x: number) => {
    await new Promise((r) => setTimeout(r, x === 1 ? 60 : 5))
    return x === 1 ? { serverError: 'old failure' } : { data: 'new' }
  }
  function C() {
    api = useAction(action as never)
    return null
  }
  await mount(<C />)
  await act(async () => {
    api.execute(1)
    api.execute(2)
    await new Promise((r) => setTimeout(r, 120))
  })
  expect(api.result.data).toBe('new')
  expect(api.status).toBe('hasSucceeded')
})

test('useAction: an optimistic update that throws settles as a failure', async () => {
  let api: any
  function C() {
    api = useAction((async () => ({ data: 1 })) as never, {
      optimistic: () => {
        throw new Error('boom')
      },
    })
    return null
  }
  await mount(<C />)
  let settled: any = 'never'
  await act(async () => {
    api.executeAsync().then((r: unknown) => (settled = r))
    await new Promise((r) => setTimeout(r, 30))
  })
  expect(settled).toEqual({ serverError: 'boom' })
})

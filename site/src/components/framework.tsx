'use client'

import { useEffect, useRef, useState } from 'react'

// Every file here was typechecked and built in an app on 0.74.0.
const LIVE = `// stock.section.tsx
async function Stock() {
  const left = await stockLeft('desk-lamp')

  return <p>{left} left</p>
}

const LiveStock = section('stock', Stock, { refreshOn: ['stock'] })

export default LiveStock

// actions.ts
export const buy = publicClient.handler(async () => {
  await sellOne('desk-lamp')
  await changed('stock')
})`

const FORM = `// schema.ts
export const contact = z.object({
  email: z.email('That isn’t an email address.'),
  message: z.string().min(10, 'Say a little more.'),
})

// contact.tsx
<Form action={send} schema={contact}>
  {({ error, pending }) => (
    <>
      <input name="email" />
      <p>{error('email')}</p>
      <textarea name="message" />
      <p>{error('message')}</p>
      <button disabled={pending}>Send</button>
    </>
  )}
</Form>`

const PAGE = `// page.tsx
export default function ShopPage() {
  return (
    <main>
      <h1>The lamp shop</h1>
      <Suspense fallback={<Loading />}>
        <Lamps />
      </Suspense>
    </main>
  )
}

async function Lamps() {
  const lamps = await findProducts('lamp')

  return lamps.map((lamp) => <p key={lamp.name}>{lamp.name}</p>)
}`

const API = `// api/products/route.ts
export const searchParams = z.object({ q: z.string().optional() })

export const mcp = {
  GET: { description: 'Search the products by name' },
} satisfies McpRoute

export async function GET(
  request: Request,
  { searchParams }: RouteContext<'/api/products'>,
) {
  const { q } = await searchParams

  return Response.json(await findProducts(q))
}`

const LAMPS = [
  { name: 'Arc floor lamp', price: 189 },
  { name: 'Desk lamp', price: 49 },
  { name: 'Paper lantern', price: 35 },
  { name: 'Brass wall light', price: 119 },
]

function Tab({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="tab">
      <p>{title}</p>
      <div>{children}</div>
    </div>
  )
}

function Live() {
  const [left, setLeft] = useState(7)

  return (
    <div className="two">
      {['Ada’s browser', 'Sam’s browser'].map((title) => (
        <Tab key={title} title={title}>
          <h3>Desk lamp</h3>
          <p key={left} className="left">
            {left > 0 ? `${left} left` : 'Sold out'}
          </p>
          <button type="button" className="new" onClick={() => setLeft(left > 0 ? left - 1 : 7)}>
            {left > 0 ? 'Buy one' : 'Restock'}
          </button>
        </Tab>
      ))}
    </div>
  )
}

function Contact() {
  const [errors, setErrors] = useState<{ email?: string; message?: string }>({})
  const [sent, setSent] = useState(false)

  return (
    <Tab title="Contact us">
      {sent ? (
        <>
          <h3>Sent</h3>
          <p className="left">Both fields passed.</p>
          <button type="button" className="new" onClick={() => setSent(false)}>
            Write another
          </button>
        </>
      ) : (
        <form
          noValidate
          className="app-form"
          onSubmit={(event) => {
            event.preventDefault()

            const data = new FormData(event.currentTarget)
            const found = {
              ...(/^\S+@\S+\.\S+$/.test(String(data.get('email'))) ? {} : { email: 'That isn’t an email address.' }),
              ...(String(data.get('message')).length >= 10 ? {} : { message: 'Say a little more.' }),
            }

            setErrors(found)
            setSent(!found.email && !found.message)
          }}
        >
          <label className="full">
            Email
            <input name="email" type="email" defaultValue="ada@" aria-invalid={!!errors.email} />
            <span role="alert">{errors.email}</span>
          </label>
          <label className="full">
            Message
            <textarea name="message" rows={3} defaultValue="Hello" aria-invalid={!!errors.message} />
            <span role="alert">{errors.message}</span>
          </label>
          <button className="new">Send</button>
        </form>
      )}
    </Tab>
  )
}

function Streams() {
  const [ready, setReady] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    timer.current = setTimeout(() => setReady(true), 1200)

    return () => clearTimeout(timer.current)
  }, [])

  const load = () => {
    clearTimeout(timer.current)
    setReady(false)
    timer.current = setTimeout(() => setReady(true), 1200)
  }

  return (
    <Tab title="The lamp shop">
      <h3>The lamp shop</h3>
      <ul className="lamps" aria-busy={!ready}>
        {LAMPS.map(({ name, price }) => (
          <li key={name}>
            {ready ? (
              <>
                {name} <span>${price}</span>
              </>
            ) : (
              <i />
            )}
          </li>
        ))}
      </ul>
      <button type="button" className="new" onClick={load}>
        Reload the page
      </button>
    </Tab>
  )
}

function Api() {
  const [q, setQ] = useState('desk')
  const found = LAMPS.filter(({ name }) => name.toLowerCase().includes(q.toLowerCase()))

  return (
    <Tab title="GET /api/products">
      <label className="ask">
        <span>?q=</span>
        <input value={q} onChange={(event) => setQ(event.target.value)} aria-label="q" spellCheck={false} />
      </label>
      <pre aria-live="polite">
        {found.length ? `[\n${found.map((lamp) => `  ${JSON.stringify(lamp)}`).join(',\n')}\n]` : '[]'}
      </pre>
      <p className="left">Claude and ChatGPT can call it too, as the tool get_products.</p>
    </Tab>
  )
}

const TABS = [
  { name: 'Live data', code: LIVE, Shows: Live, says: 'Buy one. Every open tab showing the stock updates.' },
  { name: 'Forms', code: FORM, Shows: Contact, says: 'Send it. The browser and the server check the same schema.' },
  {
    name: 'Pages',
    code: PAGE,
    Shows: Streams,
    says: 'The heading is there at once. The lamps arrive when they’re ready.',
  },
  { name: 'APIs and AI tools', code: API, Shows: Api, says: 'Change the search. One file answers apps and AI alike.' },
]

/** Four things an app needs, as the file you write and what it does. */
export function Framework() {
  const [at, setAt] = useState(0)
  const { code, Shows, says } = TABS[at]!

  return (
    <div className="guards framework">
      <div className="mistakes" role="group" aria-label="What to show">
        {TABS.map(({ name }, i) => (
          <button key={name} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
            {name}
          </button>
        ))}
      </div>
      <div className="wrote">
        <pre>
          <code>
            {code.split('\n').map((line, i) => (
              <span key={i} className={line.startsWith('//') ? 'name' : undefined}>
                {line}
                {'\n'}
              </span>
            ))}
          </code>
        </pre>
      </div>
      <div className="shows">
        <p>{says}</p>
        <Shows key={at} />
      </div>
    </div>
  )
}

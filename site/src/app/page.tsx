/**
 * The landing page, built with the framework it describes.
 *
 * No client component anywhere on it, so the build stores it without the
 * runtime. The switches in the picture are checkboxes, the code is coloured
 * as the page is built, and yellow is kept for one thing: JavaScript that
 * reaches the browser.
 */
import { Building } from '@/components/building'
import { DOCS, Footer, Masthead, REPO } from '@/components/chrome'
import { Code } from '@/components/code'
import products from '@/images/press-products.png'

/** The installed @rsc-kit/core's major.minor, from vite.config.ts. */
declare const __RSC_KIT_VERSION__: string

const PAGE = `import { db } from '@/lib/database'
import { AddToCart } from './add-to-cart'

export default async function Page({ params }: PageProps<'/products/[id]'>) {
  const { id } = await params
  const product = await db.product(id)

  return (
    <article>
      <h1>{product.name}</h1>
      <p>{product.description}</p>
      <AddToCart id={product.id} />
    </article>
  )
}`

const BUTTON = `'use client'

import { useAction } from '@rsc-kit/core/useAction'
import { addToCart } from '@/actions'

export function AddToCart({ id }: { id: string }) {
  const { execute, isPending } = useAction(addToCart)

  return (
    <button disabled={isPending} onClick={() => execute(id)}>
      Add to cart
    </button>
  )
}`

// The resource behind the screenshot, from the app \`--press\` makes.
const RESOURCE = `export const products = defineResource<Product>()({
  name: 'products',
  key: 'id',
  title: 'name',
  description: 'What the shop sells.',
  source: tableSource(table),
  table: (col) => [
    col.text('name').searchable().sortable(),
    col.text('sku').label('SKU').searchable(),
    col.relation('categoryId', 'categories'),
    col.money('price').sortable(),
    col.text('stock').sortable(),
    col.badge('status'),
  ],
  filters: [
    'status',
    { key: 'categoryId', type: 'relation' },
  ],
  form,
  export: true,
})`

type Route = { mark: '○' | '◐' | 'ƒ' | '✗'; url: string; size?: string; note?: string }

// From the example app's build and this site's, verbatim.
const ROUTES: Route[] = [
  { mark: '○', url: '/', size: 'no js', note: 'no client components, so ships no javascript' },
  { mark: '○', url: '/orders', size: '86 kB' },
  { mark: '◐', url: '/locale', size: '86 kB', note: 'dynamic — called cookies(), headers()' },
  { mark: '◐', url: '/dashboard', size: '85 kB', note: 'data took longer than the build budget' },
  { mark: 'ƒ', url: '/guarded/api/secret', note: 'guarded by middleware' },
  {
    mark: '✗',
    url: '/account',
    note: 'reads the request before anything can paint. Add a loading.tsx beside it, or put a <Suspense> above the waiting, and it has a skeleton to store.',
  },
]

const MARKS = { '○': 'static', '◐': 'partial', ƒ: 'dynamic', '✗': 'refused' } as const

type Result = { name: string; rps: number; js: number; ttfb: string }

// From bench/README.md, 0.71.0 on 2026-12-24. The second page is /dynamic-ppr.
const SAME_FOR_ALL: Result[] = [
  { name: 'rsc-kit', rps: 23814, js: 0, ttfb: '1.9 ms' },
  { name: 'TanStack Start', rps: 6215, js: 110, ttfb: '7.0 ms' },
  { name: 'Next.js 16', rps: 4162, js: 173, ttfb: '8.6 ms' },
]
const PER_VISITOR: Result[] = [
  { name: 'TanStack Start', rps: 6161, js: 110, ttfb: '7.2 ms' },
  { name: 'rsc-kit', rps: 2684, js: 86, ttfb: '11.6 ms' },
  { name: 'Next.js 16', rps: 902, js: 173, ttfb: '13.7 ms' },
]

function Results({ title, rows }: { title: string; rows: Result[] }) {
  const most = Math.max(...rows.map((row) => row.rps))

  return (
    <table className="results">
      <caption>{title}</caption>
      <thead>
        <tr>
          <th scope="col">Framework</th>
          <th scope="col">Requests a second</th>
          <th scope="col">First byte</th>
          <th scope="col">JavaScript</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name} className={row.name === 'rsc-kit' ? 'us' : undefined}>
            <th scope="row">{row.name}</th>
            <td className="rps">
              <i style={{ width: `${(row.rps / most) * 100}%` }} />
              <span>{row.rps.toLocaleString('en-US')}</span>
            </td>
            <td>{row.ttfb}</td>
            <td>{row.js} kB</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const REST: [string, string, string][] = [
  ['Forms', 'guides/forms', 'They post with no JavaScript, then upgrade. One schema checks both sides.'],
  [
    'Typed routes',
    'guides/typed-routes',
    'A link to a page that isn’t there doesn’t compile. Neither does a misspelt param.',
  ],
  ['Authorization', 'guides/authorization', 'A server action says who may call it, or the build stops.'],
  ['Live data', 'guides/live-data', 'Tell the server orders changed and every open tab showing them updates.'],
  ['API routes', 'guides/api-routes', 'Typed input, rate limits and an OpenAPI document from the same file.'],
  ['Offline', 'guides/pwa', 'One option makes the app installable and keeps visited pages for when the network goes.'],
  ['Tests', 'guides/testing', 'Call an action as a function, or fetch the whole built app without opening a port.'],
  [
    'Tools for AI apps',
    'guides/ai-tools',
    'Offer the queries and routes you already have to Claude or ChatGPT, one by one.',
  ],
  ['Caching', 'guides/caching', 'Name what a page read, then say when that changed. Only its pages are made again.'],
  [
    'Deployment',
    'hosts/where-it-runs',
    'Bun, Node, Deno, Cloudflare, Vercel, Netlify, a single binary or plain files.',
  ],
]

export default function Page() {
  return (
    <>
      <div className="dusk">
        <Masthead />
        <section className="hero wrap">
          <div className="say">
            <h1>JavaScript only where you turn it on.</h1>
            <p>
              rsc-kit brings React Server Components to Vite. Pages arrive as HTML. Write <code>"use client"</code> in a
              component and that one runs in the browser too.
            </p>
            <pre className="install">
              <code>bun create rsc-kit@latest my-app</code>
            </pre>
            <p className="start">
              <a href={`${DOCS}/quick-start`}>Quick start</a>
              <a href={`${DOCS}/coming-from-next`}>Coming from Next.js</a>
            </p>
            <p className="hint">
              <span className="off">
                Every window is a component. <b>Turn one on to see what it costs.</b>
              </span>
              <span className="on">
                That one says <code>"use client"</code>, so React comes with it. The first costs 86 kB. The next one
                adds only its own code.
              </span>
            </p>
          </div>
          <Building />
        </section>
      </div>

      <main>
        <section className="wrap two">
          <div className="intro">
            <h2>You already know how to write this</h2>
            <p>
              A page is an async function that reads what it needs. No loader, no fetch from the browser, no API in
              between. The database never leaves the server.
            </p>
          </div>
          <Code file="app/products/[id]/page.tsx" note="stays on the server">
            {PAGE}
          </Code>
          <div className="intro">
            <p>
              The button does run in the browser, so it says so on its first line. That line is the whole difference,
              and it’s where the yellow comes from.
            </p>
          </div>
          <Code file="app/products/[id]/add-to-cart.tsx" note={<em>sent to the browser</em>}>
            {BUTTON}
          </Code>
        </section>

        <section className="wrap build">
          <div className="intro">
            <h2>The build says what each page costs</h2>
            <p>
              Every route is rendered while you build. If one can’t be stored, the line under it says why. If one would
              leave a visitor looking at a blank screen, the build stops and tells you the fix.
            </p>
            <p>
              <a href={`${DOCS}/guides/static-generation`}>How pages are stored</a>
            </p>
          </div>
          <figure className="terminal" aria-label="Build output">
            <p>$ vite build</p>
            <ol>
              {ROUTES.map((route) => (
                <li key={route.url} className={MARKS[route.mark]}>
                  <span aria-label={MARKS[route.mark]}>{route.mark}</span>
                  <span>{route.url}</span>
                  <span>{route.size}</span>
                  {route.note && <small>{route.note}</small>}
                </li>
              ))}
            </ol>
          </figure>
        </section>

        <section className="press">
          <div className="wrap">
            <div className="intro">
              <h2>Press, for the admin side</h2>
              <p>
                Describe a table once and get its list, search, filters, forms and exports. Sign-in, roles, teams and
                uploads are there too. It’s shadcn components in your own app, over your own database.
              </p>
              <p>
                <a href={`${DOCS}/press`}>Read about Press</a>
              </p>
            </div>
            <Code file="admin/resources/products.ts">{RESOURCE}</Code>
            <figure className="shot">
              <img
                src={products}
                width="1800"
                height="1125"
                loading="lazy"
                alt="The products list: search, two filters, sortable columns, an export button and paging"
              />
              <figcaption>
                The screen that file draws; it’s shortened here. Get the whole app with{' '}
                <code>bun create rsc-kit@latest my-admin --press</code>
              </figcaption>
            </figure>
          </div>
        </section>

        <section className="wrap bench">
          <div className="intro">
            <h2>Fast where it should be, and not everywhere</h2>
            <p>
              A page that’s the same for everyone is a file, and nothing here serves it faster. A page rendered for each
              visitor is another matter: TanStack Start is quicker at that, because Server Components render twice.
            </p>
            <p>
              Fifty rows, one M1 laptop, all on Node, version 0.71.{' '}
              <a href={`${REPO}/tree/main/bench`} target="_blank" rel="noreferrer">
                Run it yourself
              </a>
            </p>
          </div>
          <div className="tables">
            <Results title="The same page for everyone" rows={SAME_FOR_ALL} />
            <Results title="With a greeting for each visitor" rows={PER_VISITOR} />
          </div>
        </section>

        <section className="wall">
          <div className="wrap">
            <div className="panel">
              <h2>Also in the building</h2>
              <dl>
                {REST.map(([name, href, text]) => (
                  <div key={name}>
                    <dt>
                      <a href={`${DOCS}/${href}`}>{name}</a>
                    </dt>
                    <dd>{text}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>
      </main>

      <Footer>
        <div className="status">
          <h2>It’s version {__RSC_KIT_VERSION__}, and it still changes.</h2>
          <p>
            Minor versions can break things, and the{' '}
            <a href={`${REPO}/releases`} target="_blank" rel="noreferrer">
              release notes
            </a>{' '}
            say how. Next.js has the bigger ecosystem and the longer record. If you need those more than a light page,
            use Next.js.
          </p>
        </div>
      </Footer>
    </>
  )
}

/**
 * The landing page, built with the framework it describes.
 *
 * No client component anywhere on it — plain anchors, CSS for motion, the
 * viewer's colour scheme for theme — so the build stores it without the
 * runtime. The ledger in the hero is real build output, and the highlighted
 * row is this page's own.
 */

/** The installed @rsc-kit/core's major.minor, from vite.config.ts. */
declare const __RSC_KIT_VERSION__: string

const DOCS = 'https://docs.rsc-kit.dev'
const REPO = 'https://github.com/rsc-kit/rsc-kit'

type Row = { mark: '○' | '◐' | 'ƒ' | '✗' | '⚠'; url: string; size?: string; note?: string; self?: boolean }

// From the example app's build and this site's, verbatim.
const LEDGER: Row[] = [
  { mark: '○', url: '/', size: 'no js', note: 'no client components, so ships no javascript', self: true },
  { mark: '○', url: '/orders', size: '86 kB' },
  { mark: '◐', url: '/locale', size: '86 kB', note: 'dynamic — called cookies(), headers()' },
  { mark: '◐', url: '/dashboard', size: '85 kB', note: 'data took longer than the build budget' },
  {
    mark: '◐',
    url: '/posts/_slug_',
    size: '85 kB',
    note: 'one shell for every url — add generateStaticParams to store each',
  },
  { mark: 'ƒ', url: '/guarded/api/secret', note: 'guarded by middleware' },
  {
    mark: '✗',
    url: '/account',
    note: 'reads the request before anything can paint. Add a loading.tsx beside it, or put a <Suspense> above the waiting, and it has a skeleton to store.',
  },
]

const MARKS: Record<Row['mark'], string> = {
  '○': 'static',
  '◐': 'partial',
  ƒ: 'dynamic',
  '✗': 'refused',
  '⚠': 'warning',
}

function Ledger() {
  return (
    <figure className="ledger" aria-label="Build output">
      <figcaption>
        <span className="cmd">$ vite build</span>
      </figcaption>
      <ol>
        {LEDGER.map((row) => (
          <li key={row.url} className={`row mark-${MARKS[row.mark]}${row.self ? ' self' : ''}`}>
            <span className="mark" aria-label={MARKS[row.mark]}>
              {row.mark}
            </span>
            <span className="url">{row.url}</span>
            <span className="size">{row.size ?? ''}</span>
            {row.note && <span className="note">{row.note}</span>}
            {row.self && <span className="you">this page</span>}
          </li>
        ))}
      </ol>
      <div className="audit">
        <span className="mark" aria-label="note">
          ℹ
        </span>
        <span>
          <b>8 public, callable by anyone:</b> getFeed, getListingCount, getListings, getPage, getRegion, getSeatsLeft
          (src/queries.ts); addToTotal, placeOrder (src/actions.ts)
          <br />
          An action that says neither who may call it nor that anyone may does not build.
        </span>
      </div>
    </figure>
  )
}

/**
 * One selling point: a claim, a sentence, and where possible something drawn
 * that proves it. The whole cell is its link.
 */
function Cell({
  size,
  title,
  href,
  proof,
  children,
}: {
  size?: 'wide' | 'half'
  title: string
  href: string
  proof?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <li className={`cell${size ? ` ${size}` : ''}`}>
      <div className="say">
        <h3>
          <a href={href}>{title}</a>
        </h3>
        <p>{children}</p>
      </div>
      {proof}
    </li>
  )
}

const Code = ({ children }: { children: React.ReactNode }) => (
  <pre className="proof">
    <code>{children}</code>
  </pre>
)

/** Two measurements of one thing, ours first, each bar its share of the larger. */
function Bars({ unit, rows }: { unit: string; rows: [string, number][] }) {
  const most = Math.max(...rows.map(([, value]) => value))

  return (
    <dl className="bars" aria-label={unit}>
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            <i style={{ width: `${(value / most) * 100}%` }} />
            <span>
              {value.toLocaleString('en-US')} {unit}
            </span>
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** A panel's list page, drawn small. */
const PRODUCTS: [string, string, 'active' | 'draft'][] = [
  ['Arc floor lamp', '$249.00', 'active'],
  ['Canvas tote', '$38.00', 'active'],
  ['Enamel mug', '$16.00', 'draft'],
]

function PanelPicture() {
  return (
    <div className="panel" aria-hidden="true">
      <div className="side">
        <b>Shop</b>
        <span className="on">Products</span>
        <span>Orders</span>
        <span>Customers</span>
        <span>Users</span>
      </div>
      <div className="table">
        <div className="bar">
          <span className="search">Search products</span>
          <span className="new">New product</span>
        </div>
        {PRODUCTS.map(([name, price, status]) => (
          <div className="tr" key={name}>
            <span>{name}</span>
            <span>{price}</span>
            <span className={status}>{status}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

const RUNS_ON = ['Bun', 'Node', 'Deno', 'Cloudflare', 'Vercel', 'Netlify', 'one binary', 'static files']

/** Hand-marked emphasis inside an evidence block. No highlighter, no runtime. */
const K = ({ children }: { children: React.ReactNode }) => <b className="k">{children}</b>
const S = ({ children }: { children: React.ReactNode }) => <i className="s">{children}</i>
const C = ({ children }: { children: React.ReactNode }) => <span className="c">{children}</span>

// From bench/README.md, re-run on 0.71.0. `shell` is /dynamic-ppr: a
// stored shell, the greeting rendered per visitor.
const VERSUS_NEXT: [string, string, string][] = [
  ['Static page', '23,814 req/s', '4,162 req/s'],
  ['Its JavaScript', '0 kB', '173 kB'],
  ['Page with a part rendered per visitor', '2,684 req/s', '902 req/s'],
  ['Its slowest 1% to first byte', '18 ms', '31 ms'],
  ['Its JavaScript, with a client component', '86 kB', '173 kB'],
  ['Memory when idle', '94 MB', '303 MB'],
]

const Bad = ({ children }: { children: React.ReactNode }) => <span className="bad">{children}</span>
export default function Page() {
  return (
    <main>
      <header className="masthead">
        <a className="wordmark" href="/">
          rsc-kit
        </a>
        <nav aria-label="Primary">
          <a href={DOCS}>Docs</a>
          <a href={`${DOCS}/coming-from-next`}>From Next.js</a>
          <a href={REPO}>GitHub</a>
        </nav>
      </header>

      <section className="hero">
        <p className="eyebrow">React Server Components as a Vite plugin · v{__RSC_KIT_VERSION__}</p>
        <h1>
          React that ships <em>no JavaScript</em> until you ask.
        </h1>
        <p className="lede">
          Server Components on Vite. A page is HTML until you write <code>"use client"</code>, and this one never did.
          Routes, forms, actions, live data, an admin panel and tests come with it, typed from the action to the link.
        </p>
        <div className="cta">
          <pre className="install">
            <code>bun create rsc-kit@latest my-app</code>
          </pre>
          <a className="button" href={`${DOCS}/quick-start`}>
            Quick start
          </a>
        </div>
      </section>

      <ul className="grid" aria-label="What you get">
        <Cell
          size="half"
          title="Zero JavaScript by default"
          href="/blog/react-without-javascript"
          proof={
            <Bars
              unit="kB of JavaScript"
              rows={[
                ['rsc-kit', 0],
                ['Next 16', 173],
              ]}
            />
          }
        >
          A page with nothing to hydrate ships none. One that does adds under 11 kB on top of React, held there by CI.
        </Cell>
        <Cell
          size="half"
          title="Over five times the throughput"
          href={`${REPO}/tree/main/bench`}
          proof={
            <Bars
              unit="req/s"
              rows={[
                ['rsc-kit', 23814],
                ['Next 16', 4162],
              ]}
            />
          }
        >
          The same static page, on the same machine, both on Node. Pages are stored at build time, and the build says
          why when one is not.
        </Cell>

        <Cell
          size="wide"
          title="An admin panel, from a list of resources"
          href={`${DOCS}/guides/admin`}
          proof={<PanelPicture />}
        >
          Press gives you tables, forms, sign-in, roles, teams, uploads and dashboards over any database or API, drawn
          with shadcn. It is your code in your app, not a service.
        </Cell>
        <Cell
          title="Typed, all of it"
          href={`${DOCS}/guides/typed-routes`}
          proof={
            <Code>
              &lt;<K>Link</K> href=<Bad>"/serach"</Bad> /&gt;{'\n'}
              <Bad>{'           ~~~~~~~~~'}</Bad>
              {'\n'}
              <C>not a route this app answers</C>
            </Code>
          }
        >
          Links, params, search queries, actions, form errors and env variables. A wrong one doesn't compile.
        </Cell>

        <Cell
          title="Forms that work before React does"
          href={`${DOCS}/guides/forms`}
          proof={
            <Code>
              <K>return</K> fieldErrors({'{'}
              {'\n  '}slug: <S>'Already taken'</S>,{'\n'}
              {'}'})
            </Code>
          }
        >
          They post with no JavaScript, then upgrade. One schema checks both sides, and errors land on their field.
        </Cell>
        <Cell
          title="Installable and offline"
          href={`${DOCS}/guides/pwa`}
          proof={
            <Code>
              rscKit({'{'} offline: <K>true</K> {'}'})
            </Code>
          }
        >
          One option adds the service worker. Install button, splash screens and push notifications are covered too.
        </Cell>
        <Cell
          title="Tests without a browser"
          href={`${DOCS}/guides/testing`}
          proof={
            <Code>
              <K>const</K> app = <K>await</K> createTestApp(){'\n'}
              <K>await</K> app.fetch(<S>'/orders'</S>)
            </Code>
          }
        >
          Call an action as a function, or fetch the whole built app with no port and no process.
        </Cell>

        <Cell
          size="wide"
          title="Runs everywhere"
          href={`${DOCS}/hosts/deployment`}
          proof={
            <ul className="chips">
              {RUNS_ON.map((name) => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          }
        >
          Where it deploys is one string in the Vite config, not an adapter to wait for.
        </Cell>
        <Cell title="Closed by default" href={`${DOCS}/guides/authorization`}>
          An action says who may call it, or it doesn't build. Posts from other sites are refused, and a strict content
          security policy is one option.
        </Cell>

        <Cell title="Live data" href={`${DOCS}/guides/live-data`}>
          Say <code>changed('orders')</code> on the server, and every open tab showing orders refreshes that section.
        </Cell>
        <Cell title="Refreshes one section" href={`${DOCS}/guides/sections`}>
          An action's answer carries the parts of the page it changed. One request, no client cache to invalidate.
        </Cell>
        <Cell title="Built for agents" href={`${DOCS}/guides/mcp`}>
          Every project has an <code>AGENTS.md</code> and an MCP server that answers from your last build, not from
          memory.
        </Cell>
      </ul>

      <section className="after" id="build">
        <h2>The build tells you the truth</h2>
        <p>
          Every route is rendered at build time. What is not static says why, and what cannot be right is refused, with
          the fix named. <a href={`${DOCS}/guides/static-generation`}>Static generation →</a>
        </p>
      </section>

      <Ledger />

      <section className="after" id="versus-next">
        <h2>Choose it over Next.js</h2>
        <p>
          For a new React app, start here. Your users never see the framework; they see the page arrive.{' '}
          <a href={`${DOCS}/coming-from-next`}>Coming from Next.js →</a>
        </p>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th scope="col">Same pages, same machine, both on Node</th>
                <th scope="col">rsc-kit</th>
                <th scope="col">Next 16</th>
              </tr>
            </thead>
            <tbody>
              {VERSUS_NEXT.map(([measure, ours, theirs]) => (
                <tr key={measure}>
                  <th scope="row">{measure}</th>
                  <td className="good">{ours}</td>
                  <td>{theirs}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          It is version {__RSC_KIT_VERSION__}: the API still changes between minor versions, and every change is in the
          release notes. Next has the larger ecosystem and the longer record. If you need either more than speed, that
          is still the reason to pick it. <a href={`${REPO}/tree/main/bench`}>Re-run the benchmark →</a>
        </p>
      </section>

      <footer>
        <div>
          <a href={DOCS}>Documentation</a>
          <a href={`${DOCS}/llms.txt`}>llms.txt</a>
          <a href={REPO}>GitHub</a>
          <a href="https://www.npmjs.com/package/@rsc-kit/core">npm</a>
        </div>
        <p>MIT.</p>
      </footer>
    </main>
  )
}

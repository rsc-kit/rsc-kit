/**
 * The landing page: the framework first, then what stops an agent's mistakes,
 * then Press, the admin that comes with it.
 */
import { DOCS, Footer, Masthead, REPO } from '@/components/chrome'
import { Code } from '@/components/code'
import { Start } from '@/components/copy'
import { Framework } from '@/components/framework'
import { Guards } from '@/components/guards'
import { PrintingPress } from '@/components/printing-press'
import { Resource } from '@/components/resource'
import form from '@/images/press-form.webp'
import login from '@/images/press-login.webp'
import products from '@/images/press-products.webp'
import shop from '@/images/press-shop.webp'

/** The installed @rsc-kit/core's major.minor, from vite.config.ts. */
declare const __RSC_KIT_VERSION__: string

// From the template's src/admin/roles.ts, cut to two of its screens.
const ROLES = `export const roles = {
  viewer: ac.newRole({ products: ['view', 'export'] }),
  editor: ac.newRole({ products: everything }),
  admin: ac.newRole({
    products: everything,
    users: everything,
  }),
}`

type Result = { name: string; rps: number; js: number; whole: string }

// From bench/README.md, 0.76.0 on 2026-12-27. The second page is /dynamic-ppr.
const SAME_FOR_ALL: Result[] = [
  { name: 'rsc-kit', rps: 23817, js: 0, whole: '1.9 ms' },
  { name: 'TanStack Start', rps: 6150, js: 110, whole: '7.1 ms' },
  { name: 'Next.js 16', rps: 3815, js: 173, whole: '12.0 ms' },
]
const PER_VISITOR: Result[] = [
  { name: 'TanStack Start', rps: 5895, js: 110, whole: '7.4 ms' },
  { name: 'rsc-kit', rps: 2480, js: 88, whole: '18.9 ms' },
  { name: 'Next.js 16', rps: 895, js: 173, whole: '54.6 ms' },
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
          <th scope="col">Whole page</th>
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
            <td>{row.whole}</td>
            <td>{row.js} kB</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const REST: [string, string, string][] = [
  ['Forms', 'guides/forms', 'One schema checks them in the browser and on the server.'],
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
      <div className="hero">
        <PrintingPress />
        <Masthead />
        <div className="wide pitch">
          <h1>The React framework built for AI agents</h1>
          <p>
            Ask for a site, a dashboard or an API and have it in minutes. The build catches your agent’s mistakes and
            says how to fix them.
          </p>
          <Start />
          <p className="go">
            <a href={DOCS}>Read the docs</a>
            <a href={REPO} target="_blank" rel="noreferrer">
              See the code
            </a>
          </p>
        </div>
      </div>

      <main>
        <section className="wide">
          <h2>
            One project for the whole app. <span>The server code sits beside the page that needs it.</span>
          </h2>
          <Framework />
          <p className="under">
            It’s React Server Components on Vite. If you know the Next.js App Router, you already know the folders.{' '}
            <a href={`${DOCS}/installation`}>Start without the admin</a>
          </p>
        </section>

        <section className="wide">
          <h2>
            Agents make mistakes. <span>These don’t get past the build.</span>
          </h2>
          <Guards />
          <ul className="briefed">
            <li>
              <h3>It knows the rules</h3>
              <p>
                Every project has an <code>AGENTS.md</code> with the patterns to follow, including a test with every
                change.
              </p>
            </li>
            <li>
              <h3>It can look things up</h3>
              <p>
                An <a href={`${DOCS}/guides/mcp`}>MCP server</a> gives it the guides for your version, and what your
                last build did with each page.
              </p>
            </li>
            <li>
              <h3>It can prove it works</h3>
              <p>
                <code>bun run check</code> runs the types, the linter and <a href={`${DOCS}/guides/testing`}>tests</a>{' '}
                against the built app, permissions included.
              </p>
            </li>
          </ul>
        </section>

        <section className="wide">
          <h2>
            The admin comes with it, and it’s called Press.{' '}
            <span>One short file is a whole screen. Click a line to take it out.</span>
          </h2>
          <Resource />
          <p className="under">
            That’s less for an agent to write, and less for you to review. The forms come from the Zod schema in the
            same file. Press New product and leave something out to see it.{' '}
            <a href={`${DOCS}/press/tables`}>Everything a table can do</a>
          </p>
        </section>

        <section className="wide both">
          <div>
            <h2>
              The site and the admin are one app. <span>Change a price and the shop has it.</span>
            </h2>
            <p>
              There’s no second project to deploy and no API to keep in step. Your public pages read the same database
              the admin writes to, and you can build them however you like.
            </p>
          </div>
          <div className="pile">
            <img
              src={shop}
              width="1800"
              height="1125"
              loading="lazy"
              alt="The sample shop’s front page, with a desk, a lamp and a coffee jug"
            />
            <img
              src={products}
              width="1800"
              height="1125"
              loading="lazy"
              alt="The admin’s products list, with search, filters and paging"
            />
          </div>
        </section>

        <section className="wide kit">
          <h2>
            The parts you’d have built first. <span>They’re in your project, as code you can change.</span>
          </h2>
          <div className="parts">
            <figure className="tall">
              <figcaption>
                <h3>Forms with photos, sections and rules</h3>
                <p>A field can be required only when another one is on.</p>
              </figcaption>
              <img src={form} width="1800" height="1125" loading="lazy" alt="The form for a new product" />
            </figure>
            <figure>
              <figcaption>
                <h3>Sign-in, with Better Auth</h3>
                <p>Passkeys and two-factor are included. Add a provider when you need one.</p>
              </figcaption>
              <img src={login} width="900" height="640" loading="lazy" alt="The sign-in page" />
            </figure>
            <figure>
              <figcaption>
                <h3>Roles in one file</h3>
                <p>They’re checked before every page, save, delete and action.</p>
              </figcaption>
              <Code file="src/admin/roles.ts">{ROLES}</Code>
            </figure>
          </div>
          <p className="under">
            The database is SQLite with Drizzle, with migrations and sample data. The components are shadcn/ui.
          </p>
        </section>

        <section className="wide bench">
          <h2>
            Faster than Next.js <span>on both pages we measured.</span>
          </h2>
          <div className="tables">
            <Results title="The same page for everyone" rows={SAME_FOR_ALL} />
            <Results title="With a greeting for each visitor" rows={PER_VISITOR} />
          </div>
          <p className="under">
            TanStack Start is quicker on the second one, because Server Components render twice. Fifty rows on one M1
            laptop, all on Node, version 0.76.{' '}
            <a href={`${REPO}/tree/main/bench`} target="_blank" rel="noreferrer">
              Run it yourself
            </a>
          </p>
        </section>

        <section className="wide rest">
          <h2>
            And the rest of the framework. <span>All of it documented, for you and your agent.</span>
          </h2>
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
        </section>

        <section className="wide last">
          <h2>What will you have it build?</h2>
          <Start />
          <p className="under">
            It’s version {__RSC_KIT_VERSION__}, and minor versions can still break things. The{' '}
            <a href={`${REPO}/releases`} target="_blank" rel="noreferrer">
              release notes
            </a>{' '}
            say how.
          </p>
        </section>
      </main>

      <Footer />
    </>
  )
}

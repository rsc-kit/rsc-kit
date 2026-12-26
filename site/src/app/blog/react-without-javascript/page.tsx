import type { Metadata } from '@rsc-kit/core/metadata'
import { DOCS, Footer, Masthead, REPO } from '@/components/chrome'

export const metadata: Metadata = {
  title: 'React without the JavaScript',
  description:
    'Server Components made it possible to ship a React page with no JavaScript at all. How that works, and when a page still needs some.',
  alternates: { canonical: '/blog/react-without-javascript' },
  openGraph: {
    title: 'React without the JavaScript',
    description: 'Server Components made it possible to ship a React page with no JavaScript at all.',
    type: 'article',
  },
}

const PAGE = `export default async function Changelog() {
  const releases = await db.releases.recent()

  return (
    <ul>
      {releases.map((r) => (
        <li key={r.id}>{r.title}</li>
      ))}
    </ul>
  )
}`

const COUNTER = `'use client'

export function Like() {
  const [liked, setLiked] = useState(false)

  return <button onClick={() => setLiked(true)}>{liked ? 'Liked' : 'Like'}</button>
}`

const REPORT = `○  /blog/react-without-javascript    no js
   no client components, so ships no javascript; stylesheet inlined`

// From bench/README.md, 0.71.0 on 2026-12-24.
const STATIC_PAGE: [string, string, string, string][] = [
  ['rsc-kit 0.71', '0 kB', '1.9 ms', '23,814'],
  ['TanStack Start 1.170', '110 kB', '7.0 ms', '6,215'],
  ['Next.js 16.5', '173 kB', '8.6 ms', '4,162'],
]

const VISITOR_PAGE: [string, string, string, string][] = [
  ['TanStack Start 1.170', '110 kB', '7.2 ms', '6,161'],
  ['rsc-kit 0.71', '86 kB', '11.6 ms', '2,684'],
  ['Next.js 16.5', '173 kB', '13.7 ms', '902'],
]

function Results({ caption, rows }: { caption: string; rows: [string, string, string, string][] }) {
  return (
    <div className="scroll">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Framework</th>
            <th scope="col">JavaScript</th>
            <th scope="col">First byte</th>
            <th scope="col">Requests/s</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, ...cells]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              {cells.map((cell, i) => (
                <td key={i}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function Post() {
  return (
    <>
      <div className="dusk">
        <Masthead />
      </div>

      <main>
        <article className="post wrap">
          <p className="date">
            <time dateTime="2026-12-24">24 December 2026</time>
          </p>
          <h1>React without the JavaScript</h1>
          <p className="lede">
            This page is written in React. View its source and you will not find a script tag. Server Components are
            what make that possible, and I think it is the most overlooked thing about them.
          </p>

          <h2>Why a React page needs JavaScript</h2>
          <p>
            Rendering React on the server is old news. The server sends HTML, and the page shows up before any script
            has run. The scripts still come, though, because of hydration.
          </p>
          <p>
            To make that HTML interactive, React runs your components a second time in the browser and attaches itself
            to what is already there. For that it needs the code of every component on the page and the data they were
            rendered with. It cannot skip the ones that never change, because nothing tells it which ones those are.
          </p>
          <p>
            So a changelog with no buttons on it downloads React, a router, and the code for a list it already shows.
          </p>

          <h2>What Server Components change</h2>
          <p>Server Components tell it. This one runs on the server, or during the build, and nowhere else:</p>
          <pre>
            <code>{PAGE}</code>
          </pre>
          <p>
            It can wait for a database because it will never run in a browser. What leaves the server is its result, a
            list. A component that does belong in the browser has to say so:
          </p>
          <pre>
            <code>{COUNTER}</code>
          </pre>
          <p>
            That is usually explained as a way to send less JavaScript: the code of your server components stays home.
            It also means something stronger. The framework now knows, for every page, exactly which parts need the
            browser. Sometimes the answer is none of them.
          </p>

          <h2>Nothing to hydrate, nothing to send</h2>
          <p>
            If no part of a page needs the browser, there is nothing to hydrate. Then React has no job there, and
            neither does the router or the data they would have started from. All of it can be left out, and the page is
            an HTML file.
          </p>
          <p>
            Frameworks don&apos;t usually go that last step. Your components stay on the server, but the runtime is sent
            anyway, so that it is there for the next click. That is a fair choice for an app. For an article it is the
            whole cost of the page.
          </p>
          <p>
            I wanted the last step to be the default, so I built <a href="/">rsc-kit</a>, a Vite plugin for Server
            Components. When the build finishes a page, it looks at what was actually rendered. If there is no client
            component in it, no form that calls the server and nothing still loading, it stores the page without any
            JavaScript. There is no setting to turn on. This is the line it printed for the page you are reading:
          </p>
          <pre>
            <code>{REPORT}</code>
          </pre>
          <p>
            Add that <code>Like</code> button and the same page gets React back, about 89 kB of it. The page asked for
            it, so it pays for it.
          </p>
          <p>
            Astro has shipped pages like this for years, and it can render React components while doing it. If you are
            building a content site, it is a very good answer. What I was after was the same default inside a React app,
            where the page beside the article might be a dashboard, written with the same components.
          </p>

          <h2>What it is worth</h2>
          <p>I rendered the same page, a heading and a list of fifty rows, in three frameworks:</p>
          <Results caption="A page that is the same for everyone" rows={STATIC_PAGE} />
          <p>
            Then I added a greeting that is different for each visitor, which means rendering something on every
            request:
          </p>
          <Results caption="A page rendered for each visitor" rows={VISITOR_PAGE} />
          <p>
            TanStack Start wins that one clearly. Server Components render a page twice, once into React&apos;s own
            format and once into HTML, and Start does it once. If most of your pages are different for every visitor,
            zero JavaScript is not the reason to choose anything.
          </p>
          <p>
            All of it ran on one M1 laptop with 50 connections, with the load generator on the same machine, so read the
            differences and not the absolute numbers. The{' '}
            <a href={`${REPO}/tree/main/bench`} target="_blank" rel="noreferrer">
              code and full results
            </a>{' '}
            are in the repository.
          </p>

          <h2>What you give up</h2>
          <ul>
            <li>
              Links on a page without JavaScript are ordinary links, so the next page is a full load. A page this small
              loads quickly, but nothing stays on screen while it does.
            </li>
            <li>
              One client component is enough to bring the runtime back. Put a client-side link in the header of your
              layout and every page under that layout has it.
            </li>
            <li>
              Only a page that can be finished ahead of time qualifies. A page that reads a cookie has something left to
              fill in when it arrives.
            </li>
          </ul>
          <p>
            That rules out most pages in an app, but few of the ones a stranger sees first. The landing page, pricing,
            the changelog, the terms and the blog post are the ones people open on a phone with a bad connection, and
            they rarely need React in the browser.
          </p>
          <p>
            Server Components are often described as a more complicated way to build React apps. For those pages they
            are a simpler one: you write a component, and what arrives is HTML.
          </p>
          <p>
            The <a href={`${DOCS}/guides/no-javascript`}>guide to pages with no JavaScript</a> has the exact rules.
          </p>
        </article>
      </main>

      <Footer />
    </>
  )
}

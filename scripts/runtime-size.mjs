#!/usr/bin/env bun
// What rsc-kit's own client runtime costs a page, gzipped - and a limit it
// may not pass without someone deciding it should.
//
// The runtime is everything a page with an interactive component loads from
// rsc-kit itself: the router, the segment store, prefetch, the payload glue.
// React, React DOM and React's payload decoder are left out - they are the
// same size whatever this project does. Bundled on its own, from the built
// package, so the number does not depend on any app.
//
// It is the default app's runtime: no `offline`, no `subdomains`, not
// `output: 'export'`. The build tells the runtime so in defines (DEFAULT_APP
// below, the values vite.ts writes for that app) and the bundler drops what
// they guard; the export's route matcher is a module only an export's entry
// imports. What is behind `import()` is not counted either - it is a request
// only the page that needs it makes - so each one is left as an import of a
// file that is not in the bundle.
//
// It grew from about 6 kB to over 10 without anyone noticing. Passing the
// limit fails CI; raising it is a line in this file, in a pull request,
// where it is a decision rather than a drift.
//
//   bun scripts/runtime-size.mjs        # after `bun run --filter @rsc-kit/core build`

import { gzipSync } from 'node:zlib'
import { join } from 'node:path'

// 12,100 (#461): the router places a url on its subdomain - rscKit({ subdomains }) - +166 B.
// 12,150: the transport reads whether an action's answer is a stub's plain value
// (X-RSC-Plain), so useAction hands a backend stub's result to onSuccess - +31 B.
// 12,200 (#506): a check never speaks over a submit's answer, and back() to the
// page a form is on keeps the scroll - +29 B.
// 11,600: the measure became what an app ships - development-only code, about
// 620 B of the 12,200 before, is dropped as Vite drops it - and the limit came
// down by as much. Hash links, scroll on a held page and one history writer
// went in under it.
// 9,790: what an app does not use is not in its runtime. The measure became
// the default app's (DEFAULT_APP, and an import() left as a file of its own),
// and the code left it: the export's route matching (-622 B), the root
// Activity router (-449 B), the service worker's listeners (-340 B), the image
// preloader until the first prefetch (-273 B), placing a url on a subdomain
// (-141 B).
// 9,900 (0.58): an action's or a read's answer the app did not give loads the
// page - +71 B, less 35 B from an app without subdomains shipping none of
// placed(). Raised rather than paid for by trimming error messages and
// fallbacks to fit: the runtime is 9,823 B, and the next fix has room.
// 9,500 (js-only): the backend-only paths left the runtime - -271 B: a
// backend's 422, its dump and its expired session, and the url forwarding.
// 9,750: a component's file that does not arrive is asked for again instead of
// blanking the page - +236 B, some of it the chunk map's hand-over, which was
// in the generated entry and not counted.
// 9,950: a page whose lost files are back, in a browser that will not import
// them again (Safari), is loaded once more. The check is a file of its own;
// what stays is telling when to ask for it.
// 10,250: a page's payload that breaks off halfway is gone on with, where it
// blanked the page. Asking again is a file of its own.
// 10,400: Back to a page that has to be fetched again - after a reload, or a
// phone that dropped the tab - returns to where it was scrolled - +120 B.
// 10,800: a connection that breaks part way through a document, a navigation
// or an action's answer leaves the page up and asks for it again, where it
// showed the error page or a fallback for ever; Back while offline, and a
// second tap on a link whose request hangs - +370 B.
// 10,950: a prefetched page is used from any page sharing the same layouts,
// where entering a section threw the menu's away - +118 B, and one request
// fewer for each page it saves asking for twice.
// 11,050: a link or visit() updates the page on screen in place, and one
// rendered ahead or still held no longer swaps in a copy without what was
// typed - +70 B.
// 11,100: a page a deploy took a file from is loaded again with no error screen
// on the way, and the error is kept, marked as recovered - +80 B.
const LIMIT_GZIP = 11_100

// What an app ships: Vite replaces import.meta.env.DEV with false and drops
// what it guarded - the dev notice, the mixed-React check, the hints. A define
// does not fold the `?.` form here, so the text is replaced as Vite would.
const production = {
  name: 'production',
  setup(build) {
    build.onLoad({ filter: /packages\/core\/dist\/.*\.js$/ }, async ({ path }) => ({
      contents: (await Bun.file(path).text()).replace(/import\.meta\.env\??\.DEV/g, 'false'),
      loader: 'js',
    }))
  },
}

// An import() is another file in an app's build, fetched by the page that
// reaches it. Left out here by name rather than by `splitting`: Bun's
// splitting moves everything the lazy file shares with the entry into a third
// file and minifies each alone, which measured the bundler (+235 B) and not
// the runtime.
const lazy = {
  name: 'lazy',
  setup(build) {
    build.onResolve({ filter: /.*/ }, ({ kind, path }) =>
      kind === 'dynamic-import' ? { path, external: true } : undefined,
    )
  },
}

// What vite.ts defines for an app with none of them: see `define` there.
const DEFAULT_APP = {
  __RSC_OFFLINE__: 'false',
  __RSC_SUBDOMAINS__: 'null',
}

const entry = join(import.meta.dir, '../packages/core/dist/js/createViteRscApp.js')
const result = await Bun.build({
  entrypoints: [entry],
  target: 'browser',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"', ...DEFAULT_APP },
  plugins: [production, lazy],
  external: [
    'react',
    'react/*',
    'react-dom',
    'react-dom/*',
    'react-server-dom-webpack*',
    '@vitejs/plugin-rsc*',
    'virtual:*',
  ],
})

if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}

const code = new Uint8Array(await result.outputs[0].arrayBuffer())
const gzip = gzipSync(code, { level: 9 }).length
const kb = (n) => (n / 1000).toFixed(1) + ' kB'

console.log(`rsc-kit client runtime: ${kb(code.length)} minified, ${gzip} B gzipped (limit ${kb(LIMIT_GZIP)})`)

if (gzip > LIMIT_GZIP) {
  console.error(
    `\nThe runtime is ${kb(gzip - LIMIT_GZIP)} over its limit. Every page with an interactive ` +
      'component loads it. Make it smaller, load the new part only where it is used, or raise ' +
      'LIMIT_GZIP in scripts/runtime-size.mjs and say why in the pull request.',
  )
  process.exit(1)
}

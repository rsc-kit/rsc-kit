// Writing the whole site out as files, for a host that only serves files.
//
// Everything a server was doing has to have happened already, which makes the
// refusals the important part. A site exported with a route missing, or with a
// shell nothing will ever fill, does not fail at build time and does not fail
// on load — it serves a page that sits there, or a 404 for a url that worked
// yesterday. So anything that is not fully static stops the export and says
// which routes and why.
//
// Layout is a directory per route with an index inside it, so urls stay
// extensionless, and the Flight payload sits beside it under a filename the
// client was built to ask for.
//
//   out/index.html            /
//   out/index.rsc
//   out/docs/index.html       /docs
//   out/docs/index.rsc
//   out/assets/…              the browser bundle

import { pathKey, storedPayloadName } from './prerender.js'
import { depthPayloadName } from './js/payloadKey.js'
import type { PrerenderResult } from './prerender.js'
import type { RouteManifest } from './manifest.js'
import { inlineHashes, policyMeta, withPolicyMeta } from './csp.js'

export interface ExportOptions {
  /** What prerender() decided, so this can refuse what it cannot serve. */
  results: PrerenderResult[]
  /** Reads what prerender() wrote. `prerenderedFrom` in `@rsc-kit/core/files`. */
  read: (name: string) => Promise<string | null> | string | null
  /**
   * Writes the site, keyed by its url path — `docs/index.html`, not an
   * absolute one. `writeTo` in `@rsc-kit/core/files` puts those under a
   * directory; a deploy that uploads straight to a bucket writes keys.
   */
  write: (path: string, contents: string) => Promise<void> | void
  /** The route table, for what the build decided about payload urls. */
  manifest: RouteManifest
  /**
   * Brings the browser bundle along, if this export has to carry it.
   *
   * A callback rather than a directory pair: copying a tree of built files is
   * a filesystem operation by nature, and a deploy that uploads them has its
   * own tooling for it. `copyAssets` in `@rsc-kit/core/files` does the local one.
   */
  assets?: () => Promise<void> | void
  /**
   * Export anyway, leaving out whatever is not static.
   *
   * The result is a site with holes in it, which is sometimes what you want
   * while moving an app towards being exportable. It is never the default,
   * because the holes are 404s at urls that worked before.
   */
  force?: boolean
}

export class NotExportable extends Error {
  constructor(public readonly refused: PrerenderResult[]) {
    super(
      'This site cannot be exported as it is. A static host runs nothing, so these routes have ' +
        'no way to finish rendering:\n\n' +
        refused.map((r) => `  ${r.url} — ${r.reason ?? describe(r.type)}`).join('\n') +
        '\n\nMake them static, or pass force to export the rest and leave these out.',
    )
    this.name = 'NotExportable'
  }
}

function describe(type: PrerenderResult['type']): string {
  if (type === 'shell') {
    // Worth spelling out: a shell looks like a working page in the build
    // output, and on a static host it is a page that loads and stays empty.
    return 'only a shell was stored, and nothing on a static host will fill it'
  }

  return 'failed to render'
}

export async function exportSite(options: ExportOptions): Promise<{ pages: number; refused: PrerenderResult[] }> {
  const { results: built, read, write, manifest, assets, force = false } = options

  // A guarded route is frozen on purpose — the content is the same for
  // everyone allowed to see it — but the guard runs when the page is served,
  // and a static host serves without running anything. Exporting one publishes
  // the page to whoever asks, which is the opposite of what the guard said.
  const guarded = new Set(
    (manifest.routes as { component: string; middleware?: string[]; hostMiddleware?: string[] }[])
      // The host's middleware too: `export const middleware = ['auth']` is a
      // guard a static host cannot run either.
      .filter((route) => route.middleware?.length || route.hostMiddleware?.length)
      .map((route) => route.component),
  )

  // A revalidate page's copy is good for its revalidate, and a static host
  // would serve it for ever: an export leaves those pages out, as it always
  // has. Its outcome - kept, or left to its first visit - is a server's.
  const results = built.filter((r) => !r.revalidate)

  const refused = results
    .filter((r) => r.type !== 'frozen' || guarded.has(r.component))
    .map((r) =>
      r.type === 'frozen' && guarded.has(r.component)
        ? { ...r, reason: 'guarded, and a static host has nothing to run the guard' }
        : r,
    )

  if (refused.length > 0 && !force) throw new NotExportable(refused)

  // The client has to ask for payloads by url, because a static host cannot
  // read the header that would otherwise select one. That is decided by the
  // build, so a site exported from a server build ships a client asking the
  // wrong way — every navigation silently falls back to a full page load.
  const payloadName = manifest.build?.payloadName

  if (!payloadName) {
    throw new Error(
      'This build was made for a server, so its client asks for payloads with a header rather ' +
        "than by url. Build with output: 'export' before exporting.",
    )
  }

  const copy = async (name: string, into: string) => {
    const contents = await read(name)

    // Missing where the results said it would be: the prerender output and the
    // results it returned disagree, which is not something to paper over with
    // a half-written site.
    if (contents === null) {
      throw new Error(`Nothing to export at ${name}. Prerender and export must read the same output.`)
    }

    await write(into, contents)
  }

  let pages = 0

  for (const result of results) {
    if (result.type !== 'frozen') continue

    // Frozen, but guarded: refused above, and left out here too. Forcing an
    // export leaves out what is refused - and a guarded page written anyway
    // was the page published to whoever asked, with the build saying it had
    // been left out.
    if (guarded.has(result.component)) continue

    const key = pathKey(result.url)
    // The root is the out dir itself; everything else is a directory with an
    // index, so /docs stays /docs rather than becoming /docs.html.
    const dir = key === 'index' ? '' : `${key}/`

    // A route that only redirects is frozen as its answer rather than as a
    // page, so there is no .html to copy — and reaching for one threw, which
    // is why exporting an app with a redirect in it failed outright.
    //
    // A meta refresh because it is the one redirect every static host performs
    // without being configured; `_redirects` and its equivalents are per-host
    // files this has no business writing. The canonical link is what keeps a
    // crawler pointed at the destination rather than at this page.
    const redirect = await read(`${key}.redirect.json`)

    if (redirect !== null) {
      const { location } = JSON.parse(redirect) as { status: number; location: string }
      const escaped = location.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

      await write(
        `${dir}index.html`,
        `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">` +
          `<meta http-equiv="refresh" content="0; url=${escaped}">` +
          `<link rel="canonical" href="${escaped}">` +
          `<title>Redirecting</title></head>` +
          `<body><a href="${escaped}">${escaped}</a></body></html>\n`,
      )

      pages++
      continue
    }

    // A file host sends no header the engine wrote, so the policy travels in
    // the page: a <meta> with this page's own hashes. A host that can set
    // headers may send the stricter one too; a browser enforces both.
    const policy = manifest.build?.contentSecurityPolicy

    if (policy) {
      const html = await read(`${key}.html`)

      if (html === null)
        throw new Error(`Nothing to export at ${key}.html. Prerender and export must read the same output.`)

      await write(`${dir}index.html`, withPolicyMeta(html, policyMeta(policy, await inlineHashes(html))))
    } else {
      await copy(`${key}.html`, `${dir}index.html`)
    }
    await copy(storedPayloadName(key), `${dir}${payloadName}`)

    // One file per depth a client might already hold, addressed by name
    // because a file server cannot vary on a header. Without these every
    // navigation is a whole document, which replaces the root and unmounts
    // the pages retained behind it — so going back does not restore the form
    // you were filling in.
    for (let depth = 1; ; depth++) {
      const variant = await read(storedPayloadName(key, depth))

      if (variant === null) break

      await write(`${dir}${depthPayloadName(payloadName, depth)}`, variant)
    }

    pages++
  }

  await assets?.()

  return { pages, refused }
}

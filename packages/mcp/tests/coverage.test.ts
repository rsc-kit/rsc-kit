// Whether what we publish for agents still says what the framework does.
//
// The recipes are hand-written copies of the guides, and a copy is only as
// current as the last person who remembered. This is the memory: every
// behaviour an app author can observe or has to act on is a line in FACTS, with
// the text that proves the recipe and the guide each say it. Add a line in the
// same PR as the change - CLAUDE.md, "What Agents Are Told Is Part of the
// Change". The Boost skill (rsc-kit/laravel) keeps the same list for its side
// in tests/Unit/BoostSkillTest.php.

import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { TOPICS, howTo } from '../src/recipes'

const REPO = join(import.meta.dir, '../../..')
const DOCS = join(REPO, 'docs/src/content/docs')

function read(dir: string): string {
  return readdirSync(dir, { withFileTypes: true })
    .map((entry) =>
      entry.isDirectory()
        ? read(join(dir, entry.name))
        : /\.mdx?$/.test(entry.name)
          ? readFileSync(join(dir, entry.name), 'utf-8')
          : '',
    )
    .join('\n')
}

const recipes = TOPICS.map((topic) => howTo(topic)).join('\n')
const guides = read(DOCS)

interface Fact {
  /** What an agent must be told, as a person would say it. */
  fact: string
  /** Text the recipes must contain. */
  recipe: RegExp
  /** Text the guides must contain. */
  guide: RegExp
  /**
   * Text the Boost skill in rsc-kit/laravel must contain - the same needle its
   * BoostSkillTest holds. Null only with a `why`: a fact Laravel apps never meet.
   */
  boost: string | null
  why?: string
}

const FACTS: Fact[] = [
  {
    fact: 'every action is declared guarded (.use()) or public (.public()): any other export of a "use server" module fails the build, warns in dev and answers 404; a backend action is a guard or #[PublicAction] / rsckit.Public',
    recipe: /EVERY ACTION IS DECLARED: guarded/,
    guide: /A plain `async function`, or an action from a client that said neither, fails\s+the build/,
    boost: '#[PublicAction]',
  },
  {
    fact: "an action receives only what a schema checked: .input(schema) for the caller's input, .args(schema) for bound arguments, .input(formData) for the form itself; the standalone query() is gone",
    recipe: /NO SCHEMA, NO INPUT/,
    guide: /### No schema, no input[\s\S]*\| `\.args\(schema\)` \|/,
    boost: '.args(',
  },
  {
    fact: 'a refreshOn name is signed for a day: an open tab then renders its regions again as its visitor for fresh names, so someone removed stops hearing; a page or section that ends in notFound() hands out no names',
    recipe: /a name is signed for a day[\s\S]*ends in notFound\(\) hands out\s+no names/,
    guide: /A signed name expires after a day[\s\S]*ends in `notFound\(\)` hands out no names/,
    boost: 'hands out no names',
  },
  {
    fact: "a layout's generateStaticParams lists its own folder's params for every page beneath it, and a page under it is asked once per value with { params }",
    recipe: /lists its own folder's params for EVERY page\s+beneath it/,
    guide: /A layout can export `generateStaticParams` for the params of its own folder/,
    boost: '[locale]/layout.tsx',
  },
  {
    fact: 'metadataBase may be read from the environment: unset or empty is no base and leaves urls relative, so process.env.APP_URL set only at runtime works; a relative share url with no base warns once in dev',
    recipe: /Unset or\nempty is NO BASE, quietly/,
    guide: /An unset or empty variable is no base, quietly/,
    boost: 'metadataBase: process.env.APP_URL',
  },
  {
    fact: 'the build lists every stored page whose share urls went out relative, since a stored page is not rendered again with a runtime base',
    recipe: /The build lists each stored page whose\nshare urls it left relative/,
    guide: /the build lists every stored page whose\nshare URLs it left relative/,
    boost: 'the build lists every stored page',
  },
  {
    fact: 'a build that cannot be given the address leaves its pages to first visit with a long revalidate and prerender = false, kept from there',
    recipe: /CAN'T be given the address \(one build, many domains\)/,
    guide: /#### When the build can't be given the address/,
    boost: 'A build that cannot be given the address',
  },
  {
    fact: 'RSC_PRERENDER=0 keeps only revalidate pages; a page without revalidate then renders on every request',
    recipe: /a page WITHOUT revalidate renders on EVERY request/,
    guide: /A page without `revalidate` has nothing to keep it/,
    boost: null,
    why: 'RSC_PRERENDER is a host-level build switch, not something an app author on Laravel sets',
  },
  {
    fact: 'metadata.alternates renders <link rel="canonical"> and <link rel="alternate" hreflang> per language, absolute with metadataBase',
    recipe: /alternates: \{ canonical, languages: \{ en, fr, 'x-default' \} \}/,
    guide: /\| `alternates` \| `<link rel="canonical">`/,
    boost: 'alternates:',
  },
  {
    fact: 'a site in several languages picks the locale at / (a route.ts reading Accept-Language and a locale cookie) and keeps the [locale] pages stored; the [locale] layout writes <html lang>',
    recipe: /\/ is app\/route\.ts, NOT a page/,
    guide: /`\/` picks a locale and redirects\. A `route\.ts` does it/,
    boost: 'Accept-Language',
  },
  {
    fact: 'backend data in a language is rpc(name, locale, ...): the locale is an argument, since a host call forwards no Accept-Language and a stored page is called at build as nobody; Laravel sets App::setLocale in every function that translates',
    recipe: /rpc\('Posts\.show', locale, slug\)[\s\S]*App::setLocale\(\$locale\) in EVERY/,
    guide: /rpc<Post>\('Posts\.show', locale, slug\)[\s\S]*Set it in every function that translates/,
    boost: 'App::setLocale',
  },
  {
    fact: 'under vite dev every page has a badge saying how production will answer it and what the render read; read it, or X-RSC-Kit, before changing caching code; devOverlay: false turns it off',
    recipe: /READ THE BADGE \(or X-RSC-Kit\) BEFORE CHANGING CACHING CODE/,
    guide: /rscKit\(\{ devOverlay: false \}\)/,
    boost: 'devOverlay',
  },
  {
    fact: 'real-visitor web vitals are <WebVitals endpoint> from @rsc-kit/core/web-vitals in the root layout, with web-vitals installed; one same-origin POST per hidden tab, kept by id at its last value, read at p75; path is the page loaded and navigations counts the client navigations CLS and INP span',
    recipe: /STORE BY id AND KEEP THE LAST\s+VALUE/,
    guide: /filter on `navigations = 0`/,
    boost: '<WebVitals endpoint=',
  },
  {
    fact: "a write-only field inside a block is not sent to the panel's edit form either; the block posts back from, and left empty keeps what that block had",
    recipe: /INSIDE A BLOCK, in the panel, it is not sent either/,
    guide: /A theme of your own\s+posts each block's `from`/,
    boost: 'name.i.from',
  },
  {
    fact: 'a source that wrote and then failed throws WrittenError, and the files the save stored are kept',
    recipe: /throw new WrittenError\(message\)/,
    guide: /throw `WrittenError` instead/,
    boost: 'WrittenError',
  },
  {
    fact: "an upload field's accept wildcard takes only what the bytes prove: image/* is not SVG, and text/* throws at definition",
    recipe: /a wildcard like 'image\/\*' takes only what the bytes prove/,
    guide: /a wildcard takes only\s+the types press can read from the bytes/,
    boost: "'image/*'",
  },
  {
    fact: "a money or date column is written in the resource's locale, or the column's .locale() and .currency(), en and USD by default",
    recipe: /col\.money\('price'\)\.currency\('EUR'\)/,
    guide: /### Money and dates in your locale/,
    boost: '.currency(',
  },
  {
    fact: 'an admin write-only field is shown empty on an edit, and leaving it empty keeps what is stored: update is not given it',
    recipe: /WRITE-ONLY FIELDS: /,
    guide: /Leave it empty and the\s+save keeps what is stored/,
    boost: 'writeOnly',
  },
  {
    fact: 'a navigation nothing answers stays on the page offline and loads the document online, so a stopped server shows the browser error rather than a dead click',
    recipe: /online it is\s+the server that is down, and the url is loaded as a document/,
    guide: /The url is loaded as a\s+document, as a plain link would be/,
    boost: 'loads the url as a document',
    why: 'what an app sees when its server stops',
  },
  {
    fact: "<Form>'s onSuccess result is split on redirected: after `if (result.redirected) return`, result.data is the action's own type, not T | undefined; a redirect back to the page is a success with no data",
    recipe: /makes result\.data a string AFTER\n`if \(result\.redirected\) return`/,
    guide: /There is no `data` then, only where it went/,
    boost: 'if (result.redirected) return',
  },
  {
    fact: 'across a deploy the tapped Link stays pending until the new document arrives, and a second tap on it waits on the same navigation',
    recipe: /The tapped Link stays pending \(data-pending, useLinkStatus\) until that\s+document arrives/,
    guide: /The link stays pending through the reload/,
    boost: null,
    why: 'the router does it and an app writes nothing; the skill already teaches data-pending',
  },
  {
    fact: 'turning offline off needs nothing more: a build without it writes a /sw.js that removes the old worker and its caches',
    recipe: /TURNING IT OFF: remove offline and deploy/,
    guide: /a build without `offline` writes\s+a worker there that deletes the caches/,
    boost: null,
    why: 'no app code or Laravel side to it; the build does it',
  },
  {
    fact: 'a visitor with JavaScript off gets what is inside a Suspense: the streamed page sends them to ?_nojs=1, answered whole; the page never sees _nojs',
    recipe: /url='\/page\?_nojs=1'/,
    guide: /Your page never sees `_nojs`/,
    boost: '_nojs',
  },
  {
    fact: "a PPR shell sends a visitor with JavaScript off to its own url marked ?_nojs=1 too, a pattern's shell and one an edge serves from its cache included",
    recipe: /A PPR SHELL carries\nthe tag too/,
    guide: /whether the\s+renderer serves it or an \[edge\]/,
    boost: null,
    why: "nothing to write: the same tag on more pages, and the edge is the platform's",
  },
  {
    fact: 'a new app with auth is a starter kit: create-rsc-kit --kit js or --kit go downloads it into an empty directory and runs its setup; the Laravel kit is laravel new --using',
    recipe: /my-app --kit go/,
    guide: /bun create rsc-kit my-app --kit go/,
    boost: null,
    why: 'a Laravel app is already made by laravel new; --kit laravel only points back to it',
  },
  {
    fact: "a backend action with a schema in rsc-host.json is checked in the browser with no schema prop, with the backend's messages",
    recipe: /A BACKEND ACTION WITH A SCHEMA needs no `schema` prop/,
    guide: /`<Form>` checks it with no `schema`\s+prop/,
    boost: 'schema()',
  },
  {
    fact: 'a flag is OpenFeature in a JS app, its evaluation context built from cookies() and passed with each call',
    recipe: /client\.getBooleanValue\('new-banner', false, await visitor\(\)\)/,
    guide: /client\.getBooleanValue\('new-banner', false, await visitor\(\)\)/,
    boost: null,
    why: 'a Laravel app decides flags with Pennant, which the Boost skill gives as its own fact',
  },
  {
    fact: 'a Pennant flag for the signed-in user streams per visitor; Feature::for(null) is stored at build',
    recipe: /Feature::for\(null\) is answered at build and stored/,
    guide: /`Feature::for\(null\)`, is\s+answered once at build/,
    boost: 'Feature::for(null)',
  },
  {
    fact: 'the OpenFeature Go SDK reads its own context value, so the build stores nothing until NotTheVisitor names it',
    recipe: /NotTheVisitor\("github\.com\/open-feature\/go-sdk\/openfeature"\)/,
    guide: /NotTheVisitor\("github\.com\/open-feature\/go-sdk\/openfeature"\)/,
    boost: null,
    why: 'Go only; a Laravel app never meets it',
  },
  {
    fact: 'whether a CDN answered is its own entry in Cache-Status, since X-RSC-Kit is stored with the copy',
    recipe: /entry in Cache-Status/,
    guide: /read `Cache-Status`/,
    boost: 'Cache-Status',
  },
  {
    fact: 'refuse(message, data) declines on purpose, with data the page acts on',
    recipe: /refuse\(message, data\)/,
    guide: /refuse\(/,
    boost: 'Rsc::refuse(',
  },
  {
    fact: 'a backend refusal with a status keeps its message, and an abort() without one says "Refused."',
    recipe: /Refused\./,
    guide: /Refused\./,
    boost: 'Refused.',
  },
  {
    fact: "formRefusal is typed from the form's action, with no cast",
    recipe: /formRefusal, typed from the form's/,
    guide: /formRefusal/,
    boost: 'formRefusal',
  },
  {
    fact: 'a redirected call to a backend action resolves { redirected }, as any action does; check result.redirected',
    recipe: /a redirect result\.redirected/,
    guide: /a redirect is `result\.redirected` on all of them/,
    boost: 'result.redirected',
  },
  {
    fact: 'a page never answers an image, script, stylesheet or font request',
    recipe: /Sec-Fetch-Dest/,
    guide: /Sec-Fetch-Dest/,
    boost: 'Sec-Fetch-Dest',
  },
  {
    fact: 'app.markup(path) is the page without its scripts, for asserting on what is shown',
    recipe: /markup\(/,
    guide: /markup\(/,
    boost: 'app.markup(path)',
  },
  {
    fact: 'a notFound() decided after the shell shows not-found.tsx where the page was, and error.tsx never sees it',
    recipe: /where the page was/,
    guide: /where the page was/,
    boost: 'where the page was',
  },
  {
    fact: 'through a generated stub a backend refusal reaches the form as its message, and its data as formRefusal / result.refusal, typed unknown',
    recipe: /Through a generated stub[\s\S]*the data formRefusal[\s\S]*typed unknown/,
    guide: /Through a generated stub[\s\S]*A refusal's data is `formRefusal` or\s+`result\.refusal`, typed `unknown`/,
    boost: "Rsc::refuse('Still in use'",
  },
  {
    fact: 'a not-found.tsx beside a layout answers notFound() from the pages under it, inside that layout; the nearest wins',
    recipe: /nearest one above the page wins/,
    guide: /nearest one above the page that said so wins/,
    boost: 'the nearest one above the page wins',
  },
  {
    fact: 'a backend stub resolves with an ActionResult; nothing it answers throws',
    recipe: /RESOLVES WITH AN ActionResult[\s\S]*nothing it answers throws/,
    guide:
      /A backend's generated action resolves with the same result as an action built\s+on `createActionClient\(\)`\. \*\*Nothing the backend answers throws/,
    boost: 'resolves with an `ActionResult`',
  },
  {
    fact: "a JS action whose handler returns a stub's result hands it on as its own; one that awaits a stub and goes on checks r.serverError",
    recipe: /if \(r\.serverError\) refuse\(r\.serverError\)/,
    guide: /if \(r\.serverError\) refuse\(r\.serverError\)/,
    boost: null,
    why: 'a Laravel app writes its actions in PHP and awaits no stub from a JavaScript handler',
  },
  {
    fact: 'a stub whose input was refused resolves { validationErrors }, as any action does',
    recipe: /as does a backend stub whose input was refused/,
    guide:
      /Input the backend refused, with `fieldErrors\(\)` or a `ValidationException`,\s+is `result\.validationErrors`/,
    boost: 'result.validationErrors',
  },
  {
    fact: "a server-only engine module in the browser bundle fails the build, and your own server files use import 'server-only'",
    recipe: /ended up in the\s+browser bundle/,
    guide: /A server module in the browser bundle/,
    boost: 'ended up in the browser bundle',
  },
  {
    fact: "error() and clearErrors() are typed from the action's input, so a typo fails tsc",
    recipe: /TYPED from the action's input/,
    guide: /## Field names|\[Field names\]/,
    boost: 'FieldNamesOf',
  },
  {
    fact: 'a wrapper around a stub declares its form fields with FormFields<N> on its parameter',
    recipe: /FormFields<'id' \| 'name'>/,
    guide: /FormFields<'id' \| 'name'>/,
    boost: 'FormFields',
  },
  {
    fact: 'a team-scoped stub is a form action as stub.bind(null, team), bound into a const; a form that posts nothing names fields with the fields prop',
    recipe: /stub\.bind\(null, team\)[\s\S]*fields=\{\['size'\]\}/,
    guide: /Bind into a `const` first/,
    boost: 'bind(null, team)',
  },
  {
    fact: 'a change made straight in the database says nothing to open tabs; the writer calls changed(), or a trigger moves the version row',
    recipe: /A DIRECT DATABASE EDIT/,
    guide: /A change made straight in the database/,
    boost: 'straight in the database',
  },
  {
    fact: 'the host-call secret rotates with RSC_HOST_CALL_SECRET_PREVIOUS on the backend, which answers either until it is removed',
    recipe: /RSC_HOST_CALL_SECRET_PREVIOUS \(it answers either\)/,
    guide: /as `RSC_HOST_CALL_SECRET_PREVIOUS`: it answers either/,
    boost: 'RSC_HOST_CALL_SECRET_PREVIOUS',
  },
  {
    fact: 'a refused connection to the backend is tried again for 2s, since nothing was sent; nothing else is retried',
    recipe: /refused connection is tried again/,
    guide: /A refused connection is tried again/,
    boost: null,
    why: 'nothing for an app author to do; it is what makes a backend started beside the renderer work on the first page',
  },
  {
    fact: 'RSC_BACKEND_HEADERS, a JSON object, puts fixed headers on every request to the backend and nowhere else',
    recipe: /RSC_BACKEND_HEADERS=\{"X-Preview-Token":"\.\.\."\} \(JSON object\)/,
    guide: /set\n`RSC_BACKEND_HEADERS` on the renderer to a JSON object/,
    boost: null,
    why: 'set by the platform on a deployment, not by an app author; nothing in a Laravel app changes',
  },
  {
    fact: 'the build lists backendPaths in .output/rsc-kit.json for a proxy in front, and the host-call endpoint is neither a backend path nor forwarded from a browser',
    recipe: /backendPaths in\s+\.output\/rsc-kit\.json/,
    guide: /refused from outside/,
    boost: null,
    why: 'it is for the platform or proxy in front of the app; a Laravel app author names backendPaths as before and does nothing else',
  },
  {
    fact: 'backendPaths forwards a backend prefix before any page is matched, so a dynamic root route cannot shadow it',
    recipe: /backendPaths: \['\/auth'/,
    guide: /backendPaths: \['\/auth'/,
    boost: 'backendPaths',
  },
  {
    fact: "a page's own share image is an opengraph-image file in its folder (nearest wins), and an exported openGraph.images replaces the site's instead of following it",
    recipe: /A page's OWN share image is a file beside it/,
    guide: /### A page's own share image/,
    boost: 'opengraph-image',
  },
  {
    fact: "a file in src/commands is a release step or a worker, run as ./app <name> or node .output/server/commands.mjs <name>; its return value is the exit code, and instrumentation.ts's register() runs only for one that exports register = true",
    recipe: /export const register = true/,
    guide: /export const register = true/,
    boost: 'src/commands',
  },
  {
    fact: "a section beside a layout is refreshed by name from any page under that layout, so what every tab shares (a header, a status) lives in the layout and does not go away between tabs; a page's own section of a name shadows its layout's",
    recipe: /A LAYOUT'S REGION/,
    guide: /beside each of its layouts/,
    boost: 'beside its layouts',
  },
  {
    fact: 'a section is exported by a name (const Repos = section(...); export default Repos), because an editor offers an import by the name a default export has and a call has none',
    recipe: /offered as reposSection/,
    guide: /OrdersSection/,
    boost: 'export default Repos',
  },
  {
    fact: 'a section is named by its file, and a section() name that differs fails the build',
    recipe: /the name is the file's: repos\.section\.tsx is section\('repos'\)/,
    guide: /the build refuses\s+one, and says which file to rename/,
    boost: 'name it after its file',
    why: 'an app author who names a section differently from its file sees revalidate() typecheck and then refresh nothing',
  },
  {
    fact: 'a built server started with no NODE_ENV sets the mode it was built in, in its own process, before the app loads',
    recipe: /sets the one it was built with in its own process/,
    guide: /gives its own process the mode it was built\s+in/,
    boost: 'started with no `NODE_ENV` sets the one it was built with',
    why: 'an app author who sets NODE_ENV for the renderer, or reads it through a spread, needs to know the process has it',
  },
  {
    fact: 'a refreshed section is swapped in as a transition: it keeps what it showed until the new content is ready, never its skeleton',
    recipe: /A refresh is swapped in as a\s+transition/,
    guide: /A refresh keeps the section on screen until it is ready/,
    boost: null,
    why: 'nothing for an app author to do or avoid; the skill does not describe how a section is swapped in',
  },
  {
    fact: 'a prefetched link runs its guard ahead of the click with the session left as it was: a JS guard asks prefetching() before it remembers anything, a backend is told by x-rsc-prefetch (Laravel $request->prefetch(), Go rsckit.Prefetching), a cookie set then never reaches the browser, and the click asks the guard again',
    recipe: /asks prefetching\(\) \(from\s+@rsc-kit\/core\/request\) first/,
    guide: /if \(!prefetching\(\)\)/,
    boost: "leaves the visitor's session as it found it",
  },
  {
    fact: 'draftMode().enable() from an action, route.ts or middleware makes one visitor skip every stored, kept and cached copy and render fresh, private, no-store; isEnabled does not make a page dynamic; the backend is told by X-RSC-Draft: 1, read as $request->draft() / rsckit.Drafting(ctx)',
    recipe: /Draft mode is ONE VISITOR'S switch/,
    guide: /`X-RSC-Draft: 1`/,
    boost: 'draftMode()',
  },
  {
    fact: 'a link on screen asks for its payload again when it comes back into view or the tab is visible again, which is a request only once the held payload expired, and there is no timer',
    recipe: /link comes back into view or the tab is visible again/,
    guide: /A link asks\s+again when it comes back into view/,
    boost: null,
    why: "Link prefetching is the engine's and the app author does nothing for it; the skill does not describe when a Link prefetches",
  },
  {
    fact: 'a command does not import instrumentation.ts unless it exports register = true as a literal: the rest run from a bundle that leaves it out, so its env validation does not run for them, and a command validates what it imports',
    recipe: /does NOT import this one unless it/,
    guide: /By default it is not imported/,
    boost: 'does not import `instrumentation.ts` unless it exports `register = true`',
  },
  {
    fact: "a command's second argument is the context { signal, deadline }, typed CommandContext from @rsc-kit/core/commands (defineCommand types a command); deadline is a getter, so it is read as context.deadline and never destructured, and signal can already be aborted when the command starts, so signal.aborted is checked before waiting on abort",
    recipe: /do NOT destructure it/,
    guide: /Do not destructure deadline/,
    boost: null,
    why: "a Laravel app's workers and release steps are artisan's; the skill describes src/commands only as the renderer's own occasional work and does not teach the worker API",
  },
  {
    fact: 'a stop before the first line of a compiled binary is the default action (143), and Bun parses the whole binary first, so a binary that runs workers is compiled with --splitting',
    recipe: /--splitting/,
    guide: /--splitting/,
    boost: null,
    why: 'only a worker run from a compiled binary meets it, and a Laravel app drains its queue with artisan, so the skill does not teach compiling workers',
  },
  {
    fact: 'a stop reaches a command before it starts (the signal is already aborted and its event has fired) or after (the event fires while it runs), so a command that waits checks signal.aborted as it starts AND listens for abort',
    recipe: /needs BOTH/,
    guide: /needs both/,
    boost: null,
    why: "a Laravel app's workers are artisan's; the skill does not teach the worker API",
  },
  {
    fact: "a compiled binary carries the native packages the build traced and writes them on its first start to RSC_KIT_RUNTIME_DIR (default: beside the binary), so it needs a writable directory; compiling for another platform without that platform's packages installed fails the build and names them",
    recipe: /RSC_KIT_RUNTIME_DIR/,
    guide: /RSC_KIT_RUNTIME_DIR=\/tmp\/app/,
    boost: null,
    why: "only a compiled binary meets it, and a Laravel app's renderer is not usually shipped as one, so the skill does not teach compiling",
  },
  {
    fact: 'the compile step is two scripts, compile (vite build && bun run compile:binary) and compile:binary (bun build --compile alone), and the build marker names compile:binary, so a deploy that has just built does not build again; a compile holding both builds twice and the build says so',
    recipe: /do NOT put vite build back inside compile:binary/,
    guide: /a deploy runs that one, so it\s+builds once/,
    boost: null,
    why: "only a compiled binary meets it, and a Laravel app's renderer is not usually shipped as one, so the skill does not teach compiling",
  },
  {
    fact: 'compile:aot compiles the build with bun build --compile --aot (Bun 1.5, experimental), for the machine it runs on, and an app with native packages adds --aot-allow-code-from-disk or the binary stops at start',
    recipe: /--aot-allow-code-from-disk to the script/,
    guide: /Add\s+`--aot-allow-code-from-disk` to the script/,
    boost: null,
    why: "only a compiled binary meets it, and a Laravel app's renderer is not usually shipped as one, so the skill does not teach compiling",
  },
  {
    fact: "a page passes done to a blueprint's Form to replace the blueprint's done for itself; refused where the blueprint redirects",
    recipe: /A page may replace done for itself: <signup\.Form done=/,
    guide: /A page can say its own `done`, for that page alone/,
    boost: '<signup.Form done=',
  },
  {
    fact: "inside a blueprint's handle, url() is the url of the page the form was sent from, query included, with or without JavaScript",
    recipe: /Which page it was sent from: a form posts to its own page, so in handle\(\)/,
    guide: /inside `handle`, `url\(\)` is that page's/,
    boost: 'Which page a form was sent from',
  },
  {
    fact: "press ships its client components compiled by the React Compiler, and an app's compiler skips node_modules, so nothing is added to its sources for press",
    recipe: /do not add press to its sources/,
    guide: /nothing to add to the compiler's sources for it/,
    boost: null,
    why: 'nothing for an app to do: press is compiled before it is published, whatever the app compiles',
  },
  {
    fact: '--aot stops a compiled binary loading .env from the directory it runs in, which a plain binary does, so compile:aot passes --compile-autoload-dotenv',
    recipe: /passes --compile-autoload-dotenv so they behave alike/,
    guide: /turns it back on with `--compile-autoload-dotenv`/,
    boost: null,
    why: "only a compiled binary meets it, and a Laravel app's renderer is not usually shipped as one, so the skill does not teach compiling",
  },
  {
    fact: '--sourcemap with --compile writes .map files beside the binary (one per chunk with --splitting), which the binary does not read, so only dist/app is shipped',
    recipe: /rm -f dist\/\*\.map/,
    guide: /rm -f dist\/\*\.map/,
    boost: null,
    why: "only a compiled binary meets it, and a Laravel app's renderer is not usually shipped as one, so the skill does not teach compiling",
  },
  {
    fact: 'a GET <Form> whose action is the page on screen keeps that page and its old results up while the query runs, with pending true until the new results land (no shell, no skeleton); a Link or visit() to the same path is still a page of its own',
    recipe: /A SEARCH ON THE PAGE IT IS ON/,
    guide: /### A search on the page it is on/,
    boost: 'search on the page it is on',
  },
  {
    fact: "the last error a page threw is kept in the tab's sessionStorage under rsc-kit:error, so a page that went blank can be read after the fact",
    recipe: /A PAGE THAT WENT BLANK/,
    guide: /## Reading an error after the page went blank/,
    boost: `sessionStorage.getItem('rsc-kit:error')`,
  },
  {
    fact: 'instrumentation-client.ts runs before the page hydrates, and its onError receives every error React handled at the root, which window.onerror never sees',
    recipe: /export\s+onError\(error, info\) from src\/instrumentation-client\.ts/,
    guide: /## In the browser/,
    boost: `which \`window.onerror\` and \`unhandledrejection\` never see`,
  },
  {
    fact: "error.tsx's reset() asks the server for the page again (layouts kept) and renders the answer, so Try again recovers from a failure that has passed; no refresh() or reload beside it",
    recipe: /reset\(\) ASKS THE SERVER AGAIN/,
    guide: /`reset\(\)` asks the server for the page again/,
    boost: 'asks the server for the page again',
  },
  {
    fact: 'an OpenTelemetry SDK registered in instrumentation.ts traces every request - the route, each render until its stream ends, middleware, actions, queries, route.ts and each rpc() call, which sends traceparent to the backend - on every host, with no context manager, flushed through waitUntil',
    recipe:
      /Tracing: register an OpenTelemetry SDK INSIDE register\(\)[\s\S]*sends traceparent[\s\S]*WITHOUT a\ncontext manager/,
    guide: /## Tracing[\s\S]*### Following a request into the backend[\s\S]*Spans nest without a context manager/,
    boost: `register an OpenTelemetry SDK inside \`register()\``,
  },
  {
    fact: "instrumentation.ts's onRequest() is called once each response is over - last byte sent or the visitor gone mid-stream (aborted) - with durationMs, status, a pathname without its query and only the headers onRequestHeaders names; it is the request log, not middleware",
    recipe: /Request logging: export onRequest\(\)/,
    guide: /## Logging requests/,
    boost: null,
    why: "the skill does not teach instrumentation.ts: a Laravel app logs its requests in Laravel, and the renderer's own log is the engine docs' to describe",
  },
  {
    fact: 'the build names a server file whose code, or a library\'s under it, reaches a hook the server lacks (fails as "useState is not a function"); add "use client" to it; icons and packages with their own directive are not named',
    recipe: /server files reach client-only React/,
    guide: /reaches a hook the server does not have/,
    boost: null,
    why: 'the build note is the engine\'s; a Laravel app\'s components follow the same rule the skill already states for "use client"',
  },
  {
    fact: 'a command that throws exits 1 with the error and every cause under it on a [cause]: line, so a wrapped database error says why',
    recipe: /each cause on a \[cause\]: line/,
    guide: /each on a `\[cause\]:` line/,
    boost: null,
    why: "the skill sends migrations and workers to artisan, not src/commands, so the database errors this is about reach a Laravel app through Laravel's own output",
  },
  {
    fact: 'a backend 401, 403 or 404 behind a generated stub reaches the form as its message and resolves a direct await with { serverError }, never a 500',
    recipe: /a backend 404 in an action\nis its message, never a 500/,
    guide: /An action has no not-found\n  page, so a 404 is the message, never a 500/,
    boost: 'in an action, the message as `formError`',
  },
  {
    fact: 'every server build writes .output/edge.json, the edge contract (v2) marker: the url patterns of the shells and the concrete paths of the static pages an edge may serve from its cache, each less every guarded or host-bound page, at most 200 each; /_edge/page and /_edge/resume answer only the EDGE_TOKEN; never derived from the rsc-static files',
    recipe: /edge\.json[\s\S]*EDGE_TOKEN/,
    guide: /`\.output\/edge\.json`[\s\S]*EDGE_TOKEN/,
    boost: null,
    why: "a Laravel app is deployed behind Laravel, which proxies every page to the renderer; an edge that caches pages is a platform's, and the skill does not teach deploying one",
  },
  {
    fact: 'the edge contract build covers every stored page, shell and postponed state as well as the client bundle, so a release changing only what the server renders is a new build; it is not the version a tab reloads for',
    recipe: /build covers\s+the client bundle and every stored page's bytes/,
    guide: /client bundle and the bytes of every stored page/,
    boost: null,
    why: 'what an edge checks a cached page against; a Laravel app has no such edge in front of it',
  },
  {
    fact: 'a root middleware.ts is above every page, so it empties both edge.json lists, and the build names the middleware that kept each page out',
    recipe: /root\nmiddleware\.ts[\s\S]*empties both lists/,
    guide: /A root `middleware\.ts` empties both lists/,
    boost: null,
    why: "an edge in front of the renderer is a platform's; a Laravel app sets its security headers in Laravel",
  },
  {
    fact: "rscKit({ contentSecurityPolicy }) sends a strict policy on every page and adds what the page's own inline code needs - hashes where the body is whole (stored, kept, a shell), a nonce per response where it streams - so no 'unsafe-inline'",
    recipe: /rscKit\(\{ contentSecurityPolicy: \{\} \}\)/,
    guide: /contentSecurityPolicy: \{\},/,
    boost: 'contentSecurityPolicy',
  },
  {
    fact: 'under the policy an inline <script> or <style> the app writes runs only in a stored page or shell; inside a Suspense hole, on a per-request page or after a navigation it is refused, so CSS goes in a stylesheet',
    recipe: /One inside a <Suspense> hole/,
    guide: /One inside a Suspense hole/,
    boost: 'inline `<style>`',
  },
  {
    fact: 'every server build writes .output/files.json: the files a front may serve from disk, their headers (route rules, /assets/** immutable, /sw.js /sw-app.js /manifest.webmanifest /_app/** max-age=0), precompressed encodings, and that no middleware runs for them',
    recipe: /\.output\/files\.json/,
    guide: /\.output\/files\.json/,
    boost: null,
    why: 'a deployment front reads it, not an app author: a Laravel app never writes or reads it',
  },
  {
    fact: 'files.json fails closed: a file under a route rule it cannot state (a pattern, redirect, cors, proxy) is left out and goes to the app; paths are raw, not percent-encoded',
    recipe: /fails closed: a file under a route rule it cannot\s+state/,
    guide: /The list fails closed/,
    boost: null,
    why: 'a deployment front reads it, not an app author: a Laravel app never writes or reads it',
  },
  {
    fact: "subdomain routing needs the site named by metadataBase or rscKit({ hosts }); a Laravel app names APP_URL's host in hosts, which also covers example.test",
    recipe: /hosts: \[new URL\(env\.APP_URL\)\.host\]/,
    guide: /hosts: \[new URL\(env\.APP_URL\)\.host\]/,
    boost: 'new URL(env.APP_URL).host',
  },
  {
    fact: "a link to a subdomain, a tenant or a custom domain is hostUrl(host, path): the host autocompletes to app/'s top-level folders and takes any string, the path is typed for that host, and hostUrl(path) is the site",
    recipe: /hostUrl\('merchant', '\/orders'\)/,
    guide: /hostUrl\('merchant', '\/orders'\)/,
    boost: "hostUrl('merchant', '/orders')",
  },
  {
    fact: "rscKit({ subdomains }) makes a folder's subdomain its only url: the path form redirects, and Link, visit(), redirect() and Laravel's route() go to the subdomain",
    recipe: /subdomains:\s*\['merchant'\]/,
    guide: /subdomains: \['merchant'\]/,
    boost: "subdomains: ['merchant']",
  },
  {
    fact: 'CDN-Cache-Control goes out only when a purge can reach the CDN, and a purge of a subdomain folder path also names the path visitors use',
    recipe: /CDN-Cache-Control is sent\s+ONLY when a purge can reach the CDN/,
    guide: /`CDN-Cache-Control` goes out only when a purge can reach/,
    boost: null,
    why: 'Homeport sets CDN_PURGE_URL on the platform; a Laravel app author does nothing',
  },
  {
    fact: "subdomains redirects and places links only on the site's own host, edge.json leaves the folder out, and a backendPaths entry under it stops the build",
    recipe: /edge\.json leaves the folder out/,
    guide: /`edge\.json` lists none of the folder's pages/,
    boost: null,
    why: 'what a Laravel app author sees is unchanged; it is what a preview and the platform in front see',
  },
  {
    fact: 'one dev server per app: a second vite names the first, exits in a terminal and waits under a runner (composer dev, artisan dev)',
    recipe: /In a\nterminal the second exits, naming the pid to stop; under a runner it waits/,
    guide: /In a terminal it exits/,
    boost: 'In a terminal it exits',
  },
  {
    fact: 'a subdomain with no directory of its name is served by path, and the dev server says so once per host, naming the directory to add',
    recipe: /has no app\/merchant\/ - served\nby path/,
    guide: /has no app\/merchant\/ - served by path, as the site's own/,
    boost: 'served by path',
  },
  {
    fact: 'two pages at one url - (home)/page.tsx and (preview)/(home)/page.tsx are both / - stop the dev server and the build with an error naming both',
    recipe: /are both \/ and stop the build\nwith an error naming both/,
    guide: /the dev server and the build stop\swith an error naming both files/,
    boost: 'both the page at',
  },
  {
    fact: 'rsc:install runs rsc-kit init, which asks about the React Compiler, Tailwind, shadcn/ui and oxlint - never a validation library or typed env with Laravel; composer require cannot ask',
    recipe: /In a terminal it asks: React Compiler,\nTailwind, shadcn\/ui, oxlint/,
    guide: /- oxlint, unless oxlint or ESLint already is\./,
    boost: 'oxlint',
  },
  {
    fact: "a server action that fails in development opens Vite's error overlay with the backend's exception and the app's own file:line; production answers a bare 500",
    recipe: /server ACTION that fails in development opens Vite's error overlay/,
    guide: /A server action that fails the same way opens Vite's error overlay on the page/,
    boost: 'error overlay',
  },
  {
    fact: "components.json's tailwind.css must be a stylesheet the app loads - styles.css or one it imports; Laravel's resources/css/app.css is loaded only by Blade's @vite, so rsc-kit init imports it from styles.css",
    recipe: /tailwind\.css must be a stylesheet the app loads/,
    guide: /In\na Laravel app, `init` makes `styles.css` import `resources\/css\/app\.css`/,
    boost: 'resources/css/app.css',
  },
  {
    fact: 'rsc-host.json is rewritten every dev start and build, so it is gitignored (init and create-rsc-kit add it), and a CI typecheck before the build runs rsc:host-manifest first',
    recipe: /so it\nis gitignored \(init and create-rsc-kit add it\)/,
    guide: /`create-rsc-kit` for an app with a backend, add `rsc-host.json` to\n`.gitignore`/,
    boost: 'rsc-host.json',
  },
  {
    fact: "a public/ file at a url the app serves (Laravel's empty public/favicon.ico, its public/robots.txt) is answered instead of the app's favicon.ico or robots.ts, and dev start and the build warn naming both",
    recipe: /is answered at \/robots\.txt/,
    guide: /Laravel's skeleton ships a\n`public\/robots\.txt`/,
    boost: 'public/favicon.ico',
  },
  {
    fact: "a library that takes a nonce (next-themes) is given useNonce() from @rsc-kit/core/useNonce, a client hook reading the document's nonce, never a server-read nonce passed down as a prop; undefined on a page allowed by hash",
    recipe: /useNonce\(\) from '@rsc-kit\/core\/useNonce'/,
    guide: /`useNonce\(\)` is the nonce to give/,
    boost: 'useNonce()',
  },
  {
    fact: 'a nonce policy set in a middleware or the backend in front is never seen by React, so streamed pages are refused; the policy goes in contentSecurityPolicy, and the build refuses one in headers too',
    recipe: /Do NOT set a nonce policy in a middleware/,
    guide: /same header twice/,
    boost: 'CSP package',
  },
  {
    fact: "vite dev sends the same policy plus 'unsafe-eval' and the dev server origin, every page by nonce, Vite's CSS updates and overlay included - so a refusal shows while you work, not first in production",
    recipe: /In vite dev the same policy is sent/,
    guide: /\*\*`vite dev`\*\* sends the same policy/,
    boost: "'unsafe-eval'",
  },
  {
    fact: 'contentSecurityPolicy.extend adds sources to the default policy, each directive starting from its fallback; directives replaces it',
    recipe: /it ADDS to the default/,
    guide: /`extend` adds sources to the default/,
    boost: 'contentSecurityPolicy: { extend:',
  },
  {
    fact: 'a static export carries the policy as a <meta> per page with its own hashes, without the directives only a header can carry',
    recipe: /<meta http-equiv="Content-Security-Policy"> per page/,
    guide: /its\s+policy as a `<meta http-equiv="Content-Security-Policy">`/,
    boost: null,
    why: 'a Laravel app has its backend behind the renderer, so it is never a static export',
  },
  {
    fact: 'under a policy edge.json lists the shells as nonceShells, served only by an edge that mints a nonce per response and sends it on the resume as Edge-Nonce; each static page goes to the edge with its policy and hashes',
    recipe: /edge\.json moves the shells\nto nonceShells/,
    guide: /the\nshells move from `shells` to `nonceShells`/,
    boost: null,
    why: "an edge in front of the renderer is a platform's, not something a Laravel app configures",
  },
  {
    fact: 'rscKit({ headers }) sets fixed headers on every response and hands them to an edge with each page, so security headers no longer need a root middleware that keeps every page out of edge.json; only the contract allow list, never Cache-Control or Link',
    recipe: /rscKit\(\{ headers: \{ 'X-Frame-Options':/,
    guide: /The ones that are the same on every page go in the config/,
    boost: null,
    why: 'a Laravel app sets its security headers in Laravel middleware, which every page passes through on its way to the renderer, and has no edge contract in front',
  },
  {
    fact: 'a Laravel Go app mounts the endpoint with laravelgo.Mount, never route.Handle, which runs after the session is saved and loses a login',
    recipe: /laravelgo\.Mount\(route,[\s\S]*NOT route\.Handle/,
    guide: /must not be mounted that way/,
    boost: null,
    why: 'Laravel Go only; a Laravel PHP app never meets it',
  },
  {
    fact: 'a Go type with its own MarshalJSON is unknown in TypeScript unless it has a JSONSchema method, which is then its type',
    recipe: /give the type a JSONSchema method/,
    guide: /Give the type a `JSONSchema` method that says it/,
    boost: null,
    why: "a Go host's types; a Laravel app's rpc() types come from PHP signatures",
  },
  {
    fact: 'refreshing one section keeps the pages held for Back and what was prefetched; refreshing the page or all drops them',
    recipe: /refresh\('<section>'\) keeps the\s+pages held for Back/,
    guide: /Refreshing\s+one section keeps them/,
    boost: null,
    why: 'a fix to the router; the skill never said a section refresh dropped the pages held for Back, and nothing changes in what an app author writes',
  },
  {
    fact: 'a refreshed section in a layout keeps what the refresh rendered across a visit to another page under that layout',
    recipe: /What a refresh rendered lasts\s+as long as the layout/,
    guide: /A refresh lasts as long as its layout/,
    boost: null,
    why: "a fix to the router; the skill already says a layout's section is refreshed by name and never said a navigation undid it",
  },
  {
    fact: 'a static page an edge serves boots with no request to the origin: its payload is an immutable /assets/_rsc/<hash>.rsc named in its document',
    recipe: /\/assets\/_rsc\/<hash>\.rsc \(immutable\)/,
    guide: /`\/assets\/_rsc\/<hash>\.rsc`/,
    boost: null,
    why: "an edge in front of the renderer is a platform's; a Laravel app serves its pages through Laravel",
  },
  {
    fact: "a query takes its schema's input, and cannot redirect",
    recipe: /a query cannot redirect/,
    guide: /A query cannot redirect/,
    boost: 'It cannot redirect',
  },
  {
    fact: 'a crawler is answered once the page has finished, so it gets the real 404',
    recipe: /crawler/,
    guide: /crawler/i,
    boost: 'crawler',
  },
  {
    fact: 'type-aware lint rules catch an action result read as text (`${result}` instead of result.data)',
    recipe: /restrict-template-expressions/,
    guide: /restrict-template-expressions/,
    boost: 'restrict-template-expressions',
  },
  {
    fact: "a client component is tested by mounting it, with the DOM registered by the file's first import",
    recipe: /import '\.\/dom'/,
    guide: /import '\.\/dom'/,
    boost: "import './dom'",
  },
  {
    fact: 'createTestApp refuses to run while a DOM is registered globally',
    recipe: /createTestApp then refuses|refuses to run/,
    guide: /refuses to run while a DOM/,
    boost: '`createTestApp` refuses to run',
  },
  {
    fact: 'a url named in backendPaths is a document load in the browser, never a page: a Link, visit() or redirect() to it loads the document and is never prefetched, so the backend route may bounce on to another site; unnamed, the router fetches it as a payload and the bounce fails with nothing happening; a redirect to another site works as written, and the url that redirected is replaced in history',
    recipe: /A named prefix is also a DOCUMENT LOAD/,
    guide: /## Leaving the app/,
    boost: 'never a page in the browser',
  },
  {
    fact: 'a backendPaths entry may have a dynamic segment: /login/[provider] is /login/google and what is under it, not /login; a page it would cover stops dev and the build',
    recipe: /backendPaths: \['\/login\/\[provider\]'\]/,
    guide: /backendPaths: \['\/login\/\[provider\]'\]/,
    boost: "backendPaths: ['/login/[provider]']",
  },
  {
    fact: 'a prefix named in backendPaths is typed as a Route (RegisterBackend in the generated rsc-routes.d.ts), so a Link or redirect() to it needs no cast; the prefix is a segment boundary, so /gitlabs is still refused',
    recipe: /no `as Route`/,
    guide: /## The backend's urls/,
    boost: 'needs no cast',
  },
  {
    fact: 'a backend leaves a one-time message its own way: Laravel back()->with(), read by an rpc() in the page the flash lasts the render of; rsckit.Flash in Go, shown by useFlash()',
    recipe: /return back\(\)->with\('status', 'Invoice\s+sent\.'\)/,
    guide: /return back\(\)->with\('status', 'Profile updated\.'\);/,
    boost: "back()->with('status'",
  },
  {
    fact: 'a Laravel action answers as a controller does: redirect(), to_route() and back() returned are performed, a Responsable is asked, HttpResponseException from deeper in, back()->withErrors() is a 422',
    recipe: /A method answers as a controller does/,
    guide: /A method answers as a controller does/,
    boost: 'HttpResponseException',
  },
  {
    fact: "a backend's generated stub is a plain <form action>: it typechecks, and a redirect it returns is followed",
    recipe: /A stub is a plain form's action too/,
    guide: /can be a plain\n`<form>`, since a stub is what React's `action` takes/,
    boost: '<form action={session.destroy}>',
  },
  {
    fact: "a Laravel action's guards read the fields its form posted when the method takes a Request, so throttle:login counts per email",
    recipe: /throttle:login, keyed on the email, counts per email/,
    guide: /counts each email rather than one bucket/,
    boost: 'throttle:login',
  },
  {
    fact: 'a save that stays on the page returns its message, and <Form onSuccess> shows it, typed from the method; a flash is for a redirect',
    recipe: /SAYING IT WORKED/,
    guide: /## Saying it worked/,
    boost: 'onSuccess={(result) => toast.success(result.data)}',
  },
  {
    fact: 'a one-time message survives a redirect: flash() in the action, useFlash() in a client component, taken by the browser',
    recipe: /A MESSAGE FOR THE NEXT PAGE/,
    guide: /A page never reads it, so a stored or edge-cached page stays\s+cacheable/,
    boost: 'useFlash',
  },
  {
    fact: "an admin resource's form is any Standard Schema; one without Standard JSON Schema lists its fields",
    recipe: /THE FORM IS ANY STANDARD SCHEMA/,
    guide: /Standard JSON Schema/,
    boost: 'any Standard Schema',
  },
  {
    fact: 'an admin number field arrives as a number: z.number(), not z.coerce.number()',
    recipe: /NOT z\.coerce\.number\(\)/,
    guide: /not\s+`z\.coerce\.number\(\)`/,
    boost: 'not z.coerce.number()',
  },
  {
    fact: 'an admin data source is five functions told the context { tenant }, and find answering null is a 404',
    recipe: /The last argument of every call is the context \{ tenant \}/,
    guide: /told the\s+tenant as its last argument/,
    boost: '{ tenant }',
  },
  {
    fact: 'an admin table is server mode (one page per request) or client mode (list once with perPage: null)',
    recipe: /perPage: null and returns EVERY row/,
    guide: /once with `perPage: null`/,
    boost: 'perPage: null',
  },
  {
    fact: "an admin panel's authorize runs on every page and every save, delete and switch, and a refusal is a 404",
    recipe: /every page AND every save, delete and tenant switch/,
    guide: /on every save, delete and team switch/,
    boost: 'authorize',
  },
  {
    fact: "an admin panel can take its tenant from a url segment, path '/[team]/admin' with tenancy.param, and a team in the url that is not the visitor's is a 404",
    recipe: /tenancy: \{ tenants, param:\s+'team' \}/,
    guide: /A team in the url is a claim/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: 'an admin panel with tenancy.register sends a signed-in visitor with no tenants to the page that creates one, and its authorize refuses the link, the page and the action alike',
    recipe: /refuses the action before create runs/,
    guide: /refuses even when posted\s+directly, before `create` runs/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: "an admin panel's tenancy.profile edits only the current tenant, at the panel's /tenant, behind its own authorize",
    recipe: /edits the\s+CURRENT tenant only/,
    guide: /Which team is never posted/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: "an admin panel's tenancy.register path that the panel's own path could match (/admin/new beside /admin/[team]) throws at definePanel, naming the segment it would fill",
    recipe: /NO url the panel's path could match/,
    guide: /naming the segment it would fill/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: "a tenant form's create and update values are typed from its schema, and an image field uploads with the form when its storage has put; presign is refused",
    recipe: /values are TYPED from\s+form/,
    guide: /A storage that uploads from the browser\s+\(`presign`\) is refused/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: "an admin panel refuses a current tenant that is not one of the visitor's",
    recipe: /refuses a current\s+tenant that is not in tenants\(\)/,
    guide: /is not one of the visitor's own/,
    boost: 'tenants()',
  },
  {
    fact: 'an admin panel is mounted by seven route files, and the section is admin-table.section.tsx',
    recipe: /MUST be named admin-table\.section\.tsx/,
    guide: /must be named `admin-table\.section\.tsx`/,
    boost: 'admin-table.section.tsx',
  },
  {
    fact: "an admin plugin's onChange runs after the write and a throw never fails the save; publish with peers and the rsc-kit-admin-plugin keyword",
    recipe: /rsc-kit-admin-plugin/,
    guide: /rsc-kit-admin-plugin/,
    boost: 'rsc-kit-admin-plugin',
  },
  {
    fact: "an admin form is checked by the browser first, from the schema's constraints, with the message in FieldError; the server still checks every save",
    recipe: /BROWSER CHECK/,
    guide: /Checked in the browser first/,
    boost: 'Checked in the browser first',
  },
  {
    fact: "an admin resource can take the backend's generated actions instead of a schema, update taking the key second, as the FormRequest's route parameter",
    recipe: /the KEY COMES SECOND/,
    guide: /The key reaches the FormRequest as its route parameter/,
    boost: "ignore($this->route('product'))",
  },
  {
    fact: 'an admin list answers { rows, total } for numbered pages or { rows, next, prev } to page by cursor, told the cursor as query.cursor',
    recipe: /PAGES BY COUNT OR BY CURSOR/,
    guide: /Pages by count, or by cursor/,
    boost: 'cursorPaginate',
  },
  {
    fact: "a backend's 422 from an admin source's create or update shows under the form's fields, uncaught",
    recipe: /A BACKEND 422/,
    guide: /the panel treats the backend's refusal and its\s+own the same way/,
    boost: 'Nothing to catch',
  },
  {
    fact: 'the admin panel is @rsc-kit/press: definePanel from /admin, drawn by a theme from /shadcn; @rsc-kit/admin is gone',
    recipe: /There is no @rsc-kit\/admin any more/,
    guide: /`@rsc-kit\/press\/shadcn` - the shadcn theme/,
    boost: '@rsc-kit/press/shadcn',
  },
  {
    fact: 'a panel theme is an object of components given data, bound actions and drawn elements; spread shadcn to replace one page',
    recipe: /a theme only draws/,
    guide: /To change one page, spread the shipped theme/,
    boost: '...shadcn',
  },
  {
    fact: "an admin relation is a select of another resource's rows, listed and checked as the visitor",
    recipe: /RELATIONS \(belongsTo\)/,
    guide: /an id posted\s+by hand from another tenant is refused under the field/,
    boost: "relation: 'categories'",
  },
  {
    fact: "an admin data source may have findMany(ids, context), asked for the rows a table page's relation column names and scoped as list is, and count(context) for the dashboard; without them list is asked",
    recipe: /TWO OPTIONAL FUNCTIONS/,
    guide: /Two more, when a table is big/,
    boost: 'findMany',
  },
  {
    fact: 'an admin bulk action is given rows found as the visitor, after authorize',
    recipe: /BULK ACTIONS: /,
    guide: /never\s+reaches it\. It runs after `authorize`/,
    boost: 'bulkActions',
  },
  {
    fact: 'a redirect from an action keeps the layouts unless the action called revalidate before it',
    recipe: /call revalidate\('all'\) BEFORE redirect\(\)/,
    guide: /`revalidate\('all'\)` before the `redirect\(\)` asks for\s+the destination whole/,
    boost: "revalidate('all') before",
  },
  {
    fact: 'a form is a blueprint, defineBlueprint from @rsc-kit/press/forms, placed as <form.Form /> in a page that stays static',
    recipe: /@rsc-kit\/press\/forms/,
    guide: /`@rsc-kit\/press\/forms` - `defineBlueprint`/,
    boost: 'defineBlueprint',
  },
  {
    fact: 'a blueprint with update edits a record when drawn with an id, and the key comes back from the browser, so update checks the visitor may change it',
    recipe: /THE KEY COMES BACK FROM THE BROWSER/,
    guide: /The key comes back from the browser/,
    boost: '.Form id={',
  },
  {
    fact: "an admin resource takes a blueprint as its form, and saves with the blueprint's own saves when it has them",
    recipe: /IN A PANEL: defineResource/,
    guide: /hand it to the\nresource as its `form`/,
    boost: 'form: profile',
  },
  {
    fact: 'a form field shows only while another has a value, with visible: { when, is }; a hidden field is not sent and the server drops one sent anyway; required_if is read as visible',
    recipe: /VISIBLE: fields: \{ company: \{ visible/,
    guide: /if a post sends one anyway, the server drops it/,
    boost: 'visible: { when',
  },
  {
    fact: 'a form field can be disabled or required under a condition, conditions combine with all and any, and a fact or editing reads what the server knows (blueprint or panel facts) and is decided before the browser',
    recipe: /FACTS: \{ fact: 'mode', is: 'test' \}/,
    guide: /Facts and `editing` are decided on the server before the form reaches the\s+browser/,
    boost: 'disabled: { when',
  },
  {
    fact: "a block's field conditions name a field of the same block, and each block reads its own in the browser and on save",
    recipe: /IN A BLOCK: defineBlock/,
    guide: /name a field of\s+the same block, and each block reads its own/,
    boost: 'the same block',
  },
  {
    fact: 'a select option offered only under a condition, and a relation narrowed by where: { column: field }, both checked on save',
    recipe: /OPTIONS WHEN: options: \['card'/,
    guide: /`where` narrows a relation's rows by the form's other fields/,
    boost: 'where: { country_id',
  },
  {
    fact: "a where-narrowed relation to a resource that pages on the server asks for its rows as the field changes, through the resource's declared filters",
    recipe: /must declare each where column as a filter/,
    guide: /asks for the matching rows each time a\s+field it follows changes/,
    boost: "filters: ['country_id']",
  },
  {
    fact: 'an array of an enum, or of ids with a relation, is a select of several saved as the array, each relation pick checked as one',
    recipe: /SEVERAL: tags: z\.array\(z\.enum/,
    guide: /### Picking several/,
    boost: 'z.array(z.enum',
  },
  {
    fact: 'an array of objects is a list field of rows added, ordered and removed, each row reading its own conditions, with no list, blocks or write-only field inside a row',
    recipe: /LIST: items: z\.array\(z\.object/,
    guide: /An array of objects is a list: rows the editor adds/,
    boost: 'z.array(z.object',
  },
  {
    fact: "a select in a list's rows marked unique is offered to one row only, and a save sending a value twice is refused under the later row",
    recipe: /UNIQUE: \{ picks: \{ fields: \{ productId/,
    guide: /`unique` on a row's select offers each value to one row only/,
    boost: 'unique: true',
  },
  {
    fact: 'a form field filled from another as a slug with from: { field }, until edited by hand',
    recipe: /FROM: fields: \{ slug: \{ from/,
    guide: /Once someone edits it by hand it is left\s+alone/,
    boost: 'from: { field',
  },
  {
    fact: "a backend guard runs against the page it guards - its url and its route's params, never the query - so signed, can: with a bound model and a per-visitor throttle work, asked once per page load",
    recipe: /They run against the page's request, not the host call's/,
    guide: /run through the real pipeline against that\npage's request/,
    boost: "against the page's request",
  },
  {
    fact: "every host call carries the visitor's User-Agent: Laravel's $request->userAgent(), Go's rsckit.ClientUserAgent(ctx), not the renderer's runtime",
    recipe: /The visitor's User-Agent rides along too \(X-Rsc-Client-User-Agent\)/,
    guide: /`X-Rsc-Client-User-Agent` is the visitor's browser/,
    boost: 'X-Rsc-Client-User-Agent',
  },
  {
    fact: "every host call carries the visitor's address, so a backend throttle counts per visitor; RSC_TRUST_FORWARDED=1 behind a balancer",
    recipe: /carries the visitor's address\n\(X-Rsc-Client-Ip\)/,
    guide: /`X-Rsc-Client-Ip` is the visitor's address/,
    boost: 'X-Rsc-Client-Ip',
  },
  {
    fact: 'RSC_TRUST_FORWARDED counts the proxies in front (1, or 2 for Cloudflare before a balancer) and the visitor is the X-Forwarded-For hop they appended, counted from the right',
    recipe: /set it to 2\. The address is the X-Forwarded-For hop those proxies\nappended, counted from the right/,
    guide: /set\n`RSC_TRUST_FORWARDED=2`, and the renderer counts two hops from the right/,
    boost: 'RSC_TRUST_FORWARDED=2',
  },
  {
    fact: 'a public form drops a submission whose homepage bot trap is filled, answering it as a success',
    recipe: /hidden field named homepage/,
    guide: /The trap is named `homepage`/,
    boost: 'homepage',
  },
  {
    fact: "a custom field's values prop is the rest of the form as the visitor types, as the save reads it",
    recipe: /READING THE REST OF THE FORM: a custom field's values prop/,
    guide: /### Reading the rest of the form/,
    boost: 'values.name',
    why: 'A custom field in a Laravel app reads its form the same way.',
  },
  {
    fact: "<Form>'s render prop carries values - what the form would post now, null until it is in the page",
    recipe: /values          the form's values now/,
    guide: /## Showing what is typed as it is typed/,
    boost: 'values?.',
    why: 'A Laravel app writes its forms with the same <Form>.',
  },
  {
    fact: "a custom field is { type: 'custom', component } - a client component given value and onChange, its JSON checked by the schema",
    recipe: /CustomFieldProps<Value>/,
    guide: /A refusal\s+inside it lands on the field/,
    boost: null,
    why: 'Press only - a Laravel or Go app writes the same field in its JS panel.',
  },
  {
    fact: "an upload field is { type: 'image' | 'file', storage } and storage.put answers the url the record saves",
    recipe: /put\(file, \{ field, tenant \}\) => Promise<string>/,
    guide: /What `put` answers is what the record saves/,
    boost: "type: 'image'",
  },
  {
    fact: '<Form warnUnsaved> asks before a link or a closed tab loses what was typed',
    recipe: /<Form warnUnsaved>/,
    guide: /Add `warnUnsaved`, and a visitor/,
    boost: null,
    why: 'Boost gets it in the PR after the release that carries it',
  },
  {
    fact: 'a panel form asks before leaving unsaved, and unsavedChanges: false turns it off',
    recipe: /unsavedChanges: false on definePanel/,
    guide: /definePanel\(\{ unsavedChanges: false \}\)/,
    boost: null,
    why: 'press is the JavaScript panel; its recipe and guide cover it',
  },
  {
    fact: 'claim copies only the file it checked, by its ETag, since the signed url still works',
    recipe: /CopySourceIfMatch: that ETag/,
    guide: /\*\*Copy only the file you checked\.\*\*/,
    boost: null,
    why: 'Boost gets it in its own PR, with the Laravel claim written out',
  },
  {
    fact: 'claim checks an object with acceptsStored(accept, blob) and copies it inside the bucket, not with Bun.s3.write',
    recipe: /acceptsStored\(accept, blob\)[\s\S]*Copy INSIDE the bucket/,
    guide: /`acceptsStored\(accept, blob\)` reads\s+the first 64 bytes/,
    boost: null,
    why: "the JavaScript claim; in Laravel it is finfo and the disk's S3 client",
  },
  {
    fact: 'uploads go straight to the bucket when the storage has presign and claim instead of put; claim checks the bytes and copies',
    recipe: /storage is \{ presign, claim, put\? \}/,
    guide: /`\{ presign, claim \}` \| From the browser/,
    boost: 'temporaryUploadUrl(',
  },
  {
    fact: 'a custom field uploads with upload(file), through the storage the field names',
    recipe: /upload\(file\) => \{ url \}/,
    guide: /const \{ url \} = await upload\(file\)/,
    boost: null,
    why: 'Press only - a Laravel or Go app writes the same field in its JS panel.',
  },
  {
    fact: 'uploads are stored only after the rest of the form passes, so a refused save leaves no file',
    recipe: /stored only after the rest of the form\s+passes/,
    guide: /A refused save leaves nothing in\s+the bucket/,
    boost: 'storage',
  },
  {
    fact: 'pages are definePages from @rsc-kit/press/pages, built from defineBlock blocks, served by one [...path] catch-all',
    recipe: /definePages\(\{ blocks/,
    guide: /`@rsc-kit\/press\/pages` - `definePages`/,
    boost: 'definePages',
  },
  {
    fact: "definePages takes the app's own fields as a schema, maps them with metadata, and decides who is served with live",
    recipe: /FIELDS OF YOUR OWN: definePages\(\{ schema, fields, metadata, live \}\)/,
    guide: /## Fields of your own/,
    boost: 'live: (page)',
  },
  {
    fact: 'a blog is press pages under blog/ with an own kind field, shown and filtered in the table, never a second definePages',
    recipe: /BLOG: posts are pages under blog\//,
    guide: /### A blog/,
    boost: 'blog/',
  },
  {
    fact: 'duplicate fills the create form from a record, leaving out except, files and write-only fields',
    recipe: /DUPLICATE: defineResource\(\{ duplicate/,
    guide: /## Duplicating a record/,
    boost: "duplicate: { except: ['sku'] }",
  },
  {
    fact: "a press datetime field is in the renderer's TZ, UTC when unset, and saved as the instant",
    recipe: /DATE ZONE: a press datetime field is typed and shown in the renderer's zone/,
    guide: /set `TZ` where the renderer runs/,
    boost: 'TZ=',
  },
  {
    fact: 'steps: true shows a press create form one section at a time, Next asking the save with nothing written',
    recipe: /STEPS: defineResource\(\{ sections, steps: true \}\)/,
    guide: /## A form in steps/,
    boost: 'steps: true',
  },
  {
    fact: 'an .input(formData) action answers validate() with .check(), run instead of the handler',
    recipe: /ACTION CHECK: an \.input\(formData\) action answers validate\(\)/,
    guide: /say how with `\.check\(\)`/,
    boost: null,
    why: 'A Laravel action is checked by its FormRequest already; .check() is for a JavaScript action that reads its own FormData',
  },
  {
    fact: 'quickCreate creates a resource in a sheet from its list page and from a + beside any relation select to it',
    recipe: /QUICK CREATE: defineResource\(\{ quickCreate: true \}\)/,
    guide: /## Creating in a sheet/,
    boost: 'quickCreate: true',
  },
  {
    fact: "an app's own page in the panel's folder is inside its layout and guard, linked from the sidebar with definePanel's nav",
    recipe: /OWN PAGES: a settings page/,
    guide: /## Pages of your own/,
    boost: "nav: [{ label: 'Settings'",
  },
  {
    fact: 'a pages catch-all needs site.middleware beside it, or a missing page answers 200 under its shell',
    recipe: /export default site\.middleware/,
    guide: /export default site\.middleware/,
    boost: 'site.middleware',
  },
  {
    fact: 'a pages source list() must honour filters: { slug }',
    recipe: /MUST honour it/,
    guide: /it is asked for `filters: \{ slug \}`, and\s+must answer/,
    boost: 'filters: { slug }',
  },
  {
    fact: 'cache() with { key, revalidate, tags } keeps answers across requests, and changed(tag) makes the next ask miss',
    recipe: /cache\(fn, \{ key, revalidate, tags \}\)/,
    guide: /the next ask misses at once/,
    boost: 'installCacheStore',
  },
  {
    fact: "a press page is kept between requests and a panel save calls changed('press:pages')",
    recipe: /A save in the panel calls changed\('press:pages'\)/,
    guide: /at once after `changed\('press:pages'\)`/,
    boost: "changed('press:pages')",
  },
  {
    fact: 'the admin theme is Light, Dark or System, System by default, and the root <html> needs suppressHydrationWarning',
    recipe: /suppressHydrationWarning/,
    guide: /suppressHydrationWarning/,
    boost: 'suppressHydrationWarning',
  },
  {
    fact: 'a route.ts POST/PUT/PATCH/DELETE from another site is 403 by Sec-Fetch-Site or Origin, with no token; trustedOrigins names exceptions',
    recipe: /answered 403\s+before the handler runs/,
    guide: /answered \*\*403\*\* before your handler runs/,
    boost: 'trustedOrigins',
  },
  {
    fact: 'nitro is pinned exactly to 3.0.261211-rc, the oldest rsc-kit runs on; an older one stops the build',
    recipe: /also the OLDEST rsc-kit runs on/,
    guide: /oldest rsc-kit runs on/,
    boost: null,
    why: 'rsc:install runs rsc-kit init, which writes package.json with the pin; a Laravel author never edits it',
  },
  {
    fact: "export const crossOrigin = true on a route.ts lets another site post to it, and the handler runs without the visitor's cookies",
    recipe: /export const crossOrigin = true in that route\.ts/,
    guide: /reaches the handler \*\*without the visitor's\s+cookies\*\*/,
    boost: 'export const crossOrigin = true',
  },
  {
    fact: 'export const revalidate = N lets a shared cache keep a page rendered per request, when it read nothing of the visitor, and its backend is called as nobody',
    recipe: /calls its backend as nobody/,
    guide: /calls its backend as nobody/,
    boost: 'export const revalidate',
  },
  {
    fact: "a public revalidate page also sends CDN-Cache-Control with the same lifetimes, which Homeport's edge caches on and strips",
    recipe: /CDN-Cache-Control: max-age=60/,
    guide: /rsc-kit sends `CDN-Cache-Control`/,
    boost: 'CDN-Cache-Control',
  },
  {
    fact: 'changed(tag) calls the purge installed with installPurge, after the answer; cdnPurge is the default where CDN_PURGE_URL, the only name read, is set, and backends purge their own changes',
    recipe: /CDN_PURGE_URL is the ONLY name read/,
    guide: /It is the only name\s+read/,
    boost: 'CDN_PURGE_URL',
  },
  {
    fact: 'the host keeps a public revalidate page itself, serves it stale past revalidate while one render replaces it, and changed(tag) makes it render on every instance',
    recipe: /The host also keeps the page itself/,
    guide: /\*\*`changed\(tag\)` is seen at once, on every instance\.\*\*/,
    boost: 'X-RSC-Kit: cached',
  },
  {
    fact: 'defineBlueprint({ actions }) draws a form from what a Laravel or Go function takes, with no schema, and the backend does every check',
    recipe: /A BACKEND, WITH NO SCHEMA/,
    guide: /the form needs no schema of its own/,
    boost: 'actions: { create: send }',
  },
  {
    fact: 'a stored answer carries an ETag of its bytes, and If-None-Match with it is answered 304',
    recipe: /A stored answer also carries an ETag of its bytes/,
    guide: /Each carries an `ETag` of its bytes/,
    boost: null,
    why: 'a browser and a CDN act on it, not an app author: nothing in a Laravel app reads or sets it',
  },
  {
    fact: "a static page's /_edge/page answer carries its document's Cache-Control (public, max-age=0, must-revalidate) in headers; a shell names none",
    recipe: /the Cache-Control its document goes out with/,
    guide: /the `Cache-Control` its document goes out with/,
    boost: null,
    why: 'an edge reads the contract, not an app author: a Laravel app never calls /_edge/page',
  },
  {
    fact: "auth sends a guest to route('login'); an app without one says where with redirectGuestsTo in bootstrap/app.php",
    recipe: /redirectGuestsTo/,
    guide: /redirectGuestsTo\('\/login'\)/,
    boost: 'redirectGuestsTo',
  },
  {
    fact: 'on Cloudflare it is Workers (cloudflare_module), not Pages: a Pages build answers every page with a 500',
    recipe: /never\s+cloudflare_pages/,
    guide: /On Cloudflare it is Workers, not Pages/,
    boost: null,
    why: "where the renderer is deployed is the deploy guide's, and the Laravel skill names no Cloudflare preset",
  },
  {
    fact: "a site moving to another domain keeps serving /sw.js on the old origin, unredirected, so a returning visitor's worker can update",
    recipe: /EXCEPT \/sw\.js/,
    guide: /## Moving to another domain/,
    boost: 'keep serving `/sw.js`',
  },
  {
    fact: "<Honeypot /> from @rsc-kit/core/honeypot drops a bot's post before the action runs, for any form and any backend",
    recipe: /<Honeypot \/> \(import \{ Honeypot \} from '@rsc-kit\/core\/honeypot'\)/,
    guide: /import \{ Honeypot \} from '@rsc-kit\/core\/honeypot'/,
    boost: '<Honeypot />',
  },
  {
    fact: "<Form> asks the server about a changed field when it is left, running the action's validation and never its body; validate() asks at any other moment",
    recipe: /validate\('email', 'name'\)/,
    guide: /### Checking with the server before submit/,
    boost: 'validate(',
  },
  {
    fact: 'a <Form> asks the server on blur only when it is precognitive; without the prop the server hears only the submit and validate()',
    recipe: /OFF without the prop/,
    guide: /Without `precognitive`, the server hears from the form only when it is\s+submitted/,
    boost: '<Form action={register} precognitive>',
  },
  {
    fact: "a check passes the action's guards, so a throttle counts it unless the limiter lets checks through with isPrecognitive()",
    recipe: /\$request->isPrecognitive\(\) \?/,
    guide: /a limiter can let checks through/,
    boost: 'isPrecognitive() ?',
  },
  {
    fact: 'a backend lists the functions it can check without running in rsc-host.json "validates", and is sent "validate" beside "args"',
    recipe: /rsc-host\.json "validates"/,
    guide: /"validates": \["Profile\.update"\]/,
    boost: null,
    why: 'rsc:host-manifest writes validates for a Laravel app; an app author never writes it',
  },
  {
    fact: 'rsc-kit make:form writes a public form from a backend action',
    recipe: /rsc-kit make:form Contact\.send/,
    guide: /rsc-kit make:form Contact\.send/,
    boost: 'make:form',
  },
  {
    fact: 'rsc-host.json "sources" takes go-to-definition on the word rpc to the backend\'s function, and a change to it alone restarts nothing',
    recipe: /go-to-definition on the word rpc/,
    guide: /A change to `sources` alone doesn't/,
    boost: 'go to the definition of `rpc`',
  },
  {
    fact: 'a build asks the backend what rpc() answers, stores what is the same for everyone, and streams a call that reads the visitor',
    recipe: /the build ASKS THE BACKEND and stores what is\nthe same for everyone/,
    guide: /There is nothing to mark\. The backend notices/,
    boost: 'answered at build time',
  },
  {
    fact: 'a stored rpc() answer lasts until the next build; connection() or revalidate asks again, and hostManifest.calls: false stops the build asking',
    recipe: /hostManifest: \{ calls: false \}/,
    guide: /No tag, `Rsc::changed` or\n`cache\(\)` refreshes a page stored whole/,
    boost: 'calls: false',
  },
  {
    fact: 'a shared section renders as nobody: its rpc() calls carry no cookie, and one that reads cookies() or headers() is not shared, each tab renders its own',
    recipe: /The shared render runs as nobody/,
    guide: /The shared render is nobody's/,
    boost: 'auth()->user() is null in a shared section',
  },
  {
    fact: 'the renderer never forwards the host-call endpoint however its url is spelled, and a forwarded url carries no x-rsc- header the visitor sent',
    recipe: /A forwarded url carries no x-rsc- header the visitor\nsent/,
    guide: /No other `x-rsc-` header reaches you on a forwarded url/,
    boost: null,
    why: 'nothing for an app to write: Laravel answers its host-call endpoint and reads no x-rsc- header outside it',
  },
  {
    fact: 'a kept page is keyed on its url with the query sorted and campaign tags dropped; a url with them is answered from the copy kept without them, and its own render is never kept',
    recipe: /what it renders itself is never kept - read utm_source\nin the browser/,
    guide: /A url with campaign tags is answered from the copy kept without\s+them/,
    boost: null,
    why: 'the engine keeps the page, not Laravel; nothing in an app changes unless a revalidate page reads utm_source',
  },
  {
    fact: 'a redirect back to the page an action was called from is a success: onSuccess runs and resetOnSuccess resets',
    recipe: /except one back to the page\nit was called from/,
    guide: /### Back to the same page/,
    boost: 'redirect back to the page',
  },
  {
    fact: "useAction takes a backend's generated stub, and onSuccess gets what the backend returned",
    recipe: /A backend's generated stub takes useAction too/,
    guide: /A backend's generated stub works the same way/,
    boost: 'useAction(verification.send)',
  },
  {
    fact: 'a parameter name is used once per url, and never __proto__, constructor or prototype: the build refuses either',
    recipe: /Each \[param\] in a url needs its own name/,
    guide: /Each parameter needs its own name/,
    boost: null,
    why: 'about the app/ tree, which a Laravel app writes the same way as any other; the build error names the file and says what to do',
  },
  {
    fact: 'the backend\'s actions are one "use server" module per class under server-actions/, an __invoke its default export',
    recipe: /import \* as\norders from '\.\/server-actions\/orders'/,
    guide: /import \* as orders from '\.\.\/\.\.\/server-actions\/orders'/,
    boost: 'server-actions/orders',
  },
  {
    fact: 'a vite build with no nitro() plugin is refused with the line to add, since it would write no server',
    recipe: /A vite\s+build without it is REFUSED/,
    guide: /`vite build` without it is refused/,
    boost: null,
    why: "rsc:install writes nitro() into a Laravel app's vite.config.ts; it meets the refusal only by removing it, and the message names the line",
  },
  {
    fact: 'every build writes compile.mjs, one that stored no pages too',
    recipe: /compile\.mjs is written\s+by every build - one that stored no pages too/,
    guide: /Every build writes it, one that stored no pages included/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: "a press panel's authorize is asked about each resource with { resource, operation }, before the resource's can, and 'view' hides it",
    recipe: /ONE POLICY: the panel's authorize\(params, ask\?\)/,
    guide: /`authorize` is also asked about each resource, with a second argument/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: 'a press filter can be a relation, text or dateRange: told as filters, contains and between, the last two only to resources that declare them',
    recipe: /FILTERS: filters: \['status', \{ key: 'categoryId', type: 'relation' \}/,
    guide: /`contains` and `between` arrive only for a resource that\s+declares those filters/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: "a press resource's rowActions go in each row's menu, offered by when and asked again with can before run, and a readOnly resource may have them",
    recipe: /ROW ACTIONS: rowActions/,
    guide: /A `readOnly` resource may have row actions/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: 'a press resource with export: true downloads its list as CSV from a route mounted as GET = panel.export, every row the search and filters match',
    recipe: /export const GET = panel\.export/,
    guide: /export const GET = panel\.export/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: "a press resource's bulkLimit raises the 1000 rows one bulk action takes",
    recipe: /bulkLimit: 5000 on the\nresource raises it/,
    guide: /A resource sets its own with\n`bulkLimit: 5000`/,
    boost: null,
    why: 'the Boost skill does not describe press bulk actions or their limit; an author reaches it from the tables guide',
  },
  {
    fact: 'a press row action with input opens a sheet form, and run is handed only what its schema checked',
    recipe: /INPUT: a row action with\s+input/,
    guide: /### Asking for input first/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: 'a destructive press resource action asks in a dialog first, and is disabled until the page has JavaScript',
    recipe: /destructive:\s+true asks in a dialog first/,
    guide: /a destructive action never runs unasked/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: 'a destructive press bulk, row or resource action\'s confirm replaces "This cannot be undone.", and confirm without destructive throws',
    recipe: /CONFIRM: a\s+destructive bulk, row or resource action may say confirm/,
    guide: /what is about to go with `confirm`/,
    boost: null,
    why: 'the Boost skill does not describe press action dialogs; an author reaches it from the tables guide',
  },
  {
    fact: "a press row action's describe is drawn under its sheet's title and handed to a custom field as about, and values fills its form, both per offered row",
    recipe: /describe: \(row, context\) => string is drawn under the sheet's title/,
    guide: /`describe` is drawn under the sheet's title, and `values` fill its form/,
    boost: null,
    why: 'the Boost skill does not describe press row actions; an author reaches it from the tables guide',
  },
  {
    fact: 'a press readOnly resource takes a source that only lists and finds, and no form unless its filters read one',
    recipe: /READ-ONLY: readOnly: true takes a source of list \+ find/,
    guide: /Its source\s+only lists and finds, and it needs no form/,
    boost: null,
    why: 'the Boost skill does not describe press read-only resources; an author reaches it from the tables guide',
  },
  {
    fact: "a press list page's route exports generateStaticParams = panel.staticParams, so each resource's list is stored with its heading drawn",
    recipe: /export const generateStaticParams = panel\.staticParams/,
    guide: /`generateStaticParams` lists a page for each of the panel's resources/,
    boost: 'generateStaticParams = panel.staticParams',
  },
  {
    fact: "a press theme's Page draws every page's heading from the definition, before the visitor is asked about, with the buttons and the data in boundaries of their own",
    recipe: /Page is every page's heading \(title, description, buttons\)/,
    guide: /so `Page` is drawn before\s+anyone is asked who the visitor is/,
    boost: null,
    why: 'the Boost skill does not describe press themes beyond replacing one page, which still works',
  },
  {
    fact: "panel.act runs a press panel's row, resource and bulk actions with all their checks for an app's tests, answering a refusal rather than throwing it",
    recipe: /TESTING ACTIONS: panel\.act\.row/,
    guide: /## Testing its actions/,
    boost: null,
    why: "the Boost skill's apps test in Pest, and panel.act is called from a JavaScript test",
  },
  {
    fact: 'a press action\'s run that throws anything but refuse() shows "Something went wrong.", never the error\'s message',
    recipe: /any other throw shows "Something went wrong\."/,
    guide: /Anything else a `run` throws is shown as "Something went wrong\."/,
    boost: null,
    why: 'the Boost skill does not describe press tables; an author reaches it from the tables guide',
  },
  {
    fact: 'a press table shows a refused delete, bulk action, row action or resource action as an error toast, and a bulk delete stops at the refused row',
    recipe: /SAYING NO: refuse\('reason'\)/,
    guide: /A\sbulk delete stops at the first row refused/,
    boost: null,
    why: 'the Boost skill does not describe press tables; an author reaches it from the tables guide',
  },
  {
    fact: "press draws a custom field's label, so the component uses it for an aria-label",
    recipe: /use label for an aria-label, not a second label/,
    guide: /use it for an `aria-label`, not a second label/,
    boost: null,
    why: 'the Boost skill does not describe press custom fields',
  },
  {
    fact: 'a <Form> posted without javascript hands back what was typed in data, and succeeded is true after an accepted post',
    recipe: /what was typed comes back\nin data/,
    guide: /What was typed comes back with a refusal, in `data`/,
    boost: 'defaultValue={data.email}',
  },
  {
    fact: "rsc-kit has no login of its own: ideal-auth over cookies() for a JS-only app, Better Auth mounted at api/auth/[...all] with returnHeaders and passSetCookies() in an action, a backend's own login behind Laravel or Go",
    recipe: /passSetCookies\(result\.headers\.getSetCookie\(\)\)[\s\S]*WITHOUT IT THE SESSION COOKIE IS LOST/,
    guide:
      /Ask for the headers with `returnHeaders: true`, and hand its\ncookies to the response with `passSetCookies\(\)`/,
    boost: null,
    why: 'a Laravel app signs in with Auth::attempt() in an action, which the Boost skill already describes; ideal-auth and Better Auth are for JS-only apps',
  },
  {
    fact: 'a stylesheet importing Tailwind needs an @source covering the app tree, and the build warns when no stylesheet has one',
    recipe: /TAILWIND NEEDS @source over the app tree/,
    guide: /The build warns when a stylesheet\s+importing Tailwind has no `@source`/,
    boost: null,
    why: 'the styles.css rsc-kit init writes in a Laravel app already carries the @source, so a Laravel author does nothing',
  },
  {
    fact: "an action's or query's answer without X-RSC-Answered - a proxy's sign-in redirect, 401 or 403, or the 404 for an id from before a deploy - reloads the page once; every such answer is private, no-store and never carries CDN-Cache-Control",
    recipe: /AN ANSWER THE APP DID NOT GIVE LOADS THE PAGE/,
    guide: /### A guard in front of the app, and a tab from before a deploy/,
    boost: `\`X-RSC-Answered\`, which is how the browser tells them`,
  },
  {
    fact: 'refuse(msg, data, { status: 429, retryAfter }) answers a JS action 429 with Retry-After and Vary: X-RSC-Action; a plain 429 from a CDN or edge is a form refusal with formRetryAfter',
    recipe: /WITH status 429 THE ACTION ANSWERS 429 \+ Retry-After \+ Vary: X-RSC-Action/,
    guide: /`status: 429` with `retryAfter` makes it a rate limit/,
    boost: null,
    why: 'a Laravel throttle already refuses with 429; its action now answers 429 too, which asks nothing of an agent',
  },
  {
    fact: 'a Go limit says its wait with rsckit.RefuseFor(wait, message), a 429 with Retry-After',
    recipe: /rsckit\.RefuseFor\(wait, /,
    guide: /rsckit\.RefuseFor\(wait, "Too many attempts\."\)/,
    boost: null,
    why: 'Go only - Laravel has Rsc::refuse(retryAfter:)',
  },
  {
    fact: "a backend's 429 (Laravel's throttle) answers the action 429 with Retry-After from refusalRetryAfter",
    recipe: /A BACKEND'S 429 ANSWERS THE ACTION 429 too, with Retry-After from the reply's\nrefusalRetryAfter/,
    guide: /sends the wait as `refusalRetryAfter`/,
    boost: 'retryAfter: RateLimiter::availableIn($key)',
  },
  {
    fact: 'a revalidate page that throws at build fails the build, as in Next; the way out is prerender = false (not connection()), or RSC_PRERENDER=0 for a host whose builds have no database',
    recipe: /A render that THROWS \(database unreachable at build\) FAILS the build/,
    guide: /A page that throws while rendering fails the build/,
    boost: null,
    why: "a Laravel app's data comes through its backend at build, which the Boost skill already covers",
  },
  {
    fact: "a JS action is rate limited by a limiter the app owns, keyed on requestClientIp() and refused with refuse(message, undefined, { status: 429 }); Better Auth's rateLimit covers only its /api/auth handler, not auth.api calls from an action",
    recipe: /BETTER AUTH'S rateLimit COVERS ONLY ITS\n\/api\/auth HANDLER/,
    guide: /## Counting only failures/,
    boost: null,
    why: 'the Boost skill is for Laravel apps, which limit an action with throttle middleware - already in the skill',
  },
  {
    fact: "a press resource's sections put its form's fields under headings, two columns or collapsed; a field no section names is drawn after them, and a name the form lacks throws",
    recipe: /SECTIONS: sections: \[\{ title: 'Details'/,
    guide: /## Sections\n\nA long form reads better in parts/,
    boost: null,
    why: "about a press resource, written in TypeScript the same way in a Laravel app; the Boost skill points at press's guides rather than restating each option",
  },
  {
    fact: "a press panel's messages replace the words press draws of its own, an object over English or a function of the url's params under /[locale]/admin; labels stay the app's own",
    recipe: /WORDS \(translating\): definePanel\(\{ messages \}\)/,
    guide: /Give the panel `messages` and the words it draws of its own are yours/,
    boost: null,
    why: "about a press resource, written in TypeScript the same way in a Laravel app; the Boost skill points at press's guides rather than restating each option",
  },
  {
    fact: "a press resource's can says who may create, update and delete, each a boolean or a function of the visitor's context; what is refused is not drawn, its pages 404 and the action refuses it again, and can beside readOnly throws",
    recipe: /WHO MAY: can: \{ create\?, update\?, delete\? \}/,
    guide: /## Who may create, edit and delete/,
    boost: null,
    why: "about a press resource, written in TypeScript the same way in a Laravel app; the Boost skill points at press's guides rather than restating each option",
  },
  {
    fact: 'vite build renders a revalidate page into a copy served from the first request, fails one that reads the visitor, and export const prerender = false leaves it to its first visit',
    recipe: /vite build RENDERS a revalidate page[\s\S]*export const prerender =\nfalse/,
    guide: /## Rendering on first visit instead/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: "an action is posted to the url of the page it was called from and runs behind that page's middleware; in a build a page answers only the actions its files reach, any other id 404s",
    recipe: /An action is POSTED TO THE URL OF THE PAGE IT WAS CALLED FROM/,
    guide: /### Actions run behind the page's middleware/,
    boost: `### Actions run behind the page's middleware`,
  },
  {
    fact: "a query is asked of its page's url and runs behind that page's middleware; a page answers only the actions and queries it imports, per export, and development warns where a build will 404",
    recipe: /A QUERY IS ASKED OF ITS PAGE'S URL[\s\S]*PER EXPORT[\s\S]*WARNS where a build\nwill 404/,
    guide: /The browser asks a query of the page it is read from/,
    boost: `a query is asked of that url`,
  },
  {
    fact: "the page's middleware and an action's or query's own guard share one request, so a lookup wrapped in cache() runs once across both",
    recipe: /wrap the lookup in cache\(\) \(core\/cache\) and it\nruns once/,
    guide: /### Asking once, in the middleware and the action/,
    boost: `\`cache()\` from \`@rsc-kit/core/cache\` runs once across both`,
  },
  {
    fact: 'precognitive takes a list of field names, asking the server about those only, and validateInBrowser() checks the schema without the server',
    recipe: /precognitive=\{\['email'\]\} asks about the fields it lists[\s\S]*validateInBrowser\('name'\)/,
    guide: /To ask about some fields only, list them/,
    boost: `\`precognitive={['email']}\` (core 0.59)`,
  },
  {
    fact: "a press form checks its schema's JSON Schema in the browser, takes precognitive as a list of fields, and steps: { server: false } leaves a step's server check to the submit",
    recipe:
      /PRESS CHECKS: a press form checks the schema's own JSON Schema in the browser[\s\S]*precognitive: \['email'\]/,
    guide: /## Checked with the server as fields are left/,
    boost: `\`steps: { server: false }\` checks each step in the browser alone`,
  },
  {
    fact: '@rsc-kit/core needs react and react-dom 19.3 or newer, where ViewTransition arrived',
    recipe: /React 19\.3 is @rsc-kit\/core's floor/,
    guide: /React 19\.3 or later and Vite 8 are peer dependencies/,
    boost: null,
    why: "the Laravel starter kit's ^19.2 range already installs 19.3 fresh; an existing app meets the floor only as a peer warning, which names the version",
  },
  {
    fact: 'a native package is copied into the output, and into a compiled binary, only when the server imports it; one only installed, playwright for the e2e tests, is left out',
    recipe: /Nitro traces the ones the\nserver IMPORTS into \.output\/server\/node_modules/,
    guide: /One that is only installed/,
    boost: null,
    why: 'nothing to do in an app: a Laravel app builds with the same plugin, and a package it does not import was never one it used',
  },
  {
    fact: 'an api route that does not export OPTIONS answers it 204 with Allow, and malformed json a route reads and does not catch is 422 in the body-schema shape',
    recipe: /OPTIONS is answered 204 with the same\nAllow unless exported/,
    guide: /`OPTIONS` is answered \*\*204\*\* with the same `Allow` header/,
    boost: null,
    why: 'Boost follows the release that carries it',
  },
  {
    fact: "without a searchParams schema a page is handed Promise<URLSearchParams>, read with (await searchParams).get('q'); a page whose props say otherwise - Promise<{ q?: string }> - fails the typecheck in .rsc-kit/rsc-pages.ts, naming the page and what it receives",
    recipe: /WITHOUT a schema the page is handed `Promise<URLSearchParams>`[\s\S]*the\ntypecheck fails it/,
    guide: /The check is `\.rsc-kit\/rsc-pages\.ts`, a `\.ts` file rather than a declaration/,
    boost: "(await searchParams).get('error')",
  },
]

describe('what agents are told', () => {
  for (const { fact, recipe, guide } of FACTS) {
    test(fact, () => {
      expect(recipes, `how_to does not say it: ${recipe}`).toMatch(recipe)
      expect(guides, `no guide says it: ${guide}`).toMatch(guide)
    })
  }
})

describe('Boost is decided for every fact', () => {
  test('each one names what the Boost skill says, or says why Laravel apps never meet it', () => {
    for (const { fact, boost, why } of FACTS) {
      expect(boost !== null || (why ?? '').length > 10, `FACTS needs a boost needle, or a why: ${fact}`).toBe(true)
    }
  })

  // The skill lives in rsc-kit/laravel, and describes a feature only once it is
  // released, so this cannot run in CI between a merge and a release. Run it
  // when the Boost PR has merged:
  //
  //   RSC_BOOST=~/Herd/lara-bun/resources/boost/skills/laravel-rsc-development/SKILL.md bun test coverage
  const skill = process.env.RSC_BOOST
  const checkSkill = skill ? test : test.skip

  checkSkill('and the skill at RSC_BOOST says all of it', () => {
    const text = readFileSync(skill!.replace(/^~/, process.env.HOME ?? '~'), 'utf-8').replace(/\s+/g, ' ')

    for (const { fact, boost } of FACTS) {
      if (boost !== null) expect(text, `the Boost skill does not say it: ${fact}`).toContain(boost)
    }
  })
})

describe('every public entry point is written down somewhere', () => {
  const exported = Object.keys(
    (
      JSON.parse(readFileSync(join(REPO, 'packages/core/package.json'), 'utf-8')) as {
        exports: Record<string, unknown>
      }
    ).exports,
  )
    // internal/* is rsc-kit's own pieces reaching each other - the CLI, the
    // build - and is never written in an app, so it is never documented.
    .filter((key) => key !== '.' && !key.endsWith('package.json') && !key.startsWith('./internal/'))

  // Entry points no recipe or guide names today. A ratchet: it can only get
  // shorter. A new entry point must be named in a guide or a recipe, or be
  // added here with a reason it is plumbing - and naming one of these removes
  // it, which the second test insists on.
  const PLUMBING = new Set([
    './client',
    './routing',
    './headers',
    './export',
    './files',
    './RedirectBoundary',
    './embed',
    './useField',
    './openapi',
  ])

  const named = (key: string) => {
    const name = `@rsc-kit/core/${key.slice(2)}`

    return recipes.includes(name) || guides.includes(name)
  }

  test('a new one is named in a guide or a recipe', () => {
    const unnamed = exported.filter((key) => !named(key) && !PLUMBING.has(key))

    expect(unnamed, 'name these in a guide or a recipe, or list them as plumbing here').toEqual([])
  })

  test('and one that has been named leaves the list', () => {
    const stale = [...PLUMBING].filter((key) => named(key))

    expect(stale, 'now documented: remove from PLUMBING').toEqual([])
  })
})

// Whether what we publish for agents still says what the framework does.
//
// The recipes are hand-written copies of the guides, and a copy is only as
// current as the last person who remembered. This is the memory: every
// behaviour an app author can observe or has to act on is a line in FACTS, with
// the text that proves the recipe and the guide each say it. Add a line in the
// same PR as the change - CLAUDE.md, "What Agents Are Told Is Part of the
// Change".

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
}

const FACTS: Fact[] = [
  {
    fact: 'createTestApp answers a stored page from the build, so a refusal under Suspense in a stored shell is the 200 the server gives',
    recipe: /x-rsc-kit: stored \| shell \| rendered[\s\S]*is a 200 showing not-found\.tsx/,
    guide: /A page the build stored is answered from the build[\s\S]*is a `200` showing `not-found\.tsx`/,
  },
  {
    fact: 'a build adds a stand-in sized to each web font its stylesheets declare, so text does not move when the font lands; @font-face in a <style> tag gets none',
    recipe: /TEXT KEEPS ITS PLACE[\s\S]*never in a <style> tag/,
    guide: /The build prevents most of that, with nothing to set up[\s\S]*written in a `<style>` tag/,
  },
  {
    fact: "a WebSocket is Nitro's handler, and middleware.ts does not run for it: upgrade() checks the origin and the session",
    recipe: /WEBSOCKET[\s\S]*features: \{ websocket: true \}[\s\S]*middleware\.ts DOES NOT RUN/,
    guide: /`middleware\.ts` doesn't run for a WebSocket[\s\S]*Compare the origin/,
  },
  {
    fact: 'a guard above a route.ts answers code with JSON: 401 for a redirect, 403 from refuse() for someone signed in but not allowed',
    recipe: /Signed in but not allowed: refuse\('Admins only'[\s\S]*is JSON: \{ message \}/,
    guide: /Every refusal is JSON with a `message`[\s\S]*use\s+`refuse\(\)` with `403`/,
  },
  {
    fact: 'an app of route.ts files alone builds and serves, with no layout, browser runtime or React DOM; create-rsc-kit --api scaffolds one',
    recipe: /NO PAGES AT ALL is an app too[\s\S]*my-api --api/,
    guide: /An app can be `route\.ts` files alone, with no page and no layout[\s\S]*my-api --api/,
  },
  {
    fact: 'a route.ts limits a method with export const rateLimit = { POST: limiter(…) }: 429 with Retry-After and { message }, after its middleware.ts and before the body',
    recipe: /RATE LIMIT a method by exporting it[\s\S]*after middleware\.ts and\s+before the body is read/,
    guide: /Export `rateLimit` from the `route\.ts`[\s\S]*checked after the `middleware\.ts` above the route/,
  },
  {
    fact: 'refuse() answers an api route with its status and { message }; middleware.ts passes no context to a route, which calls the same cached requireUser()',
    recipe: /middleware\.ts passes NO context to a route/,
    guide: /A middleware hands nothing to the route below it/,
  },
  {
    fact: 'answerTools() in src/app/mcp/route.ts offers the route.ts methods and queries that opt in as MCP tools, behind their own guards; caller and toolCaller() say who is calling, with any auth or none, and show decides what each is offered',
    recipe: /Opt-in, one by one[\s\S]*answerTools checks no one[\s\S]*NOT a guard/,
    guide: /Nothing is offered until it says so[\s\S]*`answerTools\(\)` checks no one[\s\S]*`show` is not a guard/,
  },
  {
    fact: 'an MCP tool is marked destructive as a hint: the AI app may run it unasked, so what cannot be undone answers with a link to a page instead',
    recipe: /are HINTS: the AI app may run a DELETE without asking anyone/,
    guide: /offer a tool that changes nothing and\s+answers with a link/,
  },
  {
    fact: "a form's changed(name) says whether one field differs from what the form started with, false again once it is put back",
    recipe: /changed\('title'\) is the same for one field[\s\S]*false again once it is put back/,
    guide: /`changed\(name\)` is the same question for one field[\s\S]*put back the way it was hasn't changed/,
  },
  {
    fact: 'after an rsc-kit upgrade the dev server rewrites the rsc-kit section of AGENTS.md; own rules go outside its markers',
    recipe: /rewritten by the dev server after an rsc-kit upgrade[\s\S]*OUTSIDE the markers/,
    guide: /After you upgrade rsc-kit, the next `dev` updates the file[\s\S]*Write your own rules outside it/,
  },
  {
    fact: 'create-rsc-kit --db=sqlite|postgres sets up Drizzle and --auth Better Auth on it; --auth needs --db, neither is for Workers, and no login page is written',
    recipe: /--db=sqlite\|postgres \(Drizzle[\s\S]*NEEDS --db; no login page is written/,
    guide: /my-app --db=postgres --auth[\s\S]*The login pages are\s+yours to write/,
  },
  {
    fact: 'a new app on Postgres is refused at startup when the database cannot be reached, a build without one sets SKIP_ENV_VALIDATION=1, and the server closes its database as it stops',
    recipe: /pings Postgres at startup[\s\S]*SKIP_ENV_VALIDATION=1\) and closes either on stop/,
    guide: /cannot reach the database stops at startup[\s\S]*Both\s+databases are closed when the server stops/,
  },
  {
    fact: 'in dev, saving a .env file restarts the server with the new values, VITE_* and process.env both; a variable set in the shell wins',
    recipe: /saving a \.env file restarts the server with the new values/,
    guide: /saving `\.env`[\s\S]*restarts the server with the new values/,
  },
  {
    fact: 'a route.ts returns data, sent as JSON; json(data, { status: 201 }) keeps the type with a status, and returning nothing is an error',
    recipe:
      /RETURN DATA and it is sent as JSON[\s\S]*json\(data, \{ status: 201, headers \}\)[\s\S]*nothing is an error/,
    guide:
      /Return data, and it is sent as JSON[\s\S]*json\(order, \{ status: 201 \}\)[\s\S]*Returning nothing is an error/,
  },
  {
    fact: 'fetchApi hands back the data of the route.ts it calls, typed: url, method, json body and answer; a refusal throws ApiError',
    recipe: /fetchApi, which hands back the data, typed by the route[\s\S]*throws ApiError[\s\S]*retryAfter in seconds/,
    guide: /`fetchApi` calls a route and hands back its data[\s\S]*throws an `ApiError`/,
  },
  {
    fact: 'openapi.responses takes a schema for a status: { 200: Order }',
    recipe: /responses: \{ 200: Order \}/,
    guide: /responses: \{ 200: Order, 404:/,
  },
  {
    fact: 'an instrumentation.ts that does not load leaves the dev server running and saving a fix tries again; a build fails and a built server exits with code 1',
    recipe: /does not stop the dev server[\s\S]*saving a\s+fix, in the code or in \.env, tries again/,
    guide: /\*\*The dev server\*\* keeps running[\s\S]*tries again without a restart/,
  },
  {
    fact: 'every action is declared guarded (.use()) or public (.public()): any other export of a "use server" module fails the build, warns in dev and answers 404; a backend action is a guard or #[PublicAction] / rsckit.Public',
    recipe: /EVERY ACTION IS DECLARED: guarded/,
    guide: /A plain `async function`, or an action from a client that said neither, fails\s+the build/,
  },
  {
    fact: "an action receives only what a schema checked: .input(schema) for the caller's input, .args(schema) for bound arguments, .input(formData) for the form itself; the standalone query() is gone",
    recipe: /NO SCHEMA, NO INPUT/,
    guide: /### No schema, no input[\s\S]*\| `\.args\(schema\)` \|/,
  },
  {
    fact: 'a refreshOn name is signed for a day: an open tab then renders its regions again as its visitor for fresh names, so someone removed stops hearing; a page or section that ends in notFound() hands out no names',
    recipe: /a name is signed for a day[\s\S]*ends in notFound\(\) hands out\s+no names/,
    guide: /A signed name expires after a day[\s\S]*ends in `notFound\(\)` hands out no names/,
  },
  {
    fact: "a layout's generateStaticParams lists its own folder's params for every page beneath it, and a page under it is asked once per value with { params }",
    recipe: /lists its own folder's params for EVERY page\s+beneath it/,
    guide: /A layout can export `generateStaticParams` for the params of its own folder/,
  },
  {
    fact: 'metadataBase may be read from the environment: unset or empty is no base and leaves urls relative, so process.env.APP_URL set only at runtime works; a relative share url with no base warns once in dev',
    recipe: /Unset or\nempty is NO BASE, quietly/,
    guide: /An unset or empty variable is no base, quietly/,
  },
  {
    fact: 'the build lists every stored page whose share urls went out relative, since a stored page is not rendered again with a runtime base',
    recipe: /The build lists each stored page whose\nshare urls it left relative/,
    guide: /the build lists every stored page whose\nshare URLs it left relative/,
  },
  {
    fact: 'a build that cannot be given the address leaves its pages to first visit with a long revalidate and prerender = false, kept from there',
    recipe: /CAN'T be given the address \(one build, many domains\)/,
    guide: /#### When the build can't be given the address/,
  },
  {
    fact: 'RSC_PRERENDER=0 keeps only revalidate pages; a page without revalidate then renders on every request',
    recipe: /a page WITHOUT revalidate renders on EVERY request/,
    guide: /A page without `revalidate` has nothing to keep it/,
  },
  {
    fact: 'metadata.alternates renders <link rel="canonical"> and <link rel="alternate" hreflang> per language, absolute with metadataBase',
    recipe: /alternates: \{ canonical, languages: \{ en, fr, 'x-default' \} \}/,
    guide: /\| `alternates` \| `<link rel="canonical">`/,
  },
  {
    fact: 'a site in several languages picks the locale at / (a route.ts reading Accept-Language and a locale cookie) and keeps the [locale] pages stored; the [locale] layout writes <html lang>',
    recipe: /\/ is app\/route\.ts, NOT a page/,
    guide: /`\/` picks a locale and redirects\. A `route\.ts` does it/,
  },
  {
    fact: 'under vite dev every page has a badge saying how production will answer it and what the render read; read it, or X-RSC-Kit, before changing caching code; devOverlay: false turns it off',
    recipe: /READ THE BADGE \(or X-RSC-Kit\) BEFORE CHANGING CACHING CODE/,
    guide: /rscKit\(\{ devOverlay: false \}\)/,
  },
  {
    fact: 'a page tells its layout something with `export const pageInfo`, read by usePageInfo() in a client component; it is public and static',
    recipe: /export const pageInfo = \{ liveOnly: true \}[\s\S]{0,700}never a permission check/,
    guide: /const \{ liveOnly = false \} = usePageInfo\(\)[\s\S]{0,1200}It is sent to the browser/,
  },
  {
    fact: "LayoutProps<'/teams/[team]'> is a global type giving a layout its children, params and slots, and a layout asking for anything else fails the typecheck",
    recipe: /LAYOUT PROPS: `LayoutProps<'\/teams\/\[team\]'>` is a GLOBAL type/,
    guide: /`LayoutProps` does the same for a layout/,
  },
  {
    fact: "a middleware.ts is called with the route's params as a plain object of raw url strings, typed by the global MiddlewareParams<'/items/[id]'>, even for values the page's params schema refuses; the query is not in it",
    recipe: /MIDDLEWARE PARAMS:[\s\S]{0,400}runs even for values it refuses/,
    guide: /\*\*It runs for values the schema refuses\.\*\*/,
  },
  {
    fact: "PageProps<'/orders/[id]'> is a global type giving a page its params and searchParams, from its schemas or its segments, with nothing imported",
    recipe: /PAGE PROPS: `PageProps<'\/route'>` is a GLOBAL type/,
    guide: /It's a global type, so there's nothing to import/,
  },
  {
    fact: "RouteContext<'/api/posts/[id]'> types an api route's params, searchParams and body from the schemas its route.ts exports, and takes the route only",
    recipe: /It takes the ROUTE and nothing else/,
    guide: /Give it the\s+route, and each value is its schema's output/,
  },
  {
    fact: 'vite dev runs the app in React StrictMode, so effects run twice as a component mounts, in development only; strictMode: false turns it off',
    recipe: /STRICT MODE IS ON under vite dev/,
    guide: /rscKit\(\{ strictMode: false \}\)/,
  },
  {
    fact: 'real-visitor web vitals are <WebVitals endpoint> from @rsc-kit/core/web-vitals in the root layout, with web-vitals installed; one same-origin POST per hidden tab, kept by id at its last value, read at p75; path is the page loaded and navigations counts the client navigations CLS and INP span',
    recipe: /STORE BY id AND KEEP THE LAST\s+VALUE/,
    guide: /filter on `navigations = 0`/,
  },
  {
    fact: "a write-only field inside a block is not sent to the panel's edit form either; the block posts back from, and left empty keeps what that block had",
    recipe: /INSIDE A BLOCK, in the panel, it is not sent either/,
    guide: /A theme of your own\s+posts each block's `from`/,
  },
  {
    fact: 'a source that wrote and then failed throws WrittenError, and the files the save stored are kept',
    recipe: /throw new WrittenError\(message\)/,
    guide: /throw `WrittenError` instead/,
  },
  {
    fact: "an upload field's accept wildcard takes only what the bytes prove: image/* is not SVG, and text/* throws at definition",
    recipe: /a wildcard like 'image\/\*' takes only what the bytes prove/,
    guide: /a wildcard takes only\s+the types press can read from the bytes/,
  },
  {
    fact: "a money or date column is written in the resource's locale, or the column's .locale() and .currency(), en and USD by default",
    recipe: /col\.money\('price'\)\.currency\('EUR'\)/,
    guide: /### Money and dates in your locale/,
  },
  {
    fact: "a money column takes each row's currency and an amount in minor units, converted for the table, the sort and the CSV",
    recipe: /currency\(\(row\) => row\.currency\)\.minorUnits\(\)/,
    guide: /### Money in each row's own currency/,
  },
  {
    fact: 'a resource action with input opens its form in a sheet',
    recipe: /run: \(context, input\) => \.\.\., can\?, destructive\?, input\?/,
    guide: /### A resource action that asks first/,
  },
  {
    fact: 'can.create answered with words greys New and says why',
    recipe: /can\.create may answer with words instead of false/,
    guide: /### A limit that is reached/,
  },
  {
    fact: "a record's content is under its form and its view alike, on the resource and not in view",
    recipe: /content: \(\{ record, tenant, editing \}\)/,
    guide: /`content` is drawn under the form, or under the values/,
  },
  {
    fact: 'a datetime column has the time, a time field is said, and placeholder is an example',
    recipe: /col\.datetime\('startsAt'\)[\s\S]*placeholder: 'SUMMER25'[\s\S]*type: 'time'/,
    guide: /`type: 'time'` \| A time of day/,
  },
  {
    fact: 'what a refused pattern says is patternMessage: the schema message stays on the server',
    recipe: /trn: \{ patternMessage: 'Nine digits\.' \}/,
    guide: /`patternMessage` \| What to say of a value/,
  },
  {
    fact: 'a color field and its column, and an image column for the url a row holds',
    recipe: /col\.image\('cover'\)[\s\S]*col\.color\('brand'\)[\s\S]*brand: \{ type: 'color' \}/,
    guide: /`type: 'color'` \| A color, saved as/,
  },
  {
    fact: 'a prefix or suffix is shown in the control and never saved',
    recipe: /prefix: 'https:\/\/', suffix: '\.example\.com'/,
    guide: /`prefix`, `suffix` \| Written inside the control/,
  },
  {
    fact: "a phone number is a tel field, for a phone's number pad",
    recipe: /phone: \{ type: 'tel' \}/,
    guide: /`type: 'tel'` \| A phone number/,
  },
  {
    fact: 'a money form field is typed as written and saved in minor units, its currency fixed or read from another field',
    recipe: /type: 'money', currency: 'USD' \| \{ field: 'currency' \}, minorUnits: true/,
    guide: /The visitor types `12\.34` and `1234` is saved/,
  },
  {
    fact: "an amount in a list's rows can be in the currency of the form the list is in",
    recipe: /currency: \{ form: 'currency' \} is the FORM's field/,
    guide: /currency: \{ form: 'currency' \}, minorUnits: true/,
  },
  {
    fact: 'a record of text in the schema is a keyvalue field: rows of a name and a value, saved as an object',
    recipe: /z\.record\(z\.string\(\), z\.string\(\)\) - a keyvalue field/,
    guide: /A record of text is a `keyvalue` field without\s+being told/,
  },
  {
    fact: 'an array of text in the schema is a lines field: an input for each, saved as the array',
    recipe: /z\.array\(z\.string\(\)\.max\(80\)\) - a lines field/,
    guide: /An array of text is a `lines` field without being told/,
  },
  {
    fact: "a new record's form starts on the schema's .default() values, a list with the rows its .min() asks for",
    recipe: /\.default\(\) IS WHAT A NEW FORM STARTS WITH/,
    guide: /A field with a `\.default\(\)` is filled in when a new record's form opens/,
  },
  {
    fact: "a list's rows are named after its label, or by singular",
    recipe: /singular: 'Line item' where that is wrong/,
    guide: /`singular: 'Line item'` says it where that guess is wrong/,
  },
  {
    fact: 'a row, bulk or resource action takes an icon',
    recipe: /rowActions: \[\{ name, label, icon: RotateCw/,
    guide: /`icon` is drawn before the label/,
  },
  {
    fact: 'a list whose rows are records names their id with rowKey: never drawn, and taken from the record, so a made-up one is a new row',
    recipe: /rowKey: 'id' \} \} when rows are records: id never drawn, taken from the record not the browser/,
    guide: /It comes from the record, not the browser/,
  },
  {
    fact: "definePanel({ header }) draws the app's own server component at the end of the header, handed the tenant",
    recipe: /definePanel\(\{ header: ModeSwitch \}\)/,
    guide: /`header` is a component of yours at the end of the header, on every page/,
  },
  {
    fact: "a panel's pages are the app's route files, so one refreshes itself with refreshOn and changed()",
    recipe: /export const refreshOn = \(\{ params \}\) => params\.resource === 'orders'/,
    guide: /so a page of it can refresh itself as any page\s+does/,
  },
  {
    fact: 'col.badge draws one badge per value of an array, and a long text cell is cut short with the whole on hover',
    recipe: /an array draws a badge each \(tags\); a long col\.text is cut short in the table/,
    guide: /An array has one each: tags/,
  },
  {
    fact: "a save redraws the page and not the panel's header; revalidate('all') in the source redraws both",
    recipe: /A save redraws the page, not the header: revalidate\('all'\)/,
    guide: /A save redraws the page, not the header/,
  },
  {
    fact: 'an object in the schema is drawn as its fields under one heading and saved whole, null or absent while empty',
    recipe: /an object: its fields under one heading, saved as ONE object, null while empty/,
    guide: /An object in the schema is drawn as its fields under one heading, and saved as\s+one object/,
  },
  {
    fact: "a resource's afterSave says where a save goes: the list, the record, or a function of the saved row",
    recipe: /afterSave: 'edit'/,
    guide: /Say another place with `afterSave`/,
  },
  {
    fact: "a resource's saveMessage says what the toast after a save tells, and its kind",
    recipe: /saveMessage: \(row, \{ created \}\)/,
    guide: /say what is with `saveMessage`/,
  },
  {
    fact: "a resource's version refuses a save of a record someone else saved since its form was opened, keeping what was typed; the column has to change on every save",
    recipe: /version: 'updatedAt',\s+\/\/ TWO PEOPLE EDITING ONE RECORD[\s\S]*MUST change on every write/,
    guide: /the\s+column that changes with every save, and the second is refused instead/,
  },
  {
    fact: 'a press update is handed the checked version, and throws RecordChangedError when no row still has it; a timestamp needs precision: 3',
    recipe: /throws new RecordChangedError\(\) \(from @rsc-kit\/press\)[\s\S]*precision: 3/,
    guide: /declare the column\s+`timestamp\('updated_at', \{ precision: 3 \}\)`/,
  },
  {
    fact: "a nav link's can hides the link and does not guard its page",
    recipe: /only HIDES it/,
    guide: /`can` hides the link and nothing else/,
  },
  {
    fact: 'nav: false on a press resource leaves it out of the sidebar and the dashboard, its pages still there',
    recipe: /nav: false,\s+\/\/ out of the sidebar and the dashboard/,
    guide: /`nav: false` leaves the resource out of the sidebar and off the\s+dashboard/,
  },
  {
    fact: 'group puts resources and links under a heading in the sidebar',
    recipe: /group: 'Catalogue'/,
    guide: /`group` puts a resource under a heading/,
  },
  {
    fact: 'an admin write-only field is shown empty on an edit, and leaving it empty keeps what is stored: update is not given it',
    recipe: /WRITE-ONLY FIELDS: /,
    guide: /Leave it empty and the\s+save keeps what is stored/,
  },
  {
    fact: 'a navigation nothing answers stays on the page offline and loads the document online, so a stopped server shows the browser error rather than a dead click',
    recipe: /online it is\s+the server that is down, and the url is loaded as a document/,
    guide: /The url is loaded as a\s+document, as a plain link would be/,
  },
  {
    fact: "<Form>'s onSuccess result is split on redirected: after `if (result.redirected) return`, result.data is the action's own type, not T | undefined; a redirect back to the page is a success with no data",
    recipe: /makes result\.data a string AFTER\n`if \(result\.redirected\) return`/,
    guide: /There is no `data` then, only where it went/,
  },
  {
    fact: 'across a deploy the tapped Link stays pending until the new document arrives, and a second tap on it waits on the same navigation',
    recipe: /The tapped Link stays pending \(data-pending, useLinkStatus\) until that\s+document arrives/,
    guide: /The link stays pending through the reload/,
  },
  {
    fact: 'turning offline off needs nothing more: a build without it writes a /sw.js that removes the old worker and its caches',
    recipe: /TURNING IT OFF: remove offline and deploy/,
    guide: /a build without `offline` writes\s+a worker there that deletes the caches/,
  },
  {
    fact: 'a visitor with JavaScript off gets what is inside a Suspense: the streamed page sends them to ?_nojs=1, answered whole; the page never sees _nojs',
    recipe: /url='\/page\?_nojs=1'/,
    guide: /Your page never sees `_nojs`/,
  },
  {
    fact: "a PPR shell sends a visitor with JavaScript off to its own url marked ?_nojs=1 too, a pattern's shell and one an edge serves from its cache included",
    recipe: /A PPR SHELL carries\nthe tag too/,
    guide: /whether the\s+renderer serves it or an \[edge\]/,
  },
  {
    fact: 'a flag is OpenFeature in a JS app, its evaluation context built from cookies() and passed with each call',
    recipe: /client\.getBooleanValue\('new-banner', false, await visitor\(\)\)/,
    guide: /client\.getBooleanValue\('new-banner', false, await visitor\(\)\)/,
  },
  {
    fact: 'whether a CDN answered is its own entry in Cache-Status, since X-RSC-Kit is stored with the copy',
    recipe: /entry in Cache-Status/,
    guide: /read `Cache-Status`/,
  },
  {
    fact: 'refuse(message, data) declines on purpose, with data the page acts on',
    recipe: /refuse\(message, data\)/,
    guide: /refuse\(/,
  },
  {
    fact: "formRefusal is typed from the form's action, with no cast",
    recipe: /formRefusal, typed from the form's/,
    guide: /formRefusal/,
  },
  {
    fact: 'a page never answers an image, script, stylesheet or font request',
    recipe: /Sec-Fetch-Dest/,
    guide: /Sec-Fetch-Dest/,
  },
  {
    fact: 'app.markup(path) is the page without its scripts, for asserting on what is shown',
    recipe: /markup\(/,
    guide: /markup\(/,
  },
  {
    fact: 'a notFound() decided after the shell shows not-found.tsx where the page was, and error.tsx never sees it',
    recipe: /where the page was/,
    guide: /where the page was/,
  },
  {
    fact: 'a not-found.tsx beside a layout answers notFound() from the pages under it, inside that layout; the nearest wins',
    recipe: /nearest one above the page wins/,
    guide: /nearest one above the page that said so wins/,
  },
  {
    fact: "a server-only engine module in the browser bundle fails the build, and your own server files use import 'server-only'",
    recipe: /ended up in the\s+browser bundle/,
    guide: /A server module in the browser bundle/,
  },
  {
    fact: 'a component below a form types its error() and formRefusal with useForm<typeof action>()',
    recipe: /useForm<typeof saveCustomer>\(\) for <Form action=\{saveCustomer\}>/,
    guide: /const \{ error \} = useForm<typeof saveCustomer>\(\)/,
  },
  {
    fact: "defaultValues is typed from the action's input, and may hold a name the action does not take",
    recipe: /defaultValues is typed from the action's input/,
    guide: /`defaultValues` is typed from the action's input/,
  },
  {
    fact: 'field() binds a whole group as its object, and its inputs still need names',
    recipe: /field\('address'\) is the whole object/,
    guide: /`field\('billing\.address'\)` holds the whole object/,
  },
  {
    fact: 'defaultValues fills only fields bound with field() or useField(), and a plain input starts blank',
    recipe: /It fills ONLY bound fields/,
    guide: /#### Only bound fields are filled/,
  },
  {
    fact: 'a form sends only the fields on the page, so a closed section keeps its fields mounted',
    recipe: /Only fields ON THE PAGE are sent/,
    guide: /A form sends only the fields on the page\./,
  },
  {
    fact: "field(), onError, values, optimistic, precognitive and useField are typed from the action's input, nested names too",
    recipe: /typed everywhere a name goes: field\('price'\)/,
    guide: /### Where the names are checked/,
  },
  {
    fact: "error() and clearErrors() are typed from the action's input, so a typo fails tsc",
    recipe: /TYPED from the action's input/,
    guide: /## Field names|\[Field names\]/,
  },
  {
    fact: 'a wrapper around a stub declares its form fields with FormFields<N> on its parameter',
    recipe: /FormFields<'id' \| 'name'>/,
    guide: /FormFields<'id' \| 'name'>/,
  },
  {
    fact: 'a change made straight in the database says nothing to open tabs; the writer calls changed(), or a trigger moves the version row',
    recipe: /A DIRECT DATABASE EDIT/,
    guide: /A change made straight in the database/,
  },
  {
    fact: "a page's own share image is an opengraph-image file in its folder (nearest wins), and an exported openGraph.images replaces the site's instead of following it",
    recipe: /A page's OWN share image is a file beside it/,
    guide: /### A page's own share image/,
  },
  {
    fact: "a file in src/commands is a release step or a worker, run as ./app <name> or node .output/server/commands.mjs <name>; its return value is the exit code, and instrumentation.ts's register() runs only for one that exports register = true",
    recipe: /export const register = true/,
    guide: /export const register = true/,
  },
  {
    fact: "a section beside a layout is refreshed by name from any page under that layout, so what every tab shares (a header, a status) lives in the layout and does not go away between tabs; a page's own section of a name shadows its layout's",
    recipe: /A LAYOUT'S REGION/,
    guide: /beside each of its layouts/,
  },
  {
    fact: 'a section is exported by a name (const Repos = section(...); export default Repos), because an editor offers an import by the name a default export has and a call has none',
    recipe: /offered as reposSection/,
    guide: /OrdersSection/,
  },
  {
    fact: 'a section is named by its file, and a section() name that differs fails the build',
    recipe: /the name is the file's: repos\.section\.tsx is section\('repos'\)/,
    guide: /the build refuses\s+one, and says which file to rename/,
  },
  {
    fact: 'a built server started with no NODE_ENV sets the mode it was built in, in its own process, before the app loads',
    recipe: /sets the one it was built with in its own process/,
    guide: /gives its own process the mode it was built\s+in/,
  },
  {
    fact: 'a refreshed section is swapped in as a transition: it keeps what it showed until the new content is ready, never its skeleton',
    recipe: /A refresh is swapped in as a\s+transition/,
    guide: /A refresh keeps the section on screen until it is ready/,
  },
  {
    fact: 'a prefetched link runs its guard ahead of the click with the session left as it was: a JS guard asks prefetching() before it remembers anything, a backend is told by x-rsc-prefetch (Laravel $request->prefetch(), Go rsckit.Prefetching), a cookie set then never reaches the browser, and the click asks the guard again',
    recipe: /asks prefetching\(\) \(from\s+@rsc-kit\/core\/request\) first/,
    guide: /if \(!prefetching\(\)\)/,
  },
  {
    fact: 'draftMode().enable() from an action, route.ts or middleware makes one visitor skip every stored, kept and cached copy and render fresh, private, no-store; isEnabled does not make a page dynamic',
    recipe: /Draft mode is ONE VISITOR'S switch/,
    guide: /Asking for it does not\s+make a page dynamic/,
  },
  {
    fact: 'a link on screen asks for its payload again when it comes back into view or the tab is visible again, which is a request only once the held payload expired, and there is no timer',
    recipe: /link comes back into view or the tab is visible again/,
    guide: /A link asks\s+again when it comes back into view/,
  },
  {
    fact: 'a command does not import instrumentation.ts unless it exports register = true as a literal: the rest run from a bundle that leaves it out, so its env validation does not run for them, and a command validates what it imports',
    recipe: /does NOT import this one unless it/,
    guide: /By default it is not imported/,
  },
  {
    fact: "a command's second argument is the context { signal, deadline }, typed CommandContext from @rsc-kit/core/commands (defineCommand types a command); deadline is a getter, so it is read as context.deadline and never destructured, and signal can already be aborted when the command starts, so signal.aborted is checked before waiting on abort",
    recipe: /do NOT destructure it/,
    guide: /Do not destructure deadline/,
  },
  {
    fact: 'a stop before the first line of a compiled binary is the default action (143), and Bun parses the whole binary first, so a binary that runs workers is compiled with --splitting',
    recipe: /--splitting/,
    guide: /--splitting/,
  },
  {
    fact: 'a stop reaches a command before it starts (the signal is already aborted and its event has fired) or after (the event fires while it runs), so a command that waits checks signal.aborted as it starts AND listens for abort',
    recipe: /needs BOTH/,
    guide: /needs both/,
  },
  {
    fact: "a compiled binary carries the native packages the build traced and writes them on its first start to RSC_KIT_RUNTIME_DIR (default: beside the binary), so it needs a writable directory; compiling for another platform without that platform's packages installed fails the build and names them",
    recipe: /RSC_KIT_RUNTIME_DIR/,
    guide: /RSC_KIT_RUNTIME_DIR=\/tmp\/app/,
  },
  {
    fact: 'the compile step is two scripts, compile (vite build && bun run compile:binary) and compile:binary (bun build --compile alone), and the build marker names compile:binary, so a deploy that has just built does not build again; a compile holding both builds twice and the build says so',
    recipe: /do NOT put vite build back inside compile:binary/,
    guide: /a deploy runs that one, so it\s+builds once/,
  },
  {
    fact: 'compile:aot compiles the build with bun build --compile --aot (Bun 1.5, experimental), for the machine it runs on, and an app with native packages adds --aot-allow-code-from-disk or the binary stops at start',
    recipe: /--aot-allow-code-from-disk to the script/,
    guide: /Add\s+`--aot-allow-code-from-disk` to the script/,
  },
  {
    fact: "a page passes done to a blueprint's Form to replace the blueprint's done for itself; refused where the blueprint redirects",
    recipe: /A page may replace done for itself: <signup\.Form done=/,
    guide: /A page can say its own `done`, for that page alone/,
  },
  {
    fact: "inside a blueprint's handle, url() is the url of the page the form was sent from, query included, with or without JavaScript",
    recipe: /Which page it was sent from: a form posts to its own page, so in handle\(\)/,
    guide: /inside `handle`, `url\(\)` is that page's/,
  },
  {
    fact: "press ships its client components compiled by the React Compiler, and an app's compiler skips node_modules, so nothing is added to its sources for press",
    recipe: /do not add press to its sources/,
    guide: /nothing to add to the compiler's sources for it/,
  },
  {
    fact: '--aot stops a compiled binary loading .env from the directory it runs in, which a plain binary does, so compile:aot passes --compile-autoload-dotenv',
    recipe: /passes --compile-autoload-dotenv so they behave alike/,
    guide: /turns it back on with `--compile-autoload-dotenv`/,
  },
  {
    fact: '--sourcemap with --compile writes .map files beside the binary (one per chunk with --splitting), which the binary does not read, so only dist/app is shipped',
    recipe: /rm -f dist\/\*\.map/,
    guide: /rm -f dist\/\*\.map/,
  },
  {
    fact: 'a GET <Form> whose action is the page on screen keeps that page and its old results up while the query runs, with pending true until the new results land (no shell, no skeleton)',
    recipe: /A SEARCH ON THE PAGE IT IS ON/,
    guide: /### A search on the page it is on/,
  },
  {
    fact: 'a Link or visit() to this page with another query updates the page on screen with inPlace, keeping its state and Back',
    recipe: /inPlace preserveScroll>Next/,
    guide: /## The same page with another query/,
  },
  {
    fact: 'a list pages by cursor both ways through any sort: the cursor holds the way, the sorted value and the id',
    recipe: /JSON\.stringify\(\[way, row\[sort\], row\.id\]\)/,
    guide: /To page both ways through any sort/,
  },
  {
    fact: "press's table is exported for any page as ListTable",
    recipe: /ListTable from '@rsc-kit\/press\/shadcn'/,
    guide: /## The table on a page of your own/,
  },
  {
    fact: "the last error a page threw is kept in the browser's localStorage under rsc-kit:error, so a page that went blank can be read after the fact",
    recipe: /A PAGE THAT WENT BLANK/,
    guide: /## Reading an error after the page went blank/,
  },
  {
    fact: "an app's own lazy() part whose file a deploy replaced loads the page again with no error shown, and the kept error is marked recovered",
    recipe: /recovered: true on it = a deploy had/,
    guide: /`recovered: true` marks an error/,
  },
  {
    fact: "a client component's file that fails to download leaves the page readable and is asked for again until it arrives, so an app writes no chunk-error reload",
    recipe: /A COMPONENT'S FILE THAT DOES NOT ARRIVE/,
    guide: /## When a component's file does not arrive/,
  },
  {
    fact: "a page's payload that breaks off while it hydrates leaves the page readable and is downloaded again, so an app writes no reload for it",
    recipe: /A PAGE'S CONTENT THAT BREAKS OFF/,
    guide: /## When a page's content breaks off/,
  },
  {
    fact: 'a connection that breaks after part of a page is showing keeps that part, and the page is asked for again until all of it comes',
    recipe: /A CONNECTION THAT BREAKS AFTER PART OF A PAGE IS SHOWING/,
    guide: /asks for the page again\s+until all of it comes/,
  },
  {
    fact: 'instrumentation-client.ts runs before the page hydrates, and its onError receives every error React handled at the root, which window.onerror never sees',
    recipe: /export\s+onError\(error, info\) from src\/instrumentation-client\.ts/,
    guide: /## In the browser/,
  },
  {
    fact: "error.tsx's reset() asks the server for the page again (layouts kept) and renders the answer, so Try again recovers from a failure that has passed; no refresh() or reload beside it",
    recipe: /reset\(\) ASKS THE SERVER AGAIN/,
    guide: /`reset\(\)` asks the server for the page again/,
  },
  {
    fact: 'an OpenTelemetry SDK registered in instrumentation.ts traces every request - the route, each render until its stream ends, middleware, actions, queries, route.ts - on every host, with no context manager, flushed through waitUntil',
    recipe: /Tracing: register an OpenTelemetry SDK INSIDE register\(\)[\s\S]*WITHOUT a\ncontext manager/,
    guide: /## Tracing[\s\S]*Spans nest without a context manager/,
  },
  {
    fact: "instrumentation.ts's onRequest() is called once each response is over - last byte sent or the visitor gone mid-stream (aborted) - with durationMs, status, a pathname without its query and only the headers onRequestHeaders names; it is the request log, not middleware",
    recipe: /Request logging: export onRequest\(\)/,
    guide: /## Logging requests/,
  },
  {
    fact: 'the build names a server file whose code, or a library\'s under it, reaches a hook the server lacks (fails as "useState is not a function"); add "use client" to it; icons and packages with their own directive are not named',
    recipe: /server files reach client-only React/,
    guide: /reaches a hook the server does not have/,
  },
  {
    fact: 'a command that throws exits 1 with the error and every cause under it on a [cause]: line, so a wrapped database error says why',
    recipe: /each cause on a \[cause\]: line/,
    guide: /each on a `\[cause\]:` line/,
  },
  {
    fact: 'every server build writes .output/edge.json, the edge contract (v2) marker: the url patterns of the shells and the concrete paths of the static pages an edge may serve from its cache, each less every guarded or host-bound page, at most 200 each; /_edge/page and /_edge/resume answer only the EDGE_TOKEN; never derived from the rsc-static files',
    recipe: /edge\.json[\s\S]*EDGE_TOKEN/,
    guide: /`\.output\/edge\.json`[\s\S]*EDGE_TOKEN/,
  },
  {
    fact: 'the edge contract build covers every stored page, shell and postponed state as well as the client bundle, so a release changing only what the server renders is a new build; it is not the version a tab reloads for',
    recipe: /build covers\s+the client bundle and every stored page's bytes/,
    guide: /client bundle and the bytes of every stored page/,
  },
  {
    fact: 'a root middleware.ts is above every page, so it empties both edge.json lists, and the build names the middleware that kept each page out',
    recipe: /root\nmiddleware\.ts[\s\S]*empties both lists/,
    guide: /A root `middleware\.ts` empties both lists/,
  },
  {
    fact: "rscKit({ contentSecurityPolicy }) sends a strict policy on every page and adds what the page's own inline code needs - hashes where the body is whole (stored, kept, a shell), a nonce per response where it streams - so no 'unsafe-inline'",
    recipe: /rscKit\(\{ contentSecurityPolicy: \{\} \}\)/,
    guide: /contentSecurityPolicy: \{\},/,
  },
  {
    fact: 'under the policy an inline <script> or <style> the app writes runs only in a stored page or shell; inside a Suspense hole, on a per-request page or after a navigation it is refused, so CSS goes in a stylesheet',
    recipe: /One inside a <Suspense> hole/,
    guide: /One inside a Suspense hole/,
  },
  {
    fact: 'every server build writes .output/files.json: the files a front may serve from disk, their headers (route rules, /assets/** immutable, /sw.js /sw-app.js /manifest.webmanifest /_app/** max-age=0), precompressed encodings, and that no middleware runs for them',
    recipe: /\.output\/files\.json/,
    guide: /\.output\/files\.json/,
  },
  {
    fact: 'a page asked for with a trailing slash answers 308 to the url without it, query kept; a route.ts answers both',
    recipe: /A TRAILING SLASH: \/about\/ answers 308 to \/about/,
    guide: /`\/about\/` answers a 308 to\n`\/about`/,
  },
  {
    fact: 'files.json fails closed: a file under a route rule it cannot state (a pattern, redirect, cors, proxy) is left out and goes to the app; paths are raw, not percent-encoded',
    recipe: /fails closed: a file under a route rule it cannot\s+state/,
    guide: /The list fails closed/,
  },
  {
    fact: "subdomain routing needs the site named by metadataBase or rscKit({ hosts }); a Laravel app names APP_URL's host in hosts, which also covers example.test",
    recipe: /hosts: \[new URL\(env\.APP_URL\)\.host\]/,
    guide: /hosts: \[new URL\(env\.APP_URL\)\.host\]/,
  },
  {
    fact: "a link to a subdomain, a tenant or a custom domain is hostUrl(host, path): the host autocompletes to app/'s top-level folders and takes any string, the path is typed for that host, and hostUrl(path) is the site",
    recipe: /hostUrl\('merchant', '\/orders'\)/,
    guide: /hostUrl\('merchant', '\/orders'\)/,
  },
  {
    fact: "rscKit({ subdomains }) makes a folder's subdomain its only url: the path form redirects, and Link, visit(), redirect() and Laravel's route() go to the subdomain",
    recipe: /subdomains:\s*\['merchant'\]/,
    guide: /subdomains: \['merchant'\]/,
  },
  {
    fact: 'CDN-Cache-Control goes out only when a purge can reach the CDN, and a purge of a subdomain folder path also names the path visitors use',
    recipe: /CDN-Cache-Control is sent\s+ONLY when a purge can reach the CDN/,
    guide: /`CDN-Cache-Control` goes out only when a purge can reach/,
  },
  {
    fact: "subdomains redirects and places links only on the site's own host, edge.json leaves the folder out",
    recipe: /edge\.json leaves the folder out/,
    guide: /The build leaves the folder's pages out of `edge\.json`/,
  },
  {
    fact: 'one dev server per app: a second vite names the first, exits in a terminal and waits under a runner',
    recipe: /In a\nterminal the second exits, naming the pid to stop; under a runner it waits/,
    guide: /\*\*In a terminal it exits\*\*/,
  },
  {
    fact: 'a subdomain with no directory of its name is served by path, and the dev server says so once per host, naming the directory to add',
    recipe: /has no app\/merchant\/ - served\nby path/,
    guide: /has no app\/merchant\/ - served by path, as the site's own/,
  },
  {
    fact: 'two pages at one url - (home)/page.tsx and (preview)/(home)/page.tsx are both / - stop the dev server and the build with an error naming both',
    recipe: /are both \/ and stop the build\nwith an error naming both/,
    guide: /the dev server and the build stop\swith an error naming both files/,
  },
  {
    fact: "a server action built wrong opens Vite's error overlay in development with its error and its stack; production answers a bare 500",
    recipe:
      /server ACTION built wrong \(a middleware that returns\s+without calling next\(\)\) opens Vite's error overlay/,
    guide:
      /An action built wrong, such as a middleware that\s+returns without calling `next\(\)`, opens Vite's error overlay/,
  },
  {
    fact: "components.json's tailwind.css must be a stylesheet the app loads - styles.css or one it imports",
    recipe: /tailwind\.css must be a stylesheet the app loads/,
    guide: /That file must\nbe one the app loads/,
  },
  {
    fact: "a public/ file at a url the app serves (public/favicon.ico, public/robots.txt) is answered instead of the app's favicon.ico or robots.ts, and dev start and the build warn naming both",
    recipe: /is answered at \/robots\.txt/,
    guide: /a\n`public\/robots\.txt` hides a `robots\.ts`/,
  },
  {
    fact: "a library that takes a nonce (next-themes) is given useNonce() from @rsc-kit/core/useNonce, a client hook reading the document's nonce, never a server-read nonce passed down as a prop; undefined on a page allowed by hash",
    recipe: /useNonce\(\) from '@rsc-kit\/core\/useNonce'/,
    guide: /`useNonce\(\)` is the nonce to give/,
  },
  {
    fact: 'a nonce policy set in a middleware or the backend in front is never seen by React, so streamed pages are refused; the policy goes in contentSecurityPolicy, and the build refuses one in headers too',
    recipe: /Do NOT set a nonce policy in a middleware/,
    guide: /same header twice/,
  },
  {
    fact: "vite dev sends the same policy plus 'unsafe-eval' and the dev server origin, every page by nonce, Vite's CSS updates and overlay included - so a refusal shows while you work, not first in production",
    recipe: /In vite dev the same policy is sent/,
    guide: /\*\*`vite dev`\*\* sends the same policy/,
  },
  {
    fact: 'contentSecurityPolicy.extend adds sources to the default policy, each directive starting from its fallback; directives replaces it',
    recipe: /it ADDS to the default/,
    guide: /`extend` adds sources to the default/,
  },
  {
    fact: 'a static export carries the policy as a <meta> per page with its own hashes, without the directives only a header can carry',
    recipe: /<meta http-equiv="Content-Security-Policy"> per page/,
    guide: /its\s+policy as a `<meta http-equiv="Content-Security-Policy">`/,
  },
  {
    fact: 'under a policy edge.json lists the shells as nonceShells, served only by an edge that mints a nonce per response and sends it on the resume as Edge-Nonce; each static page goes to the edge with its policy and hashes',
    recipe: /edge\.json moves the shells\nto nonceShells/,
    guide: /the\nshells move from `shells` to `nonceShells`/,
  },
  {
    fact: 'rscKit({ headers }) sets fixed headers on every response and hands them to an edge with each page, so security headers no longer need a root middleware that keeps every page out of edge.json; only the contract allow list, never Cache-Control or Link',
    recipe: /rscKit\(\{ headers: \{ 'X-Frame-Options':/,
    guide: /The ones that are the same on every page go in the config/,
  },
  {
    fact: 'every page and route.ts answer carries X-Content-Type-Options: nosniff without being asked, so a route.ts that sends a file names its Content-Type',
    recipe: /X-Content-Type-Options: nosniff is ALWAYS\nsent/,
    guide: /Every page and `route\.ts` is sent with `X-Content-Type-Options: nosniff`/,
  },
  {
    fact: 'what a link prefetched is used from any page with the same layouts in common, not only the page it was fetched on',
    recipe: /used from ANY page sharing the same layouts/,
    guide: /What was fetched on one page is used from any other that has the same layouts/,
  },
  {
    fact: 'refreshing one section keeps the pages held for Back and what was prefetched; refreshing the page or all drops them',
    recipe: /refresh\('<section>'\) keeps the\s+pages held for Back/,
    guide: /Refreshing\s+one section keeps them/,
  },
  {
    fact: 'a refreshed section in a layout keeps what the refresh rendered across a visit to another page under that layout',
    recipe: /What a refresh rendered lasts\s+as long as the layout/,
    guide: /A refresh lasts as long as its layout/,
  },
  {
    fact: 'a static page an edge serves boots with no request to the origin: its payload is an immutable /assets/_rsc/<hash>.rsc named in its document',
    recipe: /\/assets\/_rsc\/<hash>\.rsc \(immutable\)/,
    guide: /`\/assets\/_rsc\/<hash>\.rsc`/,
  },
  {
    fact: "a query takes its schema's input, and cannot redirect",
    recipe: /a query cannot redirect/,
    guide: /A query cannot redirect/,
  },
  {
    fact: 'a crawler is answered once the page has finished, so it gets the real 404',
    recipe: /crawler/,
    guide: /crawler/i,
  },
  {
    fact: 'type-aware lint rules catch an action result read as text (`${result}` instead of result.data)',
    recipe: /restrict-template-expressions/,
    guide: /restrict-template-expressions/,
  },
  {
    fact: "a client component is tested by mounting it, with the DOM registered by the file's first import",
    recipe: /import '\.\/dom'/,
    guide: /import '\.\/dom'/,
  },
  {
    fact: 'createTestApp refuses to run while a DOM is registered globally',
    recipe: /createTestApp then refuses|refuses to run/,
    guide: /refuses to run while a DOM/,
  },
  {
    fact: 'a save that stays on the page returns its message, and <Form onSuccess> shows it, typed from the handler; a flash is for a redirect',
    recipe: /SAYING IT WORKED/,
    guide: /## Saying it worked/,
  },
  {
    fact: 'a one-time message survives a redirect: flash() in the action, useFlash() in a client component, taken by the browser',
    recipe: /A MESSAGE FOR THE NEXT PAGE/,
    guide: /A page never reads it, so a stored or edge-cached page stays\s+cacheable/,
  },
  {
    fact: "an admin resource's form is any Standard Schema; one without Standard JSON Schema lists its fields",
    recipe: /THE FORM IS ANY STANDARD SCHEMA/,
    guide: /Standard JSON Schema/,
  },
  {
    fact: 'an admin number field arrives as a number: z.number(), not z.coerce.number()',
    recipe: /NOT z\.coerce\.number\(\)/,
    guide: /not\s+`z\.coerce\.number\(\)`/,
  },
  {
    fact: 'an admin data source is five functions told the context { tenant }, and find answering null is a 404',
    recipe: /The last argument of every call is the context \{ tenant \}/,
    guide: /told the\s+tenant as its last argument/,
  },
  {
    fact: 'an admin table is server mode (one page per request) or client mode (list once with perPage: null)',
    recipe: /perPage: null and returns EVERY row/,
    guide: /once with `perPage: null`/,
  },
  {
    fact: "an admin panel's authorize runs on every page and every save, delete and switch, and a refusal is a 404",
    recipe: /every page AND every save, delete and tenant switch/,
    guide: /on every save, delete and team switch/,
  },
  {
    fact: "an admin panel can take its tenant from a url segment, path '/[team]/admin' with tenancy.param, and a team in the url that is not the visitor's is a 404",
    recipe: /tenancy: \{ tenants, param:\s+'team' \}/,
    guide: /A team in the url is a claim/,
  },
  {
    fact: 'an admin panel with tenancy.register sends a signed-in visitor with no tenants to the page that creates one, and its authorize refuses the link, the page and the action alike',
    recipe: /refuses the action before create runs/,
    guide: /refuses even when posted\s+directly, before `create` runs/,
  },
  {
    fact: "an admin panel's tenancy.profile edits only the current tenant, at the panel's /tenant, behind its own authorize",
    recipe: /edits the\s+CURRENT tenant only/,
    guide: /Which team is never posted/,
  },
  {
    fact: "an admin panel's tenancy.register path that the panel's own path could match (/admin/new beside /admin/[team]) throws at definePanel, naming the segment it would fill",
    recipe: /NO url the panel's path could match/,
    guide: /naming the segment it would fill/,
  },
  {
    fact: "a tenant form's create and update values are typed from its schema, and an image field uploads with the form when its storage has put; presign is refused",
    recipe: /values are TYPED from\s+form/,
    guide: /A storage that uploads from the browser\s+\(`presign`\) is refused/,
  },
  {
    fact: "an admin panel refuses a current tenant that is not one of the visitor's",
    recipe: /refuses a current\s+tenant that is not in tenants\(\)/,
    guide: /is not one of the visitor's own/,
  },
  {
    fact: 'an admin panel is mounted by seven route files in the route group (panel), and the section is admin-table.section.tsx',
    recipe: /src\/app\/admin\/\(panel\)\/middleware\.ts[\s\S]*MUST be named admin-table\.section\.tsx/,
    guide: /src\/app\/admin\/\(panel\)\/middleware\.ts[\s\S]*must be named `admin-table\.section\.tsx`/,
  },
  {
    fact: "an admin plugin's onChange runs after the write and a throw never fails the save; publish with peers and the rsc-kit-admin-plugin keyword",
    recipe: /rsc-kit-admin-plugin/,
    guide: /rsc-kit-admin-plugin/,
  },
  {
    fact: "a plugin's nav links follow the panel's own, in plugin order, read the same way",
    recipe: /PLUGIN NAV: nav: \[\{ label, href, icon\? \}\]/,
    guide: /\*\*`nav`\*\* links follow the panel's own `nav`, in the order the plugins were/,
  },
  {
    fact: "a plugin's press range is checked by definePanel, which refuses a press outside it",
    recipe: /PLUGIN PRESS RANGE: press: '\^0\.65'[\s\S]*needs press <range>; this is <version>/,
    guide: /\[press\] reports needs press \^0\.65; this\s+is 0\.66\.0/,
  },
  {
    fact: "a plugin's pages and routes are mounted by the app, one line each; a webhook reads the raw body",
    recipe: /export \{ default \} from 'your-plugin\/admin\/report'[\s\S]*await request\.text\(\) BEFORE parsing/,
    guide: /## Shipping pages and routes in a package[\s\S]*await request\.text\(\)/,
  },
  {
    fact: 'a secret field is write-only, shows Set or Not set with a Clear, and is never sent to the browser or shown',
    recipe: /SECRET FIELDS: fields: \{ apiKey: \{ type: 'secret' \} \}[\s\S]*refused at defineResource/,
    guide: /## Secret fields[\s\S]*Left empty, it keeps what is stored[\s\S]*What the browser is never sent/,
  },
  {
    fact: "an admin form is checked by the browser first, from the schema's constraints, with the message in FieldError; the server still checks every save",
    recipe: /BROWSER CHECK/,
    guide: /Checked in the browser first/,
  },
  {
    fact: 'an admin list answers { rows, total } for numbered pages or { rows, next, prev } to page by cursor, told the cursor as query.cursor',
    recipe: /PAGES BY COUNT OR BY CURSOR/,
    guide: /Pages by count, or by cursor/,
  },
  {
    fact: 'the admin panel is @rsc-kit/press: definePanel from /admin, drawn by a theme from /shadcn; @rsc-kit/admin is gone',
    recipe: /There is no @rsc-kit\/admin any more/,
    guide: /`@rsc-kit\/press\/shadcn` - the shadcn theme/,
  },
  {
    fact: 'a panel theme is an object of components given data, bound actions and drawn elements; spread shadcn to replace one page',
    recipe: /a theme only draws/,
    guide: /To change one page, spread the shipped theme/,
  },
  {
    fact: "an admin relation is a select of another resource's rows, listed and checked as the visitor",
    recipe: /RELATIONS \(belongsTo\)/,
    guide: /an id posted\s+by hand from another tenant is refused under the field/,
  },
  {
    fact: 'a relation to a resource with more than 50 rows is searched on the server as the visitor types, when that resource has a searchable column and is not client mode',
    recipe: /Over 50\s+rows the select becomes a field that searches/,
    guide: /With more,\s+the field becomes one that searches/,
  },
  {
    fact: 'a select with more than 50 options is a field that searches them',
    recipe: /A fixed list of over\s+50 options is searched\s+the same way/,
    guide: /With more than 50 options, such as countries or time zones/,
  },
  {
    fact: "an admin data source may have findMany(ids, context), asked for the rows a table page's relation column names and scoped as list is, and count(context) for the dashboard; without them list is asked",
    recipe: /TWO OPTIONAL FUNCTIONS/,
    guide: /Two more, when a table is big/,
  },
  {
    fact: 'an admin bulk action is given rows found as the visitor, after authorize',
    recipe: /BULK ACTIONS: /,
    guide: /never\s+reaches it\. It runs after `authorize`/,
  },
  {
    fact: 'a 301 or 308 from a revalidate page is kept like the page, a 307 never; changed() drops it',
    recipe: /dropped by\s+changed\('redirects'\)/,
    guide: /Call `changed\('redirects'\)` in the action that saves the list/,
  },
  {
    fact: 'a redirect from an action keeps the layouts unless the action called revalidate before it',
    recipe: /call revalidate\('all'\) BEFORE redirect\(\)/,
    guide: /`revalidate\('all'\)` before the `redirect\(\)` asks for\s+the destination whole/,
  },
  {
    fact: 'a form is a blueprint, defineBlueprint from @rsc-kit/press/forms, placed as <form.Form /> in a page that stays static',
    recipe: /@rsc-kit\/press\/forms/,
    guide: /`@rsc-kit\/press\/forms` - `defineBlueprint`/,
  },
  {
    fact: 'a blueprint with update edits a record when drawn with an id, and the key comes back from the browser, so update checks the visitor may change it',
    recipe: /THE KEY COMES BACK FROM THE BROWSER/,
    guide: /The key comes back from the browser/,
  },
  {
    fact: "an admin resource takes a blueprint as its form, and saves with the blueprint's own saves when it has them",
    recipe: /IN A PANEL: defineResource/,
    guide: /hand it to the\nresource as its `form`/,
  },
  {
    fact: 'a form field shows only while another has a value, with visible: { when, is }; a hidden field is not sent and the server drops one sent anyway; required_if is read as visible',
    recipe: /VISIBLE: fields: \{ company: \{ visible/,
    guide: /if a post sends one anyway, the server drops it/,
  },
  {
    fact: 'a form field can be disabled or required under a condition, conditions combine with all and any, and a fact or editing reads what the server knows (blueprint or panel facts) and is decided before the browser',
    recipe: /FACTS: \{ fact: 'mode', is: 'test' \}/,
    guide: /Facts and `editing` are decided on the server before the form reaches the\s+browser/,
  },
  {
    fact: "a field disabled on an edit reads as what the record has to the other fields' conditions; hidden, or disabled on a new record, it reads as empty",
    recipe: /disabled on an EDIT reads as what the record has/,
    guide: /One disabled on an edit\s+counts as what the record has/,
  },
  {
    fact: "a block's field conditions name a field of the same block, and each block reads its own in the browser and on save",
    recipe: /IN A BLOCK: defineBlock/,
    guide: /name a field of\s+the same block, and each block reads its own/,
  },
  {
    fact: 'a select option offered only under a condition, and a relation narrowed by where: { column: field }, both checked on save',
    recipe: /OPTIONS WHEN: options: \['card'/,
    guide: /`where` narrows a relation's rows by the form's other fields/,
  },
  {
    fact: 'only: { column: value } holds a relation to a fixed value, and a record keeps one it already names',
    recipe: /ONLY SOME ROWS: \{ categoryId/,
    guide: /`only` holds a relation to rows with a fixed value/,
  },
  {
    fact: "a row action's relation offers only the rows that go with its row: only is a function of the row",
    recipe: /may be a function of the row the sheet was opened from/,
    guide: /`only` is then a function of the row/,
  },
  {
    fact: "a where-narrowed relation to a resource that pages on the server asks for its rows as the field changes, through the resource's declared filters",
    recipe: /must declare each where column as a filter/,
    guide: /asks for the matching rows each time a\s+field it follows changes/,
  },
  {
    fact: 'an array of an enum, or of ids with a relation, is a select of several saved as the array, each relation pick checked as one',
    recipe: /SEVERAL: tags: z\.array\(z\.enum/,
    guide: /### Picking several/,
  },
  {
    fact: 'a required select without a default starts on Choose one, and a list required under a condition opens with its rows once it holds',
    recipe: /required only under a condition once it holds[\s\S]*opens on "Choose one", never on its first option/,
    guide:
      /required under a condition gets\s+them when the condition comes to hold[\s\S]*or on "Choose one" without one/,
  },
  {
    fact: "options make a plain string or number field a select, and a text that may be empty says .default('')",
    recipe: /OPTIONS: fields: \{ bank: \{ options[\s\S]*z\.string\(\)\.default\(''\)/,
    guide: /A string or number field with `options` is a select/,
  },
  {
    fact: 'an emptied field saves null when nullable, and is left out when only optional',
    recipe: /EMPTY: a field left empty saves null when its schema is \.nullable\(\)/,
    guide: /Use `\.nullable\(\)` for anything a person should be able to clear/,
  },
  {
    fact: "type: 'checkboxes' draws several choices as boxes, every one in sight with select all, and an option's group is its heading there and in selects",
    recipe: /CHECKBOXES: fields: \{ permissions: \{ type: 'checkboxes'[\s\S]*HEADINGS: an option's group/,
    guide: /type: 'checkboxes'[\s\S]*A box beside\s+each heading ticks that group/,
  },
  {
    fact: 'an array of objects is a list field of rows added, ordered and removed, each row reading its own conditions, with no list, blocks or write-only field inside a row',
    recipe: /LIST: items: z\.array\(z\.object/,
    guide: /An array of objects is a list: rows the editor adds/,
  },
  {
    fact: "a select in a list's rows marked unique is offered to one row only, and a save sending a value twice is refused under the later row",
    recipe: /UNIQUE: \{ picks: \{ fields: \{ productId/,
    guide: /`unique` on a row's select offers each value to one row only/,
  },
  {
    fact: 'a form field filled from another as a slug with from: { field }, until edited by hand',
    recipe: /FROM: fields: \{ slug: \{ from/,
    guide: /Once someone edits it by hand it is left\s+alone/,
  },
  {
    fact: "a form worth attacking is rate-limited by visitorKey(), the visitor's address; RSC_TRUST_FORWARDED=1 behind a balancer",
    recipe: /No key function counts by visitorKey\(\)/,
    guide: /RSC_TRUST_FORWARDED=1/,
  },
  {
    fact: 'RSC_TRUST_FORWARDED counts the proxies in front (1, or 2 for Cloudflare before a balancer) and the visitor is the X-Forwarded-For hop they appended, counted from the right',
    recipe: /set it to 2\. The address is the X-Forwarded-For hop those proxies\nappended, counted from the right/,
    guide: /`RSC_TRUST_FORWARDED=2`, and the server counts two hops from the right/,
  },
  {
    fact: 'a public form drops a submission whose homepage bot trap is filled, answering it as a success',
    recipe: /hidden field named homepage/,
    guide: /The trap is named `homepage`/,
  },
  {
    fact: "summary draws figures the server works out from a press form's unchecked values, beside it, as it changes",
    recipe: /A LIVE TOTAL FROM THE SERVER/,
    guide: /`summary` draws them beside the form/,
  },
  {
    fact: "a custom field's values prop is the rest of the form as the visitor types, as the save reads it",
    recipe: /READING THE REST OF THE FORM: a custom field's values prop/,
    guide: /### Reading the rest of the form/,
  },
  {
    fact: "<Form>'s render prop carries values - what the form would post now, null until it is in the page",
    recipe: /values          the form's values now/,
    guide: /## Showing what is typed as it is typed/,
  },
  {
    fact: "a custom field is { type: 'custom', component } - a client component given value and onChange, its JSON checked by the schema",
    recipe: /CustomFieldProps<Value>/,
    guide: /A refusal\s+inside it lands on the field/,
  },
  {
    fact: "an upload field is { type: 'image' | 'file', storage } and storage.put answers the url the record saves",
    recipe: /put\(file, \{ field, tenant \}\) => Promise<string>/,
    guide: /What `put` answers is what the record saves/,
  },
  {
    fact: '<Form warnUnsaved> asks before a link or a closed tab loses what was typed',
    recipe: /<Form warnUnsaved>/,
    guide: /Add `warnUnsaved`, and a visitor/,
  },
  {
    fact: 'a panel form asks before leaving unsaved, and unsavedChanges: false turns it off',
    recipe: /unsavedChanges: false on definePanel/,
    guide: /definePanel\(\{ unsavedChanges: false \}\)/,
  },
  {
    fact: 'claim copies only the file it checked, by its ETag, since the signed url still works',
    recipe: /CopySourceIfMatch: that ETag/,
    guide: /\*\*Copy only the file you checked\.\*\*/,
  },
  {
    fact: 'fromUrl: true on a press file field takes a pasted address, fetched by the server from public https addresses only, in panel forms and not public ones',
    recipe: /UPLOADS FROM AN ADDRESS: fromUrl: true/,
    guide: /`fromUrl: true` lets someone paste the address of a file/,
  },
  {
    fact: 'claim checks an object with acceptsStored(accept, blob) and copies it inside the bucket, not with Bun.s3.write',
    recipe: /acceptsStored\(accept, blob\)[\s\S]*Copy INSIDE the bucket/,
    guide: /`acceptsStored\(accept, blob\)` reads\s+the first 64 bytes/,
  },
  {
    fact: 'uploads go straight to the bucket when the storage has presign and claim instead of put; claim checks the bytes and copies',
    recipe: /storage is \{ presign, claim, put\? \}/,
    guide: /`\{ presign, claim \}` \| From the browser/,
  },
  {
    fact: 'a custom field uploads with upload(file), through the storage the field names',
    recipe: /upload\(file\) => \{ url \}/,
    guide: /const \{ url \} = await upload\(file\)/,
  },
  {
    fact: 'uploads are stored only after the rest of the form passes, so a refused save leaves no file',
    recipe: /stored only after the rest of the form\s+passes/,
    guide: /A refused save leaves nothing in\s+the bucket/,
  },
  {
    fact: 'pages are definePages from @rsc-kit/press/pages, built from defineBlock blocks, served by one [...path] catch-all',
    recipe: /definePages\(\{ blocks/,
    guide: /`@rsc-kit\/press\/pages` - `definePages`/,
  },
  {
    fact: "definePages takes the app's own fields as a schema, maps them with metadata, and decides who is served with live",
    recipe: /FIELDS OF YOUR OWN: definePages\(\{ schema, fields, metadata, live \}\)/,
    guide: /## Fields of your own/,
  },
  {
    fact: 'a blog is press pages under blog/ with an own kind field, shown and filtered in the table, never a second definePages',
    recipe: /BLOG: posts are pages under blog\//,
    guide: /### A blog/,
  },
  {
    fact: 'duplicate fills the create form from a record, leaving out except, files and write-only fields',
    recipe: /DUPLICATE: defineResource\(\{ duplicate/,
    guide: /## Duplicating a record/,
  },
  {
    fact: "a panel's timeZone, fixed or asked per tenant, is the zone of its fields, date columns and ranges",
    recipe: /timeZone: async \(\{ tenant \}\) =>\s+zoneOf\(tenant\)/,
    guide: /`timeZone` says whose\s+clock the panel's dates are on/,
  },
  {
    fact: "daysIn turns a date range's days into instants for a source",
    recipe: /daysIn\(between\.createdAt \?\? \{\}, context\.timeZone\)/,
    guide: /`daysIn` turns those days into the first\s+moment of the range/,
  },
  {
    fact: "a press datetime field is in the server's TZ, UTC when unset, and saved as the instant",
    recipe: /DATE ZONE: a press datetime field is typed and shown in the server's zone/,
    guide: /set `TZ` where the server runs/,
  },
  {
    fact: 'steps: true shows a press create form one section at a time, Next asking the save with nothing written',
    recipe: /STEPS: defineResource\(\{ sections, steps: true \}\)/,
    guide: /## A form in steps/,
  },
  {
    fact: 'an .input(formData) action answers validate() with .check(), run instead of the handler',
    recipe: /ACTION CHECK: an \.input\(formData\) action answers validate\(\)/,
    guide: /say how with `\.check\(\)`/,
  },
  {
    fact: 'quickCreate creates a resource in a sheet from its list page and from a + beside any relation select to it',
    recipe: /QUICK CREATE: defineResource\(\{ quickCreate: true \}\)/,
    guide: /## Creating in a sheet/,
  },
  {
    fact: "an app's own page in the panel's folder is inside its layout and guard, linked from the sidebar with definePanel's nav",
    recipe: /OWN PAGES: a settings page/,
    guide: /title: Pages of your own|# Pages of your own/,
  },
  {
    fact: 'a pages catch-all needs site.middleware beside it, or a missing page answers 200 under its shell',
    recipe: /export default site\.middleware/,
    guide: /export default site\.middleware/,
  },
  {
    fact: 'a pages source list() must honour filters: { slug }',
    recipe: /MUST honour it/,
    guide: /it is asked for `filters: \{ slug \}`, and\s+must answer/,
  },
  {
    fact: 'cache() with { key, revalidate, tags } keeps answers across requests, and changed(tag) makes the next ask miss',
    recipe: /cache\(fn, \{ key, revalidate, tags \}\)/,
    guide: /the next ask misses at once/,
  },
  {
    fact: "a press page is kept between requests and a panel save calls changed('press:pages')",
    recipe: /A save in the panel calls changed\('press:pages'\)/,
    guide: /at once after `changed\('press:pages'\)`/,
  },
  {
    fact: 'the admin theme is Light, Dark or System, System by default, and the root <html> needs suppressHydrationWarning',
    recipe: /suppressHydrationWarning/,
    guide: /suppressHydrationWarning/,
  },
  {
    fact: 'a route.ts POST/PUT/PATCH/DELETE from another site is 403 by Sec-Fetch-Site or Origin, with no token; trustedOrigins names exceptions',
    recipe: /answered 403\s+before the handler runs/,
    guide: /answered \*\*403\*\* before your handler runs/,
  },
  {
    fact: 'nitro is pinned exactly to 3.0.26122300; 3.0.261211-rc is the oldest rsc-kit runs on, and an older one stops the build',
    recipe: /"nitro": "3\.0\.26122300"[\s\S]*The OLDEST\nrsc-kit runs on is 3\.0\.261211-rc/,
    guide: /The oldest rsc-kit runs on is `3\.0\.261211-rc`/,
  },
  {
    fact: 'the dev server answers only this machine until a device is approved with nitro approve, or devServer.accessControl says otherwise',
    recipe: /THE DEV SERVER FROM ANOTHER DEVICE: it answers this machine only[\s\S]*nitro approve --ip/,
    guide: /### The dev server from another device[\s\S]*nitro approve --ip[\s\S]*devServer\.accessControl/,
  },
  {
    fact: "export const crossOrigin = true on a route.ts lets another site post to it, and the handler runs without the visitor's cookies",
    recipe: /export const crossOrigin = true in that route\.ts/,
    guide: /reaches the handler \*\*without the visitor's\s+cookies\*\*/,
  },
  {
    fact: 'export const revalidate = N lets a shared cache keep a page rendered per request, when it read nothing of the visitor, and it renders as nobody',
    recipe: /A revalidate page renders as nobody/,
    guide: /renders as nobody/,
  },
  {
    fact: "a public revalidate page also sends CDN-Cache-Control with the same lifetimes, which Homeport's edge caches on and strips",
    recipe: /CDN-Cache-Control: max-age=60/,
    guide: /rsc-kit sends `CDN-Cache-Control`/,
  },
  {
    fact: 'changed(tag) calls the purge installed with installPurge, after the answer; cdnPurge is the default where CDN_PURGE_URL, the only name read, is set, and backends purge their own changes',
    recipe: /CDN_PURGE_URL is the ONLY name read/,
    guide: /It is the only name\s+read/,
  },
  {
    fact: 'the host keeps a public revalidate page itself, serves it stale past revalidate while one render replaces it, and changed(tag) makes it render on every instance',
    recipe: /The host also keeps the page itself/,
    guide: /\*\*`changed\(tag\)` is seen at once, on every instance\.\*\*/,
  },
  {
    fact: 'a stored answer carries an ETag of its bytes, and If-None-Match with it is answered 304',
    recipe: /A stored answer also carries an ETag of its bytes/,
    guide: /Each carries an `ETag` of its bytes/,
  },
  {
    fact: "a static page's /_edge/page answer carries its document's Cache-Control (public, max-age=0, must-revalidate) in headers; a shell names none",
    recipe: /the Cache-Control its document goes out with/,
    guide: /the `Cache-Control` its document goes out with/,
  },
  {
    fact: 'on Cloudflare it is Workers (cloudflare_module), not Pages: a Pages build answers every page with a 500',
    recipe: /never\s+cloudflare_pages/,
    guide: /On Cloudflare it is Workers, not Pages/,
  },
  {
    fact: "a site moving to another domain keeps serving /sw.js on the old origin, unredirected, so a returning visitor's worker can update",
    recipe: /EXCEPT \/sw\.js/,
    guide: /## Moving to another domain/,
  },
  {
    fact: "<Honeypot /> from @rsc-kit/core/honeypot drops a bot's post before the action runs, for any form and any backend",
    recipe: /<Honeypot \/> \(import \{ Honeypot \} from '@rsc-kit\/core\/honeypot'\)/,
    guide: /import \{ Honeypot \} from '@rsc-kit\/core\/honeypot'/,
  },
  {
    fact: "<Form> asks the server about a changed field when it is left, running the action's validation and never its body; validate() asks at any other moment",
    recipe: /validate\('email', 'name'\)/,
    guide: /### Checking with the server before submit/,
  },
  {
    fact: 'a <Form> asks the server on blur only when it is precognitive; without the prop the server hears only the submit and validate()',
    recipe: /OFF without the prop/,
    guide: /Without `precognitive`, the server hears from the form only when it is\s+submitted/,
  },
  {
    fact: "a check passes the action's guards, so a throttle counts it unless the limiter lets checks through",
    recipe: /let checks through in the limiter/,
    guide: /a limiter can let checks through/,
  },
  {
    fact: 'a shared section renders as nobody: its rpc() calls carry no cookie, and one that reads cookies() or headers() is not shared, each tab renders its own',
    recipe: /The shared render runs as nobody/,
    guide: /The shared render is nobody's/,
  },
  {
    fact: 'a kept page is keyed on its url with the query sorted and campaign tags dropped; a url with them is answered from the copy kept without them, and its own render is never kept',
    recipe: /what it renders itself is never kept - read utm_source\nin the browser/,
    guide: /A url with campaign tags is answered from the copy kept without\s+them/,
  },
  {
    fact: 'a redirect back to the page an action was called from is a success: onSuccess runs and resetOnSuccess resets',
    recipe: /except one back to the page\nit was called from/,
    guide: /### Back to the same page/,
  },
  {
    fact: 'a parameter name is used once per url, and never __proto__, constructor or prototype: the build refuses either',
    recipe: /Each \[param\] in a url needs its own name/,
    guide: /Each parameter needs its own name/,
  },
  {
    fact: 'a vite build with no nitro() plugin is refused with the line to add, since it would write no server',
    recipe: /A vite\s+build without it is REFUSED/,
    guide: /`vite build` without it is refused/,
  },
  {
    fact: "nitro's static presets are refused: a site with no server is output: 'export'",
    recipe: /static, github-pages, netlify-static, vercel-static - is REFUSED/,
    guide: /builds no server, and the build refuses it/,
  },
  {
    fact: 'an export builds with no nitro(), and vite dev needs it: every url is a 404 there without it',
    recipe: /An export BUILDS with no nitro\(\)[\s\S]*?vite dev NEEDS it, or\s+every url is a 404/,
    guide: /An export builds with no `nitro\(\)`[\s\S]*?`vite dev` still needs it/,
  },
  {
    fact: 'an export writes the root not-found.tsx as 404.html, unless it reads the request or public/404.html exists',
    recipe: /writes the ROOT not-found\.tsx as dist\/404\.html[\s\S]*?left out with a warning/,
    guide: /The root `not-found\.tsx` becomes `404\.html`[\s\S]*?`public\/404\.html` wins/,
  },
  {
    fact: 'every build writes compile.mjs, one that stored no pages too',
    recipe: /compile\.mjs is written\s+by every build - one that stored no pages too/,
    guide: /Every build writes it, one that stored no pages included/,
  },
  {
    fact: "a press panel's authorize is told the tenant it is asked in, as ask.tenant",
    recipe: /ask\.tenant is the tenant it is asked in/,
    guide: /`ask\.tenant` is the \[tenant\]\(#tenants\) it is asked in/,
  },
  {
    fact: "a press panel's authorize is asked about each resource with { resource, operation }, before the resource's can, and 'view' hides it",
    recipe: /ONE POLICY: the panel's authorize\(params, ask\?\)/,
    guide: /`authorize` is also asked about each resource, with a second argument/,
  },
  {
    fact: 'a press select filter can say its own options, for a read-only resource with no form to read an enum from',
    recipe: /its select\s+says its choices: \{ key: 'level', type: 'select', options:/,
    guide: /`select`\*\* with `options` is for a column no form names/,
  },
  {
    fact: 'a press filter can be a relation, text or dateRange: told as filters, contains and between, the last two only to resources that declare them',
    recipe: /FILTERS: filters: \['status', \{ key: 'categoryId', type: 'relation' \}/,
    guide: /`contains` and `between` arrive only for a resource that\s+declares those filters/,
  },
  {
    fact: "a press resource's rowActions go in each row's menu, offered by when and asked again with can before run, and a readOnly resource may have them",
    recipe: /ROW ACTIONS: rowActions/,
    guide: /A `readOnly` resource may have row actions/,
  },
  {
    fact: 'a press resource with export: true downloads its list as CSV from a route mounted as GET = panel.export, every row the search and filters match',
    recipe: /export const GET = panel\.export/,
    guide: /export const GET = panel\.export/,
  },
  {
    fact: "a press resource's bulkLimit raises the 1000 rows one bulk action takes",
    recipe: /bulkLimit: 5000 on the\nresource raises it/,
    guide: /A resource sets its own with\n`bulkLimit: 5000`/,
  },
  {
    fact: 'a press row action with input opens a sheet form, and run is handed only what its schema checked',
    recipe: /INPUT: a row action with\s+input/,
    guide: /### Asking for input first/,
  },
  {
    fact: 'a destructive press resource action asks in a dialog first, and is disabled until the page has JavaScript',
    recipe: /destructive:\s+true asks in a dialog first/,
    guide: /a destructive action never runs unasked/,
  },
  {
    fact: 'a destructive press bulk, row or resource action\'s confirm replaces "This cannot be undone.", and confirm without destructive throws',
    recipe: /CONFIRM: a\s+destructive bulk, row or resource action may say confirm/,
    guide: /what is about to go with `confirm`/,
  },
  {
    fact: 'a destructive press action with input is asked by its form, whose button is drawn as a destructive one',
    recipe: /A destructive one with input is asked by its form/,
    guide: /its form is what asks, and its button is drawn as a destructive one/,
  },
  {
    fact: "a press row action's describe is drawn under its sheet's title and handed to a custom field as about, and values fills its form, both per offered row",
    recipe: /describe: \(row, context\) => string is drawn under the sheet's title/,
    guide: /`describe` is drawn under the sheet's title, and `values` fill its form/,
  },
  {
    fact: 'a press readOnly resource takes a source that only lists and finds, and no form unless its filters read one',
    recipe: /READ-ONLY: readOnly: true takes a source of list \+ find/,
    guide: /Its source\s+only lists and finds, and it needs no form/,
  },
  {
    fact: "a press list page's route exports generateStaticParams = panel.staticParams, so each resource's list is stored with its heading drawn",
    recipe: /export const generateStaticParams = panel\.staticParams/,
    guide: /`generateStaticParams` lists a page for each of the panel's resources/,
  },
  {
    fact: "a press theme's Page draws every page's heading from the definition, before the visitor is asked about, with the buttons and the data in boundaries of their own",
    recipe: /Page is every page's heading \(title, description, buttons\)/,
    guide: /so `Page` is drawn before\s+anyone is asked who the visitor is/,
  },
  {
    fact: "panel.act runs a press panel's row, resource and bulk actions with all their checks for an app's tests, answering a refusal rather than throwing it",
    recipe: /TESTING ACTIONS: panel\.act\.row/,
    guide: /## Testing its actions/,
  },
  {
    fact: 'panel.act.create, update and delete post what a press form and its delete button do, answering { redirected } once saved',
    recipe: /TESTING FORMS: panel\.act\.create\(resource, values\)/,
    guide: /`act\.create`, `act\.update` and `act\.delete` post what the form/,
  },
  {
    fact: 'a day kept as text is filtered by the range days themselves, not by daysIn',
    recipe: /A column holding a day as TEXT has no zone/,
    guide: /A column that holds a day as text/,
  },
  {
    fact: 'a user suspended with the admin plugin is told so by the press login page, once the password is right',
    recipe: /SUSPENDED: Better Auth's admin plugin/,
    guide: /### Suspending someone/,
  },
  {
    fact: 'the profile page lists where the visitor is signed in, and signs out one or all of the others',
    recipe: /It lists where they are signed in/,
    guide: /The page also lists \*\*where they are signed in\*\*/,
  },
  {
    fact: "a panel team's own roles are the organization plugin's access control, one statement per resource",
    recipe: /ROLES OF YOUR OWN: createAccessControl/,
    guide: /### Roles of your own/,
  },
  {
    fact: 'a press action\'s run that throws anything but refuse() shows "Something went wrong.", never the error\'s message',
    recipe: /any other throw shows "Something went wrong\."/,
    guide: /Anything else a `run` throws is shown as "Something went wrong\."/,
  },
  {
    fact: 'signed out and not allowed are refuse() with status 401 or 403 - there are no error classes for them - and a server component checks isActionRefusal(error) and error.refusalStatus',
    recipe: /a query cannot redirect - refuse\('Sign in first\.', undefined, \{ status: 401 \}\) instead/,
    guide: /isActionRefusal\(error\) && error\.refusalStatus === 401/,
  },
  {
    fact: 'an action that throws with no onError answers "Something went wrong." and logs the error with console.error; an onError given replaces that',
    recipe: /with the error logged by console\.error on the server/,
    guide: /the error is logged on the server with `console\.error`/,
  },
  {
    fact: 'a press table shows a refused delete, bulk action, row action or resource action as an error toast, and a bulk delete stops at the refused row',
    recipe: /SAYING NO: refuse\('reason'\)/,
    guide: /A\sbulk delete stops at the first row refused/,
  },
  {
    fact: "press draws a custom field's label, so the component uses it for an aria-label",
    recipe: /use label for an aria-label, not a second label/,
    guide: /use it for an `aria-label`, not a second label/,
  },
  {
    fact: 'a <Form> posted without javascript hands back what was typed in data, and succeeded is true after an accepted post',
    recipe: /what was typed comes back\nin data/,
    guide: /What was typed comes back with a refusal, in `data`/,
  },
  {
    fact: 'rsc-kit has no login of its own: Better Auth with rscKitCookies() from @rsc-kit/core/better-auth listed last, so auth.api.signInEmail() in an action sets the session cookie with nothing passed by hand',
    recipe: /rscKitCookies from\n  @rsc-kit\/core\/better-auth, LISTED LAST/,
    guide: /Add `rscKitCookies\(\)` last in its\nplugins/,
  },
  {
    fact: "a press panel's auth is optional: without it the panel keeps the app's own authorize, user and signOut",
    recipe: /auth is OPTIONAL - a\npanel without it keeps its own authorize\/user\/signOut/,
    guide:
      /`auth` is optional\. A panel without it asks your app who is signed in, through\s+`authorize`, `user` and `signOut`/,
  },
  {
    fact: "press takes the app's betterAuth() instance itself as auth, with no wrapper",
    recipe: /auth, +\/\/ THE betterAuth\(\) INSTANCE ITSELF - no wrapper/,
    guide: /Hand a panel your `betterAuth\(\)` instance as `auth`/,
  },
  {
    fact: "a panel's sign-in methods come from Better Auth's own config, with no second list",
    recipe: /METHODS COME FROM BETTER AUTH'S OWN CONFIG - there is no second list/,
    guide: /There is no second list: a way in is on when it is on in Better Auth/,
  },
  {
    fact: 'Better Auth on a panel: src/lib/auth.ts, the /api/auth/[...all] catch-all route, src/app/admin/(auth)/login/page.tsx exporting panel.Login, and the panel given auth, its login page on unless login: false',
    recipe:
      /BETTER AUTH - copy these verbatim[\s\S]*src\/lib\/auth\.ts[\s\S]*src\/app\/api\/auth\/\[\.\.\.all\]\/route\.ts[\s\S]*src\/app\/admin\/\(auth\)\/login\/page\.tsx[\s\S]*export default panel\.Login[\s\S]*login is ON with auth: \/admin\/login/,
    guide:
      /## Better Auth[\s\S]*src\/lib\/auth\.ts[\s\S]*src\/app\/api\/auth\/\[\.\.\.all\]\/route\.ts[\s\S]*A panel with `auth` has a login page at `\/admin\/login`[\s\S]*src\/app\/admin\/\(auth\)\/login\/page\.tsx/,
  },
  {
    fact: "login, register and resetPassword: true mount a panel's sign-in pages under its path, at <path>/login, <path>/register and <path>/reset-password; a string mounts one anywhere",
    recipe:
      /login\/register\/resetPassword: true = <path>\/login, <path>\/register,\n  <path>\/reset-password; a string mounts it anywhere/,
    guide:
      /`true` is `<path>\/login`, `<path>\/register` and\n`<path>\/reset-password`; a path mounts it anywhere else instead/,
  },
  {
    fact: "a panel's files go in the route group (panel) and its sign-in pages in (auth) beside it, so the panel's middleware.ts and layout do not stand in front of them; a sign-in page behind that guard throws on its first visit instead of redirecting to itself",
    recipe:
      /THE PANEL'S FILES GO IN src\/app\/admin\/\(panel\)\/, THE SIGN-IN PAGES IN\n  src\/app\/admin\/\(auth\)\/[\s\S]*press THROWS on that first\n  visit, naming both groups/,
    guide: /Press throws instead, on the first such visit, naming the two route\ngroups to move the files into/,
  },
  {
    fact: "panel.guest sends a signed-in visitor on from the sign-in pages (to the safe ?to, else the panel) and panel.auth sends a visitor not signed in to the login page, each as a route's middleware.ts, before a visit or an action",
    recipe:
      /GUARDS for a route's middleware\.ts - export default panel\.guest \/ panel\.auth[\s\S]*Both run before an action POSTed to their page/,
    guide:
      /### Only for visitors, or only for the signed in[\s\S]*export default panel\.guest[\s\S]*Both run before an action posted to their pages/,
  },
  {
    fact: "Better Auth's HTTP ways in the panel has a page for go in disabledPaths; one left open throws at definePanel and warns with signInLimit: false, naming each",
    recipe:
      /DISABLEDPATHS: Better Auth answers each way in over HTTP too[\s\S]*resetPassword {7}'\/request-password-reset', '\/reset-password'[\s\S]*One left open THROWS at definePanel naming each/,
    guide:
      /### Better Auth's own ways in[\s\S]*\| `resetPassword` \| `\/request-password-reset`, `\/reset-password` \|[\s\S]*A panel with a `signInLimit` and any of them still answering throws/,
  },
  {
    fact: "a new account, made on the register page or by an OAuth provider, goes to the login page's safe ?to before the panel",
    recipe: /After registering - on the page or as a\nnew OAuth user: the safe \?to the login page carried/,
    guide: /a new account made by a provider goes there\ntoo, as one made on the register page does/,
  },
  {
    fact: "an OAuth ?error= is said over the login form in the panel's words, never as the raw code",
    recipe: /An OAuth refusal\ncomes back as \?error= and is said over the login form in the panel's words/,
    guide: /## When a provider says no[\s\S]*`oauthFailed` for any other\. The code itself is never shown/,
  },
  {
    fact: "a sign-in frame of your own wraps BareProviders, not shadcn's Bare, and replaces the theme's Bare",
    recipe: /A FRAME OF YOUR OWN[\s\S]*BareProviders[\s\S]*Bare: SignInFrame/,
    guide:
      /## A sign-in frame of your own[\s\S]*<BareProviders \{\.\.\.props\}>[\s\S]*Bare: SignInFrame[\s\S]*Wrap `BareProviders`, not shadcn's `Bare`/,
  },
  {
    fact: "shadcn draws a provider's mark on its button, a letter for any other, and a theme's ProviderIcon replaces it",
    recipe:
      /PROVIDER MARKS: shadcn draws Apple, Discord, Facebook, GitHub, Google and\nMicrosoft[\s\S]*ProviderIcon: \(p\) =>/,
    guide: /### Provider marks[\s\S]*ProviderIcon: \(props\) =>/,
  },
  {
    fact: "panel.act.signIn posts each sign-in page's form for a test, a redirect answered as { redirected }",
    recipe: /TESTING THE SIGN-IN PAGES: panel\.act\.signIn posts each page's form[\s\S]*\{ redirected: url \}/,
    guide: /### Signing in\n\n`panel\.act\.signIn` posts[\s\S]*the answer is `\{ redirected \}`/,
  },
  {
    fact: 'rscKitCookies() must be last and the /api/auth catch-all route must exist for OAuth and reset links',
    recipe:
      /rscKitCookies\(\) MUST BE LAST[\s\S]*THE CATCH-ALL ROUTE src\/app\/api\/auth\/\[\.\.\.all\]\/route\.ts IS REQUIRED/,
    guide: /\*\*`rscKitCookies\(\)` is last in `plugins`\.\*\*[\s\S]*\*\*The catch-all route is there\.\*\*/,
  },
  {
    fact: 'a sign-in page with nothing behind it fails at definePanel, naming the fix',
    recipe: /A page with nothing\nbehind it throws at definePanel naming the fix/,
    guide: /A page with nothing behind it throws when the panel is defined, naming what to\nturn on/,
  },
  {
    fact: "a panel's auth is a betterAuth() instance and nothing else: one signed in some other way gives authorize, user and signOut",
    recipe: /SIGNED IN SOME OTHER WAY[\s\S]*leave auth OUT - it takes a betterAuth\(\) instance and nothing\nelse/,
    guide:
      /## Signed in some other way[\s\S]*leaves `auth` out[\s\S]*authorize: async \(\) => \(await visitor\(\)\) !== null/,
  },
  {
    fact: 'a visitor authorize refuses is a 404, not a redirect; a login page of its own is redirected to from middleware.ts',
    recipe: /turned away with a 404, not redirected[\s\S]*redirect\(\) in src\/app\/admin\/middleware\.ts/,
    guide: /turned away with a 404, not redirected[\s\S]*redirect\('\/login'\)/,
  },
  {
    fact: "a team is added to a panel later: the organization plugin, a script making the admins owners, then authorize asking the role by the organization's slug",
    recipe:
      /A TEAM, ROLES, INVITATIONS[\s\S]*In THIS order:[\s\S]*getActiveMemberRole\(\{ query: \{ organizationSlug \}/,
    guide:
      /## 2\. Create the team[\s\S]*## 3\. Ask for membership[\s\S]*getActiveMemberRole\(\{\s+query: \{ organizationSlug: slug \}/,
  },
  {
    fact: "a panel's team page is press's own: team with the invitation page's url, and the organization's slug unless it has tenancy",
    recipe:
      /TEAM PAGE - members[\s\S]*do NOT write it[\s\S]*LEFT OUT in a panel with tenancy[\s\S]*export default panel\.Invitation   \(OUTSIDE/,
    guide:
      /team: \{ organization: 'team', invitation: '\/invite' \}[\s\S]*export default panel\.Invitation[\s\S]*requireEmailVerificationOnInvitation/,
  },
  {
    fact: 'a visitor not signed in is sent to the login page with a same-site ?to= return path',
    recipe: /SENT TO THE LOGIN PAGE WITH\n\?to= \(same-site paths only/,
    guide: /sent to the login page with `\?to=`[\s\S]*`\/\/evil\.test` and `https:\/\/…` are\s+ignored/,
  },
  {
    fact: "a tenancy with no tenants() is Better Auth's organizations: listed, switched, created and edited, with register.organization saying what is kept",
    recipe: /BETTER AUTH ORGANIZATIONS AS TENANTS[\s\S]*LEAVE OUT tenants, current\nand switch/,
    guide: /### Better Auth's organizations[\s\S]*Leave out `tenants` and they are the visitor's\s+organizations/,
  },
  {
    fact: 'a new project has noUncheckedIndexedAccess: an indexed read is T | undefined, and ported code may turn it off while it moves',
    recipe: /The tsconfig has noUncheckedIndexedAccess: list\[0\] and record\[key\] are\nT \| undefined/,
    guide: /`noUncheckedIndexedAccess` is not required, and a new project has it/,
  },
  {
    fact: "a panel's auth needs a signInLimit: { store } is press's own limits, memoryStore() for one server or a store several share; false is none",
    recipe: /signInLimit IS REQUIRED WITH auth[\s\S]*\{ store: memoryStore\(\) \} for one server/,
    guide: /definePanel\(\{ auth, signInLimit: \{ store: memoryStore\(\) \} \}\)[\s\S]*give them a store they share/,
  },
  {
    fact: "the theme's SignInPage is the card around a sign-in form, replaced to restyle it with press's forms kept",
    recipe: /THE SIGN-IN CARD: the theme's SignInPage/,
    guide: /### The sign-in card[\s\S]*`SignInPage` draws a sign-in page's heading and the form under it/,
  },
  {
    fact: "Better Auth's lastLoginMethod() marks the way in this browser used last",
    recipe: /lastLoginMethod\(\) from 'better-auth\/plugins' "Last used"/,
    guide: /\| `lastLoginMethod\(\)` from `better-auth\/plugins` \| \*\*Last used\*\*/,
  },
  {
    fact: "Better Auth's rate limiter does not count auth.api calls from actions, so press takes a signInLimit hook",
    recipe: /Better Auth's own rate limiter does NOT count auth\.api calls from\nactions, so signInLimit IS REQUIRED/,
    guide: /it guards its HTTP endpoints, and press calls `auth\.api` from\s+server actions, which it does not count/,
  },
  {
    fact: 'a stylesheet importing Tailwind needs an @source covering the app tree, and the build warns when no stylesheet has one',
    recipe: /TAILWIND NEEDS @source over the app tree/,
    guide: /The build warns when a stylesheet\s+importing Tailwind has no `@source`/,
  },
  {
    fact: "an action's or query's answer without X-RSC-Answered - a proxy's sign-in redirect, 401 or 403, or the 404 for an id from before a deploy - reloads the page once; every such answer is private, no-store and never carries CDN-Cache-Control",
    recipe: /AN ANSWER THE APP DID NOT GIVE LOADS THE PAGE/,
    guide: /### A guard in front of the app, and a tab from before a deploy/,
  },
  {
    fact: 'refuse(msg, data, { status: 429, retryAfter }) answers a JS action 429 with Retry-After and Vary: X-RSC-Action; a plain 429 from a CDN or edge is a form refusal with formRetryAfter',
    recipe: /WITH status 429 THE ACTION ANSWERS 429 \+ Retry-After \+ Vary: X-RSC-Action/,
    guide: /`status: 429` with `retryAfter` makes it a rate limit/,
  },
  {
    fact: 'a revalidate page that throws at build fails the build, as in Next; the way out is prerender = false (not connection()), or RSC_PRERENDER=0 for a host whose builds have no database',
    recipe: /A render that THROWS \(database unreachable at build\) FAILS the build/,
    guide: /A page that throws while rendering fails the build/,
  },
  {
    fact: "a JS action is rate limited with .use(rateLimited(limiter({ name, max, windowMs }))) from @rsc-kit/core/rate-limit; Better Auth's rateLimit covers only its /api/auth handler, not auth.api calls from an action",
    recipe: /BETTER AUTH'S rateLimit COVERS ONLY ITS\n\/api\/auth HANDLER/,
    guide: /## Counting only failures/,
  },
  {
    fact: "a press source refuses a save for a reason about no field with refuse(), shown by the form's buttons",
    recipe: /A REASON ABOUT NO FIELD: refuse\(/,
    guide: /belongs to\s+no field, call `refuse\(/,
  },
  {
    fact: 'a sometimes hidden press field is optional to the schema, a switch too, and one refused while hidden is named by the buttons',
    recipe: /A SWITCH TOO: z\.boolean\(\)\.optional\(\)/,
    guide: /A switch\s+too: `z\.boolean\(\)\.optional\(\)`/,
  },
  {
    fact: 'an uploaded file is checked by its bytes with accepts(list, file) or sniff(blob) from @rsc-kit/core/file-type, never by file.type',
    recipe: /file\.type and file\.name are the SENDER'S word/,
    guide: /`accepts` reads the list the way the input's `accept` does, and\s+also reads the file's first bytes/,
  },
  {
    fact: "a url a visitor gave is fetched with fetchPublic() from @rsc-kit/core/fetch-public, which checks where the name leads as it connects; allow answers true to vouch for a place or 'public' for the checks",
    recipe: /NEVER fetch\(\) it - it\s+can lead into the server's own network/,
    guide: /checks the address the connection is\s+about to use/,
  },
  {
    fact: 'a save that must not happen twice sends an id kept until the server answers, under a unique index: not useId',
    recipe: /A SAVE THAT MUST NOT HAPPEN TWICE[\s\S]*NOT useId/,
    guide: /## When a save must not happen twice[\s\S]*Not `useId`/,
  },
  {
    fact: 'a page just left stays in the document, so an id shared by two pages breaks the label: useId',
    recipe: /IDS: the pages just left stay in the document/,
    guide: /make the id with React's\s+`useId`/,
  },
  {
    fact: 'defineSettings is one record and no list: its page is its form, find always answers, and can is one permission',
    recipe: /SETTINGS: one record and no list[\s\S]*find always answers/,
    guide: /`defineSettings` is a resource of\s+one record: its page is its form/,
  },
  {
    fact: 'settings take steps, a submit label of their own and a saveMessage handed the record as stored',
    recipe: /AN APPLICATION[\s\S]*settings with steps: true/,
    guide: /`saveMessage` is handed what `find` answers after the save/,
  },
  {
    fact: 'a press section whose fields a condition hides, every one, is hidden with its heading',
    recipe: /A\s+section\s+whose\s+fields\s+are\s+all\s+hidden\s+by/,
    guide: /section whose fields are all hidden by their `visible` conditions is hidden\s+too/,
  },
  {
    fact: "a press resource's sections put its form's fields under headings, two columns or collapsed; a field no section names is drawn after them, and a name the form lacks throws",
    recipe: /SECTIONS: sections: \[\{ title: 'Details'/,
    guide: /## Sections\n\nA long form reads better in parts/,
  },
  {
    fact: 'a press section with aside: true is drawn in a column beside the rest, and short fields pair up by themselves where a section is wide enough',
    recipe: /aside: true puts a section in a narrower column beside the rest/,
    guide: /Puts the section in a narrower column beside the rest/,
  },
  {
    fact: "a press panel's messages replace the words press draws of its own, an object over English or a function of the url's params under /[locale]/admin; labels stay the app's own",
    recipe: /WORDS \(translating\): definePanel\(\{ messages \}\)/,
    guide: /Give the panel `messages` and the words it draws of its own are yours/,
  },
  {
    fact: "a press resource's can says who may create, update and delete, each a boolean or a function of the visitor's context; what is refused is not drawn, its pages 404 and the action refuses it again, and can beside readOnly throws",
    recipe: /WHO MAY: can: \{ create\?, update\?, delete\? \}/,
    guide: /## Who may create, edit and delete/,
  },
  {
    fact: 'vite build renders a revalidate page into a copy served from the first request, fails one that reads the visitor, and export const prerender = false leaves it to its first visit',
    recipe: /vite build RENDERS a revalidate page[\s\S]*export const prerender =\nfalse/,
    guide: /## Rendering on first visit instead/,
  },
  {
    fact: "an action is posted to the url of the page it was called from and runs behind that page's middleware; in a build a page answers only the actions its files reach, any other id 404s",
    recipe: /An action is POSTED TO THE URL OF THE PAGE IT WAS CALLED FROM/,
    guide: /### Actions run behind the page's middleware/,
  },
  {
    fact: "a query is asked of its page's url and runs behind that page's middleware; a page answers only the actions and queries it imports, per export, and development warns where a build will 404",
    recipe: /A QUERY IS ASKED OF ITS PAGE'S URL[\s\S]*PER EXPORT[\s\S]*WARNS where a build\nwill 404/,
    guide: /The browser asks a query of the page it is read from/,
  },
  {
    fact: "the page's middleware and an action's or query's own guard share one request, so a lookup wrapped in cache() runs once across both",
    recipe: /wrap the lookup in cache\(\) \(core\/cache\) and it\nruns once/,
    guide: /### Asking once, in the middleware and the action/,
  },
  {
    fact: 'precognitive takes a list of field names, asking the server about those only, and validateInBrowser() checks the schema without the server',
    recipe: /precognitive=\{\['email'\]\} asks about the fields it lists[\s\S]*validateInBrowser\('name'\)/,
    guide: /To ask about some fields only, list them/,
  },
  {
    fact: "a press form checks its schema's JSON Schema in the browser, takes precognitive as a list of fields, and steps: { server: false } leaves a step's server check to the submit",
    recipe:
      /PRESS CHECKS: a press form checks the schema's own JSON Schema in the browser[\s\S]*precognitive: \['email'\]/,
    guide: /## Checked with the server as fields are left/,
  },
  {
    fact: "a press form checks a list's rows in the browser, each row field's refusal keyed lines.0.sku as the server keys it, and a select of several under its own name",
    recipe: /A\nlist's \(repeater's\) rows too[\s\S]*lines\.0\.sku - the key the server's refusal has/,
    guide: /A list's rows are checked too[\s\S]*`lines\.0\.sku`/,
  },
  {
    fact: '@rsc-kit/core needs react and react-dom 19.3 or newer, where ViewTransition arrived',
    recipe: /React 19\.3 is @rsc-kit\/core's floor/,
    guide: /React 19\.3 or later and Vite 8 are peer dependencies/,
  },
  {
    fact: 'a native package is copied into the output, and into a compiled binary, only when the server imports it; one only installed, playwright for the e2e tests, is left out',
    recipe: /Nitro traces the ones the\nserver IMPORTS into \.output\/server\/node_modules/,
    guide: /One that is only installed/,
  },
  {
    fact: 'an api route that does not export OPTIONS answers it 204 with Allow, and malformed json a route reads and does not catch is 422 in the body-schema shape',
    recipe: /OPTIONS is answered 204 with the same\nAllow unless exported/,
    guide: /`OPTIONS` is answered \*\*204\*\* with the same `Allow` header/,
  },
  {
    fact: "without a searchParams schema a page is handed Promise<URLSearchParams>, read with (await searchParams).get('q'); a page whose props say otherwise - Promise<{ q?: string }> - fails the typecheck in .rsc-kit/rsc-pages.ts, naming the page and what it receives",
    recipe: /WITHOUT a schema the page is handed `Promise<URLSearchParams>`[\s\S]*the\ntypecheck fails it/,
    guide: /The check is `\.rsc-kit\/rsc-pages\.ts`, a `\.ts` file rather than a declaration/,
  },
  {
    fact: 'the action client is src/lib/action-client.ts',
    recipe: /title="src\/lib\/action-client\.ts"/,
    guide: /title="src\/lib\/action-client\.ts"/,
  },
  {
    fact: 'import.meta.env is typed from the client list in env.ts, so there is no second list in a vite-env.d.ts',
    recipe: /interface ImportMetaEnv extends Record<keyof typeof client, string>[\s\S]*no vite-env\.d\.ts beside it/,
    guide:
      /interface ImportMetaEnv extends Record<keyof typeof client, string>[\s\S]*types it there from the same list/,
  },
  {
    fact: "a missing VITE_ variable fails the build even with SKIP_ENV_VALIDATION=1, which skips only the server's list",
    recipe: /TWO CHECKS, NOT ONE/,
    guide: /a missing one always fails the\s+build/,
  },
  {
    fact: "env.ts names the variables in the error it throws, which env-core's own does not",
    recipe: /names\.join[\s\S]*onValidationError: refuse/,
    guide: /`onValidationError` puts the variables' names in the error/,
  },
  {
    fact: "a table's filters are behind a button on a phone",
    recipe: /On a phone the shadcn table puts them behind a Filters button/,
    guide: /On a phone the filters are behind a button beside the search/,
  },
  {
    fact: "betterAuth with a database adapter is imported from 'better-auth/minimal'",
    recipe: /DATABASE THROUGH AN ADAPTER[\s\S]*from 'better-auth\/minimal'/,
    guide: /### With Drizzle, Prisma or MongoDB[\s\S]*from 'better-auth\/minimal'/,
  },
  {
    fact: "a form's onError is given an Error, so its message is read without a cast",
    recipe: /error is always an Error/,
    guide: /always an `Error`, so there is nothing to cast/,
  },
  {
    fact: 'on Cloudflare Workers a limiter needs a store (D1 in one statement); its memory is one isolate, and the Rate Limiting binding is not a LimitStore',
    recipe: /NEVER memoryStore\(\) ON CLOUDFLARE WORKERS/,
    guide: /`memoryStore\(\)` runs there and is not a\s+limit/,
  },
  {
    fact: "rateLimited() takes any object with attempt(key), so an app's own limiter or a library's can be used",
    recipe: /rateLimited\(\) takes any \{ attempt\(key\)/,
    guide: /`rateLimited` takes anything with an `attempt`/,
  },
  {
    fact: 'limiter() has no default store and throws without one; memoryStore() is for one server',
    recipe: /store IS REQUIRED, no default/,
    guide: /There is no default `store`: a limiter without one throws/,
  },
  {
    fact: 'a rate limit is not a check: an action with only rateLimited() is still undeclared',
    recipe: /A LIMIT IS NOT A\nCHECK/,
    guide: /A limit says how often, not who/,
  },
  {
    fact: "a shared limit store counts in one atomic step, in a table of its own and not Better Auth's, with a command that deletes ended windows",
    recipe:
      /MUST BE ONE ATOMIC STEP[\s\S]*NEVER Better Auth's rateLimit table[\s\S]*src\/commands file on a daily cron/,
    guide: /must count in \*\*one step\*\*[\s\S]*Not Better Auth's table[\s\S]*src\/commands\/clear-attempts\.ts/,
  },
  {
    fact: 'a press action or create shows a secret once with showOnce, never as the toast, which is a cookie',
    recipe: /SHOW ONCE:[\s\S]*\{ \.\.\.row, \.\.\.showOnce\(\.\.\.\) \}[\s\S]*NEVER return a secret as run's string/,
    guide: /### Showing a value once[\s\S]*\.\.\.showOnce\(\{/,
  },
  {
    fact: 'confirmIdentity asks for a password, a code or a passkey before an action or a save, and lasts ten minutes',
    recipe: /CONFIRM IDENTITY:[\s\S]*'create' \| 'update' \| 'delete'[\s\S]*ten minutes[\s\S]*RSC_SIGNING_SECRET/,
    guide: /### Asking who they are first[\s\S]*confirmIdentity: \['create', 'delete'\][\s\S]*ten minutes/,
  },
  {
    fact: 'create-rsc-kit --press starts a finished admin app',
    recipe: /--press is a FINISHED ADMIN APP/,
    guide: /bun create rsc-kit@latest my-admin --press/,
  },
  {
    fact: 'create-rsc-kit --press --tenants starts it for many teams, each with its own records',
    recipe: /--press --tenants is that app FOR MANY/,
    guide: /--press --tenants[\s\S]*Every table carries the team's id/,
  },
  {
    fact: "a panel's profile page needs profile: true, and its email stays read-only until Better Auth allows changing it",
    recipe: /panel\.Profile[\s\S]*changeEmail: \{ enabled: true \}/,
    guide: /`profile: true` adds a page[\s\S]*changeEmail: \{ enabled: true \}/,
  },
  {
    fact: "a custom field's data is asked on the server and handed to its component",
    recipe: /data: \(\{ record, tenant \}\) =>/,
    guide: /### What it needs from the server[\s\S]*?each time the form is drawn/,
  },
  {
    fact: 'a resource says what its delete takes with it',
    recipe: /deleteConfirm: 'Its prices are deleted too/,
    guide: /## What a delete asks[\s\S]*?deleteConfirm:/,
  },
  {
    fact: "a resource's can asks about one record for an edit and a delete",
    recipe: /can: \{ update: \(_, invoice\) => invoice\.status === 'draft' \}/,
    guide: /## Permission for one record[\s\S]*?handed the record second/,
  },
  {
    fact: 'a record has a page to read for a visitor who may not edit it, only with view',
    recipe: /view:\s+true gives everyone else a page to read it/,
    guide: /## A page to read a record[\s\S]*?view: true/,
  },
  {
    fact: "a record's page lists the records of other resources that name it, and a server-mode one needs the filter",
    recipe: /related: \[\{ resource: 'orders', by: 'customerId'/,
    guide: /## The records that name it[\s\S]*?filters: \[\{ key: 'customerId', type: 'relation' \}\]/,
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
    // The engine's handler, which the build wires up. An app never imports it.
    './host',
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

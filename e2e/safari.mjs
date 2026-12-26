// The history journeys in Safari itself, which Playwright cannot drive: its
// WebKit has no back/forward cache, and Safari's hands back a page frozen
// whole. Plain WebDriver to safaridriver, on a Mac with it enabled
// (`sudo safaridriver --enable`), with the servers of playwright.config.ts up.
import { spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'

const APP = 'http://localhost:4600'
const driver = spawn('safaridriver', ['-p', '4650'], { stdio: 'inherit' })
let session = ''
let stuck = false

async function call(method, path, body) {
  const answer = await fetch(`http://localhost:4650${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    // Safari on a CI machine stops answering now and then: say on what, rather than hang until the job is killed.
    signal: AbortSignal.timeout(60_000),
  }).catch((error) => {
    if (error.name !== 'TimeoutError') throw error
    stuck = true
    throw new Error(`Safari did not answer ${method} ${path} within a minute`)
  })
  const { value } = await answer.json()

  if (value?.error) throw new Error(`${value.error}: ${value.message}`)

  return value
}

const command = (method, path, body) => call(method, `/session/${session}${path}`, body)
const run = (script, ...args) => command('POST', '/execute/sync', { script, args })
const open = (path) => command('POST', '/url', { url: APP + path })
const back = () => command('POST', '/back', {})
const forward = () => command('POST', '/forward', {})
const reload = () => command('POST', '/refresh', {})

async function until(what, script, ...args) {
  const end = Date.now() + 8000
  let last

  while (Date.now() < end) {
    try {
      last = await run(script, ...args)
      if (last === true) return
    } catch (error) {
      last = error.message
    }
    await wait(60)
  }

  const now = await run('return location.href + " | " + scrollY + " | " + document.body.innerText.slice(0, 200)')

  throw new Error(`${what}: ${JSON.stringify(last)}\n    on screen: ${now}`)
}

const VISIBLE = 'const h = [...document.querySelectorAll("h1")].find((e) => e.checkVisibility()); '
const heading = (text) => until(`heading ${text}`, `${VISIBLE} return h?.textContent === arguments[0]`, text)
const hydrated = () => until('hydrated', 'return window.__rsc_hydrated === true')
const settled = async (near) => {
  await until(`scrolled to ${near}`, 'return Math.abs(scrollY - arguments[0]) < 80', near)
  await wait(400)
  await until(`still at ${near}`, 'return Math.abs(scrollY - arguments[0]) < 80', near)
}

/** A click of the driver's: trusted, as a visitor's is. On the one on screen: a page held for Back has its links too. */
async function click(css) {
  const element = await run('return [...document.querySelectorAll(arguments[0])].find((e) => e.checkVisibility())', css)

  if (!element) throw new Error(`nothing on screen matches ${css}`)

  await command('POST', `/element/${Object.values(element)[0]}/click`, {})
}

/** The feed, left from row 60 for its page. Answers where it was. */
async function leaveRow60() {
  await open('/feed')
  await hydrated()
  await run('document.getElementById("row-60").scrollIntoView({ block: "center" })')
  await wait(300)

  const at = await run('return scrollY')

  await click('a[href="/feed/60"]')
  await heading('Row 60')

  return at
}

const journeys = {
  'Back returns to where the page was scrolled': async () => {
    const at = await leaveRow60()

    await settled(0)
    await back()
    await heading('Feed')
    await settled(at)
  },
  'Back after a reload returns there too': async () => {
    const at = await leaveRow60()

    await reload()
    await hydrated()
    await back()
    await heading('Feed')
    await settled(at)
    await forward()
    await heading('Row 60')
  },
  'Back from another site: the page answers a click and navigates': async () => {
    await open('/feed')
    await hydrated()
    await run('addEventListener("pageshow", (e) => { window.__persisted = e.persisted })')
    await click('#elsewhere')
    await heading('gitlab sign in')
    await back()
    await heading('Feed')
    await hydrated()
    console.log('    from the back/forward cache:', await run('return window.__persisted ?? false'))
    await click('#count')
    await until('counted', 'return document.querySelector("#count").textContent.includes("1")')
    await click('a[href="/feed/2"]')
    await heading('Row 2')
    await back()
    await heading('Feed')
  },
  'Forward to a page of the app from another site': async () => {
    await open('/feed')
    await hydrated()
    await click('a[href="/feed/2"]')
    await heading('Row 2')
    await command('POST', '/url', { url: 'http://127.0.0.1:4610/oauth/authorize' })
    await heading('gitlab sign in')
    await back()
    await heading('Row 2')
    await back()
    await heading('Feed')
    await forward()
    await heading('Row 2')
    await forward()
    await heading('gitlab sign in')
  },
  'a hash is a place on the page': async () => {
    await open('/feed')
    await hydrated()
    await click('#to-90')
    await until('at row 90', 'return location.hash === "#row-90" && scrollY > 4000')
    await back()
    await until('back at the top', 'return location.hash === "" && scrollY < 80')
    await heading('Feed')
  },
  'Back and Forward pressed fast end on the page the url names': async () => {
    await open('/feed')
    await hydrated()
    for (const n of [1, 2, 3]) {
      await click(`a[href="/feed/${n}"]`)
      await heading(`Row ${n}`)
      if (n < 3) {
        await click('a[href="/feed"]')
        await heading('Feed')
      }
    }
    for (const by of [-1, -1, -1, 1, 1, -1, 1, 1]) {
      await run('history.go(arguments[0])', by)
      await wait(40)
    }
    await until('the last page', `${VISIBLE} return location.pathname === "/feed/3" && h?.textContent === "Row 3"`)
  },
  'what changes under an open page arrives, and still does after coming back to it': async () => {
    const move = async () => String((await (await fetch(`${APP}/api/live`, { method: 'POST' })).json()).n)
    const shows = (n) =>
      until(
        `the stream and the region at ${n}`,
        'const t = (id) => document.getElementById(id).textContent; return t("stream") === arguments[0] && t("total") === arguments[0] || `${t("stream")} ${t("total")}`',
        n,
      )

    await open('/live')
    await hydrated()
    await shows(await move())
    await click('#elsewhere')
    await heading('gitlab sign in')

    const missed = await move()

    await back()
    await hydrated()
    await shows(missed)
    await shows(await move())
  },
  'a form answers, and the page after it is the one tapped': async () => {
    await open('/c/brushes/basic/one')
    await hydrated()
    await click('#add')
    await until('added', 'return document.querySelector("#added")?.textContent === "Added one"')
    await reload()
    await hydrated()
    await click('#add')
    await click('a[href="/"]')
    await until('home', 'return location.pathname === "/"')
    await back()
    await until(
      'the product again',
      'return location.pathname === "/c/brushes/basic/one" && /\\w/.test(document.body.innerText)',
    )
  },
  'the app opens with no network, and a page never visited shows /offline': async () => {
    const at = 'http://localhost:4640'
    const go = (path) => command('POST', '/url', { url: at + path })
    const serve = async () => {
      const server = spawn('bun', ['fixtures/pwa/.output/v1/server/index.mjs'], {
        env: { ...process.env, PORT: '4640' },
        stdio: 'ignore',
      })

      for (let i = 0; i < 100; i++) {
        if (await fetch(at).catch(() => null)) return server
        await wait(100)
      }

      throw new Error('the app with a service worker did not start')
    }
    const answers = async (title) => {
      await heading(title)
      await hydrated()

      const n = Number(await run('return document.getElementById("count").textContent'))

      await click('#count')
      await until('counted', 'return document.getElementById("count").textContent === arguments[0]', String(n + 1))
    }
    let server = await serve()

    try {
      await go('/')
      await until('a worker in control', 'return navigator.serviceWorker.controller !== null')
      await reload()
      await answers('Home')
      await go('/about')
      await answers('About')
      server.kill('SIGKILL')
      await wait(300)

      for (const [path, title] of [
        ['/', 'Home'],
        ['/about', 'About'],
        ['/never', 'You are offline'],
      ]) {
        await go(path)
        await answers(title)
        await reload()
        await answers(title)
      }

      await back()
      await answers('About')
      server = await serve()
      await go('/never')
      await answers('Never')
    } finally {
      server.kill('SIGKILL')
    }
  },
  'every page opens, opens again on reload, and is not blank': async () => {
    for (const path of [
      '/',
      '/about',
      '/c/paper',
      '/c/inks/studio/one',
      '/long',
      '/slow',
      '/filters?q=1',
      '/lookup?q=a',
      '/desk/7/inbox',
      '/nonce/live',
      '/unsaved',
      '/vitals',
      '/refusal',
      '/no-such-page',
    ]) {
      for (const go of [() => open(path), reload]) {
        await go()
        await until(`${path} has text`, 'return /\\w/.test(document.body.innerText)')
        await wait(300)
        await until(`${path} still has text`, 'return /\\w/.test(document.body.innerText)')
      }
    }
  },
}

let failed = 0

try {
  for (let i = 0; ; i++) {
    try {
      await fetch('http://localhost:4650/status')
      break
    } catch (error) {
      if (i > 50) throw error
      await wait(100)
    }
  }

  const started = await call('POST', '/session', { capabilities: { alwaysMatch: { browserName: 'safari' } } })

  session = started.sessionId
  console.log(`Safari ${started.capabilities.browserVersion}`)

  for (const [name, journey] of Object.entries(journeys)) {
    try {
      await journey()
      console.log(`  ✓ ${name}`)
    } catch (error) {
      failed++
      console.log(`  ✘ ${name}\n    ${error.message}`)
      if (stuck) break
    }
  }

  if (!stuck) await command('DELETE', '')
} finally {
  driver.kill()
}

process.exit(failed ? 1 : 0)

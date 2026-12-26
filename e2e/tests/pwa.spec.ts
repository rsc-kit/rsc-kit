import { spawn, type ChildProcess } from 'node:child_process'
import { expect, test, type Page } from '@playwright/test'
import { heading, hydrated } from './helpers'

// The app with a service worker (fixtures/pwa), with no network: its server is
// stopped, which is the same thing in every engine - an emulated "offline"
// is not, and a worker's own requests may go on through it.
const port = 4640 + Number(process.env.TEST_PARALLEL_INDEX ?? 0)
const site = `http://localhost:${port}`
let server: ChildProcess | undefined

test.use({ baseURL: site })

async function start(release: string): Promise<void> {
  server = spawn('bun', [`fixtures/pwa/.output/${release}/server/index.mjs`], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  })
  await expect(async () => expect((await fetch(`${site}/about`)).ok).toBe(true)).toPass({ timeout: 10_000 })
}

async function stop(): Promise<void> {
  const stopping = server

  server = undefined
  if (!stopping || stopping.exitCode !== null) return

  const gone = new Promise((resolve) => stopping.once('exit', resolve))

  stopping.kill('SIGKILL')
  await gone
}

test.beforeEach(() => start('v1'))
test.afterEach(stop)

/** Opens the app and waits for its worker to answer for it, as a second visit has. */
async function installed(page: Page): Promise<void> {
  await page.goto('/')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await page.reload()
  await hydrated(page)
}

/** On screen and alive. */
async function works(page: Page, title: string): Promise<void> {
  await expect(heading(page)).toHaveText(title)
  await hydrated(page)

  const count = page.locator('#count')
  const before = Number(await count.textContent())

  await count.tap()
  await expect(count).toHaveText(String(before + 1))
}

test('a visited page opens with no network, and answers a tap', async ({ page }) => {
  await installed(page)
  await page.goto('/about')
  await works(page, 'About')
  await stop()

  for (const [path, title] of [
    ['/', 'Home'],
    ['/about', 'About'],
  ]) {
    await page.goto(path)
    await works(page, title)
    await page.reload()
    await works(page, title)
  }
})

test('a page reached by a link opens with no network too', async ({ page }) => {
  await installed(page)
  await page.locator('a[href="/about"]').tap()
  await expect(heading(page)).toHaveText('About')
  // Its document is fetched behind it, and is kept once the payload it names is.
  // Polled here and not in waitForFunction, which takes an async predicate's
  // promise for its answer and never waits.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const kept = await caches.match('/about')
        const named = kept && /name="rsc-kit:payload" content="([^"]+)"/.exec(await kept.text())

        return !!named && (await caches.match(named[1])) !== undefined
      }),
    )
    .toBe(true)
  await stop()
  await page.reload()
  await works(page, 'About')
})

test('a page rendered for each request is not kept: /offline stands in for it', async ({ page }) => {
  await installed(page)
  await page.goto('/now')
  await works(page, 'Now')
  await stop()
  await page.reload()
  await works(page, 'You are offline')
})

test('a page never visited shows /offline, Back leaves it, and the network coming back shows the page', async ({
  page,
}) => {
  await installed(page)
  await stop()
  await page.goto('/never')
  await works(page, 'You are offline')
  await expect(page).toHaveURL(`${site}/never`)

  await page.goBack()
  await works(page, 'Home')

  await start('v1')
  await page.goto('/never')
  await works(page, 'Never')
})

test('the build deployed after this one takes over', async ({ page }) => {
  await installed(page)
  await expect(page.locator('#release')).toHaveText('v1')
  await stop()
  await start('v2')

  // The page a browser had, then the new one: never blank between them, and
  // never the old one for good.
  await expect(async () => {
    await page.reload()
    await works(page, 'Home')
    await expect(page.locator('#release')).toHaveText('v2', { timeout: 500 })
  }).toPass({ timeout: 20_000 })

  await page.locator('a[href="/about"]').tap()
  await works(page, 'About')
  await expect(page.locator('#release')).toHaveText('v2')
})

test('a page left open across a deploy is told, and its next link opens the new build', async ({ page }) => {
  await installed(page)
  await stop()
  await start('v2')
  await page.evaluate(async () => void (await navigator.serviceWorker.getRegistration())?.update())
  await expect(page.locator('#update')).toHaveText('a new version')
  await works(page, 'Home')

  await page.locator('a[href="/now"]').tap()
  await works(page, 'Now')
  await expect(page.locator('#release')).toHaveText('v2')
})

test('a page transition ends on the page, however fast the links are tapped', async ({ page }) => {
  await page.goto('/')
  await hydrated(page)
  await page.evaluate(() => {
    const own = document.startViewTransition?.bind(document)
    const seen = window as { transitions?: number }

    seen.transitions = own ? 0 : -1
    if (own)
      document.startViewTransition = ((...args: Parameters<typeof own>) => {
        seen.transitions!++
        return own(...args)
      }) as typeof document.startViewTransition
  })

  for (const [href, title] of [
    ['/about', 'About'],
    ['/now', 'Now'],
    ['/', 'Home'],
  ]) {
    await page.locator(`a[href="${href}"]`).tap()
    await works(page, title)
  }

  await page.evaluate(() => {
    for (const href of ['/about', '/now', '/', '/about'])
      document.querySelector<HTMLElement>(`a[href="${href}"]`)!.click()
  })
  await expect(page).toHaveURL(`${site}/about`)
  await works(page, 'About')
  await page.goBack()
  await expect(async () => expect(await heading(page).textContent()).not.toBe('About')).toPass()

  // An engine without them swaps; one with them animated each.
  expect(await page.evaluate(() => (window as { transitions?: number }).transitions)).not.toBe(0)
})

test('useInstall says what this browser can do', async ({ page, browserName }) => {
  await page.goto('/')
  await hydrated(page)

  const state = JSON.parse((await page.locator('#install').textContent())!)

  expect(state.installed).toBe(false)
  // Told by the user agent, and every project here is an iPhone's.
  expect(state.ios).toBe(true)
  if (browserName !== 'chromium') expect(state.canInstall).toBe(false)
})

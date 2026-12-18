import { expect, test, type Page } from '@playwright/test'
import { heading, hydrated, tapLink } from './helpers'

// Asking before what was typed is lost, in a real browser: the dialogs here
// are the browser's own, which no unit test has.

/** Every dialog the page opens, answered as it is told. */
function dialogs(page: Page) {
  const seen: { type: string; message: string }[] = []
  const answer = { accept: false }

  page.on('dialog', async (dialog) => {
    seen.push({ type: dialog.type(), message: dialog.message() })
    if (answer.accept) await dialog.accept()
    else await dialog.dismiss()
  })

  return { seen, answer }
}

const typed = async (page: Page, path: string) => {
  await page.goto(path)
  await hydrated(page)
  await page.locator('#title:visible').tap()
  await page.locator('#title:visible').fill('Lamps')
}

test('a link asks, stays when told to, and goes when agreed', async ({ page }) => {
  const { seen, answer } = dialogs(page)

  await typed(page, '/unsaved')
  await tapLink(page, '/about')
  await expect.poll(() => seen).toEqual([{ type: 'confirm', message: 'Leave the lamp?' }])
  await expect(page).toHaveURL(/\/unsaved$/)
  await expect(page.locator('#title:visible')).toHaveValue('Lamps')

  answer.accept = true
  await tapLink(page, '/about')
  await expect(heading(page)).toHaveText('About')
  expect(seen).toHaveLength(2)
})

test('nothing typed, nothing asked', async ({ page }) => {
  const { seen } = dialogs(page)

  await page.goto('/unsaved')
  await hydrated(page)
  await tapLink(page, '/about')
  await expect(heading(page)).toHaveText('About')
  expect(seen).toEqual([])
})

test("a plain anchor and a reload are the browser's to ask about", async ({ page }) => {
  const { seen } = dialogs(page)

  await typed(page, '/unsaved')
  await page.locator('#plain').tap()
  await expect.poll(() => seen.map(({ type }) => type)).toEqual(['beforeunload'])
  await expect(page).toHaveURL(/\/unsaved$/)

  await page.evaluate(() => location.reload())
  await expect.poll(() => seen.map(({ type }) => type)).toEqual(['beforeunload', 'beforeunload'])
  await expect(page.locator('#title:visible')).toHaveValue('Lamps')
})

test('a save that goes to another page asks nothing', async ({ page }) => {
  const { seen } = dialogs(page)

  await typed(page, '/unsaved')
  await page.locator('#save').tap()
  await expect(heading(page)).toHaveText('About')
  expect(seen).toEqual([])
})

test('back asks nothing, and the form it left still has what was typed, and still asks', async ({ page }) => {
  const { seen } = dialogs(page)

  await typed(page, '/unsaved')
  // Left through the router, then returned to: the page was held.
  await page.evaluate(
    () => void (window as never as { __rsc_navigate(url: string): Promise<void> }).__rsc_navigate('/about'),
  )
  await expect(heading(page)).toHaveText('About')
  await page.goBack()
  await expect(page.locator('#title:visible')).toHaveValue('Lamps')
  expect(seen).toEqual([])

  await tapLink(page, '/about')
  await expect.poll(() => seen.length).toBe(1)
  await expect(page).toHaveURL(/\/unsaved$/)

  await page.goForward()
  await expect(heading(page)).toHaveText('About')
  expect(seen).toHaveLength(1)
})

test("the app's own dialog, for a link and for a button", async ({ page }) => {
  const { seen } = dialogs(page)

  await typed(page, '/unsaved/own')
  await tapLink(page, '/about')
  await page.locator('#stay').tap()
  await expect(page.locator('#stay')).toHaveCount(0)
  await expect(page).toHaveURL(/\/unsaved\/own$/)

  await page.locator('#go').tap()
  await page.locator('#leave').tap()
  await expect(heading(page)).toHaveText('About')
  expect(seen).toEqual([])
})

/** The page opened, changed while its javascript is held back, and then hydrated. */
async function changedEarly(page: Page, path: string, change: () => Promise<unknown>) {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))

  await page.route('**/assets/*.js', async (route) => {
    await held
    await route.continue()
  })
  await page.goto(path, { waitUntil: 'commit' })
  await page.locator('form').waitFor()
  await change()
  release()
  await hydrated(page)
  // The form hydrates a moment after the page says it has.
  await page.waitForTimeout(500)
}

test('typed before the javascript arrived is unsaved too', async ({ page }) => {
  const { seen } = dialogs(page)

  await changedEarly(page, '/unsaved', () => page.locator('#title').fill('Lamps'))
  await expect(page.locator('#title:visible')).toHaveValue('Lamps')
  await tapLink(page, '/about')
  await expect.poll(() => seen).toEqual([{ type: 'confirm', message: 'Leave the lamp?' }])
  await expect(page).toHaveURL(/\/unsaved$/)
})

const early: [string, (page: Page) => Promise<unknown>, boolean][] = [
  ['nothing', async () => {}, false],
  ['a checkbox', (page) => page.locator('#live').uncheck(), true],
  ['a radio', (page) => page.locator('#large').check(), true],
  // An empty one: React puts a prefilled textarea back as it was sent.
  ['a textarea', (page) => page.locator('#note').fill('three'), true],
  ['a select', (page) => page.locator('#room').selectOption('den'), true],
  ['a multiple select', (page) => page.locator('#tags').selectOption(['x', 'y']), true],
]

for (const [what, change, asks] of early) {
  test(`changed before the javascript arrived: ${what}`, async ({ page }) => {
    const { seen } = dialogs(page)

    await changedEarly(page, '/unsaved/controls', () => change(page))
    await tapLink(page, '/about')

    if (asks) await expect.poll(() => seen).toHaveLength(1)
    else await expect(heading(page)).toHaveText('About')

    expect(seen).toHaveLength(asks ? 1 : 0)
  })
}

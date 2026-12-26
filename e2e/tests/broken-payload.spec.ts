import { expect, test, type Page } from '@playwright/test'
import { heading, hydrated, tapLink } from './helpers'

// A payload that begins to arrive and breaks off, as a phone's connection
// does. The rows that never came failed inside the page, and React unmounted
// it: a blank screen where a page had been. Safari's words for it, on every
// browser, since the break is made here rather than on the network.

/** Break the answers to matching requests after half their bytes, `times` times, counting document loads. */
async function breakOff(page: Page, match: string, times: number) {
  const state = { documents: 0 }

  page.on('request', (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) state.documents++
  })
  await page.addInitScript(
    ([match, times]) => {
      const real = window.fetch
      const w = window as unknown as { __broken: number }

      w.__broken = 0
      window.fetch = async (input, init) => {
        const response = await real(input, init)
        const url = String((input as Request).url ?? input)

        if (!url.includes(match as string) || w.__broken >= (times as number)) return response
        w.__broken++

        const bytes = new Uint8Array(await response.arrayBuffer())
        let sent = false

        return new Response(
          new ReadableStream({
            async pull(controller) {
              if (!sent) {
                sent = true
                controller.enqueue(bytes.slice(0, bytes.length >> 1))
                return
              }
              await new Promise((resolve) => setTimeout(resolve, 200))
              controller.error(new TypeError('Load failed'))
            },
          }),
          { status: response.status, headers: response.headers },
        )
      }
    },
    [match, times] as const,
  )

  return state
}

const broken = (page: Page) => page.evaluate(() => (window as unknown as { __broken: number }).__broken)

test('a page whose payload breaks off goes on with it, with no document load', async ({ page }) => {
  const state = await breakOff(page, '/_rsc/', 2)

  await page.goto('/vitals')
  await expect.poll(() => broken(page)).toBe(2)
  await hydrated(page)
  await expect(async () => {
    await page.locator('#count').tap()
    await expect(page.locator('#count')).not.toHaveText('Clicked 0', { timeout: 500 })
  }).toPass({ timeout: 10_000 })
  expect(state.documents).toBe(1)
})

test('a page whose payload never comes whole stays readable', async ({ page }) => {
  const state = await breakOff(page, '/_rsc/', 1000)

  await page.goto('/vitals')
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('rsc-kit:error')), { timeout: 15_000 })
    .toContain('Load failed')
  await expect(heading(page)).toBeVisible()
  await expect(page.locator('#count')).toHaveText('Clicked 0')
  expect(state.documents).toBe(1)
})

test('a link whose payload breaks off before it held a page loads the page', async ({ page }) => {
  const state = await breakOff(page, '/vitals/next', 1000)

  await page.goto('/vitals')
  await hydrated(page)
  await tapLink(page, '/vitals/next')
  await expect(page).toHaveURL(/\/vitals\/next$/)
  await expect(heading(page)).toBeVisible()
  expect(await broken(page)).toBe(0)
  expect(state.documents).toBe(2)
})

// The rest of a page, lost after the first of it was on screen: its fallbacks
// stayed up for ever, or the whole page became the error page.

test('a page whose document breaks off after its shell is finished, with no other document', async ({ page }) => {
  let documents = 0

  await page.route('**/slow', async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue()
    documents++

    const response = await route.fetch()
    const whole = await response.text()
    const late = whole.indexOf('arrived')
    const before = whole.lastIndexOf('</script>', late)

    expect(before).toBeGreaterThan(0)
    await route.fulfill({ response, body: whole.slice(0, before) + '</script><!---->' })
  })

  await page.goto('/slow')
  await hydrated(page)
  await expect(page.locator('#late')).toHaveText('arrived', { timeout: 15_000 })
  await expect(heading(page)).toHaveText('Slow')
  expect(documents).toBe(1)
})

test('a navigation that breaks off after its shell keeps the page and finishes it', async ({ page }) => {
  await page.goto('/vitals')
  await hydrated(page)
  await page.evaluate(() => {
    const real = window.fetch
    const w = window as unknown as { __cut: number; __rsc_navigate: (url: string) => Promise<void> }

    w.__cut = 0
    window.fetch = async (input, init) => {
      const response = await real(input, init)

      if (w.__cut || !String((input as Request).url ?? input).includes('/slow')) return response
      w.__cut++

      const reader = response.body!.getReader()
      const end = Date.now() + 500

      return new Response(
        new ReadableStream({
          async pull(controller) {
            const next = await Promise.race([
              reader.read(),
              new Promise<null>((resolve) => setTimeout(resolve, end - Date.now(), null)),
            ])

            if (next?.value) controller.enqueue(next.value)
            else controller.error(new TypeError('Load failed'))
          },
        }),
        { status: response.status, headers: response.headers },
      )
    }
    void w.__rsc_navigate('/slow')
  })

  await expect(page.locator('#late-loading:visible')).toBeVisible()
  await expect(page.locator('#late:visible')).toHaveText('arrived', { timeout: 15_000 })
  await expect(heading(page)).toHaveText('Slow')
  expect(await page.evaluate(() => (window as unknown as { __cut: number }).__cut)).toBe(1)
  await expect(page).toHaveURL(/\/slow$/)
})

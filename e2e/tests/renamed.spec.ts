import { expect, test } from '@playwright/test'
import { hydrated } from './helpers'

// A team renamed is the same page at a new slug. Mounted as a new page, every
// section went back to its skeleton until its data arrived again.
const sawSkeleton = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const seen = { value: false }
    const check = () => {
      const el = document.getElementById('remaining-skeleton') as (HTMLElement & { checkVisibility(): boolean }) | null
      if (el?.checkVisibility()) seen.value = true
    }
    new MutationObserver(check).observe(document.body, { subtree: true, childList: true, attributes: true })
    ;(window as unknown as { __seen: typeof seen }).__seen = seen
  })

const skeletonShown = (page: import('@playwright/test').Page) =>
  page.evaluate(() => (window as unknown as { __seen: { value: boolean } }).__seen.value)

test('a page that moved keeps its sections on screen until the new ones arrive', async ({ page }) => {
  await page.goto('/renamed/acme/settings')
  await hydrated(page)
  await expect(page.locator('#remaining:visible')).toHaveText('acme has 3 projects left')
  await sawSkeleton(page)

  await page.locator('#rename').click()

  await expect(page).toHaveURL(/\/renamed\/acme-labs\/settings$/)
  await expect(page.locator('#team-name:visible')).toHaveText('acme-labs')
  await expect(page.locator('#remaining:visible')).toHaveText('acme-labs has 3 projects left')
  expect(await skeletonShown(page)).toBe(false)

  // A replace: the old address is not a step Back goes to.
  await page.goBack()
  await expect(page).not.toHaveURL(/\/renamed\/acme\/settings$/)
})

test('another team at a url of the same shape is a page of its own, with nothing of the first', async ({ page }) => {
  await page.goto('/renamed/acme/settings')
  await hydrated(page)
  await expect(page.locator('#remaining:visible')).toHaveText('acme has 3 projects left')
  await page.locator('#typed:visible').fill('typed for acme')
  await sawSkeleton(page)

  await page.locator('#switch').click()

  await expect(page).toHaveURL(/\/renamed\/globex\/settings$/)
  await expect(page.locator('#remaining:visible')).toHaveText('globex has 3 projects left')
  // Not acme's section under globex's url, and not what was typed for acme.
  expect(await skeletonShown(page)).toBe(true)
  await expect(page.locator('#typed:visible')).toHaveValue('')
})

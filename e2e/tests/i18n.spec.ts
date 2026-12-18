import { expect, test } from '@playwright/test'

// The internationalisation guide, as a person meets it: a stored page per
// language with its own <html lang>, the translations linked for a crawler,
// / sending each visitor to theirs, and a language the app does not have
// answered 404. fixtures/i18n is the guide's app, served on 4630.
const site = 'http://localhost:4630'

test.use({ baseURL: site })

test('each language is its own stored page, with its own <html lang>', async ({ page }) => {
  for (const [path, lang, title] of [
    ['/en', 'en', 'Welcome'],
    ['/fr', 'fr', 'Bienvenue'],
    ['/fr/about', 'fr', 'À propos'],
  ]) {
    const response = await page.goto(path)

    expect(response?.headers()['x-rsc-kit']).toBe('stored')
    await expect(page.locator('html')).toHaveAttribute('lang', lang)
    await expect(page.locator('#title')).toHaveText(title)
  }
})

test('dates and numbers are formatted for the language', async ({ page }) => {
  await page.goto('/fr')
  await expect(page.locator('#date')).toHaveText('15 janvier 2026')
  await expect(page.locator('#price')).toHaveText(/1\s234,50\s€/)

  await page.goto('/en')
  await expect(page.locator('#date')).toHaveText('January 15, 2026')
  await expect(page.locator('#price')).toHaveText('€1,234.50')
})

test('the head links every translation and the canonical url, absolute', async ({ request }) => {
  const html = await (await request.get('/fr/about')).text()
  const links = [...html.matchAll(/<link rel="(canonical|alternate)"[^>]*>/gi)].map((m) =>
    m[0].replace('hrefLang', 'hreflang'),
  )

  expect(links).toContain('<link rel="canonical" href="https://example.com/fr/about"/>')
  expect(links).toContain('<link rel="alternate" hreflang="en" href="https://example.com/en/about"/>')
  expect(links).toContain('<link rel="alternate" hreflang="fr" href="https://example.com/fr/about"/>')
  expect(links).toContain('<link rel="alternate" hreflang="x-default" href="https://example.com/en/about"/>')
})

test('/ goes to the language the browser asks for, or the default', async ({ request }) => {
  const to = async (headers: Record<string, string>) =>
    (await request.get('/', { headers, maxRedirects: 0 })).headers().location

  expect(await to({ 'Accept-Language': 'fr-CA,fr;q=0.9,en;q=0.8' })).toBe('/fr')
  expect(await to({ 'Accept-Language': 'de-DE,de;q=0.9,en;q=0.5' })).toBe('/en')
  expect(await to({ 'Accept-Language': 'ja' })).toBe('/en')
  // A choice made on the switcher wins over the header.
  expect(await to({ 'Accept-Language': 'en', Cookie: 'locale=fr' })).toBe('/fr')
})

test('a language the app does not have is a 404', async ({ page }) => {
  const response = await page.goto('/de/about')

  expect(response?.status()).toBe(404)
  await expect(page.locator('#not-found')).toBeVisible()
})

test('links keep the language, and the switcher moves the same page to another', async ({ page }) => {
  await page.goto('/fr')
  await page.waitForFunction(() => (window as { __rsc_hydrated?: boolean }).__rsc_hydrated === true)

  // The client component shows the words it was handed.
  await page.locator('#counter').tap()
  await expect(page.locator('#counter')).toHaveText('Clics: 1')

  await page.locator('#about').tap()
  await expect(page).toHaveURL(`${site}/fr/about`)
  await expect(page.locator('#title:visible')).toHaveText('À propos')

  await page.locator('#to-en:visible').tap()
  await expect(page).toHaveURL(`${site}/en/about`)
  await expect(page.locator('#title:visible')).toHaveText('About us')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')

  // And / remembers it.
  const cookies = await page.context().cookies()

  expect(cookies.find((c) => c.name === 'locale')?.value).toBe('en')
})

test('the sitemap lists each page with its translations', async ({ request }) => {
  const xml = await (await request.get('/sitemap.xml')).text()

  expect(xml).toContain('<loc>https://example.com/fr/about</loc>')
  expect(xml).toContain('<xhtml:link rel="alternate" hreflang="en" href="https://example.com/en/about"/>')
})

import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { hydrated } from './helpers'

// The dev server evaluates the server's entry again after an edit, once for
// each environment the file is in. register() belongs to instrumentation.ts,
// so it runs again when that file changes and not when a component does.
const dev = 'http://localhost:4620'
const source = (file: string) => fileURLToPath(new URL(`../src/${file}`, import.meta.url))

test('under vite dev, an edited component does not run register() again, and an edited instrumentation.ts does', async ({
  page,
  request,
}) => {
  const registrations = async () => (await (await request.get(`${dev}/api/registered`)).json()) as number
  const label = source('app/hot/Label.tsx')
  const instrumentation = source('instrumentation.ts')
  const written = new Map([label, instrumentation].map((file) => [file, readFileSync(file, 'utf8')]))

  try {
    await page.goto(`${dev}/hot`)
    await hydrated(page)

    const before = await registrations()

    expect(before).toBeGreaterThan(0)

    writeFileSync(label, written.get(label)!.replace('before', 'after'))
    await expect(page.locator('#label')).toHaveText('after')
    // Both environments' reloads are over: the server renders the edit too.
    await expect.poll(async () => (await request.get(`${dev}/hot`)).text()).toContain('after')
    expect(await registrations()).toBe(before)

    writeFileSync(instrumentation, `${written.get(instrumentation)}\n// edited\n`)
    await expect.poll(registrations).toBe(before + 1)
  } finally {
    for (const [file, text] of written) writeFileSync(file, text)
  }
})

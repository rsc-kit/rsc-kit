// A page answers only the actions and queries it imports, export by export.
//
// press keeps its admin actions and its form actions in two files, so a public
// page that shows a form reaches submitForm and nothing of the admin's. An
// action is posted to the page it was called from and runs behind that page's
// middleware; if any page answered any action, saveRecord posted to /contact
// would pass /contact's (none) instead of /admin's.
import { beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createTestApp } from '@rsc-kit/core/testing'

let app: Awaited<ReturnType<typeof createTestApp>>
const ids: Record<string, string> = {}

beforeAll(async () => {
  app = await createTestApp()

  // The ids the build wrote down for every action it found: press's own, by
  // the file each is in - the example has a submitForm of its own too.
  const written = JSON.parse(
    readFileSync(join(import.meta.dir, '../node_modules/.nitro/vite/services/rsc/rsc-actions.json'), 'utf8'),
  ) as {
    actions: { id: string; name: string; file: string }[]
  }

  for (const action of written.actions) if (action.file.includes('packages/press/dist/')) ids[action.name] = action.id
}, 120_000)

const post = (path: string, id: string) =>
  app.fetch(path, { method: 'POST', headers: { 'X-RSC-Action': id, 'Sec-Fetch-Site': 'same-origin' }, body: '[{}]' })

describe('actions by page', () => {
  test('the stubs were found', () => {
    expect(ids.saveRecord).toBeDefined()
    expect(ids.submitForm).toBeDefined()
  })

  test("a public page answers 404 to the admin's saveRecord", async () => {
    expect((await post('/contact', ids.saveRecord!)).status).toBe(404)
    expect((await post('/', ids.saveRecord!)).status).toBe(404)
  })

  test('and the form it shows is answered there', async () => {
    expect((await post('/contact', ids.submitForm!)).status).not.toBe(404)
  })

  test('a page that shows no form answers none', async () => {
    expect((await post('/demo-plugin', ids.submitForm!)).status).toBe(404)
  })
})

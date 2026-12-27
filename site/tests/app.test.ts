// What is deployed: the files in dist/, and the two Cloudflare reads for the
// redirects and headers. There is no server to test. `npm run check` runs
// after `npm run build`.
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dist = join(import.meta.dir, '../dist')
const read = (file: string) => readFileSync(join(dist, file), 'utf-8')

describe('the exported site', () => {
  test('has the home page, with no stylesheet that holds up the first paint', () => {
    const html = read('index.html')

    expect(html).toContain('rsc-kit@latest')
    for (const [link] of html.matchAll(/<link[^>]*rel="stylesheet"[^>]*>/g)) expect(link).toContain('media="print"')
  })

  test('has the post about pages with no javascript, which has none', () => {
    const html = read('blog/react-without-javascript/index.html')

    expect(html).toContain('React without the JavaScript')
    expect(html).not.toContain('<script')
  })

  test('has every file the page names', () => {
    const named = [...read('index.html').matchAll(/(?:href|src)="(\/[^"/][^"]*)"/g)].map((m) => m[1] ?? '')

    expect(named.length).toBeGreaterThan(0)
    for (const url of named) expect(existsSync(join(dist, url)), url).toBe(true)
  })

  test('sends the old documentation urls to docs.rsc-kit.dev', () => {
    const redirects = read('_redirects')

    expect(redirects).toContain('/installation https://docs.rsc-kit.dev/installation 301')
    expect(redirects).toContain('/guides/* https://docs.rsc-kit.dev/guides/:splat 301')
    expect(redirects).toContain('/llms.txt https://docs.rsc-kit.dev/llms.txt 301')
  })

  test('sends the security headers', () => {
    const headers = read('_headers')

    expect(headers).toContain('X-Content-Type-Options: nosniff')
    expect(headers).toContain('X-Frame-Options: DENY')
  })

  test('holds nothing of the build', () => {
    expect(readdirSync(dist)).not.toContain('server')
    expect(existsSync(join(import.meta.dir, '../.output/server'))).toBe(false)
  })
})

import { describe, expect, test } from 'bun:test'
import { apiFiles, apiFlags, apiTests } from '../src/api'
import { type Options, parseArgs, type Validation } from '../src/options'
import { packageJson, readme, smokeTest, viteConfig } from '../src/templates'

const app = (over: Partial<Options> = {}): Options => ({
  lint: false,
  sourceDir: 'src',
  dir: '/tmp/my-api',
  name: 'my-api',
  host: 'bun',
  compiler: 'none',
  tailwind: false,
  validation: 'zod',
  env: true,
  pwa: false,
  csp: false,
  install: false,
  git: false,
  core: '^0.1.0',
  api: true,
  ...over,
})

describe('--api', () => {
  test('answers what is only about pages, and leaves the rest to be asked', () => {
    const flags = apiFlags(parseArgs(['app', '--api']))

    expect(flags).toMatchObject({ tailwind: false, shadcn: false, compiler: 'none', pwa: false, csp: false })
    expect(flags).not.toHaveProperty('validation')
    expect(flags).not.toHaveProperty('db')
    expect(flags).not.toHaveProperty('yes')
  })

  test.each([
    '--tailwind',
    '--shadcn',
    '--compiler=oxc',
    '--pwa',
    '--csp',
    '--press',
    '--tenants',
    '--init',
    '--kit=js',
  ])('refuses %s by name', (flag) => {
    expect(() => apiFlags(parseArgs(['app', '--api', flag]))).toThrow(`it cannot take ${flag.replace('=js', '')}`)
  })

  test('takes what an api has a use for, and a page flag that is already off', () => {
    const args = ['app', '--api', '--host=node', '--db=postgres', '--auth', '--no-tailwind', '--compiler=none']

    expect(apiFlags(parseArgs(args))).toMatchObject({ host: 'node', db: 'postgres', auth: true })
  })

  test('leaves an app without it alone', () => {
    expect(apiFlags({ dir: 'app', tailwind: true })).toEqual({ dir: 'app', tailwind: true })
  })
})

describe('--mcp', () => {
  test('is taken with --api, and refused without it', () => {
    expect(apiFlags(parseArgs(['app', '--api', '--mcp']))).toMatchObject({ mcp: true })
    expect(apiFlags(parseArgs(['app', '--api', '--no-mcp']))).toMatchObject({ mcp: false })
    expect(() => apiFlags(parseArgs(['app', '--mcp']))).toThrow('--mcp goes with --api')
  })

  test.each(['zod', 'valibot', 'arktype', 'none'] satisfies Validation[])(
    'offers a route as a tool, with %s',
    (validation) => {
      const files = Object.fromEntries(apiFiles(app({ validation, mcp: true })))

      expect(files['src/app/mcp/route.ts']).toContain('answerTools(request)')
      expect(files['src/app/api/greetings/route.ts']).toContain('satisfies McpRoute')
      expect(files['src/app/api/greetings/route.ts']).toContain("import type { McpRoute } from '@rsc-kit/core/mcp'")
    },
  )

  test('brings its package, a test and a line in the README, and nothing when it is off', () => {
    const on = app({ mcp: true })

    expect(packageJson(on)).toContain('@modelcontextprotocol/server')
    expect(apiTests(on)).toContain('get_greetings')
    expect(readme(on)).toContain('`/mcp`')

    for (const text of [packageJson(app()), apiTests(app()), readme(app()), JSON.stringify(apiFiles(app()))]) {
      expect(text).not.toMatch(/modelcontextprotocol|get_greetings|\/mcp`|answerTools|McpRoute/)
    }
  })
})

describe('its files', () => {
  test('are routes, under the source directory asked for', () => {
    expect(apiFiles(app({ sourceDir: 'app/src' })).map(([path]) => path)).toEqual([
      'app/src/app/api/health/route.ts',
      'app/src/app/api/greetings/route.ts',
    ])
  })

  test.each(['zod', 'valibot', 'arktype'] satisfies Validation[])('validate with %s', (validation) => {
    const greetings = apiFiles(app({ validation }))[1]![1]

    expect(greetings).toContain(`from '${validation}'`)
    expect(greetings).toContain('export const searchParams =')
    expect(greetings).toContain('export const body =')
  })

  test('validate by hand with no library', () => {
    const greetings = apiFiles(app({ validation: 'none' }))[1]![1]

    expect(greetings).not.toContain('export const body')
    expect(greetings).toContain('status: 422')
  })

  test('are tested with the runner the host has', () => {
    expect(apiTests(app())).toContain('expect(res.status).toEqual(200)')
    expect(apiTests(app({ host: 'node' }))).toContain('assert.deepEqual(res.status, 200)')
    expect(smokeTest(app())).not.toContain('home page')
  })

  test('nothing beside them speaks of a page the app has not got', () => {
    expect(readme(app())).not.toMatch(/layout\.tsx {2}|the root layout|styles\.css|action client/)
    expect(packageJson(app())).not.toContain('@fontsource')
    expect(viteConfig(app())).toContain('openapi: true')
    expect(viteConfig(app({ api: false }))).not.toContain('openapi')
  })
})

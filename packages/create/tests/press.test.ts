import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { rules } from '../src/agents'
import { type Options, parseArgs } from '../src/options'
import { pressDependencies, pressFiles, pressFlags, pressScripts, pressTest } from '../src/press'
import { envExample } from '../src/templates'

const app = (over: Partial<Options> = {}): Options => ({
  lint: false,
  sourceDir: 'src',
  dir: '/tmp/my-admin',
  name: 'my-admin',
  host: 'bun',
  compiler: 'none',
  tailwind: true,
  validation: 'zod',
  env: true,
  install: false,
  git: false,
  core: '^0.1.0',
  db: 'sqlite',
  auth: true,
  press: true,
  ...over,
})

describe('--press', () => {
  test('answers what would be asked', () => {
    expect(pressFlags(parseArgs(['app', '--press']))).toMatchObject({
      yes: true,
      tailwind: true,
      db: 'sqlite',
      auth: true,
      env: true,
      validation: 'zod',
    })
  })

  test.each([
    '--host=worker',
    '--no-tailwind',
    '--db=postgres',
    '--no-auth',
    '--no-env',
    '--validation=valibot',
    '--kit=js',
  ])('refuses %s by name', (flag) => {
    expect(() => pressFlags(parseArgs(['app', '--press', flag]))).toThrow(`it cannot take ${flag.replace('=js', '')}`)
  })

  test('leaves an app without it alone', () => {
    expect(pressFlags({ dir: 'app', db: 'postgres' })).toEqual({ dir: 'app', db: 'postgres' })
  })
})

describe('its files', () => {
  test("carry the app's name and commands, and no placeholder", () => {
    const files = pressFiles(app())

    expect(Object.fromEntries(files)['src/app/page.tsx']).toContain('my-admin')
    for (const [name, text] of files) expect([name, text.match(/__[A-Z]+__/)]).toEqual([name, null])
    expect(Object.fromEntries(pressFiles(app({ host: 'node' })))['README.md']).toContain('npm run')
  })

  test('go where the source does, and what is public does not', () => {
    const names = pressFiles(app({ sourceDir: 'web' })).map(([name]) => name)

    expect(names).toContain('web/admin/panel.ts')
    expect(names).toContain('public/favicon.svg')
    expect(names.filter((name) => name.startsWith('src/'))).toEqual([])
  })

  test('name the directory the source is in, not src/', () => {
    const files = pressFiles(app({ sourceDir: 'web' })).filter(([name]) => name.startsWith('web/'))

    for (const [name, text] of files) expect([name, text.match(/\bsrc\/\w+/)]).toEqual([name, null])
  })

  test('name every screen of the panel in the roles, so none is refused as unknown', () => {
    const files = Object.fromEntries(pressFiles(app()))
    const screens = Object.keys(files)
      .map((name) => /^src\/admin\/resources\/(\w+)\.tsx?$/.exec(name)?.[1])
      .filter((name) => name !== undefined)

    expect(screens).toContain('users')
    for (const screen of screens) expect(files['src/admin/roles.ts']).toContain(`${screen}: everything`)
  })

  test('each sample product has its picture', () => {
    const files = Object.fromEntries(pressFiles(app()))
    const seeded = [...files['src/lib/database/seed.ts']!.matchAll(/\['([^']+)', '[A-Z]{3}-\d{3}'/g)].map(
      ([, name]) => name!,
    )
    const pictures = Object.keys(files).filter((name) => name.startsWith('public/shop/'))

    expect(seeded.length).toBeGreaterThan(10)
    expect(pictures.sort()).toEqual(
      seeded.map((name) => `public/shop/${name.toLowerCase().replaceAll(' ', '-')}.svg`).sort(),
    )
  })

  test('import no package the app is not given', () => {
    const { deps, dev } = pressDependencies(app(), '^0.1.0')
    const given = new Set([
      ...Object.keys({ ...deps, ...dev }),
      // From the scaffold itself: the engine, the database's and auth's.
      ...['@rsc-kit/core', 'react', 'react-dom', 'zod', 'drizzle-orm', 'better-auth', 'tailwindcss'],
    ])
    const asked = pressFiles(app())
      .filter(([name]) => /\.(tsx?|css)$/.test(name))
      .flatMap(([, text]) => [...text.matchAll(/(?:from|import) '([^'./][^']*)'/g)].map(([, name]) => name!))
      .filter((name) => !name.startsWith('@/') && !name.startsWith('node:'))
      .map((name) =>
        name
          .split('/')
          .slice(0, name.startsWith('@') ? 2 : 1)
          .join('/'),
      )

    expect([...new Set(asked)].filter((name) => !given.has(name))).toEqual([])
  })
})

test('a Node app runs the seed and the smoke test without Bun', () => {
  const node = app({ host: 'node' })

  expect(pressScripts(node)['db:seed']).toContain('tsx ')
  expect(pressDependencies(node, '^0.1.0').dev).toHaveProperty('tsx')
  expect(pressTest(node).tests).toContain('assert.equal')
  expect(pressTest(app()).tests).toContain('expect(')
})

test('.env.example says who db:seed makes the admin, with no password written in it', () => {
  expect(envExample(app())).toMatch(/^# ADMIN_PASSWORD=$/m)
  expect(envExample(app({ press: false }))).not.toContain('ADMIN_PASSWORD')
})

test('the agent rules tell of the panel only in an app that has one, read from its package.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'press-rules-'))
  const told = (dependencies: Record<string, string>) => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies }))

    return rules({ host: 'bun', sourceDir: 'src', env: true }, dir).includes('## The admin panel')
  }

  try {
    expect(told({ '@rsc-kit/press': '^0.1.0' })).toBe(true)
    expect(told({ '@rsc-kit/core': '^0.1.0' })).toBe(false)
  } finally {
    rmSync(dir, { recursive: true })
  }
})

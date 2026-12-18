import { describe, expect, test } from 'bun:test'
import { parseAst } from 'vite'
import {
  actionAllowedOn,
  actionRoutes,
  actionsReached,
  importedNames,
  type ActionRouteGraphs,
} from '../../src/actionRoutes'

// /admin's page renders a client form that imports the admin actions; the
// home page imports a sign-out action itself; both share the root layout.
const graphs: ActionRouteGraphs = {
  server: (id) =>
    ({
      '/app/layout.tsx': ['/app/Nav.tsx'],
      '/app/Nav.tsx': ['/app/session.ts'],
      '/app/admin/page.tsx': ['/app/admin/Form.tsx', '/app/admin/data.ts'],
      '/app/page.tsx': ['/app/home.ts?v=1'],
    })[id] ?? [],
  client: (id) =>
    ({
      '/app/admin/Form.tsx': ['/app/admin/actions.ts', '/app/ui/Button.tsx'],
      '/app/admin/actions.ts': ['/app/never.ts'],
    })[id] ?? [],
  serverReferences: new Map([
    ['/app/session.ts', 'session'],
    ['/app/admin/actions.ts', 'admin'],
    ['/app/home.ts', 'home'],
    ['/app/never.ts', 'never'],
  ]),
  clientReferences: new Map([['/app/admin/Form.tsx', ['/app/admin/Form.tsx']]]),
}

describe('the actions a page reaches', () => {
  test('through a client component, across the boundary', () => {
    expect(actionsReached(['/app/admin/page.tsx', '/app/layout.tsx'], graphs)).toEqual(['admin#*', 'session#*'])
  })

  test('imported by a server file, whatever query its id carries', () => {
    expect(actionsReached(['/app/page.tsx', '/app/layout.tsx'], graphs)).toEqual(['home#*', 'session#*'])
  })

  // On the client an action module is a stub: what it imports on the server
  // is nothing the browser was handed.
  test('not what an action module imports itself', () => {
    expect(actionsReached(['/app/admin/page.tsx'], graphs)).not.toContain('never#*')
  })
})

describe('whether an action may be posted to a page', () => {
  const table = actionRoutes(
    { 'app/admin/page': ['/app/admin/page.tsx', '/app/layout.tsx'], 'app/page': ['/app/page.tsx', '/app/layout.tsx'] },
    graphs,
  )

  test('the keys are written once, and each page names them', () => {
    expect(table.keys.toSorted()).toEqual(['admin#*', 'home#*', 'session#*'])
    expect(table.pages['app/page']!.map((at) => table.keys[at])).toEqual(['home#*', 'session#*'])
  })

  test('its own page answers it; another page does not', () => {
    expect(actionAllowedOn(table, 'app/admin/page', 'admin#save')).toBe(true)
    expect(actionAllowedOn(table, 'app/page', 'admin#save')).toBe(false)
    expect(actionAllowedOn(table, 'app/page', 'session#signOut')).toBe(true)
  })

  test('a page the table does not know answers nothing', () => {
    expect(actionAllowedOn(table, 'app/elsewhere/page', 'session#signOut')).toBe(false)
  })

  // A development server has no finished graph to read.
  test('without a table, every action on every page', () => {
    expect(actionAllowedOn(null, 'app/page', 'admin#save')).toBe(true)
  })
})

// press's admin actions and its form actions are two files, and a page that
// imports one action of a file is answered that one - not its neighbours.
describe('per action, not per file', () => {
  const named: ActionRouteGraphs = {
    server: (id) =>
      ({ '/app/contact/page.tsx': ['/app/forms.ts'], '/app/admin/page.tsx': ['/app/admin/Form.tsx'] })[id] ?? [],
    client: (id) => ({ '/app/admin/Form.tsx': ['/app/actions.ts'] })[id] ?? [],
    names: (importer, imported, side) =>
      (
        ({
          'server /app/contact/page.tsx /app/forms.ts': ['submitForm'],
          'client /app/admin/Form.tsx /app/actions.ts': ['*'],
        }) as Record<string, string[]>
      )[`${side} ${importer} ${imported}`],
    serverReferences: new Map([
      ['/app/forms.ts', 'forms'],
      ['/app/actions.ts', 'admin'],
    ]),
    clientReferences: new Map([['/app/admin/Form.tsx', ['/app/admin/Form.tsx']]]),
  }
  const table = actionRoutes(
    { 'app/contact/page': ['/app/contact/page.tsx'], 'app/admin/page': ['/app/admin/page.tsx'] },
    named,
  )

  test('a page answers the action it imports, and not the one beside it', () => {
    expect(actionAllowedOn(table, 'app/contact/page', 'forms#submitForm')).toBe(true)
    expect(actionAllowedOn(table, 'app/contact/page', 'forms#signFormUpload')).toBe(false)
  })

  test('a namespace import is every action of the module', () => {
    expect(actionAllowedOn(table, 'app/admin/page', 'admin#saveRecord')).toBe(true)
    expect(actionAllowedOn(table, 'app/admin/page', 'admin#deleteRecord')).toBe(true)
  })

  test('the public page answers none of the admin actions', () => {
    expect(actionAllowedOn(table, 'app/contact/page', 'admin#saveRecord')).toBe(false)
  })
})

describe('the names a module imports', () => {
  const read = (code: string) =>
    Object.fromEntries(
      [...importedNames(parseAst(code, { lang: 'tsx' }), code)].map(([from, names]) => [from, [...names].sort()]),
    )

  test('named, renamed, default and namespace imports', () => {
    expect(
      read(
        `import save, { remove as drop, 'odd name' as odd } from './a'\nimport * as all from './b'\nimport type { T } from './c'\nimport { type U } from './e'\nimport './d'`,
      ),
    ).toEqual({ './a': ['default', 'odd name', 'remove'], './b': ['*'], './d': [], './e': [] })
  })

  test('re-exports take what they pass on, and export * takes everything', () => {
    expect(read(`export { save as keep } from './a'\nexport * from './b'\nexport * as ns from './c'`)).toEqual({
      './a': ['save'],
      './b': ['*'],
      './c': ['*'],
    })
  })

  test('a dynamic import takes everything', () => {
    expect(read(`const m = await import('./a')\nconst n = import("./b", { with: {} })`)).toEqual({
      './a': ['*'],
      './b': ['*'],
    })
  })
})

import { describe, expect, test } from 'bun:test'
import { actionAllowedOn, actionRoutes, actionsReached, type ActionRouteGraphs } from '../../src/actionRoutes'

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
    expect(actionsReached(['/app/admin/page.tsx', '/app/layout.tsx'], graphs)).toEqual(['admin', 'session'])
  })

  test('imported by a server file, whatever query its id carries', () => {
    expect(actionsReached(['/app/page.tsx', '/app/layout.tsx'], graphs)).toEqual(['home', 'session'])
  })

  // On the client an action module is a stub: what it imports on the server
  // is nothing the browser was handed.
  test('not what an action module imports itself', () => {
    expect(actionsReached(['/app/admin/page.tsx'], graphs)).not.toContain('never')
  })
})

describe('whether an action may be posted to a page', () => {
  const table = actionRoutes({ 'app/admin/page': ['/app/admin/page.tsx', '/app/layout.tsx'], 'app/page': ['/app/page.tsx', '/app/layout.tsx'] }, graphs)

  test('the keys are written once, and each page names them', () => {
    expect(table.keys.toSorted()).toEqual(['admin', 'home', 'session'])
    expect(table.pages['app/page']!.map((at) => table.keys[at])).toEqual(['home', 'session'])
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

import { describe, expect, test } from 'bun:test'
import { THEME_KEY, themeScript } from '../src/shadcn/theme-script'

/** Runs the inline script against a stand-in storage and <html>, as the page's head would. */
function run(stored: Record<string, string>, { throws = false } = {}) {
  const store = new Map(Object.entries(stored))
  const classes = new Set<string>()
  const html = {
    classList: { toggle: (name: string, on: boolean) => void (on ? classes.add(name) : classes.delete(name)) },
    style: { colorScheme: '' },
  }
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  }
  const globals = {
    get localStorage() {
      if (throws) throw new Error('SecurityError')

      return storage
    },
    matchMedia: () => ({ matches: false }),
    document: { documentElement: html },
  }

  new Function('g', `with (g) { ${themeScript} }`)(globals)

  return { store: Object.fromEntries(store), dark: classes.has('dark'), scheme: html.style.colorScheme }
}

describe('the theme script', () => {
  test('a choice kept under the old admin key survives the rename, moved once to the new key', () => {
    const first = run({ 'rsc-kit-admin-theme': 'dark' })

    expect(first).toEqual({ store: { [THEME_KEY]: 'dark' }, dark: true, scheme: 'dark' })
    expect(THEME_KEY).toBe('rsc-kit-press-theme')
  })

  test('the new key wins over a leftover old one', () => {
    expect(run({ [THEME_KEY]: 'light', 'rsc-kit-admin-theme': 'dark' }).dark).toBe(false)
  })

  test('storage that refuses to be read leaves the system theme', () => {
    expect(run({}, { throws: true })).toEqual({ store: {}, dark: false, scheme: 'light' })
  })
})

// Whether Tailwind will see the classes a server component uses.
//
// It will not by itself. Tailwind's Vite plugin finds classes in what enters
// the browser's module graph and in what its automatic detection scans, and a
// server component is in neither: its classes are left out of the stylesheet,
// the build succeeds, and the page arrives unstyled with nothing said. An
// `@source` pointing at the app's tree is the fix, and this says so when a
// stylesheet that imports Tailwind has none that covers it.
//
// Read from the CSS rather than asked of Tailwind, which has no hook that says
// what it scanned. So it errs towards silence: a stylesheet it cannot find, or
// an `@source` it cannot read as a path, is taken to be fine.

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

const SKIP = new Set(['node_modules', 'vendor', 'dist', 'build', 'storage', 'public'])
const IMPORTS_TAILWIND = /@import\s+(?:url\()?\s*["']tailwindcss["']/

/** Stylesheets under `dir`, a few levels down at most, with what they say. */
function stylesheets(dir: string, depth = 5): { file: string; css: string }[] {
  let entries: import('node:fs').Dirent[]

  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return []
  }

  return entries.flatMap((entry) => {
    const path = join(dir, entry.name)

    if (entry.isDirectory()) {
      return depth > 0 && !entry.name.startsWith('.') && !SKIP.has(entry.name) ? stylesheets(path, depth - 1) : []
    }

    if (!entry.name.endsWith('.css')) return []

    try {
      return [{ file: path, css: readFileSync(path, 'utf8') }]
    } catch {
      return []
    }
  })
}

/**
 * The directories a stylesheet tells Tailwind to scan: every `@source` and an
 * import's `source(...)`, as the folder before the first glob. `@source not`
 * and `@source inline()` add nothing to scan, and `source(none)` nothing.
 */
export function declaredSources(css: string, cssDir: string): string[] {
  const found: string[] = []
  const directive = /@source\s+(not\s+)?(["'])(.*?)\2/g
  const importSource = /@import\s+["']tailwindcss["'][^;]*?\bsource\(\s*(["'])(.*?)\1\s*\)/g

  for (const match of css.matchAll(directive)) if (!match[1]) found.push(match[3])
  for (const match of css.matchAll(importSource)) found.push(match[2])

  return found.map((path) => {
    const parts = path.split('/')
    const glob = parts.findIndex((part) => /[*{[?]/.test(part))

    return resolve(cssDir, (glob === -1 ? parts : parts.slice(0, glob)).join('/') || '.')
  })
}

const covers = (base: string, dir: string) => dir === base || dir.startsWith(base.endsWith(sep) ? base : base + sep)

/**
 * A warning for each stylesheet importing Tailwind, when no stylesheet has an
 * `@source` covering `appDir`. Any stylesheet, not only the one importing
 * Tailwind: init's styles.css in a Laravel app imports resources/css/app.css
 * and carries the `@source` itself. Looks in the source directory and the one
 * above it, where a Laravel app's resources/css sits beside resources/js.
 */
export function tailwindSourceWarnings(sourceDir: string, appDir: string, projectRoot: string): string[] {
  const parent = dirname(sourceDir)
  const found = stylesheets(parent.startsWith(projectRoot) ? parent : sourceDir)

  if (found.some(({ file, css }) => declaredSources(css, dirname(file)).some((base) => covers(base, appDir)))) return []

  return found
    .filter(({ css }) => IMPORTS_TAILWIND.test(css))
    .map(({ file }) => {
      const fix = relative(dirname(file), sourceDir).split(sep).join('/')

      return (
        `[rsc-kit] ${relative(projectRoot, file) || file} imports Tailwind with no @source covering ${relative(projectRoot, appDir) || appDir}. ` +
        "A server component never enters the browser's module graph, so Tailwind never sees its classes: they are left out " +
        "of the stylesheet, the build succeeds and the page arrives unstyled. Add, after the import:\n\n" +
        `  @source '${fix === '' ? './' : fix.startsWith('.') ? fix + '/' : './' + fix + '/'}';\n`
      )
    })
}

// Runs the React Compiler over press's client code, as React asks a library
// to: compiled at build, shipped compiled, for the oldest React it supports.
// React 19 carries the runtime the output imports, so an app installs nothing
// more. The compiler is oxc's, the one @vitejs/plugin-react runs for
// `react({ compiler: true })`; an app's own compiler skips node_modules, so
// press is compiled here or not at all.
//
// Only code that renders on the client. The output calls useMemoCache, which
// React's server build does not have, so a component a server render reaches
// is left as tsc wrote it. Client code is what a "use client" file imports;
// server code is what the package's entries import, stopping at "use client".
// A file in both is server code. A client file is compiled from its source and
// replaces what tsc wrote, which keeps its declarations.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { transform } from 'oxc-transform-react'

const root = resolve(import.meta.dirname, '..')
const dist = join(root, 'dist')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

const entries = Object.values(pkg.exports)
  .map((entry) => (typeof entry === 'string' ? entry : entry.default))
  .filter((file) => file.endsWith('.js'))
  .map((file) => join(root, file))

const sources = new Map()
const source = (file) => {
  if (!sources.has(file)) sources.set(file, readFileSync(file, 'utf8'))
  return sources.get(file)
}

const isClient = (file) => /^\s*['"]use client['"]/.test(source(file))

// Relative imports only: a package is not press's to compile.
const imports = (file) => {
  const found = []
  for (const match of source(file).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)['"](\.{1,2}\/[^'"]+)['"]/g)) {
    const target = resolve(dirname(file), match[1])
    if (target.endsWith('.js') && existsSync(target)) found.push(target)
  }
  return found
}

const reach = (starts, stopAtClient) => {
  const seen = new Set()
  const queue = [...starts]
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file)) continue
    if (stopAtClient && isClient(file)) continue
    seen.add(file)
    queue.push(...imports(file))
  }
  return seen
}

const server = reach(entries, true)
const boundaries = [...reach(entries, false)].filter(isClient)
const client = [...reach(boundaries, false)].filter((file) => !server.has(file))

const src = join(root, 'src')
let compiled = 0
const bailouts = []

for (const file of client) {
  const stem = join(src, relative(dist, file)).replace(/\.js$/, '')
  const from = [`${stem}.tsx`, `${stem}.ts`].find(existsSync)
  if (!from) throw new Error(`no source for ${relative(dist, file)}`)
  const text = readFileSync(from, 'utf8')
  const result = await transform(from, text, {
    sourcemap: true,
    jsx: { runtime: 'automatic' },
    reactCompiler: { target: '19', sources: [src], reportCompilationOutcomes: true },
  })
  if (result.fatal || result.errors.some((error) => error.severity === 'Error')) {
    throw new Error(`${relative(root, from)}: ${result.errors.map((error) => error.message).join('; ')}`)
  }
  for (const outcome of result.compilationOutcomes ?? []) {
    if (outcome.kind === 'compiled') compiled++
    if (outcome.kind === 'bailout') bailouts.push(`${relative(src, from)}: ${outcome.reason}`)
  }
  const map = { ...result.map, file: basename(file), sources: [relative(dirname(file), from)], sourcesContent: [text] }
  writeFileSync(file, `${result.code}\n//# sourceMappingURL=${basename(file)}.map\n`)
  writeFileSync(`${file}.map`, JSON.stringify(map))
}

console.log(
  `react compiler: ${compiled} functions in ${client.length} client files; ${server.size} server files left as tsc wrote them`,
)
if (bailouts.length) console.log(`  left uncompiled:\n  ${[...new Set(bailouts)].join('\n  ')}`)

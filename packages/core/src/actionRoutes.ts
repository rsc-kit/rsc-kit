// Which actions each page may be posted.
//
// An action is posted to the url of the page that shows it, and runs behind
// that page's middleware. That alone would protect nothing: anyone can post
// an admin action to a public page's url and pass its middleware instead. So
// each page answers only the actions it could have handed the browser - the
// "use server" modules its files reach, through its server components and,
// across a "use client" boundary, through the client components they render.
//
// Read off the two graphs plugin-rsc's scan builds walk before the real ones:
// the rsc environment's, where a client component is a reference with no
// imports of its own, and the ssr environment's, which is the client side of
// the same tree. A module a page reaches through either holds the actions the
// page may be posted.

export interface ActionRouteGraphs {
  /** What a module imports in the rsc environment, statically or not. */
  server(id: string): readonly string[]
  /** What a module imports on the client side: the ssr scan's graph. */
  client(id: string): readonly string[]
  /**
   * The names one module imports from another - `"*"` for all of them, as
   * `import * as` and `export * from` take - or undefined when it was not
   * read, which is all of them too. Per function: a page that imports one
   * action of a file is posted that one, not its neighbours.
   */
  names?(importer: string, imported: string, side: 'server' | 'client'): readonly string[] | undefined
  /** Every "use server" module, by its id, with the key its action ids begin with. */
  serverReferences: ReadonlyMap<string, string>
  /** Every "use client" module by its id in the rsc graph, with the ids it goes by on the client side. */
  clientReferences: ReadonlyMap<string, readonly string[]>
}

const bare = (id: string) => id.split('?')[0]!

/**
 * The actions the files of one page reach, as `key#name` - or `key#*` for
 * every action of a module - sorted.
 *
 * Over-reaching is the safe side: a module shared by two pages holds the
 * actions of both. Under-reaching refuses an action a page really shows, so
 * nothing is pruned that a graph names, and a name nobody read is all of them.
 */
export function actionsReached(files: readonly string[], graphs: ActionRouteGraphs): string[] {
  const reached = new Set<string>()
  const serverSeen = new Set<string>()
  const clientSeen = new Set<string>()
  const references = new Map<string, string>()

  for (const [id, key] of graphs.serverReferences) references.set(bare(id), key)

  /** What `importer` takes of the action module `key`, added to the page's. */
  const take = (importer: string, imported: string, key: string, side: 'server' | 'client') => {
    const names = graphs.names?.(importer, imported, side) ?? ['*']

    for (const name of names) reached.add(key + '#' + name)
  }

  const walkClient = (start: string) => {
    const queue = [start]

    while (queue.length > 0) {
      const id = queue.pop()!

      if (clientSeen.has(id)) continue
      clientSeen.add(id)

      for (const next of graphs.client(id)) {
        const key = references.get(bare(next))

        // On the client side an action module is a stub that calls the
        // server; what it imports there is nothing the page can post.
        if (key !== undefined) take(id, next, key, 'client')
        else queue.push(next)
      }
    }
  }

  // A page's own file that is an action module is all of its actions.
  for (const file of files) {
    const key = references.get(bare(file))

    if (key !== undefined) reached.add(key + '#*')
  }

  const queue = [...files]

  while (queue.length > 0) {
    const id = queue.pop()!
    const at = bare(id)

    if (serverSeen.has(id)) continue
    serverSeen.add(id)

    const client = graphs.clientReferences.get(id) ?? graphs.clientReferences.get(at)

    if (client) for (const as of client) walkClient(as)

    for (const next of graphs.server(id)) {
      const key = references.get(bare(next))

      if (key !== undefined) take(id, next, key, 'server')

      // Walked into on the server all the same: an action that answers with
      // UI hands the browser whatever that UI shows.
      queue.push(next)
    }
  }

  return [...reached].sort()
}

/**
 * A table of pages to the actions each may be posted, as the bundle embeds
 * it: the keys once, and each page as their indexes, so an app of a hundred
 * pages sharing one layout's actions does not repeat them a hundred times.
 */
export interface ActionRoutes {
  keys: string[]
  pages: Record<string, number[]>
}

export function actionRoutes(pages: Record<string, readonly string[]>, graphs: ActionRouteGraphs): ActionRoutes {
  const keys: string[] = []
  const index = new Map<string, number>()
  const out: Record<string, number[]> = {}

  for (const [page, files] of Object.entries(pages)) {
    out[page] = actionsReached(files, graphs).map((key) => {
      let at = index.get(key)

      if (at === undefined) {
        at = keys.length
        keys.push(key)
        index.set(key, at)
      }

      return at
    })
  }

  return { keys, pages: out }
}

/**
 * Whether the page may be posted the action: the page reaches that export of
 * its module, or every export of it. No table is a development server, which
 * has no finished graph to read, and allows every action on every page.
 */
export function actionAllowedOn(table: ActionRoutes | null, page: string, actionId: string): boolean {
  if (!table) return true

  const reached = table.pages[page]

  if (!reached) return false

  const hash = actionId.indexOf('#')
  const all = (hash === -1 ? actionId : actionId.slice(0, hash)) + '#*'

  return reached.some((at) => table.keys[at] === actionId || table.keys[at] === all)
}

/**
 * The names a module's own import and re-export statements take from each
 * specifier, read off its ESTree: `default` for a default import, `*` for a
 * namespace or `export *`, nothing for a bare `import "x"`. A dynamic import()
 * of a literal takes everything; one of anything else names no module.
 */
export function importedNames(program: { body: readonly unknown[] }, code: string): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  const add = (from: string, names: readonly string[]) => {
    const set = out.get(from) ?? new Set<string>()

    for (const name of names) set.add(name)
    out.set(from, set)
  }
  const nameOf = (node: { name?: string; value?: string }) => node.name ?? String(node.value)

  for (const raw of program.body) {
    const node = raw as {
      type: string
      importKind?: string
      exportKind?: string
      source?: { value: string } | null
      specifiers?: {
        type: string
        importKind?: string
        exportKind?: string
        imported?: { name?: string; value?: string }
        local?: { name?: string; value?: string }
      }[]
    }

    // A type is no action: erased before anything runs.
    if (!node.source || node.importKind === 'type' || node.exportKind === 'type') continue

    if (node.type === 'ImportDeclaration') {
      add(
        node.source.value,
        (node.specifiers ?? [])
          .filter((spec) => spec.importKind !== 'type')
          .map((spec) =>
            spec.type === 'ImportDefaultSpecifier'
              ? 'default'
              : spec.type === 'ImportNamespaceSpecifier'
                ? '*'
                : nameOf(spec.imported ?? spec.local!),
          ),
      )
    } else if (node.type === 'ExportNamedDeclaration') {
      add(
        node.source.value,
        (node.specifiers ?? []).filter((spec) => spec.exportKind !== 'type').map((spec) => nameOf(spec.local!)),
      )
    } else if (node.type === 'ExportAllDeclaration') {
      add(node.source.value, ['*'])
    }
  }

  for (const match of code.matchAll(/\bimport\s*\(\s*(["'`])([^"'`]+)\1\s*[,)]/g)) add(match[2]!, ['*'])

  return out
}

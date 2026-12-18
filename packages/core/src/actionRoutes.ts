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
  server(id: string): readonly string[];
  /** What a module imports on the client side: the ssr scan's graph. */
  client(id: string): readonly string[];
  /** Every "use server" module, by its id, with the key its action ids begin with. */
  serverReferences: ReadonlyMap<string, string>;
  /** Every "use client" module by its id in the rsc graph, with the ids it goes by on the client side. */
  clientReferences: ReadonlyMap<string, readonly string[]>;
}

const bare = (id: string) => id.split("?")[0]!;

/**
 * The reference keys the files of one page reach, sorted.
 *
 * Over-reaching is the safe side: a module shared by two pages holds the
 * actions of both. Under-reaching refuses an action a page really shows, so
 * nothing is pruned that a graph names.
 */
export function actionsReached(files: readonly string[], graphs: ActionRouteGraphs): string[] {
  const keys = new Set<string>();
  const serverSeen = new Set<string>();
  const clientSeen = new Set<string>();
  const references = new Map<string, string>();

  for (const [id, key] of graphs.serverReferences) references.set(bare(id), key);

  const walkClient = (start: string) => {
    const queue = [start];

    while (queue.length > 0) {
      const id = queue.pop()!;
      const at = bare(id);

      if (clientSeen.has(id)) continue;
      clientSeen.add(id);

      const key = references.get(at);

      // On the client side an action module is a stub that calls the server;
      // what it imports there is nothing the page can post.
      if (key !== undefined) {
        keys.add(key);
        continue;
      }

      queue.push(...graphs.client(id));
    }
  };

  const queue = [...files];

  while (queue.length > 0) {
    const id = queue.pop()!;
    const at = bare(id);

    if (serverSeen.has(id)) continue;
    serverSeen.add(id);

    const key = references.get(at);

    if (key !== undefined) keys.add(key);

    const client = graphs.clientReferences.get(id) ?? graphs.clientReferences.get(at);

    if (client) for (const as of client) walkClient(as);

    queue.push(...graphs.server(id));
  }

  return [...keys].sort();
}

/**
 * A table of pages to the actions each may be posted, as the bundle embeds
 * it: the keys once, and each page as their indexes, so an app of a hundred
 * pages sharing one layout's actions does not repeat them a hundred times.
 */
export interface ActionRoutes {
  keys: string[];
  pages: Record<string, number[]>;
}

export function actionRoutes(pages: Record<string, readonly string[]>, graphs: ActionRouteGraphs): ActionRoutes {
  const keys: string[] = [];
  const index = new Map<string, number>();
  const out: Record<string, number[]> = {};

  for (const [page, files] of Object.entries(pages)) {
    out[page] = actionsReached(files, graphs).map((key) => {
      let at = index.get(key);

      if (at === undefined) {
        at = keys.length;
        keys.push(key);
        index.set(key, at);
      }

      return at;
    });
  }

  return { keys, pages: out };
}

/**
 * Whether the page may be posted the action: its reference key - the id up to
 * the `#` - is one the page reaches. No table is a development server, which
 * has no finished graph to read, and allows every action on every page.
 */
export function actionAllowedOn(table: ActionRoutes | null, page: string, actionId: string): boolean {
  if (!table) return true;

  const reached = table.pages[page];

  if (!reached) return false;

  const hash = actionId.indexOf("#");
  const key = hash === -1 ? actionId : actionId.slice(0, hash);

  return reached.some((at) => table.keys[at] === key);
}

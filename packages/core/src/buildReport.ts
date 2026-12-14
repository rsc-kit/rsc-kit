import type { ClientLibraryImport } from "./clientImports.js";

// What the build decided, written down.
//
// The classification exists already — it is printed as the build runs, and
// then it is gone. That is fine for a person watching a terminal and useless
// for anything that wants to ask afterwards: a CI step asserting nothing
// regressed, an editor, an agent being asked why a page is slow.
//
// So the same facts go to a file. Not a new computation and not a second
// source of truth — the report is written from the results the build already
// produced, in the same pass that prints them.

/** One route, as the build left it. */
export interface ReportedRoute {
  url: string;
  component: string;
  /** frozen | kept | shell | blocked | dynamic | error — see PrerenderResult. blocked and error failed the build. */
  type: string;
  /** Why it is not frozen, in the words the build printed. */
  reason: string | null;
  /** Something true and worth knowing that is not a failure. */
  warning: string | null;
  /** A fact about how it was stored - "no client components, so ships no javascript". Absent from older reports. */
  note?: string | null;
  /** Gzipped bytes of javascript this url makes the browser download. */
  clientJs: number | null;
}

/** A server action: where it is, and who may call it. */
export interface ReportedAction {
  id: string;
  /** The export's name; a backend action's own, as Orders.create. */
  name: string;
  /** Where it is written, from the project root; "backend" for a backend's. */
  file: string;
  /** Built by createActionClient, so its middleware ran. */
  client: boolean;
  /** A read (GET) rather than a mutation. */
  query: boolean;
  /**
   * Who may call it: `guarded` (a check runs first), `public` (anyone, on
   * purpose) or `undeclared` (neither - the build failed on it). A backend
   * action's is the one its backend declared.
   */
  standing: "guarded" | "public" | "engine" | "undeclared";
  /** Declared its input with `.input()`: without one it takes none. */
  input: boolean;
  /** Declared bound arguments with `.args()`. */
  args: boolean;
}

export interface ReportedApiRoute {
  url: string;
  name: string;
  type: string;
  reason: string | null;
  /** Stored, and froze a value that will not be the same tomorrow. Absent from older reports. */
  warning?: string | null;
}

export interface BuildReport {
  version: 1;
  /** Routes that render, in the order the build reported them. */
  routes: ReportedRoute[];
  /** route.ts endpoints. */
  apis: ReportedApiRoute[];
  /** Every "use server" export the app registered. Absent from reports older than this field. */
  actions?: ReportedAction[];
  /** Server files importing cache from React, relative to the source dir; absent from older reports. */
  reactCache?: string[];
  /** Server files importing a client library, with the packages and the importer; absent from older reports. */
  clientImports?: ClientLibraryImport[];
  totals: {
    static: number;
    /** Revalidate pages rendered at build, then refreshed. Absent from older reports. */
    kept?: number;
    partial: number;
    dynamic: number;
    failed: number;
  };
}

/** The name the report is written under, inside the build's own directory. */
export const REPORT_FILE = "build-report.json";

/**
 * Every action the build found and who may call it, written beside the rsc
 * bundle whether or not the build prerendered: what `createTestApp().actions()`
 * reads, so a test can pin the public surface.
 */
export const ACTIONS_FILE = "rsc-actions.json";

export interface ActionsFile {
  version: 1;
  actions: ReportedAction[];
}

export function buildReport(
  routes: ReportedRoute[],
  apis: ReportedApiRoute[],
  actions: ReportedAction[] = [],
  reactCache: string[] = [],
  clientImports: ClientLibraryImport[] = [],
): string {
  const count = (...types: string[]) =>
    routes.filter((r) => types.includes(r.type)).length +
    apis.filter((a) => types.includes(a.type)).length;

  const report: BuildReport = {
    version: 1,
    routes,
    apis,
    actions,
    reactCache,
    clientImports,
    totals: {
      static: count("frozen"),
      kept: count("kept"),
      partial: count("shell"),
      dynamic: count("dynamic"),
      // Blocked is refused, not dynamic: a page that painted nothing before it
      // read the request has no shell to store and the build did not finish.
      failed: count("error", "blocked"),
    },
  };

  return JSON.stringify(report, null, 2) + "\n";
}

/**
 * The routes worth asking about, most interesting first.
 *
 * "Interesting" is not a judgement about the app — it is the order someone
 * looking for a problem reads in. A failure first, then a page that could not
 * be stored at all, then one that ships a shell, then the ones that are fine.
 */
export function byInterest(routes: ReportedRoute[]): ReportedRoute[] {
  const rank: Record<string, number> = {
    error: 0,
    blocked: 1,
    shell: 2,
    dynamic: 3,
    kept: 4,
    frozen: 5,
  };

  return [...routes].sort(
    (a, b) =>
      (rank[a.type] ?? 9) - (rank[b.type] ?? 9) || a.url.localeCompare(b.url),
  );
}

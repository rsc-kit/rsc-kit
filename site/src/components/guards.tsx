'use client'

import { useState } from 'react'

// Each was written into a new --press app on 0.74.0, and this is what it said, wrapped to fit.
const MISTAKES = [
  {
    title: 'An action anyone could call',
    file: 'actions.ts',
    code: `'use server'

export async function deleteProduct(id: number) {
  await db().delete(products).where(eq(products.id, id))
}`,
    run: 'bun run build',
    says: `1 export of a "use server" module is not declared an action:

  deleteProduct (src/app/actions.ts)

Every export of a "use server" module is a public endpoint.
Build it from an action client: with a check (.use), or
.public() if anyone may call it. Or stop exporting it.`,
  },
  {
    title: 'A link to a page that isn’t there',
    file: 'page.tsx',
    code: `export default function Page() {
  return <Link href="/product/42">Desk lamp</Link>
}`,
    run: 'bun run check',
    says: `src/app/page.tsx(4,16): error TS2322:

Type '"/product/42"' is not assignable to type
'"/" | "/admin" | \`/admin/\${string}\` | …'`,
  },
  {
    title: 'A page that would load blank',
    file: 'page.tsx',
    code: `export default async function Page() {
  const jar = await cookies()

  return <h1>Hello {jar.get('name')?.value}</h1>
}`,
    run: 'bun run build',
    says: `✗  /hello

reads cookies() in Page before anything can paint.
Add a loading.tsx beside it, or put a <Suspense> above
the waiting, and it has a skeleton to store.`,
  },
]

/** Three things an agent gets wrong, and what stops each. */
export function Guards() {
  const [at, setAt] = useState(0)
  const mistake = MISTAKES[at]!

  return (
    <div className="guards">
      <div className="mistakes" role="group" aria-label="Mistakes">
        {MISTAKES.map(({ title }, i) => (
          <button key={title} type="button" aria-pressed={i === at} onClick={() => setAt(i)}>
            {title}
          </button>
        ))}
      </div>
      <div className="wrote">
        <p>The agent writes {mistake.file}</p>
        <pre>
          <code>{mistake.code}</code>
        </pre>
      </div>
      <div className="stopped" aria-live="polite">
        <p>
          <code>{mistake.run}</code> <b>Stopped</b>
        </p>
        <pre>
          <code>{mistake.says}</code>
        </pre>
      </div>
    </div>
  )
}

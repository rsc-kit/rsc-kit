// What the fixture's pages read: the stand-in for an app's database or API.
// A build cannot answer it - the stand-in for a read of something the build
// machine has no access to - so a page that reads it is a hole at build time,
// as connection() leaves one. A request's render, or a test rendering with no
// request scope at all, is answered. A test that needs other answers installs
// them with installFixtureData.

import { connection } from '../../../src/request'

type Load = (name: string, ...args: unknown[]) => Promise<unknown>

const answers: Load = async (name, ...args) => {
  if (name === 'getUser') return { display: String(args[0] ?? 'ada') }
  if (name === 'slowData') {
    const ms = Number(args[0] ?? 50)

    await new Promise((resolve) => setTimeout(resolve, ms))

    return { value: `arrived after ${ms}ms` }
  }

  return null
}

const SCOPE = Symbol.for('@rsc-kit/core.request-scope')

function building(): boolean {
  const scope = (globalThis as Record<symbol, { getStore(): { request?: boolean } | undefined } | undefined>)[SCOPE]
  const store = scope?.getStore()

  return store !== undefined && !store.request
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function load<T = any>(name: string, ...args: unknown[]): Promise<T> {
  if (building()) await connection()

  const installed = (globalThis as { __rscFixtureData?: Load }).__rscFixtureData

  return (await (installed ?? answers)(name, ...args)) as T
}

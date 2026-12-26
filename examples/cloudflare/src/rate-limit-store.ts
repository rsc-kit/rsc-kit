import type { LimitStore } from '@rsc-kit/core/rate-limit'

type D1 = {
  prepare(text: string): {
    bind(...params: unknown[]): { first<Row>(): Promise<Row | null>; run(): Promise<unknown> }
  }
}

/** Imported where it is used: the build prerenders in Node, which cannot load `cloudflare:workers`. */
const db = async (): Promise<D1> => ((await import('cloudflare:workers')).env as unknown as { DB: D1 }).DB

/**
 * Rate limit counts in D1. The memory a limiter counts in by itself is one
 * isolate's, and a Worker runs in many. One statement counts, so two requests
 * at the same moment never get the same number.
 */
export const store: LimitStore = {
  async increment(key, windowMs) {
    const now = Date.now()
    const row = await (
      await db()
    )
      .prepare(
        `INSERT INTO attempts (key, count, reset_at) VALUES (?1, 1, ?2 + ?3)
         ON CONFLICT (key) DO UPDATE SET
           count    = CASE WHEN reset_at > ?2 THEN count + 1 ELSE 1 END,
           reset_at = CASE WHEN reset_at > ?2 THEN reset_at ELSE excluded.reset_at END
         RETURNING count, reset_at`,
      )
      .bind(key, now, windowMs)
      .first<{ count: number; reset_at: number }>()

    return { count: row!.count, resetAt: new Date(row!.reset_at) }
  },
  async reset(key) {
    await (await db()).prepare('DELETE FROM attempts WHERE key = ?').bind(key).run()
  },
}

import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  like,
  lt,
  or,
  type InferInsertModel,
  type InferSelectModel,
  type SQL,
} from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { WrittenError, type DataSource } from '@rsc-kit/press'
import { db } from '@/lib/database'

/**
 * A table as a resource's data source: search, filters, sorting and paging as
 * SQL. A resource that saves more than its own columns spreads this and
 * writes the function it needs - see resources/orders.ts.
 */
export function tableSource<Table extends SQLiteTable & { id: SQLiteColumn }, Values = InferInsertModel<Table>>(
  table: Table,
): DataSource<InferSelectModel<Table>, Values> {
  type Row = InferSelectModel<Table>

  const column = (name: string) => (table as unknown as Record<string, SQLiteColumn>)[name]!
  // Drizzle types a query by its table; here the table is any, so its rows are said once.
  const rowsOf = async (query: PromiseLike<unknown>) => (await query) as Row[]
  const idOf = (id: string) => (table.id.dataType.startsWith('number') ? Number(id) : id)
  const is = (id: string) => eq(table.id, idOf(id))

  return {
    async list({ q, sort, dir, page, perPage, filters, contains = {}, between = {}, searchable }) {
      const where = and(
        q ? or(...searchable.map((name) => like(column(name), `%${q}%`))) : undefined,
        ...Object.entries(filters).map(([name, value]) => eq(column(name), value)),
        ...Object.entries(contains).map(([name, value]) => like(column(name), `%${value}%`)),
        ...Object.entries(between).map(([name, days]) => inDays(column(name), days)),
      )
      const order = sort ? (dir === 'desc' ? desc : asc)(column(sort)) : desc(table.id)
      const query = db()
        .select()
        .from(table as SQLiteTable)
        .where(where)
        // The id settles rows that sort alike, so none is on two pages.
        .orderBy(order, desc(table.id))
      const [rows, total] = await Promise.all([
        rowsOf(perPage === null ? query : query.limit(perPage).offset((page - 1) * perPage)),
        db().$count(table as SQLiteTable, where),
      ])

      return { rows, total }
    },
    async find(id) {
      const [row] = await rowsOf(
        db()
          .select()
          .from(table as SQLiteTable)
          .where(is(id)),
      )

      return row ?? null
    },
    findMany: (ids) =>
      rowsOf(
        db()
          .select()
          .from(table as SQLiteTable)
          .where(inArray(table.id, ids.map(idOf))),
      ),
    count: () => db().$count(table as SQLiteTable),
    async create(values) {
      const [row] = await rowsOf(
        db()
          .insert(table as SQLiteTable)
          .values(values as never)
          .returning(),
      )

      return row!
    },
    async update(id, values) {
      const [row] = await rowsOf(
        db()
          .update(table as SQLiteTable)
          .set(values as never)
          .where(is(id))
          .returning(),
      )

      if (!row) throw new WrittenError(`${id} is not there to save`)

      return row
    },
    async delete(id) {
      await db()
        .delete(table as SQLiteTable)
        .where(is(id))
    },
  }
}

/** From the start of one day to the end of another, either left open. */
function inDays(column: SQLiteColumn, { from, to }: { from?: string; to?: string }): SQL | undefined {
  const start = (day: string, after = 0) => {
    const date = new Date(`${day}T00:00:00`)

    date.setDate(date.getDate() + after)

    return date
  }

  return and(from ? gte(column, start(from)) : undefined, to ? lt(column, start(to, 1)) : undefined)
}

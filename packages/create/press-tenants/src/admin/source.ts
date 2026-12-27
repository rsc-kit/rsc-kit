import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  like,
  lt,
  lte,
  or,
  type InferInsertModel,
  type InferSelectModel,
  type SQL,
} from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import { daysIn, WrittenError, type DataSource, type SourceContext } from '@rsc-kit/press'
import { db } from '@/lib/database'

export interface TableSource<Row, Values> extends DataSource<Row, Values> {
  /** Writes the same to each of these: what a row's action or a bulk action changes. */
  set(ids: (string | number)[], values: Partial<Values>, context: SourceContext): Promise<void>
}

/** The team the visitor is working in. Press checked that they are in it. */
export function teamOf({ tenant }: Pick<SourceContext, 'tenant'>): string {
  // Never everyone's rows because nobody said whose.
  if (!tenant) throw new Error('No team: a team’s records were asked for outside one')

  return tenant.id
}

/**
 * A team's rows in a table as a resource's data source: search, filters,
 * sorting and paging as SQL. Every query names the team, so a table needs an
 * organizationId to be one - tests/smoke.test.ts holds each to it. A resource that saves more than its own columns spreads this and
 * writes the function it needs - see resources/orders.ts.
 */
export function tableSource<
  Table extends SQLiteTable & { id: SQLiteColumn; organizationId: SQLiteColumn },
  Values = Omit<InferInsertModel<Table>, 'organizationId'>,
>(table: Table): TableSource<InferSelectModel<Table>, Values> {
  type Row = InferSelectModel<Table>

  const column = (name: string) => (table as unknown as Record<string, SQLiteColumn>)[name]!
  // Drizzle types a query by its table; here the table is any, so its rows are said once.
  const rowsOf = async (query: PromiseLike<unknown>) => (await query) as Row[]
  const idOf = (id: string) => (table.id.dataType.startsWith('number') ? Number(id) : id)
  /** The team's, and whatever else is asked. Every query below goes through it. */
  const own = (context: SourceContext, ...where: (SQL | undefined)[]) =>
    and(eq(table.organizationId, teamOf(context)), ...where)
  const is = (id: string) => eq(table.id, idOf(id))

  return {
    async list({ q, sort, dir, page, perPage, filters, contains = {}, between = {}, searchable }, context) {
      const where = own(
        context,
        q ? or(...searchable.map((name) => like(column(name), `%${q}%`))) : undefined,
        ...Object.entries(filters).map(([name, value]) => eq(column(name), value)),
        ...Object.entries(contains).map(([name, value]) => like(column(name), `%${value}%`)),
        ...Object.entries(between).map(([name, days]) => within(column(name), days, context.timeZone)),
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
    async find(id, context) {
      const [row] = await rowsOf(
        db()
          .select()
          .from(table as SQLiteTable)
          .where(own(context, is(id))),
      )

      return row ?? null
    },
    findMany: (ids, context) =>
      rowsOf(
        db()
          .select()
          .from(table as SQLiteTable)
          .where(own(context, inArray(table.id, ids.map(idOf)))),
      ),
    count: (context) => db().$count(table as SQLiteTable, own(context)),
    async create(values, context) {
      const [row] = await rowsOf(
        db()
          .insert(table as SQLiteTable)
          .values({ ...values, organizationId: teamOf(context) } as never)
          .returning(),
      )

      return row!
    },
    async update(id, values, context) {
      const [row] = await rowsOf(
        db()
          .update(table as SQLiteTable)
          .set(values as never)
          .where(own(context, is(id)))
          .returning(),
      )

      if (!row) throw new WrittenError(`${id} is not there to save`)

      return row
    },
    async set(ids, values, context) {
      await db()
        .update(table as SQLiteTable)
        .set(values as never)
        .where(
          own(
            context,
            inArray(
              table.id,
              ids.map((id) => idOf(String(id))),
            ),
          ),
        )
    },
    async delete(id, context) {
      await db()
        .delete(table as SQLiteTable)
        .where(own(context, is(id)))
    },
  }
}

/** From one day to another, that one included, either left open. */
function within(column: SQLiteColumn, days: { from?: string; to?: string }, timeZone?: string): SQL | undefined {
  // A day kept as text, such as a due date, has no zone: '2026-12-31' is compared as it is written.
  if (column.dataType.startsWith('string'))
    return and(days.from ? gte(column, days.from) : undefined, days.to ? lte(column, days.to) : undefined)

  const { start, end } = daysIn(days, timeZone)

  return and(start ? gte(column, start) : undefined, end ? lt(column, end) : undefined)
}

/** How many of another table's rows point at this one: what a delete is refused for. */
export const usedBy = (
  table: SQLiteTable & { organizationId: SQLiteColumn },
  column: SQLiteColumn,
  id: string,
  context: SourceContext,
) => db().$count(table, and(eq(table.organizationId, teamOf(context)), eq(column, Number(id))))

import { bigint, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'

export function createCentralPiIdCounters<const TPrefix extends string>(prefix: TPrefix) {
  return pgTable(
    `${prefix}_id_counters` as const,
    {
      instance_id: text('instance_id').notNull(),
      counter: text('counter', { enum: ['record', 'commit'] }).notNull().default('record'),
      reserved_through: bigint('reserved_through', { mode: 'number' }).notNull()
    },
    (table) => [primaryKey({ columns: [table.instance_id, table.counter] })]
  )
}

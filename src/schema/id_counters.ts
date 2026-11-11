import { bigint, pgTable, text } from 'drizzle-orm/pg-core'

export function createCentralPiIdCounters<const TPrefix extends string>(prefix: TPrefix) {
  return pgTable(`${prefix}_id_counters` as const, {
    instance_id: text('instance_id').primaryKey(),
    reserved_through: bigint('reserved_through', { mode: 'number' }).notNull()
  })
}

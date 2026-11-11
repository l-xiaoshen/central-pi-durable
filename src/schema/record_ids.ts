import { bigint, pgEnum, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'

export function createCentralPiRecordType<const TPrefix extends string>(prefix: TPrefix) {
  return pgEnum(`${prefix}_record_type`, ['conversation', 'entry', 'task', 'submission', 'document'])
}

export function createCentralPiRecordIds<const TPrefix extends string>(prefix: TPrefix) {
  const recordType = createCentralPiRecordType(prefix)

  return pgTable(
    `${prefix}_record_ids` as const,
    {
      instance_id: text('instance_id').notNull(),
      record_id: bigint('record_id', { mode: 'number' }).notNull(),
      record_type: recordType('record_type').notNull()
    },
    (table) => {
      return [primaryKey({ columns: [table.instance_id, table.record_id] })]
    }
  )
}

import type { EntryRecord } from '@earendil-works/pi-durable'
import { isNotNull, sql } from 'drizzle-orm'
import { bigint, index, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'

export function createCentralPiEntries<const TPrefix extends string>(prefix: TPrefix) {
  return pgTable(
    `${prefix}_entries` as const,
    {
      instance_id: text('instance_id').notNull(),
      entry_id: bigint('entry_id', { mode: 'number' })
        .generatedAlwaysAs(sql`("record" ->> 'id')::bigint`)
        .notNull(),
      conversation_id: bigint('conversation_id', { mode: 'number' })
        .generatedAlwaysAs(sql`("record" ->> 'conversationId')::bigint`)
        .notNull(),
      head: bigint('head', { mode: 'number' }).generatedAlwaysAs(sql`("record" ->> 'head')::bigint`),
      commit_seq: bigint('commit_seq', { mode: 'number' }).notNull(),
      record: jsonb('record').$type<EntryRecord>().notNull()
    },
    (table) => {
      return [
        primaryKey({ columns: [table.instance_id, table.entry_id] }),
        index().on(table.instance_id, table.conversation_id, table.entry_id.desc()),
        index(`${prefix}_entries_heads_idx`)
          .on(table.instance_id, table.conversation_id, table.entry_id.desc())
          .where(isNotNull(table.head))
      ]
    }
  )
}

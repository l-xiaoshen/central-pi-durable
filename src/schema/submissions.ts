import type { SubmissionRecord } from '@earendil-works/pi-durable'
import { sql } from 'drizzle-orm'
import { bigint, index, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'

export function createCentralPiSubmissions<const TPrefix extends string>(prefix: TPrefix) {
  return pgTable(
    `${prefix}_submissions` as const,
    {
      instance_id: text('instance_id').notNull(),
      submission_id: bigint('submission_id', { mode: 'number' })
        .generatedAlwaysAs(sql`("record" ->> 'id')::bigint`)
        .notNull(),
      conversation_id: bigint('conversation_id', { mode: 'number' })
        .generatedAlwaysAs(sql`("record" ->> 'conversationId')::bigint`)
        .notNull(),
      request_id: text('request_id'),
      status: text('status')
        .$type<SubmissionRecord['status']>()
        .generatedAlwaysAs(sql`"record" ->> 'status'`)
        .notNull(),
      record: jsonb('record').$type<SubmissionRecord & { requestId?: never }>().notNull()
    },
    (table) => {
      return [
        primaryKey({ columns: [table.instance_id, table.submission_id] }),
        index().on(table.instance_id, table.conversation_id, table.request_id),
        index().on(table.instance_id, table.conversation_id, table.submission_id),
        index().on(table.instance_id, table.status, table.submission_id)
      ]
    }
  )
}

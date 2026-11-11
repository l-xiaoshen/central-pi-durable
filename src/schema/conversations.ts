import type { ConversationRecord } from '@earendil-works/pi-durable'
import { sql } from 'drizzle-orm'
import { bigint, index, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'

export function createCentralPiConversations<const TPrefix extends string>(prefix: TPrefix) {
  return pgTable(
    `${prefix}_conversations` as const,
    {
      instance_id: text('instance_id').notNull(),
      conversation_id: bigint('conversation_id', { mode: 'number' })
        .generatedAlwaysAs(sql`("record" ->> 'id')::bigint`)
        .notNull(),
      owner_conversation_id: bigint('owner_conversation_id', {
        mode: 'number'
      }).generatedAlwaysAs(sql`("record" #>> '{owner,conversationId}')::bigint`),
      owner_task_id: bigint('owner_task_id', {
        mode: 'number'
      }).generatedAlwaysAs(sql`("record" #>> '{owner,taskId}')::bigint`),
      record: jsonb('record').$type<ConversationRecord>().notNull()
    },
    (table) => {
      return [
        primaryKey({ columns: [table.instance_id, table.conversation_id] }),
        index().on(table.instance_id, table.owner_conversation_id, table.conversation_id),
        index().on(table.instance_id, table.owner_task_id, table.conversation_id)
      ]
    }
  )
}

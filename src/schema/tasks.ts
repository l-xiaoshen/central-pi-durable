import type { JsonValue } from '@earendil-works/chord/json'
import type { TaskRecord } from '@earendil-works/pi-durable'
import { sql } from 'drizzle-orm'
import { bigint, boolean, index, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
import { indexedRecord, indexedString } from './indexed_strings.js'

type StoredTask = TaskRecord<JsonValue, JsonValue, JsonValue>

export function createCentralPiTasks<const TPrefix extends string>(prefix: TPrefix) {
  return pgTable(
    `${prefix}_tasks` as const,
    {
      instance_id: text('instance_id').notNull(),
      task_id: bigint('task_id', { mode: 'number' })
        .generatedAlwaysAs(sql`("record" ->> 'id')::bigint`)
        .notNull(),
      conversation_id: bigint('conversation_id', { mode: 'number' })
        .generatedAlwaysAs(sql`("record" ->> 'conversationId')::bigint`)
        .notNull(),
      kind: indexedString('kind')
        .generatedAlwaysAs(sql`"record" -> 'kind'`)
        .notNull(),
      status: text('status')
        .$type<StoredTask['state']['status']>()
        .generatedAlwaysAs(sql`"record" #>> '{state,status}'`)
        .notNull(),
      abort_requested: boolean('abort_requested')
        .generatedAlwaysAs(sql`("record" ->> 'abortRequested')::boolean`)
        .notNull(),
      background: boolean('background')
        .generatedAlwaysAs(sql`("record" ->> 'background')::boolean`)
        .notNull(),
      record: indexedRecord('record').$type<StoredTask>().notNull()
    },
    (table) => {
      return [
        primaryKey({ columns: [table.instance_id, table.task_id] }),
        index().on(table.instance_id, table.status, table.task_id),
        index().on(table.instance_id, table.conversation_id, table.task_id),
        index().on(table.instance_id, table.kind, table.task_id),
        index().on(table.instance_id, table.abort_requested, table.task_id),
        index().on(table.instance_id, table.background, table.task_id)
      ]
    }
  )
}

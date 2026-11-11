import type { SubmissionRecord } from '@earendil-works/pi-durable'
import { sql } from 'drizzle-orm'
import { bigint, customType, index, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'

// Bind code units as bytes before a driver's text encoder can replace a lone surrogate.
const requestId = customType<{ data: string; driverData: Uint8Array }>({
  dataType: () => 'bytea',
  codec: 'bytea',
  toDriver(value) {
    const bytes = new Uint8Array(value.length * 2)
    const view = new DataView(bytes.buffer)
    for (let i = 0; i < value.length; i++) {
      view.setUint16(i * 2, value.charCodeAt(i), true)
    }
    return bytes
  },
  fromDriver(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    let value = ''
    for (let offset = 0; offset < view.byteLength; offset += 2) {
      value += String.fromCharCode(view.getUint16(offset, true))
    }
    return value
  }
})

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
      request_id: requestId('request_id'),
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

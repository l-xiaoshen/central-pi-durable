import type { Op } from '@earendil-works/chord/delta'
import type { DocumentRecord, JsonObject } from '@earendil-works/pi-durable'
import { isNull, sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  uniqueIndex
} from 'drizzle-orm/pg-core'
import { indexedRecord, indexedString } from './indexed_strings.js'

export function createCentralPiDocuments<const TPrefix extends string>(prefix: TPrefix) {
  return pgTable(
    `${prefix}_documents` as const,
    {
      instance_id: text('instance_id').notNull(),
      document_id: bigint('document_id', { mode: 'number' })
        .generatedAlwaysAs(sql`("record" ->> 'id')::bigint`)
        .notNull(),
      kind: indexedString('kind')
        .generatedAlwaysAs(sql`"record" -> 'kind'`)
        .notNull(),
      family: boolean('family')
        .generatedAlwaysAs(sql`"record" ? 'key'`)
        .notNull(),
      key_value: indexedString('key_value')
        .generatedAlwaysAs(sql`coalesce("record" -> 'key', '""'::jsonb)`)
        .notNull(),
      scope_kind: text('scope_kind')
        .$type<DocumentRecord['scope']['kind']>()
        .generatedAlwaysAs(sql`"record" #>> '{scope,kind}'`)
        .notNull(),
      owner_id: bigint('owner_id', { mode: 'number' })
        .generatedAlwaysAs(
          sql`case "record" #>> '{scope,kind}'
          when 'session' then 0
          when 'conversation' then ("record" #>> '{scope,conversationId}')::bigint
          when 'task' then ("record" #>> '{scope,taskId}')::bigint
        end`
        )
        .notNull(),
      created_at: bigint('created_at', { mode: 'number' })
        .generatedAlwaysAs(sql`("record" ->> 'createdAt')::bigint`)
        .notNull(),
      retired_at: bigint('retired_at', { mode: 'number' }).generatedAlwaysAs(sql`("record" ->> 'retiredAt')::bigint`),
      record: indexedRecord('record').$type<DocumentRecord>().notNull()
    },
    (table) => {
      return [
        primaryKey({ columns: [table.instance_id, table.document_id] }),
        uniqueIndex(`${prefix}_documents_current_address_idx`)
          .on(table.instance_id, table.kind, table.scope_kind, table.owner_id, table.family, table.key_value)
          .where(isNull(table.retired_at)),
        index(`${prefix}_documents_address_idx`).on(
          table.instance_id,
          table.kind,
          table.scope_kind,
          table.owner_id,
          table.family,
          table.key_value,
          table.created_at.desc(),
          table.retired_at
        ),
        index().on(table.instance_id, table.scope_kind, table.owner_id, table.document_id),
        index().on(table.instance_id, table.scope_kind, table.owner_id, table.kind, table.document_id)
      ]
    }
  )
}

export function createCentralPiDocumentRevisionKind<const TPrefix extends string>(prefix: TPrefix) {
  return pgEnum(`${prefix}_document_revision_kind`, ['base', 'delta'])
}

export function createCentralPiDocumentRevisions<const TPrefix extends string>(
  prefix: TPrefix,
  documents: ReturnType<typeof createCentralPiDocuments<TPrefix>>
) {
  const revisionKind = createCentralPiDocumentRevisionKind(prefix)

  return pgTable(
    `${prefix}_document_revisions` as const,
    {
      instance_id: text('instance_id').notNull(),
      document_id: bigint('document_id', { mode: 'number' }).notNull(),
      seq: bigint('seq', { mode: 'number' }).notNull(),
      kind: revisionKind('kind').notNull(),
      version: bigint('version', { mode: 'number' }).notNull(),
      content: jsonb('content').$type<JsonObject | readonly Op[]>().notNull()
    },
    (table) => {
      return [
        primaryKey({
          columns: [table.instance_id, table.document_id, table.seq]
        }),
        foreignKey({
          columns: [table.instance_id, table.document_id],
          foreignColumns: [documents.instance_id, documents.document_id]
        }).onDelete('cascade'),
        index().on(table.instance_id, table.document_id, table.kind, table.seq.desc())
      ]
    }
  )
}

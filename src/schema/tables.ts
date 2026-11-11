import type { PgTable } from 'drizzle-orm/pg-core'
import { createCentralPiConversations } from './conversations.js'
import { createCentralPiDocumentRevisions, createCentralPiDocuments } from './documents.js'
import { createCentralPiEntries } from './entries.js'
import { createCentralPiIdCounters } from './id_counters.js'
import { createCentralPiRecordIds } from './record_ids.js'
import { createCentralPiSubmissions } from './submissions.js'
import { createCentralPiTasks } from './tasks.js'

/** Construct the tables shared by runtime bindings and migration exports. */
export function createCentralPiTableDefinitions<const TPrefix extends string>(prefix: TPrefix) {
  const documents = createCentralPiDocuments(prefix)
  return {
    record_ids: createCentralPiRecordIds(prefix),
    id_counters: createCentralPiIdCounters(prefix),
    conversations: createCentralPiConversations(prefix),
    entries: createCentralPiEntries(prefix),
    tasks: createCentralPiTasks(prefix),
    submissions: createCentralPiSubmissions(prefix),
    documents,
    document_revisions: createCentralPiDocumentRevisions(prefix, documents)
  }
}

export function createCentralPiTables(prefix?: undefined): CentralPiTables<'central_pi'>
export function createCentralPiTables<const TPrefix extends string>(prefix: TPrefix): CentralPiTables<TPrefix>
export function createCentralPiTables<const TPrefix extends string>(
  prefix: TPrefix | undefined
): CentralPiTables<TPrefix> | CentralPiTables<'central_pi'>
export function createCentralPiTables(prefix = 'central_pi'): Record<string, PgTable> {
  const tables = createCentralPiTableDefinitions(prefix)

  // The overloads retain the specific table type for each prefixed key.
  return {
    [`${prefix}_record_ids`]: tables.record_ids,
    [`${prefix}_id_counters`]: tables.id_counters,
    [`${prefix}_conversations`]: tables.conversations,
    [`${prefix}_entries`]: tables.entries,
    [`${prefix}_tasks`]: tables.tasks,
    [`${prefix}_submissions`]: tables.submissions,
    [`${prefix}_documents`]: tables.documents,
    [`${prefix}_document_revisions`]: tables.document_revisions
  }
}

type TableDefinitions<TPrefix extends string> = ReturnType<typeof createCentralPiTableDefinitions<TPrefix>>

export type CentralPiTables<TPrefix extends string = string> = {
  [Name in keyof TableDefinitions<TPrefix> as `${TPrefix}_${Name}`]: TableDefinitions<TPrefix>[Name]
}

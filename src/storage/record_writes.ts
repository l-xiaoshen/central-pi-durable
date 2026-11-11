import type { Seq, StorageWrite } from '@earendil-works/pi-durable'
import { sql, type SQLWrapper } from 'drizzle-orm'
import type { CentralExecutor, StorageSchemas } from '../database.js'
import { createsDocument, isDocumentWrite } from './document_writes.js'
import { CommitRefusal } from './refusal.js'

type StoredRecordId = Pick<StorageSchemas['record_ids']['$inferSelect'], 'record_id' | 'record_type'>
type RecordType = StoredRecordId['record_type']
type OwnershipRow = StorageSchemas['record_ids']['$inferInsert']
type RecordRows = {
  conversations: StorageSchemas['conversations']['$inferInsert'][]
  entries: StorageSchemas['entries']['$inferInsert'][]
  tasks: StorageSchemas['tasks']['$inferInsert'][]
  submissions: StorageSchemas['submissions']['$inferInsert'][]
}

/**
 * Validate record commands, encode their rows, then build bulk SQL. Statements
 * execute only after the caller has also validated this batch's document writes.
 *
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L5978-L5982 Table writes carry complete record values.
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6000-L6005 Storage must preserve ID ownership and immutable conversation/entry creation.
 * @see https://www.postgresql.org/docs/18/sql-insert.html#SQL-ON-CONFLICT One ON CONFLICT DO UPDATE statement cannot affect the same target row twice.
 */
export function recordStatements(
  db: CentralExecutor,
  tables: StorageSchemas,
  instanceId: string,
  writes: readonly StorageWrite[],
  seq: Seq,
  stored: readonly StoredRecordId[]
): SQLWrapper[] {
  const ownership = collectNewOwnershipRows(writes, stored, instanceId)
  const rows = collectRecordRows(writes, instanceId, seq)
  return buildRecordStatements(db, tables, rows, ownership)
}

/** Validate ownership in write order and emit one row per newly occupied ID. */
function collectNewOwnershipRows(
  writes: readonly StorageWrite[],
  stored: readonly StoredRecordId[],
  instanceId: string
): OwnershipRow[] {
  const owners = new Map(stored.map(({ record_id, record_type }) => [record_id, record_type]))
  const rows: OwnershipRow[] = []
  for (const write of writes) {
    const record = writtenRecordId(write)
    if (record === undefined) {
      continue
    }
    const owner = owners.get(record.record_id)
    if (owner !== undefined) {
      assertCanReplace(record, owner)
      continue
    }
    owners.set(record.record_id, record.record_type)
    rows.push({ instance_id: instanceId, ...record })
  }
  return rows
}

export function writtenRecordId(write: StorageWrite): StoredRecordId | undefined {
  if (
    write.type === 'conversation' ||
    write.type === 'entry' ||
    write.type === 'task' ||
    write.type === 'submission'
  ) {
    return { record_id: write.value.id, record_type: write.type }
  }
  if (createsDocument(write)) {
    return { record_id: write.record.id, record_type: 'document' }
  }
  if (write.type === 'document.change' || write.type === 'document.retire') {
    return undefined
  }
  throw new Error('Unhandled record write', { cause: write satisfies never })
}

function assertCanReplace({ record_id: id, record_type: kind }: StoredRecordId, owner: RecordType): void {
  if (kind === owner && (kind === 'task' || kind === 'submission')) {
    return
  }
  throw new CommitRefusal(`ID ${id} already belongs to ${owner}`)
}

/** Encode validated commands as table rows; repeated mutable records keep their last value. */
function collectRecordRows(writes: readonly StorageWrite[], instanceId: string, seq: Seq): RecordRows {
  const conversations: RecordRows['conversations'] = []
  const entries: RecordRows['entries'] = []
  const tasks = new Map<number, StorageSchemas['tasks']['$inferInsert']>()
  const submissions = new Map<number, StorageSchemas['submissions']['$inferInsert']>()
  for (const write of writes) {
    if (write.type === 'conversation') {
      conversations.push({ instance_id: instanceId, record: write.value })
      continue
    }
    if (write.type === 'entry') {
      entries.push({ instance_id: instanceId, commit_seq: seq, record: write.value })
      continue
    }
    if (write.type === 'task') {
      tasks.set(write.value.id, { instance_id: instanceId, record: write.value })
      continue
    }
    if (write.type === 'submission') {
      const { requestId, ...record } = write.value
      submissions.set(record.id, { instance_id: instanceId, request_id: requestId, record })
      continue
    }
    if (isDocumentWrite(write)) {
      continue
    }
    throw new Error('Unhandled record write', { cause: write satisfies never })
  }
  return {
    conversations,
    entries,
    tasks: [...tasks.values()],
    submissions: [...submissions.values()]
  }
}

/** Build bulk inserts and replacements from the validated rows. */
function buildRecordStatements(
  db: CentralExecutor,
  tables: StorageSchemas,
  rows: RecordRows,
  ownership: OwnershipRow[]
): SQLWrapper[] {
  const statements: SQLWrapper[] = []
  if (ownership.length > 0) {
    statements.push(db.insert(tables.record_ids).values(ownership))
  }
  if (rows.conversations.length > 0) {
    statements.push(db.insert(tables.conversations).values(rows.conversations))
  }
  if (rows.entries.length > 0) {
    statements.push(db.insert(tables.entries).values(rows.entries))
  }
  if (rows.tasks.length > 0) {
    statements.push(
      db
        .insert(tables.tasks)
        .values(rows.tasks)
        .onConflictDoUpdate({
          target: [tables.tasks.instance_id, tables.tasks.task_id],
          set: { record: sql`excluded.record` }
        })
    )
  }
  if (rows.submissions.length > 0) {
    statements.push(
      db
        .insert(tables.submissions)
        .values(rows.submissions)
        .onConflictDoUpdate({
          target: [tables.submissions.instance_id, tables.submissions.submission_id],
          set: { record: sql`excluded.record`, request_id: sql`excluded.request_id` }
        })
    )
  }
  return statements
}

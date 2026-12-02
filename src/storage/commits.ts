import type { CommitResult, Seq, StorageWrite } from '@earendil-works/pi-durable'
import { and, eq, inArray, sql, type SQLWrapper } from 'drizzle-orm'
import type { CentralDatabase, CentralExecutor, StorageSchemas } from '../database.js'
import { documentActions, documentStatements, readCopySources, readDocumentMetadata } from './document_writes.js'
import { DocumentReads } from './DocumentReads.js'
import { recordStatements, writtenRecordId } from './record_writes.js'
import { CommitRefusal } from './refusal.js'

/**
 * A refusal commits the accepted prefix. SQL and corruption errors roll back
 * the transaction. Receipt callbacks run after commit.
 *
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6009-L6017 Batches are ordered, refusals preserve the prefix, and receipts follow durability.
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6060-L6062 Every batch's ownership, document, and copy checks run before its writes.
 */
export async function commit<TPrefix extends string>(
  database: CentralDatabase<TPrefix>,
  instanceId: string,
  batches: readonly (readonly StorageWrite[])[],
  receive: (index: number, seq: Seq) => void,
  observeId: (id: number) => void
): Promise<CommitResult> {
  if (batches.length === 0) {
    return { kind: 'stored', stored: 0 }
  }
  const { receipts, refused } = await database.db.transaction(async (tx) => {
    const receipts: { seq: Seq; highestId: number }[] = []
    for (const writes of batches) {
      try {
        receipts.push(await storeBatch(tx, database.schemas, instanceId, writes))
      } catch (error) {
        if (!(error instanceof CommitRefusal)) {
          throw error
        }
        return { receipts, refused: error }
      }
    }
    return { receipts, refused: undefined }
  })
  if (receipts.length > 0) {
    observeId(receipts.reduce((highest, receipt) => Math.max(highest, receipt.highestId), 1))
  }
  receipts.forEach(({ seq }, index) => receive(index, seq))
  if (refused !== undefined) {
    return { kind: 'refused', stored: receipts.length, refused }
  }
  return { kind: 'stored', stored: receipts.length }
}

/** Read, derive validated SQL, and store one batch against earlier batches' writes. */
async function storeBatch(
  tx: CentralExecutor,
  schemas: StorageSchemas,
  instanceId: string,
  writes: readonly StorageWrite[]
) {
  const ids = recordIds(writes)
  const actions = documentActions(writes)
  const documents = new DocumentReads(tx, instanceId, schemas)
  const [ownership, metadata, copies, sequence] = await Promise.all([
    readRecordIds(tx, schemas.record_ids, instanceId, ids),
    readDocumentMetadata(tx, schemas, instanceId, actions),
    readCopySources(documents, actions),
    tx.execute<{ seq: string | number }>(
      sql`select nextval(quote_ident(${schemas.commit_seq.seqName})::regclass) as seq`,
      'objects'
    )
  ])
  const seq = Number(sequence[0]!.seq) as Seq
  const statements = [
    ...recordStatements(tx, schemas, instanceId, writes, seq, ownership),
    ...documentStatements(tx, schemas, instanceId, actions, metadata, copies, seq)
  ]
  await executeWrites(tx, statements)
  return { seq, highestId: ids.reduce((highest, id) => Math.max(highest, id), 1) }
}

function recordIds(writes: readonly StorageWrite[]): number[] {
  const ids = new Set<number>()
  for (const write of writes) {
    const record = writtenRecordId(write)
    if (record !== undefined) {
      ids.add(record.record_id)
    }
  }
  return [...ids]
}

async function readRecordIds(
  tx: CentralExecutor,
  records: StorageSchemas['record_ids'],
  instanceId: string,
  ids: number[]
) {
  if (ids.length === 0) {
    return []
  }
  return await tx
    .select({ record_id: records.record_id, record_type: records.record_type })
    .from(records)
    .where(and(eq(records.instance_id, instanceId), inArray(records.record_id, ids)))
}

/** Submit in order and await every result before the transaction commits or rolls back. */
async function executeWrites(db: CentralExecutor, statements: readonly SQLWrapper[]): Promise<void> {
  const results = await Promise.allSettled(statements.map((statement) => db.execute(statement)))
  for (const result of results) {
    if (result.status === 'rejected') {
      throw result.reason
    }
  }
}

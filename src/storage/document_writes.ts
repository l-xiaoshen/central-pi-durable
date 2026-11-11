import {
  StorageRequestError,
  type DocumentContent,
  type DocumentCopySource,
  type DocumentCreate,
  type DocumentId,
  type DocumentRecord,
  type Seq,
  type StorageWrite
} from '@earendil-works/pi-durable'
import { and, desc, eq, inArray, isNull, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import type { CentralExecutor, StorageSchemas } from '../database.js'
import { documentAddressFilter, documentAddressKey, isCurrentOnly } from './document_address.js'
import { materializeDocumentRows, type DocumentReadRow, type DocumentReads } from './DocumentReads.js'
import { CommitRefusal } from './refusal.js'

type DocumentContentWrite = Extract<
  StorageWrite,
  { type: 'document.create' | 'document.copy' | 'document.change' }
>
type DocumentAction = {
  command?: DocumentContentWrite
  retire: boolean
}
type DocumentMetadata = { record: DocumentRecord; version: number | null }
type CopySourceRows = ReadonlyMap<string, readonly DocumentReadRow[]>
type DocumentRows = {
  created: StorageSchemas['documents']['$inferInsert'][]
  retired: DocumentId[]
  cleared: DocumentId[]
  revisions: StorageSchemas['document_revisions']['$inferInsert'][]
}

/** Keep one native content command and its independent retirement, regardless of input order. */
export function documentActions(writes: readonly StorageWrite[]): Map<DocumentId, DocumentAction> {
  const actions = new Map<DocumentId, DocumentAction>()
  for (const write of writes) {
    if (!isDocumentWrite(write)) {
      continue
    }
    let id: DocumentId
    if (createsDocument(write)) {
      id = write.record.id
    } else {
      id = write.id
    }
    let action = actions.get(id)
    if (action === undefined) {
      action = { retire: false }
      actions.set(id, action)
    }
    if (write.type === 'document.retire') {
      if (action.retire) {
        throw new CommitRefusal(`Document ${id} is retired more than once`)
      }
      action.retire = true
      continue
    }
    if (action.command !== undefined) {
      throw new CommitRefusal(`Document ${id} has more than one content command`)
    }
    action.command = write
  }
  return actions
}

export function isDocumentWrite(write: StorageWrite) {
  return createsDocument(write) || write.type === 'document.change' || write.type === 'document.retire'
}

export function createsDocument(write: StorageWrite | undefined) {
  return write?.type === 'document.create' || write?.type === 'document.copy'
}

/** Read each distinct source once and group its revisions for the copies that use it. */
export async function readCopySources(
  documents: DocumentReads,
  actions: ReadonlyMap<DocumentId, DocumentAction>
): Promise<CopySourceRows> {
  const points = new Map<string, DocumentCopySource>()
  for (const { command } of actions.values()) {
    if (command?.type !== 'document.copy') {
      continue
    }
    points.set(copySourceKey(command.source), command.source)
  }
  const keys = [...points.keys()]
  const rows = await documents.readRows([...points.values()])
  return Map.groupBy(rows, (row) => keys[row.index]!)
}

function copySourceKey(source: DocumentCopySource): string {
  return JSON.stringify([source.id, source.at])
}

/**
 * Read document lifetimes, occupied target addresses, and delta versions for this batch.
 *
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6009-L6013 Each batch must be checked against the state earlier batches left.
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6138-L6139 Delta version transitions require a base, so delta validation needs the stored version.
 */
export async function readDocumentMetadata(
  db: CentralExecutor,
  tables: StorageSchemas,
  instanceId: string,
  actions: ReadonlyMap<DocumentId, DocumentAction>
): Promise<DocumentMetadata[]> {
  const { documents } = tables
  const selected = documentMetadataFilter(documents, actions)
  if (selected === undefined) {
    return []
  }
  return db
    .select({
      record: documents.record,
      version: documentVersionQuery(db, tables, actions)
    })
    .from(documents)
    .where(and(eq(documents.instance_id, instanceId), selected))
}

function documentMetadataFilter(
  documents: StorageSchemas['documents'],
  actions: ReadonlyMap<DocumentId, DocumentAction>
) {
  const ids: DocumentId[] = []
  const addresses = new Map<string, SQL>()
  for (const [id, action] of actions) {
    const command = action.command
    if (!createsDocument(command)) {
      ids.push(id)
      continue
    }
    if (action.retire) {
      continue
    }
    addresses.set(documentAddressKey(command.record), documentAddressFilter(documents, command.record))
  }
  let selectedIds: SQL | undefined
  let selectedAddresses: SQL | undefined
  if (ids.length > 0) {
    selectedIds = inArray(documents.document_id, ids)
  }
  if (addresses.size > 0) {
    selectedAddresses = and(isNull(documents.retired_at), or(...addresses.values()))
  }
  return or(selectedIds, selectedAddresses)
}

function documentVersionQuery(
  db: CentralExecutor,
  tables: StorageSchemas,
  actions: ReadonlyMap<DocumentId, DocumentAction>
) {
  const { documents, document_revisions: revisions } = tables
  const deltaIds: DocumentId[] = []
  for (const [id, action] of actions) {
    if (requiresStoredDocumentVersion(action)) {
      deltaIds.push(id)
    }
  }
  if (deltaIds.length === 0) {
    return sql<null>`null`.as('version')
  }
  return db
    .select({ version: revisions.version })
    .from(revisions)
    .where(
      and(
        inArray(documents.document_id, deltaIds),
        eq(revisions.instance_id, documents.instance_id),
        eq(revisions.document_id, documents.document_id)
      )
    )
    .orderBy(desc(revisions.seq))
    .limit(1)
    .as('version')
}

function requiresStoredDocumentVersion(action: DocumentAction): boolean {
  return action.command?.type === 'document.change' && action.command.content.kind === 'delta'
}

/**
 * Check document lifetimes, copies, versions, and the resulting set of current
 * addresses before issuing any writes.
 *
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L1353-L1362 Incarnation IDs, logical addresses, and half-open lifetimes define valid document targets.
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6078-L6083 Copy sources use pre-batch state and cannot be changed by that batch.
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6134-L6139 Content/retirement order, address replacement, and delta version boundaries constrain the final batch state.
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6060-L6062 All document checks and copy resolution precede this batch's writes.
 */
export function documentStatements(
  db: CentralExecutor,
  tables: StorageSchemas,
  instanceId: string,
  actions: ReadonlyMap<DocumentId, DocumentAction>,
  metadata: readonly DocumentMetadata[],
  copies: CopySourceRows,
  seq: Seq
): SQLWrapper[] {
  if (actions.size === 0) {
    return []
  }
  const rows = collectDocumentRows(instanceId, actions, metadata, copies, seq)
  assertDocumentAddresses(metadata, rows.created, rows.retired)
  return buildDocumentStatements(db, tables, instanceId, rows, seq)
}

function collectDocumentRows(
  instanceId: string,
  actions: ReadonlyMap<DocumentId, DocumentAction>,
  metadata: readonly DocumentMetadata[],
  copies: CopySourceRows,
  seq: Seq
): DocumentRows {
  const records = new Map(metadata.map((value) => [value.record.id, value]))
  const rows: DocumentRows = { created: [], retired: [], cleared: [], revisions: [] }
  for (const [id, action] of actions) {
    const command = action.command
    const content = resolveDocumentContent(command, actions, copies)
    const isCreation = createsDocument(command)
    let record: DocumentRecord
    if (isCreation) {
      record = createdDocumentRecord(command.record, action.retire, seq)
      rows.created.push({ instance_id: instanceId, record })
    } else {
      record = existingDocumentRecord(id, content, records)
      if (action.retire) {
        rows.retired.push(id)
      }
    }
    if (isCurrentOnly(record)) {
      if (!isCreation && (action.retire || content?.kind === 'base')) {
        rows.cleared.push(id)
      }
      if (action.retire) {
        continue
      }
    }
    if (content === undefined) {
      continue
    }
    rows.revisions.push({
      instance_id: instanceId,
      document_id: id,
      seq,
      kind: content.kind,
      version: content.version,
      content: revisionContent(content)
    })
  }
  return rows
}

function existingDocumentRecord(
  id: DocumentId,
  content: DocumentContent | undefined,
  records: ReadonlyMap<DocumentId, DocumentMetadata>
): DocumentRecord {
  const existing = records.get(id)
  if (existing === undefined) {
    throw new CommitRefusal(`Unknown document: ${id}`)
  }
  if (existing.record.retiredAt !== undefined) {
    throw new CommitRefusal(`Document ${id} is retired`)
  }
  if (content?.kind === 'delta') {
    if (existing.version === null) {
      throw new CommitRefusal(`Document ${id} delta has no base`)
    }
    if (existing.version !== content.version) {
      throw new CommitRefusal(`Document ${id} version transition requires a base`)
    }
  }
  return existing.record
}

function createdDocumentRecord(create: DocumentCreate, retire: boolean, seq: Seq): DocumentRecord {
  const record = { ...create, createdAt: seq }
  if (retire) {
    return { ...record, retiredAt: seq }
  }
  return record
}

function resolveDocumentContent(
  command: DocumentContentWrite | undefined,
  actions: ReadonlyMap<DocumentId, DocumentAction>,
  copies: CopySourceRows
): DocumentContent | undefined {
  if (command === undefined) {
    return undefined
  }
  if (command.type === 'document.create' || command.type === 'document.change') {
    return command.content
  }
  if (command.type === 'document.copy') {
    const { record, source } = command
    if (actions.has(source.id)) {
      throw new CommitRefusal(`Document copy ${record.id} source is changed in the copy batch`)
    }
    try {
      const stored = materializeDocumentRows(source.at, copies.get(copySourceKey(source)) ?? [])
      if (stored === undefined) {
        throw new CommitRefusal(`Fork source document ${source.id} cannot be read`)
      }
      if (!isCompatibleCopySource(stored.record, record)) {
        throw new CommitRefusal(`Fork source document ${source.id} does not match the copied record`)
      }
      return { kind: 'base', version: stored.version, value: stored.value }
    } catch (error) {
      if (error instanceof StorageRequestError) {
        throw new CommitRefusal(error.message)
      }
      throw error
    }
  }
  throw new Error('Unhandled document command', { cause: command satisfies never })
}

function isCompatibleCopySource(source: DocumentRecord, target: DocumentCreate): boolean {
  if (source.scope.kind !== 'conversation') {
    return false
  }
  if (target.scope.kind !== 'conversation') {
    return false
  }
  return (
    source.kind === target.kind &&
    source.key === target.key &&
    source.history === target.history &&
    source.fork === target.fork
  )
}

/** Retiring records release their addresses before any new current records claim them. */
function assertDocumentAddresses(
  metadata: readonly DocumentMetadata[],
  created: readonly StorageSchemas['documents']['$inferInsert'][],
  retired: readonly DocumentId[]
): void {
  const retiring = new Set(retired)
  const occupied = new Set<string>()
  for (const { record } of metadata) {
    if (remainsCurrentDocument(record, retiring)) {
      occupied.add(documentAddressKey(record))
    }
  }
  for (const { record } of created) {
    if (record.retiredAt !== undefined) {
      continue
    }
    const address = documentAddressKey(record)
    if (occupied.has(address)) {
      throw new CommitRefusal('Document address already has a current incarnation')
    }
    occupied.add(address)
  }
}

function remainsCurrentDocument(record: DocumentRecord, retiring: ReadonlySet<DocumentId>): boolean {
  return record.retiredAt === undefined && !retiring.has(record.id)
}

function buildDocumentStatements(
  db: CentralExecutor,
  tables: StorageSchemas,
  instanceId: string,
  rows: DocumentRows,
  seq: Seq
): SQLWrapper[] {
  const { documents, document_revisions: revisions } = tables
  const statements: SQLWrapper[] = []
  // Release addresses before inserting replacements, and insert records before their revisions.
  if (rows.retired.length > 0) {
    statements.push(
      db
        .update(documents)
        .set({ record: sql`${documents.record} || jsonb_build_object('retiredAt', ${seq}::bigint)` })
        .where(and(eq(documents.instance_id, instanceId), inArray(documents.document_id, rows.retired)))
    )
  }
  if (rows.cleared.length > 0) {
    statements.push(
      db
        .delete(revisions)
        .where(and(eq(revisions.instance_id, instanceId), inArray(revisions.document_id, rows.cleared)))
    )
  }
  if (rows.created.length > 0) {
    statements.push(db.insert(documents).values(rows.created))
  }
  if (rows.revisions.length > 0) {
    statements.push(db.insert(revisions).values(rows.revisions))
  }
  return statements
}

function revisionContent(content: DocumentContent) {
  if (content.kind === 'base') {
    return content.value
  }
  if (content.kind === 'delta') {
    return content.ops
  }
  throw new Error('Unhandled document content', { cause: content satisfies never })
}

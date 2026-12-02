import { applyImmutableBatches, type Op } from '@earendil-works/chord/delta'
import {
  type Cursor,
  type DocumentAddress,
  type DocumentCopySource,
  type DocumentId,
  type DocumentPoint,
  type DocumentQuery,
  type DocumentRecord,
  type JsonObject,
  type Page,
  StorageRequestError,
  type StoredDocument
} from '@earendil-works/pi-durable'
import { and, asc, desc, eq, gte, lte, sql, type SQL } from 'drizzle-orm'
import { matchesStoredText, type CentralExecutor, type StorageSchemas } from '../database.js'
import {
  documentAddressFilter,
  documentLifetimeFilter,
  isAliveAt,
  isCurrentOnly,
  scopeColumns
} from './document_address.js'
import { page, scanPredicate, scanStart } from './scan.js'

export type DocumentReadRow = {
  readonly record: DocumentRecord
  readonly kind: StorageSchemas['document_revisions']['$inferSelect']['kind'] | null
  readonly version: number | null
  readonly content: StorageSchemas['document_revisions']['$inferSelect']['content'] | null
}

export class DocumentReads {
  constructor(
    private readonly db: CentralExecutor,
    private readonly instanceId: string,
    private readonly tables: StorageSchemas
  ) {}

  async findDocument(address: DocumentAddress, at: DocumentPoint): Promise<DocumentRecord | undefined> {
    const { documents } = this.tables
    const [row] = await this.db
      .select({ record: documents.record })
      .from(documents)
      .where(
        and(
          eq(documents.instance_id, this.instanceId),
          documentAddressFilter(documents, address),
          documentLifetimeFilter(documents, at)
        )
      )
      .orderBy(desc(documents.created_at))
      .limit(1)
    return row?.record
  }

  /** Read the record, latest base, and ordered deltas from one PostgreSQL statement snapshot. */
  async document(id: DocumentId, at: DocumentPoint): Promise<StoredDocument | undefined> {
    const rows = await this.readRows([{ id, at }])
    return materializeDocumentRows(at, rows)
  }

  /** Read a batch of document points in one statement; missing documents produce no rows. */
  async readRows(points: readonly DocumentCopySource[]) {
    if (points.length === 0) {
      return []
    }
    const { documents, document_revisions: revisions } = this.tables
    const requested = requestedDocumentRows(points)
    const upperSeq = sql<number>`requested_documents.upper_seq`
    const revisionFilter = and(
      eq(revisions.instance_id, this.instanceId),
      eq(revisions.document_id, documents.document_id),
      lte(revisions.seq, upperSeq)
    )!
    const latestBase = this.selectLatestBase(revisionFilter)
    const requestIndex = sql<number>`requested_documents.request_index`.mapWith(Number)
    return this.db
      .select({
        index: requestIndex.as('index'),
        record: documents.record,
        kind: revisions.kind,
        version: revisions.version,
        content: revisions.content
      })
      .from(requested)
      .innerJoin(
        documents,
        and(
          eq(documents.instance_id, this.instanceId),
          eq(documents.document_id, sql`requested_documents.document_id`)
        )
      )
      .leftJoinLateral(latestBase, sql`true`)
      .leftJoin(revisions, and(revisionFilter, gte(revisions.seq, latestBase.seq)))
      .orderBy(asc(requestIndex), asc(revisions.seq))
  }

  private selectLatestBase(revisionFilter: SQL) {
    const { document_revisions: revisions } = this.tables
    return this.db
      .select({ seq: revisions.seq })
      .from(revisions)
      .where(and(revisionFilter, eq(revisions.kind, 'base')))
      .orderBy(desc(revisions.seq))
      .limit(1)
      .as('latest_base')
  }

  async scanDocuments(
    query: DocumentQuery,
    limit: number,
    cursor: Cursor | undefined
  ): Promise<Page<DocumentRecord, Cursor>> {
    const { documents } = this.tables
    const scope = scopeColumns(query.scope)
    const start = scanStart('ascending', cursor, 'ascending')
    const clauses = [
      eq(documents.instance_id, this.instanceId),
      eq(documents.scope_kind, scope.scopeKind),
      eq(documents.owner_id, scope.ownerId),
      scanPredicate(documents.document_id, start)
    ]
    if (query.kind !== undefined) {
      clauses.push(matchesStoredText(documents.kind, query.kind))
    }
    clauses.push(documentLifetimeFilter(documents, query.at))
    const rows = await this.db
      .select({ record: documents.record })
      .from(documents)
      .where(and(...clauses))
      .orderBy(asc(documents.document_id))
      .limit(limit + 1)
    return page(
      rows.map((row) => row.record),
      limit,
      'ascending'
    )
  }
}

/** Encode each requested document ID and historical cutoff as one SQL input row. */
function requestedDocumentRows(points: readonly DocumentCopySource[]): SQL {
  const rows = points.map((point, index) => {
    let upper = Number.MAX_SAFE_INTEGER
    if (point.at !== 'current') {
      upper = point.at
    }
    return sql`(${index}::integer, ${point.id}::bigint, ${upper}::bigint)`
  })
  return sql`(values ${sql.join(rows, sql`, `)}) as requested_documents(request_index, document_id,
    upper_seq)`
}

/**
 * Reconstruct one detached value from the selected base and ordered delta tail.
 * Reading an unsupported point is a request error. A missing base or incompatible
 * delta version inside the document's lifetime indicates corrupt stored content.
 *
 * @see https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6120-L6132 Select the applicable base and ordered tail, return detached state, and distinguish absent/unsupported/corrupt content.
 */
export function materializeDocumentRows(
  at: DocumentPoint,
  rows: readonly DocumentReadRow[]
): StoredDocument | undefined {
  const row = rows[0]
  if (row === undefined) {
    return undefined
  }
  const record = row.record
  if (!supportsDocumentReadPoint(record, at)) {
    throw new StorageRequestError(`Document ${record.id} does not retain historical content`)
  }
  if (!isAliveAt(record, at)) {
    return undefined
  }
  if (!isDocumentBaseRevision(row)) {
    throw new Error(`Document ${record.id} is missing a required base`)
  }
  const deltas = documentDeltaTail(record.id, row.version, rows.slice(1))
  // Multiple copies can share these rows; replay must not mutate their base.
  const value = applyImmutableBatches(row.content as JsonObject, deltas)
  return { record, version: row.version, value, deltasSinceBase: rows.length - 1 }
}

function supportsDocumentReadPoint(record: DocumentRecord, at: DocumentPoint): boolean {
  if (at === 'current') {
    return true
  }
  return !isCurrentOnly(record)
}

function isDocumentBaseRevision(row: DocumentReadRow): row is DocumentReadRow & { kind: 'base'; version: number } {
  return row.kind === 'base' && row.version !== null
}

function documentDeltaTail(id: DocumentId, version: number, rows: readonly DocumentReadRow[]): (readonly Op[])[] {
  return rows.map((revision) => {
    if (!isDeltaForVersion(revision, version)) {
      throw new Error(`Document ${id} crosses a stored version boundary without a base`)
    }
    return revision.content as readonly Op[]
  })
}

function isDeltaForVersion(revision: DocumentReadRow, version: number): boolean {
  return revision.kind === 'delta' && revision.version === version
}

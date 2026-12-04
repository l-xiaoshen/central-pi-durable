import type { Context } from '@earendil-works/chord/context'
import type {
  ConversationId,
  CommitResult,
  ConversationQuery,
  Cursor,
  DocumentAddress,
  DocumentId,
  DocumentPoint,
  DocumentQuery,
  EntryId,
  EntryQuery,
  Id,
  Seq,
  Storage,
  StorageWrite,
  SubmissionId,
  SubmissionQuery,
  TaskId,
  TaskQuery
} from '@earendil-works/pi-durable'
import { isWellFormedTextWithoutNul, type CentralDatabase } from './database.js'
import { commit } from './storage/commits.js'
import { DocumentReads } from './storage/DocumentReads.js'
import { EntryReads } from './storage/EntryReads.js'
import { IdMinter } from './storage/IdMinter.js'
import { RecordReads } from './storage/RecordReads.js'

const closedInstances = new WeakSet<Storage>()

export interface CentralStorageOptions {
  readonly idSlotSize?: number
}

/** A single harness's namespace over a caller-owned PostgreSQL database. */
export class CentralStorage<TPrefix extends string = string> implements Storage {
  private readonly records: RecordReads
  private readonly entries: EntryReads
  private readonly documents: DocumentReads
  private readonly ids: IdMinter
  private readonly sequences: IdMinter
  private pendingCommit: Promise<void> = Promise.resolve()

  constructor(
    private readonly database: CentralDatabase<TPrefix>,
    readonly instanceId: string,
    options: CentralStorageOptions = {}
  ) {
    if (!isWellFormedTextWithoutNul(instanceId)) {
      throw new RangeError('Storage instance ID must be well-formed Unicode without NUL')
    }
    this.ids = new IdMinter(database, instanceId, 'record', options.idSlotSize)
    this.sequences = new IdMinter(database, instanceId, 'commit', options.idSlotSize)
    this.records = new RecordReads(database.db, instanceId, database.schemas)
    this.entries = new EntryReads(database.db, instanceId, database.schemas)
    this.documents = new DocumentReads(database.db, instanceId, database.schemas)
  }

  @assertOpen
  commit(
    batches: readonly (readonly StorageWrite[])[],
    receive: (index: number, seq: Seq) => void,
    _context: Context
  ): Promise<CommitResult> {
    // A slot reserved inside a transaction can only be reused after that transaction commits.
    const result = this.pendingCommit.then(() =>
      commit(this.database, this.instanceId, batches, receive, this.ids, this.sequences)
    )
    this.pendingCommit = result.then(
      () => undefined,
      () => this.sequences.discardSlot()
    )
    return result
  }

  @assertOpen
  async mintId<I extends Id<string>>(): Promise<I> {
    return (await this.ids.mint()) as I
  }

  @assertOpen
  conversation(id: ConversationId, _context: Context) {
    return this.records.conversation(id)
  }

  @assertOpen
  scanConversations(query: ConversationQuery, limit: number, cursor: Cursor | undefined, _context: Context) {
    return this.records.scanConversations(query, limit, cursor)
  }

  entry(id: EntryId, context: Context): ReturnType<EntryReads['entry']>
  entry(conversationId: ConversationId, id: EntryId, context: Context): ReturnType<EntryReads['entry']>
  @assertOpen
  entry(idOrConversationId: EntryId | ConversationId, idOrContext: EntryId | Context, context?: Context) {
    if (context === undefined) {
      return this.entries.entry(idOrConversationId as EntryId)
    }
    return this.entries.visibleEntry(idOrConversationId as ConversationId, idOrContext as EntryId)
  }

  @assertOpen
  findLatestHeadMarker(
    conversationId: ConversationId,
    atOrBeforeEntryId: EntryId | undefined,
    _context: Context
  ) {
    return this.entries.findLatestHeadMarker(conversationId, atOrBeforeEntryId)
  }

  @assertOpen
  scanEntries(query: EntryQuery, limit: number, cursor: Cursor | undefined, _context: Context) {
    return this.entries.scanEntries(query, limit, cursor)
  }

  @assertOpen
  task(id: TaskId, _context: Context) {
    return this.records.task(id)
  }

  @assertOpen
  scanTasks(query: TaskQuery, limit: number, cursor: Cursor | undefined, _context: Context) {
    return this.records.scanTasks(query, limit, cursor)
  }

  @assertOpen
  submission(id: SubmissionId, _context: Context) {
    return this.records.submission(id)
  }

  @assertOpen
  scanSubmissions(query: SubmissionQuery, limit: number, cursor: Cursor | undefined, _context: Context) {
    return this.records.scanSubmissions(query, limit, cursor)
  }

  @assertOpen
  submissionByRequest(conversationId: ConversationId, requestId: string, _context: Context) {
    return this.records.submissionByRequest(conversationId, requestId)
  }

  @assertOpen
  findDocument(address: DocumentAddress, at: DocumentPoint, _context: Context) {
    return this.documents.findDocument(address, at)
  }

  @assertOpen
  document(id: DocumentId, at: DocumentPoint, _context: Context) {
    return this.documents.document(id, at)
  }

  @assertOpen
  scanDocuments(query: DocumentQuery, limit: number, cursor: Cursor | undefined, _context: Context) {
    return this.documents.scanDocuments(query, limit, cursor)
  }

  async close(_context: Context): Promise<void> {
    closedInstances.add(this)
    await this.pendingCommit
  }
}

function assertOpen<This extends Storage, Method extends (this: This, ...args: never[]) => Promise<unknown>>(
  method: Method,
  _context: ClassMethodDecoratorContext<This>
): Method {
  // Forward the call while retaining its overloads and generic return type.
  return async function (this: This, ...args: Parameters<Method>) {
    if (closedInstances.has(this)) {
      throw new Error('CentralStorage is closed')
    }
    return method.apply(this, args)
  } as Method
}

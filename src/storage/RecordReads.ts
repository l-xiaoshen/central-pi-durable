import type { JsonValue } from '@earendil-works/chord/json'
import type {
  ConversationId,
  ConversationQuery,
  ConversationRecord,
  Cursor,
  Page,
  SubmissionId,
  SubmissionQuery,
  SubmissionRecord,
  TaskId,
  TaskQuery,
  TaskRecord
} from '@earendil-works/pi-durable'
import { and, eq } from 'drizzle-orm'
import { matchesStoredText, type CentralExecutor, type StorageSchemas } from '../database.js'
import { page, scanOrder, scanPredicate, scanStart } from './scan.js'

type StoredTask = TaskRecord<JsonValue, JsonValue, JsonValue>

export class RecordReads {
  constructor(
    private readonly db: CentralExecutor,
    private readonly instanceId: string,
    private readonly tables: StorageSchemas
  ) {}

  async conversation(id: ConversationId): Promise<ConversationRecord | undefined> {
    const { conversations } = this.tables
    const [row] = await this.db
      .select({ record: conversations.record })
      .from(conversations)
      .where(and(eq(conversations.instance_id, this.instanceId), eq(conversations.conversation_id, id)))
      .limit(1)
    return row?.record
  }

  async scanConversations(
    query: ConversationQuery,
    limit: number,
    cursor: Cursor | undefined
  ): Promise<Page<ConversationRecord, Cursor>> {
    const { conversations } = this.tables
    const start = scanStart(query.order, cursor, 'ascending')
    const clauses = [
      eq(conversations.instance_id, this.instanceId),
      scanPredicate(conversations.conversation_id, start)
    ]
    if (query.ownerConversationId !== undefined) {
      clauses.push(eq(conversations.owner_conversation_id, query.ownerConversationId))
    }
    if (query.ownerTaskId !== undefined) {
      clauses.push(eq(conversations.owner_task_id, query.ownerTaskId))
    }
    const rows = await this.db
      .select({ record: conversations.record })
      .from(conversations)
      .where(and(...clauses))
      .orderBy(scanOrder(conversations.conversation_id, start.order))
      .limit(limit + 1)
    return page(
      rows.map((row) => row.record),
      limit,
      start.order
    )
  }

  async task(id: TaskId): Promise<StoredTask | undefined> {
    const { tasks } = this.tables
    const [row] = await this.db
      .select({ record: tasks.record })
      .from(tasks)
      .where(and(eq(tasks.instance_id, this.instanceId), eq(tasks.task_id, id)))
      .limit(1)
    return row?.record
  }

  async scanTasks(query: TaskQuery, limit: number, cursor: Cursor | undefined): Promise<Page<StoredTask, Cursor>> {
    const { tasks } = this.tables
    const start = scanStart(query.order, cursor, 'ascending')
    const clauses = [eq(tasks.instance_id, this.instanceId), scanPredicate(tasks.task_id, start)]
    if (query.conversationId !== undefined) {
      clauses.push(eq(tasks.conversation_id, query.conversationId))
    }
    if (query.kind !== undefined) {
      clauses.push(matchesStoredText(tasks.kind, query.kind))
    }
    if (query.status !== undefined) {
      clauses.push(eq(tasks.status, query.status))
    }
    if (query.abortRequested !== undefined) {
      clauses.push(eq(tasks.abort_requested, query.abortRequested))
    }
    if (query.background !== undefined) {
      clauses.push(eq(tasks.background, query.background))
    }
    const rows = await this.db
      .select({ record: tasks.record })
      .from(tasks)
      .where(and(...clauses))
      .orderBy(scanOrder(tasks.task_id, start.order))
      .limit(limit + 1)
    return page(
      rows.map((row) => row.record),
      limit,
      start.order
    )
  }

  async submission(id: SubmissionId): Promise<SubmissionRecord | undefined> {
    const { submissions } = this.tables
    const [row] = await this.selectSubmissions()
      .where(and(eq(submissions.instance_id, this.instanceId), eq(submissions.submission_id, id)))
      .limit(1)
    return row && submissionRecord(row)
  }

  async scanSubmissions(
    query: SubmissionQuery,
    limit: number,
    cursor: Cursor | undefined
  ): Promise<Page<SubmissionRecord, Cursor>> {
    const { submissions } = this.tables
    const start = scanStart(query.order, cursor, 'ascending')
    const clauses = [eq(submissions.instance_id, this.instanceId), scanPredicate(submissions.submission_id, start)]
    if (query.conversationId !== undefined) {
      clauses.push(eq(submissions.conversation_id, query.conversationId))
    }
    if (query.status !== undefined) {
      clauses.push(eq(submissions.status, query.status))
    }
    const rows = await this.selectSubmissions()
      .where(and(...clauses))
      .orderBy(scanOrder(submissions.submission_id, start.order))
      .limit(limit + 1)
    return page(rows.map(submissionRecord), limit, start.order)
  }

  async submissionByRequest(conversationId: ConversationId, requestId: string): Promise<SubmissionRecord | undefined> {
    const { submissions } = this.tables
    const [row] = await this.selectSubmissions()
      .where(
        and(
          eq(submissions.instance_id, this.instanceId),
          eq(submissions.conversation_id, conversationId),
          matchesStoredText(submissions.request_id, requestId)
        )
      )
      .limit(1)
    return row && submissionRecord(row)
  }

  private selectSubmissions() {
    const { submissions } = this.tables
    return this.db.select({ record: submissions.record, request_id: submissions.request_id }).from(submissions)
  }
}

function submissionRecord(
  row: Pick<StorageSchemas['submissions']['$inferSelect'], 'record' | 'request_id'>
): SubmissionRecord {
  if (row.request_id === null) {
    return row.record
  }
  return { ...row.record, requestId: row.request_id }
}

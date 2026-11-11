import {
  type ConversationId,
  type Cursor,
  type EntryId,
  type EntryQuery,
  type EntryRecord,
  type Page,
  type ScanOrder,
  type Seq,
  StorageRequestError
} from '@earendil-works/pi-durable'
import { and, asc, desc, eq, gte, isNotNull, lte, sql, type SQLWrapper } from 'drizzle-orm'
import type { CentralExecutor, StorageSchemas } from '../database.js'
import { page, scanOrder, scanStart, type ScanStart } from './scan.js'

interface EntrySelection {
  entryId?: EntryId
  minEntryId?: number
  maxEntryId?: number
  headMarkersOnly?: boolean
  order: ScanOrder
  limit: number
}

type VisibleEntryRow = { record: EntryRecord | null; seq: number | null }

export class EntryReads {
  constructor(
    private readonly db: CentralExecutor,
    private readonly instanceId: string,
    private readonly tables: StorageSchemas
  ) {}

  async entry(id: EntryId): Promise<{ readonly entry: EntryRecord; readonly commitSeq: Seq } | undefined> {
    const { entries } = this.tables
    const [row] = await this.db
      .select({ entry: entries.record, commitSeq: entries.commit_seq })
      .from(entries)
      .where(and(eq(entries.instance_id, this.instanceId), eq(entries.entry_id, id)))
    if (row === undefined) {
      return undefined
    }
    return { entry: row.entry, commitSeq: row.commitSeq as Seq }
  }

  async visibleEntry(conversationId: ConversationId, id: EntryId): ReturnType<EntryReads['entry']> {
    const [row] = await this.visibleEntries(conversationId, { entryId: id, order: 'descending', limit: 1 })
    return row
  }

  async findLatestHeadMarker(
    conversationId: ConversationId,
    atOrBeforeEntryId: EntryId | undefined
  ): Promise<(EntryRecord & { readonly head: EntryId }) | undefined> {
    const [row] = await this.visibleEntries(conversationId, {
      maxEntryId: atOrBeforeEntryId,
      headMarkersOnly: true,
      order: 'descending',
      limit: 1
    })
    return row?.entry as (EntryRecord & { readonly head: EntryId }) | undefined
  }

  async scanEntries(query: EntryQuery, limit: number, cursor: Cursor | undefined): Promise<Page<EntryRecord, Cursor>> {
    const start = scanStart(query.order, cursor, 'descending')
    const selection = entryPageSelection(query, start, limit)
    const rows = await this.visibleEntries(query.conversationId, selection)
    return page(
      rows.map((row) => row.entry),
      limit,
      start.order
    )
  }

  /** Resolve inherited cutoffs and the requested entries in one statement, including an empty conversation. */
  private async visibleEntries(conversationId: ConversationId, selection: EntrySelection) {
    const { conversations } = this.tables
    const matches = this.matchingEntries(selection).as('matches')
    const rows = await this.db
      .select({ record: matches.record, seq: matches.commit_seq })
      .from(conversations)
      .leftJoinLateral(matches, sql`true`)
      .where(and(eq(conversations.instance_id, this.instanceId), eq(conversations.conversation_id, conversationId)))
      .orderBy(ancestorOrder(matches.depth, selection.order), scanOrder(matches.entry_id, selection.order))
    return decodeVisibleEntries(conversationId, rows)
  }

  /** Start at the conversation selected by the outer query and follow its fork cutoffs. */
  private ancestryQuery(maximumId: number | undefined) {
    const { conversations } = this.tables
    return sql`(with recursive ancestors as (
      select ${conversations.conversation_id} as id,
        (${conversations.record} #>> '{parent,conversationId}')::bigint as parent_id,
        (${conversations.record} #>> '{parent,at}')::bigint as parent_at,
        ${maximumId ?? Number.MAX_SAFE_INTEGER}::bigint as upper_id, 0 as depth
      union all
      select parent.conversation_id,
        (parent.record #>> '{parent,conversationId}')::bigint,
        (parent.record #>> '{parent,at}')::bigint,
        least(child.upper_id, child.parent_at), child.depth + 1
      from ancestors child join ${conversations} parent
        on parent.instance_id = ${conversations.instance_id} and parent.conversation_id = child.parent_id
    ) select id, upper_id, depth from ancestors) ancestry`
  }

  /** Limit each ancestor independently before combining its entries with the other segments. */
  private entrySegment(selection: EntrySelection) {
    const { entries } = this.tables
    const clauses = [
      eq(entries.instance_id, this.instanceId),
      eq(entries.conversation_id, sql`ancestry.id`),
      lte(entries.entry_id, sql`ancestry.upper_id`)
    ]
    if (selection.entryId !== undefined) {
      clauses.push(eq(entries.entry_id, selection.entryId))
    }
    if (selection.minEntryId !== undefined) {
      clauses.push(gte(entries.entry_id, selection.minEntryId))
    }
    if (selection.headMarkersOnly) {
      clauses.push(isNotNull(entries.head))
    }
    return this.db
      .select({ record: entries.record, commit_seq: entries.commit_seq, entry_id: entries.entry_id })
      .from(entries)
      .where(and(...clauses))
      .orderBy(scanOrder(entries.entry_id, selection.order))
      .limit(selection.limit)
      .as('segment')
  }

  private matchingEntries(selection: EntrySelection) {
    const segment = this.entrySegment(selection)
    return this.db
      .select({
        record: segment.record,
        commit_seq: segment.commit_seq,
        entry_id: segment.entry_id,
        depth: sql<number>`ancestry.depth`.as('depth')
      })
      .from(this.ancestryQuery(selection.maxEntryId))
      .innerJoinLateral(segment, sql`true`)
      .orderBy(ancestorOrder(sql`ancestry.depth`, selection.order), scanOrder(segment.entry_id, selection.order))
      .limit(selection.limit)
  }
}

function entryPageSelection(query: EntryQuery, start: ScanStart, limit: number): EntrySelection {
  const selection: EntrySelection = {
    minEntryId: query.minEntryId,
    maxEntryId: query.maxEntryId,
    order: start.order,
    limit: limit + 1
  }
  if (start.after === undefined) {
    return selection
  }
  if (start.order === 'ascending') {
    const firstUnreadId = start.after + 1
    return { ...selection, minEntryId: Math.max(selection.minEntryId ?? firstUnreadId, firstUnreadId) }
  }
  if (start.order === 'descending') {
    const lastUnreadId = start.after - 1
    return { ...selection, maxEntryId: Math.min(selection.maxEntryId ?? lastUnreadId, lastUnreadId) }
  }
  throw new Error('Unhandled scan order', { cause: start.order satisfies never })
}

function ancestorOrder(column: SQLWrapper, order: ScanOrder) {
  if (order === 'ascending') {
    return desc(column)
  }
  if (order === 'descending') {
    return asc(column)
  }
  throw new Error('Unhandled scan order', { cause: order satisfies never })
}

function decodeVisibleEntries(conversationId: ConversationId, rows: readonly VisibleEntryRow[]) {
  if (rows.length === 0) {
    throw new StorageRequestError(`Unknown conversation: ${conversationId}`)
  }
  return rows.flatMap((row) => {
    if (row.record === null) {
      return []
    }
    return [{ entry: row.record, commitSeq: row.seq as Seq }]
  })
}

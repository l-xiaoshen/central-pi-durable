import { eq, lt, max, sql } from 'drizzle-orm'
import type { CentralExecutor, StorageSchemas } from '../database.js'

export type Counter = StorageSchemas['id_counters']['$inferSelect']['counter']

function highestStoredId(db: CentralExecutor, records: StorageSchemas['record_ids'], instanceId: string) {
  return db
    .select({ id: max(records.record_id) })
    .from(records)
    .where(eq(records.instance_id, instanceId))
}

/** One reserved range of IDs for a Harness instance. */
export class IdSlot {
  private cursor: number

  private constructor(
    firstId: number,
    private readonly lastId: number
  ) {
    this.cursor = firstId - 1
  }

  static async acquire(
    db: CentralExecutor,
    schemas: StorageSchemas,
    instanceId: string,
    counter: Counter,
    size: number,
    observedId: number
  ): Promise<IdSlot> {
    const { id_counters: counters, record_ids: records } = schemas
    const limit = Number.MAX_SAFE_INTEGER
    if (observedId >= limit) {
      throw new RangeError('ID space is exhausted')
    }
    const floor = counter === 'record'
      ? sql`greatest(${observedId}::bigint, coalesce(${highestStoredId(db, records, instanceId)}, 1))`
      : sql`0::bigint`

    const [range] = await db
      .insert(counters)
      .values({
        instance_id: instanceId,
        counter,
        reserved_through: sql`least(${floor} + ${size}::bigint, ${limit}::bigint)`
      })
      .onConflictDoUpdate({
        target: [counters.instance_id, counters.counter],
        set: {
          reserved_through: sql`least(greatest(${counters.reserved_through}, ${floor}::bigint) + ${size}::bigint, ${limit}::bigint)`
        },
        setWhere: lt(counters.reserved_through, limit)
      })
      .returning({
        first_id: sql<number>`greatest(coalesce(old.reserved_through, 0), ${floor}::bigint) + 1`.mapWith(Number),
        last_id: counters.reserved_through
      })
    if (!range || range.first_id > range.last_id) {
      throw new RangeError('ID space is exhausted')
    }

    return new IdSlot(range.first_id, range.last_id)
  }

  /** Issue the next ID above any explicitly observed record, or return undefined when the slot is spent. */
  tryMint(after: number): number | undefined {
    const floor = Math.max(this.cursor, after)
    if (floor >= this.lastId) {
      return undefined
    }
    this.cursor = floor + 1
    return this.cursor
  }
}

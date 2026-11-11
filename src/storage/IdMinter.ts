import type { CentralDatabase } from '../database.js'
import { IdSlot } from './IdSlot.js'

export class IdMinter {
  private highestObservedId = 1
  private slot: IdSlot | undefined
  private pendingReservation: Promise<void> | undefined

  constructor(
    private readonly database: CentralDatabase,
    private readonly instanceId: string,
    private readonly size = 42
  ) {
    if (!isValidIdSlotSize(size)) {
      throw new RangeError('ID slot size must be a positive safe integer')
    }
  }

  observe(id: number): void {
    this.highestObservedId = Math.max(this.highestObservedId, id)
  }

  async mint(): Promise<number> {
    for (;;) {
      const id = this.slot?.tryMint(this.highestObservedId)
      if (id !== undefined) {
        return id
      }
      this.pendingReservation ??= this.reserveSlot().finally(() => {
        this.pendingReservation = undefined
      })
      await this.pendingReservation
    }
  }

  private async reserveSlot(): Promise<void> {
    const { db, schemas } = this.database
    this.slot = await IdSlot.acquire(db, schemas, this.instanceId, this.size, this.highestObservedId)
  }
}

function isValidIdSlotSize(size: number): boolean {
  return Number.isSafeInteger(size) && size > 0
}

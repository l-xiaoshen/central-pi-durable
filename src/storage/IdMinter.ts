import type { CentralDatabase, CentralExecutor } from '../database.js'
import { IdSlot, type Counter } from './IdSlot.js'

export class IdMinter {
  private highestObservedId: number
  private slot: IdSlot | undefined
  private pendingReservation: Promise<void> | undefined

  constructor(
    private readonly database: CentralDatabase,
    private readonly instanceId: string,
    private readonly counter: Counter,
    private readonly size = 42
  ) {
    this.highestObservedId = counter === 'record' ? 1 : 0
    if (!isValidIdSlotSize(size)) {
      throw new RangeError('ID slot size must be a positive safe integer')
    }
  }

  observe(id: number): void {
    this.highestObservedId = Math.max(this.highestObservedId, id)
  }

  discardSlot(): void {
    this.slot = undefined
  }

  async mint(db: CentralExecutor = this.database.db): Promise<number> {
    for (;;) {
      const id = this.slot?.tryMint(this.highestObservedId)
      if (id !== undefined) {
        return id
      }
      this.pendingReservation ??= this.reserveSlot(db).finally(() => {
        this.pendingReservation = undefined
      })
      await this.pendingReservation
    }
  }

  private async reserveSlot(db: CentralExecutor): Promise<void> {
    this.slot = await IdSlot.acquire(
      db,
      this.database.schemas,
      this.instanceId,
      this.counter,
      this.size,
      this.highestObservedId
    )
  }
}

function isValidIdSlotSize(size: number): boolean {
  return Number.isSafeInteger(size) && size > 0
}

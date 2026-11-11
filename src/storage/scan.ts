import { type Cursor, type Id, type Page, type ScanOrder, StorageRequestError } from '@earendil-works/pi-durable'
import { asc, desc, gt, lt, type SQL, type SQLWrapper } from 'drizzle-orm'
import type { PgColumn } from 'drizzle-orm/pg-core'

export type ScanStart = {
  readonly order: ScanOrder
  readonly after: number | undefined
}

/** A cursor retains its original ordering when a subsequent query omits order. */
export function scanStart(
  requested: ScanOrder | undefined,
  cursor: Cursor | undefined,
  fallback: ScanOrder
): ScanStart {
  if (cursor === undefined) {
    return { order: requested ?? fallback, after: undefined }
  }
  const { after, order: stored } = cursor
  if (typeof after !== 'number' || !Number.isSafeInteger(after)) {
    throw new StorageRequestError('Invalid storage cursor')
  }
  if (stored !== undefined && !isScanOrder(stored)) {
    throw new StorageRequestError('Invalid storage cursor')
  }
  const order = stored ?? fallback
  if (requested !== undefined && requested !== order) {
    throw new StorageRequestError(`The cursor continues a ${order} scan; the query asks for ${requested}`)
  }
  return { order, after }
}

function isScanOrder(value: unknown): value is ScanOrder {
  return value === 'ascending' || value === 'descending'
}

export function scanPredicate(column: PgColumn, start: ScanStart): SQL | undefined {
  if (start.after === undefined) {
    return undefined
  }
  if (start.order === 'ascending') {
    return gt(column, start.after)
  }
  if (start.order === 'descending') {
    return lt(column, start.after)
  }
  throw new Error('Unhandled scan order', { cause: start.order satisfies never })
}

export function scanOrder(column: SQLWrapper, order: ScanOrder): SQL {
  if (order === 'ascending') {
    return asc(column)
  }
  if (order === 'descending') {
    return desc(column)
  }
  throw new Error('Unhandled scan order', { cause: order satisfies never })
}

export function page<T extends { readonly id: Id<string> }>(
  values: readonly T[],
  limit: number,
  order: ScanOrder = 'ascending'
): Page<T, Cursor> {
  const items = values.slice(0, limit)
  const last = items.at(-1)
  if (values.length <= limit || last === undefined) {
    return { items }
  }
  return { items, next: { after: last.id, order } }
}

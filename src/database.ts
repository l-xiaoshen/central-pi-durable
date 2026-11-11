import { eq, sql, type AnyColumn } from 'drizzle-orm'
import type { PgQueryResultHKT } from 'drizzle-orm/pg-core'
import type { PgAsyncDatabase } from 'drizzle-orm/pg-core/async'
import { createCentralPiCommitSequence } from './schema/sequences.js'
import { createCentralPiTableDefinitions } from './schema/tables.js'

/** Native database or transaction shared by asynchronous PostgreSQL drivers. */
export type CentralExecutor = PgAsyncDatabase<PgQueryResultHKT>

/** Keep the caller's database and expose its prefixed tables under static names. */
export function centralDB(db: CentralExecutor, prefix?: undefined): CentralDatabase<'central_pi'>
export function centralDB<const TPrefix extends string>(
  db: CentralExecutor,
  prefix: TPrefix
): CentralDatabase<TPrefix>
export function centralDB<const TPrefix extends string>(
  db: CentralExecutor,
  prefix: TPrefix | undefined
): CentralDatabase<TPrefix> | CentralDatabase<'central_pi'>
export function centralDB(db: CentralExecutor, prefix = 'central_pi') {
  return {
    db,
    schemas: {
      ...createCentralPiTableDefinitions(prefix),
      commit_seq: createCentralPiCommitSequence(prefix)
    }
  }
}

export type CentralDatabase<TPrefix extends string = string> = {
  db: CentralExecutor
  schemas: ReturnType<typeof createCentralPiTableDefinitions<TPrefix>> & {
    commit_seq: ReturnType<typeof createCentralPiCommitSequence>
  }
}

export type StorageSchemas = CentralDatabase['schemas']

export function isWellFormedTextWithoutNul(value: string): boolean {
  return value.isWellFormed() && !value.includes('\0')
}

/** A value PostgreSQL cannot store cannot match, even if the driver would replace it with U+FFFD. */
export function matchesStoredText(column: AnyColumn<{ data: string }>, value: string) {
  if (!isWellFormedTextWithoutNul(value)) {
    return sql`false`
  }
  return eq(column, value)
}

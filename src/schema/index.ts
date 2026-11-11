import { buildCentralPiRelations } from '../relations.js'
import { createCentralPiDocumentRevisionKind } from './documents.js'
import { createCentralPiRecordType } from './record_ids.js'
import { createCentralPiSequences, type CentralPiSequences } from './sequences.js'
import { createCentralPiTables, type CentralPiTables } from './tables.js'

export { type CentralPiSequences, createCentralPiSequences } from './sequences.js'
export { type CentralPiTables, createCentralPiTables } from './tables.js'

export function createCentralPiSchemas(prefix?: undefined): CentralPiSchemas<'central_pi'>
export function createCentralPiSchemas<const TPrefix extends string>(prefix: TPrefix): CentralPiSchemas<TPrefix>
export function createCentralPiSchemas<const TPrefix extends string>(
  prefix: TPrefix | undefined
): CentralPiSchemas<TPrefix> | CentralPiSchemas<'central_pi'>
export function createCentralPiSchemas(prefix = 'central_pi') {
  const tables = createCentralPiTables(prefix)
  const schemas = {
    ...tables,
    ...createCentralPiSequences(prefix),
    ...createEnums(prefix)
  }
  return { schemas, relations: buildCentralPiRelations }
}

export type CentralPiSchemas<TPrefix extends string = string> = {
  schemas: CentralPiTables<TPrefix> & CentralPiSequences<TPrefix> & CentralPiEnums<TPrefix>
  relations: typeof buildCentralPiRelations
}

function createEnums<const TPrefix extends string>(prefix: TPrefix) {
  const recordType = createCentralPiRecordType(prefix)
  const revisionKind = createCentralPiDocumentRevisionKind(prefix)
  return {
    [`${prefix}_record_type`]: recordType,
    [`${prefix}_document_revision_kind`]: revisionKind
  } as Record<`${TPrefix}_record_type`, typeof recordType> &
    Record<`${TPrefix}_document_revision_kind`, typeof revisionKind>
}

export type CentralPiEnums<TPrefix extends string = string> = ReturnType<typeof createEnums<TPrefix>>

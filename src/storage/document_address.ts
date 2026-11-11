import type { DocumentAddress, DocumentCreate, DocumentPoint, DocumentRecord } from '@earendil-works/pi-durable'
import { and, eq, gt, isNull, lte, or } from 'drizzle-orm'
import { matchesStoredText, type StorageSchemas } from '../database.js'

export function scopeColumns(scope: DocumentRecord['scope']) {
  if (scope.kind === 'session') {
    return { scopeKind: 'session' as const, ownerId: 0 }
  }
  if (scope.kind === 'conversation') {
    return {
      scopeKind: 'conversation' as const,
      ownerId: scope.conversationId
    }
  }
  if (scope.kind === 'task') {
    return { scopeKind: 'task' as const, ownerId: scope.taskId }
  }
  throw new Error('Unhandled document scope', { cause: scope satisfies never })
}

function addressParts(address: DocumentAddress) {
  const scope = scopeColumns(address.scope)
  return {
    kind: address.kind,
    ...scope,
    family: address.key !== undefined,
    keyValue: address.key ?? ''
  }
}

export function documentAddressKey(address: DocumentAddress): string {
  return JSON.stringify(addressParts(address))
}

export function documentAddressFilter(
  documents: StorageSchemas['documents'],
  address: DocumentAddress
) {
  const parts = addressParts(address)
  return and(
    matchesStoredText(documents.kind, parts.kind),
    eq(documents.scope_kind, parts.scopeKind),
    eq(documents.owner_id, parts.ownerId),
    eq(documents.family, parts.family),
    matchesStoredText(documents.key_value, parts.keyValue)
  )!
}

export function documentLifetimeFilter(documents: StorageSchemas['documents'], at: DocumentPoint) {
  if (at === 'current') {
    return isNull(documents.retired_at)
  }
  return and(lte(documents.created_at, at), or(isNull(documents.retired_at), gt(documents.retired_at, at)))!
}

export function isCurrentOnly(record: DocumentCreate): boolean {
  return record.scope.kind !== 'conversation' || record.history === 'latest'
}

export function isAliveAt(record: DocumentRecord, at: DocumentPoint): boolean {
  if (at === 'current') {
    return record.retiredAt === undefined
  }
  return record.createdAt <= at && (record.retiredAt === undefined || at < record.retiredAt)
}

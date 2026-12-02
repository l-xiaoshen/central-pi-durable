import { customType } from 'drizzle-orm/pg-core'

type StoredString = string | { escaped: string }
type IdentityFields<S> = { readonly kind: S; readonly key?: S }

export function isWellFormedTextWithoutNul(value: string): boolean {
  return value.isWellFormed() && !value.includes('\0')
}

// PostgreSQL jsonb accepts ordinary strings directly. A JSON object keeps escaped
// UTF-16 distinct from every literal string, including one that resembles the escape.
function encode(value: string): StoredString {
  return isWellFormedTextWithoutNul(value) ? value : { escaped: JSON.stringify(value) }
}

function decode(value: StoredString): string {
  if (typeof value === 'string') return value
  const decoded: unknown = JSON.parse(value.escaped)
  if (typeof decoded !== 'string') throw new Error('Invalid stored string identity')
  return decoded
}

export const indexedString = customType<{ data: string; driverData: StoredString }>({
  dataType: () => 'jsonb',
  codec: 'jsonb',
  toDriver: encode,
  fromDriver: decode
})

function mapIdentityFields<From, To>(record: IdentityFields<From>, convert: (value: From) => To): IdentityFields<To> {
  const { kind, key, ...fields } = record
  const mapped = { ...fields, kind: convert(kind) }
  return key === undefined ? mapped : { ...mapped, key: convert(key) }
}

export const indexedRecord = customType<{
  data: IdentityFields<string>
  driverData: IdentityFields<StoredString>
}>({
  dataType: () => 'jsonb',
  codec: 'jsonb',
  toDriver: (record) => mapIdentityFields(record, encode),
  fromDriver: (record) => mapIdentityFields(record, decode)
})

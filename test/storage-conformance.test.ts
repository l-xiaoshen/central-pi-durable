import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import {
  ROOT_CONVERSATION_ID,
  StorageRequestError,
  type Cursor,
  type DocumentId,
  type StorageWrite,
  type SubmissionId,
  type SubmissionRecord,
  type TaskId
} from '@earendil-works/pi-durable'
import { registerStorageConformance } from '@earendil-works/pi-durable/testing'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import { centralDB, CentralStorage } from '../src/index.js'

const client = new PGlite()
const db = drizzle({ client })
const database = centralDB(db)

beforeAll(async () => {
  await migrate(db, { migrationsFolder: join(import.meta.dir, 'migrations') })
})

afterAll(() => client.close())

function registerPostgresCase(name: string, run: () => Promise<void>) {
  if (name === 'keeps indexed string identities lossless') {
    it('rejects the lone-surrogate task kind from the upstream indexed-string case', async () => {
      await expect(run()).rejects.toMatchObject({
        cause: { code: '22P02', detail: expect.stringContaining('surrogate') }
      })
    })
    return
  }
  it(name, run)
}

registerStorageConformance({ describe, expect, it: registerPostgresCase }, 'CentralStorage on PGlite', async (use) => {
  const storage = new CentralStorage(database, crypto.randomUUID())
  try {
    await use(storage)
  } finally {
    await storage.close(BACKGROUND_CONTEXT)
  }
})

it('isolates Unicode instance IDs and rejects IDs PostgreSQL cannot store', async () => {
  const context = BACKGROUND_CONTEXT
  const first = new CentralStorage(database, 'agent-�')
  const second = new CentralStorage(database, 'agent-😀')
  const record = { id: ROOT_CONVERSATION_ID }
  await first.commit([[{ type: 'conversation', value: record }]], () => {}, context)
  expect(await first.conversation(record.id, context)).toEqual(record)
  expect(await second.conversation(record.id, context)).toBeUndefined()
  for (const id of ['agent-\ud800', 'agent-\udc00', 'agent-\0']) {
    expect(() => new CentralStorage(database, id)).toThrow(RangeError)
  }
  await first.close(context)
  await second.close(context)
})

it('rejects malformed and descending document scan cursors', async () => {
  const storage = new CentralStorage(database, crypto.randomUUID())
  const query = { scope: { kind: 'session' }, at: 'current' } as const
  const invalidCursors: Cursor[] = [{}, { after: '1' }, { after: 1, order: 'descending' }]
  for (const cursor of invalidCursors) {
    await expect(storage.scanDocuments(query, 1, cursor, BACKGROUND_CONTEXT)).rejects.toThrow(StorageRequestError)
  }
  await storage.close(BACKGROUND_CONTEXT)
})

it('round-trips submission request IDs across reads, lookups, and replacements', async () => {
  const storage = new CentralStorage(database, crypto.randomUUID())
  const context = BACKGROUND_CONTEXT
  const conversationId = ROOT_CONVERSATION_ID
  const records: (SubmissionRecord & { requestId: string })[] = []
  for (const requestId of ['\ud800', '\ud801', '', '\u0000', '😀']) {
    const id = await storage.mintId<SubmissionId>()
    records.push({ id, conversationId, requestId, type: 'input', status: 'queued' })
  }
  const writes = records.map((value) => ({ type: 'submission' as const, value }))
  const result = await storage.commit(
    [[{ type: 'conversation', value: { id: conversationId } }, ...writes]],
    () => {},
    context
  )
  expect(result.stored).toBe(1)
  for (const record of records) {
    expect(await storage.submission(record.id, context)).toEqual(record)
    expect(await storage.submissionByRequest(conversationId, record.requestId, context)).toEqual(record)
  }
  expect((await storage.scanSubmissions({ conversationId }, 10, undefined, context)).items).toEqual(records)

  const { requestId, ...replacement } = records[0]!
  await storage.commit([[{ type: 'submission', value: replacement }]], () => {}, context)
  expect(await storage.submissionByRequest(conversationId, requestId, context)).toBeUndefined()
  expect(await storage.submission(replacement.id, context)).toStrictEqual(replacement)
  await storage.close(context)
})

it('keeps a document with a literal replacement character distinct in lookups', async () => {
  const storage = new CentralStorage(database, crypto.randomUUID())
  const context = BACKGROUND_CONTEXT
  const id = await storage.mintId<DocumentId>()
  const address = { scope: { kind: 'session' }, kind: 'draft', key: '�' } as const
  const result = await storage.commit(
    [[{ type: 'document.create', record: { id, ...address }, content: { kind: 'base', version: 1, value: {} } }]],
    () => {},
    context
  )
  expect(result.stored).toBe(1)
  expect((await storage.findDocument(address, 'current', context))?.id).toBe(id)
  expect(await storage.findDocument({ ...address, key: '\ud800' }, 'current', context)).toBeUndefined()
  await storage.close(context)
})

it.each([
  ['NUL', '\0', '22P05'],
  ['a lone surrogate', '\ud800', '22P02']
])('rejects %s in task kinds, document kinds, and family keys', async (_label, invalid, code) => {
  const context = BACKGROUND_CONTEXT
  const storage = new CentralStorage(database, crypto.randomUUID())
  const taskId = await storage.mintId<TaskId<null>>()
  const documentId = await storage.mintId<DocumentId>()
  const address = { scope: { kind: 'session' } as const, kind: 'draft', key: 'valid' }
  const content = { kind: 'base' as const, version: 1, value: {} }
  const writes: StorageWrite[] = [
    {
      type: 'task',
      value: {
        id: taskId,
        conversationId: ROOT_CONVERSATION_ID,
        kind: invalid,
        version: 1,
        input: {},
        state: { status: 'pending', checkpoint: {} },
        background: false,
        abortRequested: false
      }
    },
    { type: 'document.create', record: { id: documentId, ...address, kind: invalid }, content },
    { type: 'document.create', record: { id: documentId, ...address, key: invalid }, content }
  ]
  try {
    for (const write of writes) {
      await expect(storage.commit([[write]], () => {}, context)).rejects.toMatchObject({ cause: { code } })
    }
    expect(await storage.task(taskId, context)).toBeUndefined()
    expect(await storage.document(documentId, 'current', context)).toBeUndefined()
  } finally {
    await storage.close(context)
  }
})

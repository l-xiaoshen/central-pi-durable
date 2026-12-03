# central-pi-durable

PostgreSQL storage for `@earendil-works/pi-durable` using Drizzle ORM.

Store conversations, tasks, submissions, and versioned documents in your
application's PostgreSQL database. Each harness has its own instance ID, so
multiple harnesses can share the same tables.

## Installation

Requires PostgreSQL 18 or later and Node.js 22.19+ or Bun. This package uses ESM.

```sh
npm install central-pi-durable
```

## Schema exports

Re-export the adapter's tables, sequence, and enums from your application's
Drizzle schema module.

```ts
import { createCentralPiSchemas } from 'central-pi-durable/schema'

export const {
  central_pi_conversations: conversations,
  central_pi_entries: entries,
  central_pi_tasks: tasks,
  central_pi_submissions: submissions,
  central_pi_documents: documents,
  central_pi_document_revisions: document_revisions,
  central_pi_record_ids: record_ids,
  central_pi_id_counters: id_counters,
  central_pi_commit_seq,
  central_pi_record_type,
  central_pi_document_revision_kind
} = createCentralPiSchemas().schemas
```

Use these exports in your Drizzle queries and include the module in Drizzle
Kit's `schema` paths for migrations.

## Open a harness

Pass your existing Drizzle PostgreSQL database (`db`) and a stable instance ID
to the adapter. The connection must support transactions.

```ts
import { Harness } from '@earendil-works/pi-durable'
import { centralDB, CentralStorage } from 'central-pi-durable'

const storage = new CentralStorage(centralDB(db), 'research')
const harness = await Harness.open(storage, { models, registry, env }, context)
```

When shutting down, finish pending work and call `await harness.close(context)`
before closing your database client.

## Reopen an existing harness

Reuse the same instance ID to access its stored records after a restart. Give
each independent harness a different ID, and open only one writable harness
per instance at a time.

Table names use the `central_pi` prefix by default. If you choose a custom
prefix, use the same value in `createCentralPiSchemas(prefix)` and
`centralDB(db, prefix)` when creating and reopening storage. See
[schema setup](docs/storage.md#schema-setup) for details.

Instance IDs, task and document kinds, document family keys, and submission
request IDs must be well-formed Unicode strings without NUL characters.
Family keys and request IDs must also be nonempty when present.

See the [storage guide](docs/storage.md) for querying records with Drizzle,
relations, document history, and ID allocation.

## License

[MIT](LICENSE). See [third-party notices](third_party_notices.md) for upstream
attribution.

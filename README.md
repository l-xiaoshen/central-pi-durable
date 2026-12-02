# central-pi-durable

PostgreSQL storage for `@earendil-works/pi-durable` using Drizzle ORM.

Store conversations, tasks, submissions, and versioned documents in your
application's PostgreSQL database. Each harness has its own instance ID, so
multiple harnesses can share the same tables.

## Installation

Requires PostgreSQL 18 or later and Node.js 22.19+ or Bun. This package uses ESM.

Install the adapter and its compatible peer dependencies. The examples below
use the `pg` driver:

```sh
npm install central-pi-durable @earendil-works/pi-durable@1.7.0 \
  @earendil-works/chord@1.7.0 drizzle-orm@1.0.0-rc.6 pg
npm install --save-dev drizzle-kit@1.0.0-rc.6 @types/pg
```

You can also use another asynchronous Drizzle PostgreSQL driver that supports
transactions.

## Create the database tables

Create a schema file, such as `database/pi-schema.ts`:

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

Include this file in your Drizzle Kit configuration's `schema` paths, then
generate and apply a migration:

```sh
npx drizzle-kit generate
npx drizzle-kit migrate
```

The tables must exist before you open the first harness. The adapter uses your
application's migrations to manage them.

When upgrading to 0.5.0, migrate the task and document indexes before opening
a harness with the new adapter. See the [upgrade notes](docs/storage.md#upgrading-to-050).

## Open a harness

Pass your Drizzle database and a stable instance ID to the adapter:

```ts
import { Harness } from '@earendil-works/pi-durable'
import { centralDB, CentralStorage } from 'central-pi-durable'
import { drizzle } from 'drizzle-orm/node-postgres'

const db = drizzle({ connection: connectionString })
const storage = new CentralStorage(centralDB(db), 'research')
const harness = await Harness.open(storage, { models, registry, env }, context)
```

`connectionString`, `models`, `registry`, `env`, and `context` come from your
application's Pi Durable setup. Use a database connection on which the adapter
can start and commit its own transactions.

When shutting down, finish pending work and close the harness before closing
the database client:

```ts
await harness.close(context)
await db.$client.end()
```

The database client belongs to your application; closing a harness leaves it
open for other users of the connection pool.

## Reopen an existing harness

Reuse the same instance ID to access its stored records after a restart. Give
each independent harness a different ID, and open only one writable harness
per instance at a time.

Table names use the `central_pi` prefix by default. If you choose a custom
prefix, use the same value in `createCentralPiSchemas(prefix)` and
`centralDB(db, prefix)` when creating and reopening storage. See
[schema setup](docs/storage.md#schema-setup) for details.

Instance IDs must be well-formed Unicode strings without NUL characters.
Task kinds, document kinds, family keys, and submission request IDs preserve
all UTF-16 code units, including NUL and lone surrogates.

See the [storage guide](docs/storage.md) for querying records with Drizzle,
relations, document history, and ID allocation.

## License

[MIT](LICENSE). See [third-party notices](third_party_notices.md) for upstream
attribution.

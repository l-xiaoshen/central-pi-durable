# Commit validation

Storage enforces atomicity, global ID ownership, immutable conversation and
entry creation, document consistency, and detached reads. Session validates
record payloads, references, ancestry, and semantic transitions.
[Storage responsibilities](https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6000-L6005)

## Batches and failures

Each batch sees the preceding batches' writes in the same transaction. Storage
checks the entire batch before issuing its writes. A `CommitRefusal` stops
processing and lets the accepted batches commit. Database errors and corrupt
stored content abort the transaction. After commit, `receive(index, seq)`
acknowledges each stored batch in order.
[Commit and receipt rules](https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6009-L6017)
· [Batch prechecks](https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6060-L6062)

## Record IDs

Creation requires an unused ID. A task or submission can replace a record of
its own type. The ownership table and the writes in the current batch both
participate in that check. For repeated writes to the same mutable record, the
bulk upsert uses the final value. PostgreSQL allows each upsert to affect a
given row only once.
[Record writes](https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L5978-L5982)
· [PostgreSQL upserts](https://www.postgresql.org/docs/18/sql-insert.html#SQL-ON-CONFLICT)

Once the transaction commits, the highest record ID in the accepted batches
sets a lower bound for the next locally minted ID.
[ID allocation](https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6030-L6035)

## Documents

- A batch can apply one content command to an incarnation and retire it in
  either input order. Content takes effect first. The adapter also refuses a
  second retirement command for the same ID.
  [Content and retirement](https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6134-L6139)
- Each logical address has at most one current incarnation. Retiring an
  incarnation releases its address for reuse in the same batch.
  [Document identity and lifetime](https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L1353-L1362)
- A copy reads its source at the requested point before the batch writes.
  Changing the source in the same batch is a refusal.
  [Copy sources](https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6078-L6083)
- Reads and copies reconstruct a detached value from a base and its ordered
  deltas. A missing base for a live document or a delta crossing a version
  boundary without a new base indicates corrupt stored content.
  [Document reads](https://github.com/earendil-works/pi/blob/v1.5.2/packages/durable/docs/spec.md?plain=1#L6120-L6132)

import type { ExtractTablesFromSchema, RelationsBuilder } from 'drizzle-orm'
import type { StorageSchemas } from './database.js'

/** Relation-builder callback for defineRelations() with static table aliases. */
export function buildCentralPiRelations(r: RelationsBuilder<ExtractTablesFromSchema<StorageSchemas>>) {
  return {
    conversations: {
      owner_conversation: r.one.conversations({
        from: [r.conversations.instance_id, r.conversations.owner_conversation_id],
        to: [r.conversations.instance_id, r.conversations.conversation_id]
      }),
      owner_task: r.one.tasks({
        from: [r.conversations.instance_id, r.conversations.owner_task_id],
        to: [r.tasks.instance_id, r.tasks.task_id]
      }),
      owned_conversations: r.many.conversations({
        from: [r.conversations.instance_id, r.conversations.conversation_id],
        to: [r.conversations.instance_id, r.conversations.owner_conversation_id]
      }),
      entries: r.many.entries({
        from: [r.conversations.instance_id, r.conversations.conversation_id],
        to: [r.entries.instance_id, r.entries.conversation_id]
      }),
      tasks: r.many.tasks({
        from: [r.conversations.instance_id, r.conversations.conversation_id],
        to: [r.tasks.instance_id, r.tasks.conversation_id]
      }),
      submissions: r.many.submissions({
        from: [r.conversations.instance_id, r.conversations.conversation_id],
        to: [r.submissions.instance_id, r.submissions.conversation_id]
      })
    },
    entries: {
      conversation: r.one.conversations({
        from: [r.entries.instance_id, r.entries.conversation_id],
        to: [r.conversations.instance_id, r.conversations.conversation_id]
      }),
      context_head: r.one.entries({
        from: [r.entries.instance_id, r.entries.head],
        to: [r.entries.instance_id, r.entries.entry_id]
      })
    },
    tasks: {
      conversation: r.one.conversations({
        from: [r.tasks.instance_id, r.tasks.conversation_id],
        to: [r.conversations.instance_id, r.conversations.conversation_id]
      }),
      owned_conversations: r.many.conversations({
        from: [r.tasks.instance_id, r.tasks.task_id],
        to: [r.conversations.instance_id, r.conversations.owner_task_id]
      })
    },
    submissions: {
      conversation: r.one.conversations({
        from: [r.submissions.instance_id, r.submissions.conversation_id],
        to: [r.conversations.instance_id, r.conversations.conversation_id]
      })
    },
    documents: {
      revisions: r.many.document_revisions({
        from: [r.documents.instance_id, r.documents.document_id],
        to: [r.document_revisions.instance_id, r.document_revisions.document_id]
      })
    },
    document_revisions: {
      document: r.one.documents({
        from: [r.document_revisions.instance_id, r.document_revisions.document_id],
        to: [r.documents.instance_id, r.documents.document_id],
        optional: false
      })
    }
  }
}

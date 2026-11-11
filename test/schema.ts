import { createCentralPiSchemas } from '../src/schema/index.js'

export const {
  central_pi_record_ids,
  central_pi_id_counters,
  central_pi_conversations,
  central_pi_entries,
  central_pi_tasks,
  central_pi_submissions,
  central_pi_documents,
  central_pi_document_revisions,
  central_pi_commit_seq,
  central_pi_record_type,
  central_pi_document_revision_kind
} = createCentralPiSchemas().schemas

ALTER TABLE "central_pi_documents" DROP COLUMN "kind";--> statement-breakpoint
ALTER TABLE "central_pi_documents" ADD COLUMN "kind" jsonb GENERATED ALWAYS AS ("record" -> 'kind') STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "central_pi_documents" DROP COLUMN "key_value";--> statement-breakpoint
ALTER TABLE "central_pi_documents" ADD COLUMN "key_value" jsonb GENERATED ALWAYS AS (coalesce("record" -> 'key', '""'::jsonb)) STORED NOT NULL;--> statement-breakpoint
ALTER TABLE "central_pi_tasks" DROP COLUMN "kind";--> statement-breakpoint
ALTER TABLE "central_pi_tasks" ADD COLUMN "kind" jsonb GENERATED ALWAYS AS ("record" -> 'kind') STORED NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "central_pi_documents_current_address_idx" ON "central_pi_documents" ("instance_id","kind","scope_kind","owner_id","family","key_value") WHERE ("retired_at" is null);--> statement-breakpoint
CREATE INDEX "central_pi_documents_address_idx" ON "central_pi_documents" ("instance_id","kind","scope_kind","owner_id","family","key_value","created_at" DESC NULLS LAST,"retired_at");--> statement-breakpoint
CREATE INDEX "central_pi_documents_instance_id_scope_kind_owner_id_kind_document_id_index" ON "central_pi_documents" ("instance_id","scope_kind","owner_id","kind","document_id");--> statement-breakpoint
CREATE INDEX "central_pi_tasks_instance_id_kind_task_id_index" ON "central_pi_tasks" ("instance_id","kind","task_id");

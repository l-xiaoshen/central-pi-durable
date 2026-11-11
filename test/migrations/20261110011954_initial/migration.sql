CREATE TYPE "central_pi_document_revision_kind" AS ENUM('base', 'delta');--> statement-breakpoint
CREATE TYPE "central_pi_record_type" AS ENUM('conversation', 'entry', 'task', 'submission', 'document');--> statement-breakpoint
CREATE SEQUENCE "public"."central_pi_commit_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9007199254740991 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "central_pi_conversations" (
	"instance_id" text,
	"conversation_id" bigint GENERATED ALWAYS AS (("record" ->> 'id')::bigint) STORED,
	"owner_conversation_id" bigint GENERATED ALWAYS AS (("record" #>> '{owner,conversationId}')::bigint) STORED,
	"owner_task_id" bigint GENERATED ALWAYS AS (("record" #>> '{owner,taskId}')::bigint) STORED,
	"record" jsonb NOT NULL,
	CONSTRAINT "central_pi_conversations_pkey" PRIMARY KEY("instance_id","conversation_id")
);
--> statement-breakpoint
CREATE TABLE "central_pi_document_revisions" (
	"instance_id" text,
	"document_id" bigint,
	"seq" bigint,
	"kind" "central_pi_document_revision_kind" NOT NULL,
	"version" bigint NOT NULL,
	"content" jsonb NOT NULL,
	CONSTRAINT "central_pi_document_revisions_pkey" PRIMARY KEY("instance_id","document_id","seq")
);
--> statement-breakpoint
CREATE TABLE "central_pi_documents" (
	"instance_id" text,
	"document_id" bigint GENERATED ALWAYS AS (("record" ->> 'id')::bigint) STORED,
	"kind" text GENERATED ALWAYS AS ("record" ->> 'kind') STORED NOT NULL,
	"family" boolean GENERATED ALWAYS AS ("record" ? 'key') STORED NOT NULL,
	"key_value" text GENERATED ALWAYS AS (coalesce("record" ->> 'key', '')) STORED NOT NULL,
	"scope_kind" text GENERATED ALWAYS AS ("record" #>> '{scope,kind}') STORED NOT NULL,
	"owner_id" bigint GENERATED ALWAYS AS (case "record" #>> '{scope,kind}'
          when 'session' then 0
          when 'conversation' then ("record" #>> '{scope,conversationId}')::bigint
          when 'task' then ("record" #>> '{scope,taskId}')::bigint
        end) STORED NOT NULL,
	"created_at" bigint GENERATED ALWAYS AS (("record" ->> 'createdAt')::bigint) STORED NOT NULL,
	"retired_at" bigint GENERATED ALWAYS AS (("record" ->> 'retiredAt')::bigint) STORED,
	"record" jsonb NOT NULL,
	CONSTRAINT "central_pi_documents_pkey" PRIMARY KEY("instance_id","document_id")
);
--> statement-breakpoint
CREATE TABLE "central_pi_entries" (
	"instance_id" text,
	"entry_id" bigint GENERATED ALWAYS AS (("record" ->> 'id')::bigint) STORED,
	"conversation_id" bigint GENERATED ALWAYS AS (("record" ->> 'conversationId')::bigint) STORED NOT NULL,
	"head" bigint GENERATED ALWAYS AS (("record" ->> 'head')::bigint) STORED,
	"commit_seq" bigint NOT NULL,
	"record" jsonb NOT NULL,
	CONSTRAINT "central_pi_entries_pkey" PRIMARY KEY("instance_id","entry_id")
);
--> statement-breakpoint
CREATE TABLE "central_pi_id_counters" (
	"instance_id" text PRIMARY KEY,
	"reserved_through" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "central_pi_record_ids" (
	"instance_id" text,
	"record_id" bigint,
	"record_type" "central_pi_record_type" NOT NULL,
	CONSTRAINT "central_pi_record_ids_pkey" PRIMARY KEY("instance_id","record_id")
);
--> statement-breakpoint
CREATE TABLE "central_pi_submissions" (
	"instance_id" text,
	"submission_id" bigint GENERATED ALWAYS AS (("record" ->> 'id')::bigint) STORED,
	"conversation_id" bigint GENERATED ALWAYS AS (("record" ->> 'conversationId')::bigint) STORED NOT NULL,
	"request_id" bytea,
	"status" text GENERATED ALWAYS AS ("record" ->> 'status') STORED NOT NULL,
	"record" jsonb NOT NULL,
	CONSTRAINT "central_pi_submissions_pkey" PRIMARY KEY("instance_id","submission_id")
);
--> statement-breakpoint
CREATE TABLE "central_pi_tasks" (
	"instance_id" text,
	"task_id" bigint GENERATED ALWAYS AS (("record" ->> 'id')::bigint) STORED,
	"conversation_id" bigint GENERATED ALWAYS AS (("record" ->> 'conversationId')::bigint) STORED NOT NULL,
	"kind" text GENERATED ALWAYS AS ("record" ->> 'kind') STORED NOT NULL,
	"status" text GENERATED ALWAYS AS ("record" #>> '{state,status}') STORED NOT NULL,
	"abort_requested" boolean GENERATED ALWAYS AS (("record" ->> 'abortRequested')::boolean) STORED NOT NULL,
	"background" boolean GENERATED ALWAYS AS (("record" ->> 'background')::boolean) STORED NOT NULL,
	"record" jsonb NOT NULL,
	CONSTRAINT "central_pi_tasks_pkey" PRIMARY KEY("instance_id","task_id")
);
--> statement-breakpoint
CREATE INDEX "central_pi_conversations_instance_id_owner_conversation_id_conversation_id_index" ON "central_pi_conversations" ("instance_id","owner_conversation_id","conversation_id");--> statement-breakpoint
CREATE INDEX "central_pi_conversations_instance_id_owner_task_id_conversation_id_index" ON "central_pi_conversations" ("instance_id","owner_task_id","conversation_id");--> statement-breakpoint
CREATE INDEX "central_pi_document_revisions_instance_id_document_id_kind_seq_index" ON "central_pi_document_revisions" ("instance_id","document_id","kind","seq" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "central_pi_documents_current_address_idx" ON "central_pi_documents" ("instance_id","kind","scope_kind","owner_id","family","key_value") WHERE ("retired_at" is null);--> statement-breakpoint
CREATE INDEX "central_pi_documents_address_idx" ON "central_pi_documents" ("instance_id","kind","scope_kind","owner_id","family","key_value","created_at" DESC NULLS LAST,"retired_at");--> statement-breakpoint
CREATE INDEX "central_pi_documents_instance_id_scope_kind_owner_id_document_id_index" ON "central_pi_documents" ("instance_id","scope_kind","owner_id","document_id");--> statement-breakpoint
CREATE INDEX "central_pi_documents_instance_id_scope_kind_owner_id_kind_document_id_index" ON "central_pi_documents" ("instance_id","scope_kind","owner_id","kind","document_id");--> statement-breakpoint
CREATE INDEX "central_pi_entries_instance_id_conversation_id_entry_id_index" ON "central_pi_entries" ("instance_id","conversation_id","entry_id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "central_pi_entries_heads_idx" ON "central_pi_entries" ("instance_id","conversation_id","entry_id" DESC NULLS LAST) WHERE ("head" is not null);--> statement-breakpoint
CREATE INDEX "central_pi_submissions_instance_id_conversation_id_request_id_index" ON "central_pi_submissions" ("instance_id","conversation_id","request_id");--> statement-breakpoint
CREATE INDEX "central_pi_submissions_instance_id_conversation_id_submission_id_index" ON "central_pi_submissions" ("instance_id","conversation_id","submission_id");--> statement-breakpoint
CREATE INDEX "central_pi_submissions_instance_id_status_submission_id_index" ON "central_pi_submissions" ("instance_id","status","submission_id");--> statement-breakpoint
CREATE INDEX "central_pi_tasks_instance_id_status_task_id_index" ON "central_pi_tasks" ("instance_id","status","task_id");--> statement-breakpoint
CREATE INDEX "central_pi_tasks_instance_id_conversation_id_task_id_index" ON "central_pi_tasks" ("instance_id","conversation_id","task_id");--> statement-breakpoint
CREATE INDEX "central_pi_tasks_instance_id_kind_task_id_index" ON "central_pi_tasks" ("instance_id","kind","task_id");--> statement-breakpoint
CREATE INDEX "central_pi_tasks_instance_id_abort_requested_task_id_index" ON "central_pi_tasks" ("instance_id","abort_requested","task_id");--> statement-breakpoint
CREATE INDEX "central_pi_tasks_instance_id_background_task_id_index" ON "central_pi_tasks" ("instance_id","background","task_id");--> statement-breakpoint
ALTER TABLE "central_pi_document_revisions" ADD CONSTRAINT "central_pi_document_revisions_3D4vAgdKQNyL_fkey" FOREIGN KEY ("instance_id","document_id") REFERENCES "central_pi_documents"("instance_id","document_id") ON DELETE CASCADE;
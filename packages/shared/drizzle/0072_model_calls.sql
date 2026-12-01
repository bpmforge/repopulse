-- W30-12 (2026-12-01): one row per model call, by step, for Settings → Models.
--
-- Records what each step costs (calls, tokens in and out, time) for every call
-- through the analysis gateway, local or hosted. No request content is stored.
-- tokens_in / tokens_out are NULL when the provider reported no usage, so
-- "not reported" is never shown as zero.
--
-- Tenancy (Law 5): workspace_id NOT NULL, indexed with called_at for the
-- windowed read.
--
-- ROLLBACK. DROP TABLE "model_calls"; the per-step table in Settings goes
-- empty and nothing else reads it.
CREATE TABLE IF NOT EXISTS "model_calls" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "model_calls_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"workspace_id" bigint NOT NULL,
	"repo_id" bigint,
	"step" text NOT NULL,
	"role" text,
	"provider_id" bigint,
	"model" text NOT NULL,
	"tokens_in" integer,
	"tokens_out" integer,
	"duration_ms" integer NOT NULL,
	"ok" boolean NOT NULL,
	"called_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "model_calls" ADD CONSTRAINT "model_calls_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "model_calls" ADD CONSTRAINT "model_calls_repo_id_repos_id_fk" FOREIGN KEY ("repo_id") REFERENCES "public"."repos"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "model_calls_workspace_called_idx" ON "model_calls" USING btree ("workspace_id","called_at");

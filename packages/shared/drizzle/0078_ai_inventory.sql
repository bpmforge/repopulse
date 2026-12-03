-- W30-05 (2026-12-02): the AI inventory per repository and commit.
--
-- What AI a repository uses (SDKs, model names, MCP servers, agent skill and
-- rule files, prompt files), read mechanically from the scan batch's snapshot.
-- No source is stored: names, versions, file paths and line numbers only.
CREATE TABLE IF NOT EXISTS "ai_inventories" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "ai_inventories_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"workspace_id" bigint NOT NULL,
	"repo_id" bigint NOT NULL,
	"commit_sha" text NOT NULL,
	"status" text NOT NULL,
	"version" text NOT NULL,
	"entries" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checked" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"not_checked" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"files_read" bigint DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_inventories_workspace_repo_sha_key" UNIQUE("workspace_id","repo_id","commit_sha"),
	CONSTRAINT "ai_inventories_status_check" CHECK ("status" IN ('succeeded', 'failed'))
);
ALTER TABLE "ai_inventories" ADD CONSTRAINT "ai_inventories_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;
CREATE INDEX IF NOT EXISTS "ai_inventories_workspace_repo_idx" ON "ai_inventories" USING btree ("workspace_id","repo_id");

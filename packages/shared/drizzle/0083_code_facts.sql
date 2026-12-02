-- W22-01 (2026-12-02): facts about files in the code map (routes, auth
-- guards, sanitizers, sinks) from the Opengrep fact pack. Names, paths and
-- lines only, never source. The rows go with their map (ON DELETE CASCADE);
-- code_indexes.facts_pack says which pack produced them.
ALTER TABLE "code_indexes" ADD COLUMN IF NOT EXISTS "facts_pack" text;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "code_index_facts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "code_index_facts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"workspace_id" bigint NOT NULL,
	"index_id" bigint NOT NULL,
	"path" text NOT NULL,
	"kind" text NOT NULL,
	"framework" text NOT NULL,
	"detail" text NOT NULL,
	"rule_id" text NOT NULL,
	"start_line" integer NOT NULL,
	"end_line" integer NOT NULL
);--> statement-breakpoint
ALTER TABLE "code_index_facts" ADD CONSTRAINT "code_index_facts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_index_facts" ADD CONSTRAINT "code_index_facts_index_id_code_indexes_id_fk" FOREIGN KEY ("index_id") REFERENCES "public"."code_indexes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "code_index_facts_path_idx" ON "code_index_facts" USING btree ("workspace_id","index_id","path");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "code_index_facts_kind_idx" ON "code_index_facts" USING btree ("workspace_id","index_id","kind");

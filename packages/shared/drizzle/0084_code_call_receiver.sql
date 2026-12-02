-- W22-01 (2026-12-02): Lodestone 0.2.0 records what a member call went
-- through (`api.fetch()` -> receiver `api`). A name, never source. Older maps
-- keep null and rebuild on the next scan (the extractor id changed).
ALTER TABLE "code_index_calls" ADD COLUMN IF NOT EXISTS "receiver" text;

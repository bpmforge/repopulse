-- W30-25 (2026-12-02): a test ships with a fix, and the customer's run of it.
--
-- The test is kept as a new-file diff beside the fix; Repo Pulse never runs it
-- (N-2). test_result holds the before and after results the customer reported
-- from their own CI, with who reported them and for which commit.
ALTER TABLE "verified_patches" ADD COLUMN IF NOT EXISTS "test_path" text;--> statement-breakpoint
ALTER TABLE "verified_patches" ADD COLUMN IF NOT EXISTS "test_diff" text;--> statement-breakpoint
ALTER TABLE "verified_patches" ADD COLUMN IF NOT EXISTS "test_result" jsonb;

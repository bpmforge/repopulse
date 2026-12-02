-- W30-18 (2026-12-02): where a repository's code runs, set by a person or the
-- API: internet_facing, internal or not_deployed. NULL = not tagged, which
-- prices exactly as before the column existed.
ALTER TABLE "repos" ADD COLUMN IF NOT EXISTS "exposure" text;--> statement-breakpoint
ALTER TABLE "repos" DROP CONSTRAINT IF EXISTS "repos_exposure_check";--> statement-breakpoint
ALTER TABLE "repos" ADD CONSTRAINT "repos_exposure_check" CHECK ("repos"."exposure" is null or "repos"."exposure" in ('internet_facing', 'internal', 'not_deployed'));

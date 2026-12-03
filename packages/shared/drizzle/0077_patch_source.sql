-- W30-03 (2026-12-02): a fix a coding agent wrote, proven by Repo Pulse.
--
-- source: 'repopulse' (drafted by Repo Pulse's own model) or 'agent'
-- (submitted from outside through MCP verify_fix, then re-scanned here). An
-- agent's fix is never recorded as drafted by Repo Pulse. One row per finding,
-- commit AND source, so an agent's submission never takes the place of Repo
-- Pulse's own answer, nor the other way round.
ALTER TABLE "verified_patches" ADD COLUMN "source" text DEFAULT 'repopulse' NOT NULL;
ALTER TABLE "verified_patches" ADD CONSTRAINT "verified_patches_source_check" CHECK ("source" IN ('repopulse', 'agent'));
ALTER TABLE "verified_patches" DROP CONSTRAINT "verified_patches_workspace_finding_commit_key";
ALTER TABLE "verified_patches" ADD CONSTRAINT "verified_patches_workspace_finding_commit_source_key" UNIQUE ("workspace_id", "finding_id", "commit_sha", "source");

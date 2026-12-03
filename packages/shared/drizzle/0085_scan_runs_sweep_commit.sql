-- W25-15 (2026-12-03): a secrets history sweep writes ONE parent row for the
-- sweep (range and count in its message) and keeps one child row per commit,
-- scope 'sweep_commit', base_run_id = the parent. The children stay because a
-- history finding's forge link reads its commit from its scan run, and because
-- "which commits has this repo been swept for" is answered from these rows.
-- Run lists skip the children. Existing rows keep their scope ('full').
ALTER TABLE "scan_runs" DROP CONSTRAINT IF EXISTS "scan_runs_scope_check";--> statement-breakpoint
ALTER TABLE "scan_runs" ADD CONSTRAINT "scan_runs_scope_check" CHECK ("scan_runs"."scope" in ('full', 'incremental', 'skipped', 'sweep_commit'));

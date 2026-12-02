-- W30-17 (2026-12-02): the report types the code generates.
--
-- The check named the four W5 types. code_health (W9-06) was added to the API
-- and the assembler but never to this constraint, so generating one failed at
-- the insert. repo_review (W30-17) is one repository's joined review.
ALTER TABLE "reports" DROP CONSTRAINT IF EXISTS "reports_type_check";--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_type_check" CHECK ("reports"."type" in ('repo_health', 'org_exec', 'security_posture', 'delivery_dora', 'code_health', 'repo_review'));

-- W30-09 (2026-12-02): the judge remembers verdicts by rule and code.
--
-- code_digest: sha256 of the rule (scanner, rule id, area) and the normalised
-- code the judge read (security/triage/memory.ts). rule_version: the scanner
-- and rulepack version of the scan that raised the hit. A new hit with the
-- same digest, the same rule version and a current checklist takes the
-- remembered verdict without a model call; its row points at the original
-- through reused_from. All three NULL on rows from before this column and on
-- second opinions. Memory stays in its workspace: lookups filter on
-- workspace_id (Law 5).
ALTER TABLE "ai_triage_verdicts" ADD COLUMN "code_digest" text;
ALTER TABLE "ai_triage_verdicts" ADD COLUMN "rule_version" text;
ALTER TABLE "ai_triage_verdicts" ADD COLUMN "reused_from" bigint REFERENCES "ai_triage_verdicts"("id") ON DELETE SET NULL;
CREATE INDEX "ai_triage_verdicts_workspace_code_digest_idx" ON "ai_triage_verdicts" ("workspace_id", "code_digest");

-- W30-11 (2026-12-02): copies of one AI finding merged before verification.
--
-- The specialists can raise the same problem more than once (overlapping
-- windows, several checklists in one call). The pass merges them into one
-- finding before the second model checks it; the other copies' evidence
-- quotes are kept here, on the provenance row of the pass that merged them:
-- [{ "title", "evidence_quote", "line_range": [start, end] }]. NULL = nothing
-- was merged into this finding.
ALTER TABLE "ai_finding_provenance" ADD COLUMN "merged_quotes" jsonb;

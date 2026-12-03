-- W30-23 (2026-12-02): every fix names its level of proof.
--
-- proof_level: how much a kept fix has been proven (packages/shared/src/
-- proof-level.ts): 'rule_cleared' (the rule no longer matches the patched
-- file, and nothing new fired), 'second_check' (a second, independent check
-- agrees) or 'ci_tests' (your tests passed with it in your CI). NULL on a
-- patch that was not kept. A fix verified before this column is set to the
-- first level, which is what its re-scan proved.
ALTER TABLE "verified_patches" ADD COLUMN "proof_level" text;
UPDATE "verified_patches" SET "proof_level" = 'rule_cleared' WHERE "status" = 'verified';
ALTER TABLE "verified_patches" ADD CONSTRAINT "verified_patches_proof_level_check"
  CHECK ("proof_level" IS NULL OR "proof_level" IN ('rule_cleared', 'second_check', 'ci_tests'));

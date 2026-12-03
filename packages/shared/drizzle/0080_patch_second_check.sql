-- W30-24 (2026-12-02): the second, independent check on a verified patch.
--
-- After the re-scan clears the finding, other rules of the same weakness
-- class and a model that did not draft the patch are asked whether the
-- weakness is still there. The outcome is kept on the patch row; agreement
-- raises proof_level to second_check, disagreement keeps rule_cleared and
-- says why. Counts per checker model are read from this column.
ALTER TABLE "verified_patches" ADD COLUMN IF NOT EXISTS "second_check" jsonb;

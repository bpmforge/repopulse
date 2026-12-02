// How much a fix has been proven (W30-23).
//
// A fix used to be called "verified". That word claims more than the product
// checked: the re-scan proves the rule that raised the finding no longer
// matches the patched file, and nothing else. So every fix now carries a named
// level of proof, and every screen, the CI output and the report pack say that
// level in words.
//
//   rule_cleared  The rule no longer matches the patched file, and no new
//                 finding appeared in it. What every re-scanned fix has.
//   second_check  A second, independent check agrees the problem is gone.
//   ci_tests      Your own tests passed with the fix applied, in your CI.
//
// rule_cleared is what every kept fix has. second_check is assigned by the
// second check (W30-24, patches/second-check.ts) only when other rules of the
// same weakness class and a model that did not draft the fix both find the
// weakness gone; a disagreement keeps rule_cleared and says why. ci_tests is
// named so the record exists before the check that earns it (W30-25). A
// patch verified before this field existed is shown at the first level, which
// is what its re-scan proved.

export const PROOF_LEVELS = ['rule_cleared', 'second_check', 'ci_tests'] as const;
export type ProofLevel = (typeof PROOF_LEVELS)[number];

/** Short words for a badge or a table cell. */
export const PROOF_LEVEL_LABEL: Record<ProofLevel, string> = {
  rule_cleared: 'Rule no longer matches',
  second_check: 'Second check agrees',
  ci_tests: 'Tests pass in your CI',
};

/** One sentence on what was checked, and what was not. */
export const PROOF_LEVEL_SENTENCE: Record<ProofLevel, string> = {
  rule_cleared:
    'The rule that raised this finding was run again on the patched file and no longer matches, and no new finding appeared in the file. The code was not built and no tests were run.',
  second_check:
    'The rule no longer matches the patched file, and a second, independent check agrees the problem is gone. No tests were run.',
  ci_tests:
    'The rule no longer matches the patched file, and your own tests passed with the fix applied in your CI.',
};

export function isProofLevel(v: unknown): v is ProofLevel {
  return typeof v === 'string' && (PROOF_LEVELS as readonly string[]).includes(v);
}

/**
 * The level of a stored fix: its recorded level, or the first level for a
 * re-scanned fix with none recorded (one verified before W30-23). Null for a
 * patch that was not kept.
 */
export function proofLevelOf(row: {
  status: string;
  proofLevel?: string | null;
}): ProofLevel | null {
  if (row.status !== 'verified') return null;
  return isProofLevel(row.proofLevel) ? row.proofLevel : 'rule_cleared';
}

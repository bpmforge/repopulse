import { and, isNotNull, notInArray, not, sql, type SQL } from 'drizzle-orm';
import { isTestPath, read, TEST_PATH_PATTERN } from '@repopulse/shared';

// FINDINGS IN TEST CODE (W25-17).
//
// On the 2026-11-06 Mac build, 106 of gin's 159 open findings with a file were
// in test code (all code health), and 1,802 of outline's 4,184. A test that is
// long or repeats itself is not what anyone opened Repo Pulse to fix, so these
// findings carry an "in tests" mark and stay out of the default Findings list,
// the repository counts and the health score. One filter shows them.
//
// Secrets and dependency findings are the exception and are never held back:
// a live key in a fixture is still a live key, and a test dependency with a
// CVE still runs in CI. They keep the mark, so a reader can see where they are.
//
// "Test code" is the one shared rule (TEST_PATH_PATTERN in code-kind.ts), the
// same one the scanners and the AI steps use, applied here in Postgres.

/** Dimensions a test-code location never hides. */
export const SHOWN_IN_TESTS_DIMENSIONS = ['secrets', 'dependency'] as const;

/** True when the finding's file is test code (the "in tests" mark). */
export function findingInTests(file: string | null | undefined): boolean {
  return typeof file === 'string' && file.length > 0 && isTestPath(file);
}

/** True when a finding is held back by default: test code, not secrets or dependency. */
export function findingHiddenAsTestCode(f: {
  file: string | null | undefined;
  dimension: string;
}): boolean {
  return (
    findingInTests(f.file) &&
    !(SHOWN_IN_TESTS_DIMENSIONS as readonly string[]).includes(f.dimension)
  );
}

/** SQL: the finding's file is test code. Leading "./" ignored, as isTestPath does. */
export function inTestsSql(): SQL {
  return and(
    isNotNull(read.findings.file),
    sql`regexp_replace(${read.findings.file}, '^\\.?/+', '') ~ ${TEST_PATH_PATTERN}`,
  )!;
}

/** SQL: held back by default (test code, and not a secrets or dependency finding). */
export function hiddenAsTestCodeSql(): SQL {
  return and(inTestsSql(), notInArray(read.findings.dimension, [...SHOWN_IN_TESTS_DIMENSIONS]))!;
}

/** SQL: every finding a default view counts (the complement of hiddenAsTestCodeSql). */
export function countedOutsideTestsSql(): SQL {
  return not(hiddenAsTestCodeSql());
}

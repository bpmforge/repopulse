import { and, eq } from 'drizzle-orm';
import { read, type Database } from '@repopulse/shared';
import type { ProofLevel } from '@repopulse/shared/proof-level';

// A test that ships with a fix, and the customer's run of it (W30-25).
//
// For a language with a test layout we know, the model is asked for a small
// test beside its fix: one that fails on the original file and passes on the
// patched one. Repo Pulse NEVER runs it (N-2: we run no customer code). It is
// handed over with the fix as a new-file diff; the customer runs it in their
// own CI, before and after applying the fix, and reports the two results back
// through `repopulse fix report` or the MCP verify_fix tool. Fails before and
// passes after is the top level of proof, `ci_tests`, recorded with who
// reported it and for which commit. Nothing is written to a repository by
// Repo Pulse (D9a): the test reaches the checkout only when the customer
// applies it.

export interface TestLayout {
  /** The new file's repository-relative path. */
  path: string;
  language: 'javascript' | 'typescript' | 'python' | 'go';
  /** How the file imports the module under test, for the prompt. */
  hint: string;
}

/** Largest test file accepted from a model. */
export const MAX_TEST_BYTES = 16 * 1024;

/**
 * Where a test for `file` goes, beside it, under a name no project already
 * uses; null for a language without a layout we can name with confidence.
 */
export function testLayoutFor(file: string): TestLayout | null {
  const slash = file.lastIndexOf('/');
  const dir = slash < 0 ? '' : file.slice(0, slash + 1);
  const name = file.slice(slash + 1);
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  const base = name.slice(0, dot);
  const ext = name.slice(dot + 1);
  if (/\.(test|spec)$/.test(base) || /^test_|_test$/.test(base)) return null;
  switch (ext) {
    case 'js':
    case 'mjs':
    case 'cjs':
    case 'jsx':
      return {
        path: `${dir}${base}.repopulse-fix.test.${ext}`,
        language: 'javascript',
        hint: `import or require ./${name} with a relative path; use the test runner the repository already uses (node:test when unsure).`,
      };
    case 'ts':
    case 'tsx':
      return {
        path: `${dir}${base}.repopulse-fix.test.${ext}`,
        language: 'typescript',
        hint: `import ./${base} with a relative path; use the test runner the repository already uses (vitest or jest).`,
      };
    case 'py':
      return {
        path: `${dir}test_${base}_repopulse_fix.py`,
        language: 'python',
        hint: `import ${base} the way the package's other modules are imported; pytest style.`,
      };
    case 'go':
      return {
        path: `${dir}${base}_repopulse_fix_test.go`,
        language: 'go',
        hint: 'the same package as the file, with the testing package.',
      };
    default:
      return null;
  }
}

/** The prompt lines asking for the test; empty when the file has no layout. */
export function testPromptLines(file: string): string[] {
  const layout = testLayoutFor(file);
  if (!layout) return [];
  return [
    '',
    'Also write ONE small test for the fix, as a new file. It will NOT be run by us; the developer',
    'runs it in their own CI. It must FAIL on the original file and PASS on the patched file, and',
    'test only the behaviour this finding is about. No network, no new dependencies, no secrets.',
    `Put it in "test": {"path": "${layout.path}", "content": "<the whole test file>"}, beside "diff".`,
    `The test file should ${layout.hint}`,
    'If no such test can be written without running a server or a database, leave "test" out.',
  ];
}

/** The test the model wrote, or why none was kept. */
export type ExtractedTest =
  { ok: true; path: string; content: string; diff: string } | { ok: false; reason: string };

function answerObject(modelText: string): Record<string, unknown> | null {
  const trimmed = modelText.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A new-file unified diff for `content` at `path`. */
export function newFileDiff(path: string, content: string): string {
  const body = content.endsWith('\n') ? content : `${content}\n`;
  const lines = body.slice(0, -1).split('\n');
  return [
    '--- /dev/null',
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((l) => `+${l}`),
    '',
  ].join('\n');
}

/**
 * The model's test, checked: it must be at the path the layout names (so it
 * can never overwrite another file), non-empty and under the size cap.
 */
export function extractTest(modelText: string, file: string): ExtractedTest | null {
  const layout = testLayoutFor(file);
  if (!layout) return null;
  const answer = answerObject(modelText);
  const test = answer?.test;
  if (test === undefined || test === null) {
    return { ok: false, reason: 'The model wrote no test for this fix.' };
  }
  if (typeof test !== 'object') return { ok: false, reason: 'The test was not in the asked form.' };
  const { path, content } = test as { path?: unknown; content?: unknown };
  if (path !== layout.path) {
    return { ok: false, reason: `The test was not at ${layout.path}, so it was not kept.` };
  }
  if (typeof content !== 'string' || content.trim() === '') {
    return { ok: false, reason: 'The test file was empty.' };
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_TEST_BYTES) {
    return { ok: false, reason: `The test file was over ${MAX_TEST_BYTES / 1024} KB.` };
  }
  return { ok: true, path, content, diff: newFileDiff(path, content) };
}

export type TestOutcome = 'pass' | 'fail';

/** Stored on verified_patches.test_result. */
export interface TestResultRecord {
  before: TestOutcome;
  after: TestOutcome;
  /** The commit the customer ran it on (their head with the fix applied). */
  commit_sha: string;
  reported_by: string;
  via: 'cli' | 'mcp' | 'api';
  reported_at: string;
  /** Whether this report earned the top level. */
  counts: boolean;
  reason: string;
}

export type ReportTestResult =
  | { ok: true; proofLevel: ProofLevel; record: TestResultRecord }
  | { ok: false; status: 404 | 409; reason: string };

/**
 * Records the customer's run of a kept fix's test. Fails before and passes
 * after raises the fix to `ci_tests`; any other pair is recorded with why it
 * does not count, and the level the fix already had stands.
 */
export async function reportTestResult(
  db: Database,
  args: {
    workspaceId: number;
    patchId: number;
    before: TestOutcome;
    after: TestOutcome;
    commitSha: string;
    reportedBy: string;
    via: TestResultRecord['via'];
    now?: Date;
  },
): Promise<ReportTestResult> {
  const [row] = await db
    .select({
      status: read.verifiedPatches.status,
      proofLevel: read.verifiedPatches.proofLevel,
      testPath: read.verifiedPatches.testPath,
      secondCheck: read.verifiedPatches.secondCheck,
    })
    .from(read.verifiedPatches)
    .where(
      and(
        eq(read.verifiedPatches.id, args.patchId),
        eq(read.verifiedPatches.workspaceId, args.workspaceId),
      ),
    )
    .limit(1);
  if (!row || row.status !== 'verified') {
    return { ok: false, status: 404, reason: 'There is no kept fix to report a test result for.' };
  }
  if (row.testPath === null) {
    return {
      ok: false,
      status: 409,
      reason: 'This fix shipped without a test, so there is no test result to record.',
    };
  }
  const counts = args.before === 'fail' && args.after === 'pass';
  const reason = counts
    ? 'The test failed without the fix and passed with it, in your CI.'
    : args.after === 'fail'
      ? 'The test failed with the fix applied, so the fix is not raised. Check the fix and the test before merging.'
      : 'The test passed without the fix too, so it does not show the problem; the fix is not raised.';
  const record: TestResultRecord = {
    before: args.before,
    after: args.after,
    commit_sha: args.commitSha,
    reported_by: args.reportedBy,
    via: args.via,
    reported_at: (args.now ?? new Date()).toISOString(),
    counts,
    reason,
  };
  // The newest report stands: a later run that does not count takes ci_tests
  // away again, back to what the re-scan and the second check earned.
  const earned: ProofLevel = row.secondCheck?.status === 'agrees' ? 'second_check' : 'rule_cleared';
  const proofLevel: ProofLevel = counts ? 'ci_tests' : earned;
  await db
    .update(read.verifiedPatches)
    .set({ testResult: record as unknown as Record<string, unknown>, proofLevel })
    .where(
      and(
        eq(read.verifiedPatches.id, args.patchId),
        eq(read.verifiedPatches.workspaceId, args.workspaceId),
      ),
    );
  return { ok: true, proofLevel, record };
}

/**
 * The kept fix a test result is for: the finding's verified fix at the commit
 * of its current snapshot, Repo Pulse's own first (only those ship a test).
 */
export async function keptFixId(
  db: Database,
  workspaceId: number,
  findingId: number,
  commitSha: string,
): Promise<number | null> {
  const rows = await db
    .select({ id: read.verifiedPatches.id, source: read.verifiedPatches.source })
    .from(read.verifiedPatches)
    .where(
      and(
        eq(read.verifiedPatches.workspaceId, workspaceId),
        eq(read.verifiedPatches.findingId, findingId),
        eq(read.verifiedPatches.commitSha, commitSha),
        eq(read.verifiedPatches.status, 'verified'),
      ),
    );
  const own = rows.find((r) => r.source === 'repopulse') ?? rows[0];
  return own?.id ?? null;
}

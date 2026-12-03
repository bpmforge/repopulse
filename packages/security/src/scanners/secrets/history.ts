import { and, eq, gte, inArray, notInArray, sql } from 'drizzle-orm';
import { facts, safeErrorText, security, type Database } from '@repopulse/shared';
import type { ForgeProvider } from '@repopulse/forge';
import { scanOneTarget, scannerEnabled, type StreamScanTarget } from './stream.js';
import { loadRulepack } from './rulepack.js';
import { SECRETS_SCANNER_KEY } from './scanner.js';
import type { SecretsVerificationConfig } from './verify.js';

// History mode (W8-05, SECURITY_SUITE.md 3.1 / 4, FR-SEC-4).
//
// Stream mode only ever sees the diffs arriving now, so it cannot see a
// credential that was committed last March and deleted in April — which is the
// leak that matters most, because deleting a secret from the working tree
// changes nothing about the secret. This sweeps the 12-month window instead.
//
// WHERE THE DESIGN AND THE WAREHOUSE DISAGREE, AND WHAT THIS DOES ABOUT IT.
// SECURITY_SUITE.md 3.1 says history mode needs no forge calls because "patches
// are already warehoused". They are not: commit_files and pr_files carry per-
// file churn COUNTS and say so in their own headers ("No patch text"), because
// DATABASE.md never made room for diff bodies and C1 keeps whole-repo source off
// this machine. So history mode re-fetches patches per commit through the
// budgeted client on the `scan` lane, which costs one core point per commit and
// is why it is capped, monthly, and reports what it deferred.
//
// The alternative — warehousing every patch body — is a storage and secret-
// exposure decision (a patch body containing a live key would then be a row in
// our database), not something to slip into a 2-point ticket.

export interface HistoryScanDeps {
  db: Database;
  provider: ForgeProvider;
  workspaceId: number;
  repoId: number;
  repo: string;
  /** Design 3.1: 12 months. */
  windowMonths?: number;
  /** Commits per sweep. The forge budget is the real limit (Law 7). */
  maxCommits?: number;
  trigger?: 'schedule' | 'manual';
  verification?: SecretsVerificationConfig;
  /**
   * W23-09 ("Full rescan"). Ignore which commits an earlier run covered and
   * sweep the window again, oldest first, up to the cap. Needed because the
   * `covered` filter below also counts a run still marked `running`, so a
   * commit whose worker died mid-scan was excluded from every later sweep with
   * no way back.
   */
  force?: boolean;
}

export interface HistoryScanResult {
  scanned: number;
  findingsCreated: number;
  /** Commits left for the next sweep — never silent (SECURITY_SUITE 1.2). */
  deferred: number;
  skipped?: 'disabled' | 'no_targets';
  /**
   * W25-15. The sweep wrote its own run row, so the processor must not add a
   * second one (true whenever there was at least one commit to sweep).
   */
  recordedRun?: boolean;
  /** W25-15. The sweep's own scan_runs row; per-commit rows point at it. */
  sweepRunId?: number;
}

/**
 * The sweep row's message (W25-15): the range and the count, since the row
 * stands for every commit under it. Oldest first, as the sweep walks.
 */
export function sweepSummary(s: {
  first: string;
  last: string;
  scanned: number;
  failed: number;
  deferred: number;
}): string {
  const range =
    s.first === s.last ? s.first.slice(0, 7) : `${s.first.slice(0, 7)}..${s.last.slice(0, 7)}`;
  const commits = (n: number) => `${n} commit${n === 1 ? '' : 's'}`;
  const parts = [`History sweep: ${commits(s.scanned)} scanned (${range}).`];
  if (s.failed > 0) parts.push(`${commits(s.failed)} failed and will be tried again next sweep.`);
  if (s.deferred > 0) parts.push(`${commits(s.deferred)} left for the next sweep.`);
  return parts.join(' ');
}

export function windowStart(windowMonths: number, now: Date): Date {
  const start = new Date(now);
  start.setMonth(start.getMonth() - windowMonths);
  return start;
}

/**
 * Commits inside the window that no secrets run has covered, oldest first.
 *
 * OLDEST FIRST, unlike stream mode: history exists to reach the far end of the
 * window, and newest-first would spend every capped sweep re-walking the recent
 * commits stream mode has already seen.
 */
export async function historyTargets(
  db: Database,
  workspaceId: number,
  repoId: number,
  opts: { windowMonths?: number; limit: number; now?: Date; force?: boolean },
): Promise<StreamScanTarget[]> {
  const since = windowStart(opts.windowMonths ?? 12, opts.now ?? new Date());

  const covered = db
    .select({ sha: security.scanRuns.commitSha })
    .from(security.scanRuns)
    .where(
      and(
        eq(security.scanRuns.repoId, repoId),
        eq(security.scanRuns.scannerKey, 'secrets'),
        // 'failed' is deliberately absent: a commit whose scan failed is
        // uncovered, and the next sweep should try it again.
        inArray(security.scanRuns.status, ['succeeded', 'running']),
      ),
    );

  const rows = await db
    .select({ sha: facts.commits.sha })
    .from(facts.commits)
    .where(
      and(
        eq(facts.commits.workspaceId, workspaceId),
        eq(facts.commits.repoId, repoId),
        gte(facts.commits.committedAt, since),
        // `force` bypasses the covered filter (W23-09); the window and the cap
        // still bound the sweep.
        ...(opts.force ? [] : [notInArray(facts.commits.sha, covered)]),
      ),
    )
    .orderBy(facts.commits.committedAt)
    .limit(opts.limit + 1);

  return rows.map((r) => ({ commitSha: r.sha }));
}

/**
 * Sweeps warehoused history for credentials nobody scanned at the time.
 *
 * Dedup comes free from the findings store: a secret still present in the
 * current tree was already reported by stream mode under the same dedup key,
 * so history re-reporting it bumps a sighting instead of creating a row. That
 * is the whole reason both modes go through persistFindings rather than
 * inserting their own findings.
 */
export async function runSecretsHistoryScan(deps: HistoryScanDeps): Promise<HistoryScanResult> {
  if (!(await scannerEnabled(deps.db, deps.workspaceId, deps.repoId))) {
    return { scanned: 0, findingsCreated: 0, deferred: 0, skipped: 'disabled' };
  }

  const cap = deps.maxCommits ?? 200;
  const found = await historyTargets(deps.db, deps.workspaceId, deps.repoId, {
    limit: cap,
    ...(deps.force ? { force: true } : {}),
    ...(deps.windowMonths !== undefined ? { windowMonths: deps.windowMonths } : {}),
  });
  const targets = found.slice(0, cap);
  const deferred = Math.max(0, found.length - targets.length);

  if (targets.length === 0) {
    return { scanned: 0, findingsCreated: 0, deferred: 0, skipped: 'no_targets' };
  }

  // ONE ROW FOR THE SWEEP (W25-15). A 200-commit sweep used to write 200 rows
  // that buried every other scanner in the run lists (110 of gin's 126 rows on
  // the 2026-11-06 Mac check). Each commit still gets its own row, as a child
  // the lists skip: a history finding's forge link reads the commit from its
  // run, and a secret deleted since is only visible at the commit that had it.
  //
  // Inserted with an EMPTY commit and filled in at the end: the "covered"
  // filters count `running` rows by commit, so a sweep whose worker died must
  // not leave a real commit marked as swept.
  const trigger = deps.trigger ?? 'schedule';
  const [sweep] = await deps.db
    .insert(security.scanRuns)
    .values({
      workspaceId: deps.workspaceId,
      repoId: deps.repoId,
      scannerKey: SECRETS_SCANNER_KEY,
      scannerVersion: loadRulepack().versionTag,
      commitSha: '',
      trigger,
      status: 'running',
    })
    .returning({ id: security.scanRuns.id });
  const sweepRunId = sweep!.id;

  let findingsCreated = 0;
  let scanned = 0;
  let newestScanned: string | undefined;
  try {
    for (const target of targets) {
      const created = await scanOneTarget(deps, target, trigger, sweepRunId);
      if (created === null) continue; // failure is on the commit's own row
      findingsCreated += created;
      scanned += 1;
      newestScanned = target.commitSha;
    }
  } catch (err) {
    // scanOneTarget records its own scanner failures; reaching here means the
    // database itself failed. The sweep row must not stay `running`.
    await deps.db
      .update(security.scanRuns)
      .set({ status: 'failed', error: safeErrorText(err).slice(0, 500), finishedAt: new Date() })
      .where(eq(security.scanRuns.id, sweepRunId));
    throw err;
  }

  const failed = targets.length - scanned;
  // What the commits reported, the same count each child row carries (every
  // secret seen, not only the new ones).
  const [seen] = await deps.db
    .select({ n: sql<number>`coalesce(sum(${security.scanRuns.findingCount}), 0)::int` })
    .from(security.scanRuns)
    .where(
      and(
        eq(security.scanRuns.workspaceId, deps.workspaceId),
        eq(security.scanRuns.baseRunId, sweepRunId),
        eq(security.scanRuns.scope, 'sweep_commit'),
      ),
    );
  await deps.db
    .update(security.scanRuns)
    .set({
      // The newest commit that SCANNED: the "covered" filters read this row's
      // commit as swept, so a commit that failed must not be the one named.
      commitSha: newestScanned ?? targets[targets.length - 1]!.commitSha,
      // Every commit failing is a failed sweep; some failing is a sweep with
      // gaps, and the message says how many the next sweep will retry.
      status: scanned === 0 ? 'failed' : 'succeeded',
      partial: deferred > 0 || failed > 0,
      findingCount: seen?.n ?? 0,
      error: sweepSummary({
        first: targets[0]!.commitSha,
        last: targets[targets.length - 1]!.commitSha,
        scanned,
        failed,
        deferred,
      }),
      finishedAt: new Date(),
    })
    .where(eq(security.scanRuns.id, sweepRunId));

  return { scanned, findingsCreated, deferred, recordedRun: true, sweepRunId };
}

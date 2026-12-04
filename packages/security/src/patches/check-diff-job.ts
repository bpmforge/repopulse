import { readFile } from 'node:fs/promises';
import { and, desc, eq, isNotNull, ne } from 'drizzle-orm';
import { security, type Database } from '@repopulse/shared';
import type { ForgeProvider } from '@repopulse/forge';
import { snapshotForScan } from '../snapshot/fetch.js';
import { readSnapshotSources } from '../snapshot/sources.js';
import { checkDiff, type CheckDiffResult } from './check-diff.js';
import { PatchRejectedError } from './diff.js';
import { productionRunners } from './runners.js';
import { safeJoin, type FileRuleRunner } from './verify.js';

// The check_diff job (W30-02): runs in the worker, where the sandbox is.
//
// The base is the commit the caller names, or the last commit Repo Pulse
// scanned for this repository. The files the change touches are read at that
// commit through the budgeted forge client, READ ONLY (D9a): the archive when
// the forge has one (so whole-tree rules see the rest of the repository),
// otherwise the changed files one by one. One archive, one check, then gone.

export interface CheckDiffJobArgs {
  db: Database;
  workspaceId: number;
  repoId: number;
  diff: string;
  baseCommit?: string;
  forge: { provider: ForgeProvider; repoFullName: string } | null;
  runners?: readonly FileRuleRunner[];
  root?: string;
}

export type CheckDiffJobResult =
  | ({ ok: true; base_commit: string; base_source: 'given' | 'last_scan' } & CheckDiffResult)
  | { ok: false; reason: string };

/**
 * The newest commit a scanner finished a run at on the default branch: a
 * pull-request run scans a branch head, which is not what a change is made on.
 * Rows with no commit are skipped: the registers that run last in a full scan
 * (attack chainer, supply chain, test gaps...) record an empty commit, and
 * were read as "never scanned" on every freshly scanned repository (found on
 * the Mac, 2026-12-04). A history sweep's per-commit rows are old commits.
 */
async function lastScannedCommit(
  db: Database,
  workspaceId: number,
  repoId: number,
): Promise<string | null> {
  const [row] = await db
    .select({ sha: security.scanRuns.commitSha })
    .from(security.scanRuns)
    .where(
      and(
        eq(security.scanRuns.workspaceId, workspaceId),
        eq(security.scanRuns.repoId, repoId),
        eq(security.scanRuns.status, 'succeeded'),
        ne(security.scanRuns.trigger, 'pr_synced'),
        ne(security.scanRuns.scope, 'sweep_commit'),
        isNotNull(security.scanRuns.commitSha),
        ne(security.scanRuns.commitSha, ''),
      ),
    )
    .orderBy(desc(security.scanRuns.id))
    .limit(1);
  return row?.sha ?? null;
}

export async function runCheckDiffJob(args: CheckDiffJobArgs): Promise<CheckDiffJobResult> {
  if (!args.forge) {
    return {
      ok: false,
      reason: 'This repository has no active forge connection, so its files could not be read.',
    };
  }
  let base = args.baseCommit?.trim().toLowerCase();
  const source = base ? ('given' as const) : ('last_scan' as const);
  if (base !== undefined && !/^[0-9a-f]{7,40}$/.test(base)) {
    return {
      ok: false,
      reason: 'base_commit must be a hexadecimal commit SHA (7 to 40 characters).',
    };
  }
  base ??= (await lastScannedCommit(args.db, args.workspaceId, args.repoId)) ?? undefined;
  if (!base) {
    return {
      ok: false,
      reason: 'Repo Pulse has not scanned this repository yet; pass base_commit, or scan it first.',
    };
  }
  const runners = args.runners ?? productionRunners();
  const forge = args.forge;
  const common = { runners, ...(args.root !== undefined ? { root: args.root } : {}) };

  try {
    let result: CheckDiffResult;
    if (forge.provider.capabilities.supportsTarball) {
      result = await snapshotForScan(
        { provider: forge.provider, repo: forge.repoFullName, commitSha: base },
        async (snapshot) => {
          const sources = readSnapshotSources(snapshot.dir);
          return checkDiff({
            diff: args.diff,
            readBase: async (file) => {
              try {
                return await readFile(safeJoin(snapshot.dir, file), 'utf8');
              } catch {
                return null;
              }
            },
            tree: sources.files,
            treeComplete: !sources.truncated && sources.skipped === 0,
            ...common,
          });
        },
      );
    } else {
      result = await checkDiff({
        diff: args.diff,
        readBase: async (file) =>
          (
            await forge.provider.getFileContent(
              { lane: 'scan', repoId: String(args.repoId) },
              forge.repoFullName,
              file,
              base,
            )
          ).content,
        ...common,
      });
    }
    return { ok: true, base_commit: base, base_source: source, ...result };
  } catch (err) {
    if (err instanceof PatchRejectedError) return { ok: false, reason: err.message };
    return {
      ok: false,
      reason: `The check could not run: ${err instanceof Error ? err.message : String(err)}`.slice(
        0,
        500,
      ),
    };
  }
}

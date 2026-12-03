import type { Job } from 'bullmq';
import type { Database } from '@repopulse/shared';
import type { ForgeProvider } from '@repopulse/forge';
import {
  packageCheck,
  PackageCheckInputError,
  runCheckDiffJob,
  runVerifyFixJob,
  type PackageCheckResult,
  type CheckDiffJobResult,
  type VerifyFixJobResult,
} from '@repopulse/security';
import { and, eq } from 'drizzle-orm';
import { read } from '@repopulse/shared';

// mcp.check processor (W30-02).
//
// A coding agent's check, asked over MCP and waited on by the API. It runs
// here because the rule sets run in the worker's sandbox. The answer goes
// back as the job's return value; the job (and with it the submitted change)
// is removed as soon as it ends (topology: removeOnComplete/removeOnFail).
// No model is called, and the forge is only read (D9a).

export interface CheckDiffJobData {
  kind: 'check_diff';
  workspaceId: number;
  repoId: number;
  diff: string;
  baseCommit?: string;
}

/** W30-03: re-scan a fix a coding agent wrote for one finding. */
export interface VerifyFixJobData {
  kind: 'verify_fix';
  workspaceId: number;
  findingId: number;
  diff: string;
}

/** W30-04: is this package real, safe and current (synced databases only). */
export interface PackageCheckJobData {
  kind: 'package_check';
  workspaceId: number;
  ecosystem: string;
  name: string;
  version?: string;
}

export type PackageCheckJobResult =
  ({ ok: true } & PackageCheckResult) | { ok: false; reason: string };

export type McpCheckJobData = CheckDiffJobData | VerifyFixJobData | PackageCheckJobData;

export interface McpCheckProcessorDeps {
  db: Database;
  forgeFor: (
    workspaceId: number,
    repoId: number,
  ) => Promise<{ provider: ForgeProvider; repoFullName: string } | null>;
  /** Injectable for tests. */
  checkDiff?: typeof runCheckDiffJob;
  verifyFix?: typeof runVerifyFixJob;
  packageCheck?: typeof packageCheck;
}

export function mcpCheckProcessor(deps: McpCheckProcessorDeps) {
  const check = deps.checkDiff ?? runCheckDiffJob;
  const verify = deps.verifyFix ?? runVerifyFixJob;
  const pkg = deps.packageCheck ?? packageCheck;
  return async function process(
    job: Job<McpCheckJobData>,
  ): Promise<CheckDiffJobResult | VerifyFixJobResult | PackageCheckJobResult> {
    const d = job.data;
    if (d.kind === 'package_check') {
      // No repository and no forge: the synced databases on this host only.
      try {
        const r = await pkg({
          ecosystem: d.ecosystem,
          name: d.name,
          ...(d.version !== undefined ? { version: d.version } : {}),
        });
        return { ok: true, ...r };
      } catch (err) {
        if (err instanceof PackageCheckInputError) return { ok: false, reason: err.message };
        throw err;
      }
    }
    if (d.kind === 'verify_fix') {
      // The finding's repository, in this workspace (Law 5).
      const [f] = await deps.db
        .select({ repoId: read.findings.repoId })
        .from(read.findings)
        .where(and(eq(read.findings.id, d.findingId), eq(read.findings.workspaceId, d.workspaceId)))
        .limit(1);
      if (!f) return { ok: false, reason: `No finding ${d.findingId}.` };
      let forge: Awaited<ReturnType<McpCheckProcessorDeps['forgeFor']>>;
      try {
        forge = await deps.forgeFor(d.workspaceId, f.repoId);
      } catch (err) {
        return {
          ok: false,
          reason: `The repository's connection could not be used: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
      return verify({
        db: deps.db,
        workspaceId: d.workspaceId,
        findingId: d.findingId,
        diff: d.diff,
        forge,
      });
    }
    let forge: Awaited<ReturnType<McpCheckProcessorDeps['forgeFor']>>;
    try {
      forge = await deps.forgeFor(d.workspaceId, d.repoId);
    } catch (err) {
      return {
        ok: false,
        reason: `The repository's connection could not be used: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    return check({
      db: deps.db,
      workspaceId: d.workspaceId,
      repoId: d.repoId,
      diff: d.diff,
      ...(d.baseCommit !== undefined ? { baseCommit: d.baseCommit } : {}),
      forge,
    });
  };
}

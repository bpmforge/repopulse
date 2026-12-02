import type { Job } from 'bullmq';
import type { Database } from '@repopulse/shared';
import type { ForgeProvider } from '@repopulse/forge';
import { runCheckDiffJob, type CheckDiffJobResult } from '@repopulse/security';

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

export type McpCheckJobData = CheckDiffJobData;

export interface McpCheckProcessorDeps {
  db: Database;
  forgeFor: (
    workspaceId: number,
    repoId: number,
  ) => Promise<{ provider: ForgeProvider; repoFullName: string } | null>;
  /** Injectable for tests. */
  checkDiff?: typeof runCheckDiffJob;
}

export function mcpCheckProcessor(deps: McpCheckProcessorDeps) {
  const check = deps.checkDiff ?? runCheckDiffJob;
  return async function process(job: Job<McpCheckJobData>): Promise<CheckDiffJobResult> {
    const d = job.data;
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

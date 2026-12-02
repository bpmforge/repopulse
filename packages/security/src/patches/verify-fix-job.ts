import { and, eq } from 'drizzle-orm';
import {
  PROOF_LEVEL_LABEL,
  PROOF_LEVEL_SENTENCE,
  proofLevelOf,
  read,
  type Database,
} from '@repopulse/shared';
import type { ForgeProvider } from '@repopulse/forge';
import { runPatchDraft } from './run.js';
import { resolvePatchTarget } from './target.js';
import type { FileRuleRunner } from './verify.js';

// The verify_fix job (W30-03): proof for a fix a coding agent wrote.
//
// The agent sends a diff for one finding. It goes through exactly the path a
// fix Repo Pulse drafted goes through (runPatchDraft): the shape check, the
// error-handling guard, the parse check, and the before/after re-scan at the
// scanned commit. Only the drafting step is skipped: no model is asked.
//
// The attempt is recorded on the finding as SUBMITTED FROM OUTSIDE
// (source = 'agent'), never as drafted by Repo Pulse, in its own row beside
// Repo Pulse's own answer. Nothing is applied to any repository (D9a): a
// proven diff is handed back, and a person or the agent applies it.

export interface VerifyFixJobArgs {
  db: Database;
  workspaceId: number;
  findingId: number;
  diff: string;
  forge: { provider: ForgeProvider; repoFullName: string } | null;
  runners?: readonly FileRuleRunner[];
  root?: string;
  now?: () => Date;
}

export type VerifyFixJobResult =
  | {
      ok: true;
      finding_id: number;
      /** proven: the finding clears and nothing new fires. */
      verdict: 'proven' | 'not_proven' | 'new_findings_introduced';
      reason: string;
      commit_sha: string;
      proof: { level: string; label: string; sentence: string } | null;
      /** The diff as applied, with real line numbers; only when proven. */
      diff: string | null;
    }
  | { ok: false; reason: string };

export async function runVerifyFixJob(args: VerifyFixJobArgs): Promise<VerifyFixJobResult> {
  const { db, workspaceId } = args;
  const now = args.now ?? (() => new Date());
  const target = await resolvePatchTarget(db, workspaceId, args.findingId);
  if (!target.ok) return { ok: false, reason: target.reason };

  const fresh = {
    status: 'pending',
    reason: null,
    reasonCode: null,
    diff: null,
    proofLevel: null,
    verificationRuns: null,
    modelId: null,
    promptVersion: null,
    tokensIn: null,
    tokensOut: null,
    createdAt: now(),
    finishedAt: null,
  };
  const [row] = await db
    .insert(read.verifiedPatches)
    .values({
      workspaceId,
      repoId: target.repoId,
      findingId: target.findingId,
      commitSha: target.commitSha,
      targetDedupKey: target.dedupKey,
      source: 'agent',
      requestedBy: null,
      tier: 2,
      ...fresh,
    })
    // A new submission for the same finding and commit replaces the agent's
    // last one; Repo Pulse's own row is a different source and is not touched.
    .onConflictDoUpdate({
      target: [
        read.verifiedPatches.workspaceId,
        read.verifiedPatches.findingId,
        read.verifiedPatches.commitSha,
        read.verifiedPatches.source,
      ],
      set: { ...fresh, targetDedupKey: target.dedupKey },
    })
    .returning({ id: read.verifiedPatches.id });

  const outcome = await runPatchDraft({
    db,
    workspaceId,
    patchId: row!.id,
    gateway: null,
    forge: args.forge,
    submittedDiff: args.diff,
    initiator: 'agent',
    ...(args.runners ? { runners: args.runners } : {}),
    ...(args.root !== undefined ? { root: args.root } : {}),
  });

  const [after] = await db
    .select()
    .from(read.verifiedPatches)
    .where(
      and(eq(read.verifiedPatches.id, row!.id), eq(read.verifiedPatches.workspaceId, workspaceId)),
    )
    .limit(1);
  if (outcome.status === 'failed' || outcome.status === 'skipped' || !after) {
    return { ok: false, reason: outcome.reason };
  }
  const level = proofLevelOf(after);
  return {
    ok: true,
    finding_id: target.findingId,
    verdict:
      outcome.status === 'verified'
        ? 'proven'
        : outcome.code === 'new_finding'
          ? 'new_findings_introduced'
          : 'not_proven',
    reason: outcome.reason,
    commit_sha: target.commitSha,
    proof: level
      ? { level, label: PROOF_LEVEL_LABEL[level], sentence: PROOF_LEVEL_SENTENCE[level] }
      : null,
    diff: outcome.status === 'verified' ? after.diff : null,
  };
}

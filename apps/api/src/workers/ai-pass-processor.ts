import { and, desc, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import type { Job } from 'bullmq';
import {
  core,
  createLogger,
  facts,
  read,
  safeErrorText,
  security,
  type Database,
} from '@repopulse/shared';
import {
  contentHash,
  contextWindowForRole,
  excerptAround,
  findingVerdict,
  needsCompare,
  needsVerification,
  planPathsScope,
  planReviewScope,
  quoteInText,
  quoteStillPresent,
  restrictDiff,
  reviewPromptVersion,
  runSpecialists,
  mergeDuplicateFindings,
  specialistById,
  type AnalysisGateway,
  type LlmRole,
  type PathsScopePlan,
  type ReviewScopePlan,
  type RoutingPolicy,
  type SpecialistId,
  type SecondModelVerify,
  type T2Host,
  type ReviewInput,
  type RouteFact,
} from '@repopulse/analysis';
import {
  carryForwardReview,
  dedupKey,
  persistFindings,
  recordVerdicts,
  type FindingVerify,
} from '@repopulse/insights';
import {
  TRIAGE_TOP_N,
  graphContextOf,
  parseContextPacket,
  runTriage,
  type SecondCheckAsk,
  type TriageCandidate,
} from '@repopulse/security';
import {
  overlaps,
  rangesByFile,
  type DiffEntry,
  type DiffRequest,
  type LoadedDiff,
} from './ai-pass-diff.js';
import { isAiPaused } from '../lib/ai-pause.js';
import { withAiPass } from './ai-pass-context.js';
import { describeEndpoint, loadStoredRouting, providersFor } from '../lib/llm-routing.js';
import {
  JUDGE_DIMENSIONS,
  judgeConfigFromEnv,
  runJudge,
  type EgressOf,
  type JudgeConfig,
} from './ai-judge.js';
import { isFirstLook } from './ai-first-look.js';
import { isTestPath } from './code-kind.js';
import { focusFiles } from './ai-focus.js';
import {
  emptyFixSummary,
  FIX_RESERVE_SHARE,
  pickFixTargets,
  runFixes,
  type FixDeps,
  type FixSummary,
} from './ai-fix.js';

// ai.pass processor (W19-09): planned specialists, then evidence-fed triage, over
// one repository, through THIS workspace's routing chain.
//
// WHAT THIS CAN AND CANNOT DO.
//   - It reads a snapshot of the repository (never writes to it, D9a) and sends
//     the files it selected to the workspace's own model. Local-only, the routing
//     chain, the egress audit and the call cap are enforced by the gateway; this
//     code adds the cap on files, bytes and calls.
//   - It writes ordinary findings (the specialists') and triage SUGGESTIONS. It
//     never changes the status of an existing finding, never dismisses, never
//     resolves: persistFindings is called WITHOUT reviewedFiles, which is the only
//     thing that makes it auto-resolve, and the suggestion table has no way to
//     touch a finding.
//   - Every failure lands on the run row, in words. Nothing is retried (one
//     attempt): a retry would repeat dozens of model calls.

/** Hard limits on what a pass reads. A repo-wide pass is bounded, never "everything". */
export const AI_PASS_MAX_FILES = 40;
export const AI_PASS_MAX_BYTES = 400_000;
export const AI_PASS_MAX_PATHS = 50;
/** Gateway calls for one pass - specialists and triage together, retries counted. */
export const AI_PASS_MAX_CALLS = 30;
/**
 * W27-05: a first look's budget. One combined call per chunk; the files that
 * fit (FIRST_LOOK_MAX_FILES / FIRST_LOOK_MAX_BYTES, ~2-3 chunks) are read in
 * rank order. Measured on the Mac's local 27B with reasoning, a first-look
 * call takes ~3 min, so the first AI result lands in about 10 minutes.
 */
// W27-10: 7 = up to 4 quick combined calls (~30-40 s each) + 3 security
// calls with reasoning low. gin on dca89b5 with 4 calls, all security: 66 min.
// 12 since 2026-11-18: on gin (M4, 27B) 7 calls let security read 2 of its 11
// picked files; 12 read all 11 for about 9 more minutes.
export const FIRST_LOOK_MAX_CALLS = 12;
export const FIRST_LOOK_MAX_FILES = 15;
export const FIRST_LOOK_MAX_BYTES = 150_000;

/**
 * W27-11: FIRST_LOOK_SECURITY_REASONING = low (default) | medium | full. Low is
 * fast (107-173 s a call on gin) but missed an open redirect that full
 * reasoning found (6-14 min a call). Lets an operator trade speed for depth.
 */
export function firstLookSecurityReasoning(
  env: Record<string, string | undefined>,
): 'low' | 'medium' | 'full' {
  const v = (env.FIRST_LOOK_SECURITY_REASONING ?? '').trim().toLowerCase();
  return v === 'medium' || v === 'full' ? v : 'low';
}

/**
 * W27-16: FIRST_LOOK_QUICK_REASONING = none (default) | low, for the first
 * look's areas other than security.
 */
export function firstLookQuickReasoning(env: Record<string, string | undefined>): 'none' | 'low' {
  return (env.FIRST_LOOK_QUICK_REASONING ?? '').trim().toLowerCase() === 'low' ? 'low' : 'none';
}

/**
 * W27-26: AI_REVIEW_REASONING = full (default) | medium | low, for the area
 * calls of a pull request, commit-range or folder review. Measured on a
 * 3-file pull request with the local 27B at full: 6 calls of 79 to 604 s,
 * 44 minutes, and all six planted problems found. Lower is faster and not yet
 * measured for quality, so full stays the default. Never none: with no
 * reasoning the first look found nothing (W27-06).
 */
export function reviewReasoning(
  env: Record<string, string | undefined>,
): 'full' | 'medium' | 'low' {
  const v = (env.AI_REVIEW_REASONING ?? '').trim().toLowerCase();
  return v === 'medium' || v === 'low' ? v : 'full';
}

/** W30-10: the default size (tokens of code) under which a review is one combined call. */
export const SMALL_REVIEW_TOKENS_DEFAULT = 8_000;

/**
 * W30-10: AI_SMALL_REVIEW_TOKENS. A pull request, commit-range or incremental
 * review whose code is at most this many tokens is read in one call with every
 * area's checklist instead of one call per area. 0 turns it off; anything that
 * is not a whole number from 0 to 100000 is the default.
 */
export function smallReviewTokens(env: Record<string, string | undefined>): number {
  const raw = (env.AI_SMALL_REVIEW_TOKENS ?? '').trim();
  if (raw === '') return SMALL_REVIEW_TOKENS_DEFAULT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 100_000 ? n : SMALL_REVIEW_TOKENS_DEFAULT;
}

/** W27-16: FIRST_LOOK_CALLS = 1 to 30 model calls for a first look (default FIRST_LOOK_MAX_CALLS). */
export function firstLookMaxCalls(env: Record<string, string | undefined>): number {
  const n = Number((env.FIRST_LOOK_CALLS ?? '').trim());
  return Number.isInteger(n) && n >= 1 && n <= AI_PASS_MAX_CALLS ? n : FIRST_LOOK_MAX_CALLS;
}

export interface AiPassJobData {
  workspaceId: number;
  runId: number;
  requestId?: string;
  /** A lower call cap for this pass (a scheduled pass is limited by what is left of the month). */
  maxCalls?: number;
  /**
   * W23-07 / W25-07: review the whole pull request, or every file of a
   * repository pass, even when an incremental re-review would do.
   */
  force?: boolean;
  /** W25-16: a folder review reads test code too (off by default). */
  includeTests?: boolean;
}

export interface PassFile {
  path: string;
  content: string;
}

export type LoadedSources =
  | {
      ok: true;
      commitSha: string;
      files: PassFile[];
      /** W20-16 (AI-85): files in scope that were not read, by reason (W25-16: tests). */
      skipped?: { unsupported: number; tooLarge: number; tests?: number };
      /**
       * W25-16: files that exist in scope but were left out on purpose (test
       * code). An incremental pass must not close their findings as deleted.
       */
      leftOut?: string[];
    }
  | { ok: false; code: string; reason: string };

export interface AiPassDeps {
  db: Database;
  /** This workspace's gateway, its hosts and routing (W16-19); null when it has no model. */
  gatewayFor: (
    workspaceId: number,
  ) => Promise<{ gateway: AnalysisGateway; hosts: T2Host[]; routing?: RoutingPolicy } | null>;
  /** The repository's files at its head, restricted to `paths`. */
  loadSources: (args: {
    workspaceId: number;
    repoId: number;
    paths: string[];
    /**
     * W25-01: `paths` is a RANKED list of files (a first look): read them in
     * order up to the pass caps instead of refusing a scope over the caps.
     */
    fit?: boolean;
    /** W25-16: read test code under the named folders too (Include tests). */
    includeTests?: boolean;
  }) => Promise<LoadedSources>;
  /**
   * W25-01: the files a first-look pass reads (trigger `after_scan`, mode
   * `paths`), ranked from our own database when it starts (ai-first-look.ts).
   * Absent = a first-look row fails by name instead of reviewing nothing.
   */
  rankFirstLook?: (args: { workspaceId: number; repoId: number }) => Promise<string[]>;
  /** The changes of a pull request or a commit range (W19-11); absent = diff mode unavailable. */
  loadDiff?: (req: DiffRequest) => Promise<LoadedDiff>;
  /**
   * W23-07: the files that differ between two heads of a pull request (the
   * forge compare, budgeted, in the worker). Absent or null = unavailable, and
   * the review is a full one.
   */
  compareHeads?: (req: {
    workspaceId: number;
    repoId: number;
    base: string;
    head: string;
  }) => Promise<{
    files: { path: string; status: string; previousPath?: string }[];
    truncated: boolean;
  } | null>;
  /**
   * W20-18 (UX_TODO AI-14): a gateway on ONE connection and model, for a second
   * opinion. Absent = second opinions are unavailable on this server.
   */
  secondOpinionGatewayFor?: (
    workspaceId: number,
    pin: { providerId: number; model: string },
  ) => Promise<{ gateway: AnalysisGateway; hosts: T2Host[] } | null>;
  /**
   * W21-03: a second-model verifier for this pass's own findings, limited to
   * the calls the pass has left and counted on its row (`wrap` is the pass's
   * cancel check and call counter). Absent = no verify step on this server.
   */
  verifierFor?: (args: {
    workspaceId: number;
    repoId: number;
    hosts: T2Host[];
    maxCalls: number;
    wrap: (g: AnalysisGateway) => AnalysisGateway;
  }) => { verify: SecondModelVerify; calls(): number; patchAsk?: SecondCheckAsk };
  maxCalls?: number;
  now?: () => Date;
  /**
   * W22-03: judge runs (mode 'judge', queued after a scan). `config` defaults
   * to the environment's; `afterVerdicts` queues a reprice so verify_status
   * moves the ranking today; `egress` is for tests.
   */
  judge?: {
    config?: JudgeConfig;
    afterVerdicts?: (target: {
      workspaceId: number;
      repoId: number;
      runId: number;
    }) => Promise<void>;
    egress?: EgressOf;
    /**
     * W22-09: after judging, verified fixes for the top confirmed findings,
     * in the same run and budget (ai-fix.ts). Absent = no drafting here.
     */
    fixes?: FixDeps;
    /**
     * 2026-10-29: each scanner is its own job and every one queues the judge
     * when it ends, so the run used to start after the FIRST scanner and judge
     * the previous scan's findings (seen live on outline: semgrep and anti-slop
     * were still running). True while scan jobs for the repo are still queued
     * or running; the run then waits (`requeue`) instead of starting.
     */
    scansPending?: (target: { workspaceId: number; repoId: number }) => Promise<boolean>;
    /**
     * The gateway judge runs use (2026-10-29): the workspace's background
     * gateway, whose calls wait behind scans for the model. Absent = gatewayFor.
     */
    gatewayFor?: AiPassDeps['gatewayFor'];
    /** Puts the run's job back on the queue after `delayMs`; the row stays pending. */
    requeue?: (data: AiPassJobData, delayMs: number) => Promise<void>;
  };
}

/** W27-10: true while the repository's first look is queued or running. */
export async function firstLookActive(
  db: AiPassDeps['db'],
  workspaceId: number,
  repoId: number,
): Promise<boolean> {
  const [row] = await db
    .select({ id: read.aiPassRuns.id })
    .from(read.aiPassRuns)
    .where(
      and(
        eq(read.aiPassRuns.workspaceId, workspaceId),
        eq(read.aiPassRuns.repoId, repoId),
        eq(read.aiPassRuns.mode, 'paths'),
        eq(read.aiPassRuns.trigger, 'after_scan'),
        inArray(read.aiPassRuns.status, ['pending', 'running']),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** How often a judge run waiting for its repo's scans looks again. */
export const JUDGE_SCAN_WAIT_POLL_MS = 60_000;
/**
 * The longest a judge run waits for scans before judging what is there. Under
 * the stale-run cutoff in queueJudgeAfterScan (per-scan minutes + queue allowance + 60), so a
 * waiting run is never closed as stalled.
 */
export const JUDGE_SCAN_WAIT_MAX_MS = 45 * 60_000;

export type AiPassResult = {
  status: 'succeeded' | 'failed' | 'skipped';
  code?: string;
  reason?: string;
};

/** A file is in scope when it equals a path or sits under a directory prefix. */
export function inScope(file: string, paths: readonly string[]): boolean {
  return paths.some((p) => {
    const norm = p.replace(/\/+$/, '');
    return file === norm || file.startsWith(`${norm}/`);
  });
}

const stripPatchPrefix = (s: string): string => s.replace(/^\+/gm, '');

/** W25-06: how often a model call in flight looks for a cancel of its pass. */
export const PASS_CANCEL_POLL_MS = 5_000;

/** Thrown inside a pass whose row an admin cancelled (W20-21, UX_TODO AI-33). */
export class PassCancelledError extends Error {
  constructor() {
    super('The pass was cancelled.');
    this.name = 'PassCancelledError';
  }
}

/** W25-13: the model call in flight, on `ai_pass_runs.plan.live` while it runs. */
export interface PassLive {
  /** 1-based number of the call within the run. */
  call: number;
  /** 'waiting' = for the model's slot behind other analysis; 'answering' = sent. */
  state: 'waiting' | 'answering';
  /** ISO time the call entered this state. */
  since: string;
}

/**
 * The pass's view of the gateway (W20-21, UX_TODO AI-33, AI-64): before each
 * model call it checks that the row is still running (an admin may have
 * cancelled it; then it throws and nothing more is sent), and after each call
 * it writes the number of calls so far, so a long pass shows progress instead
 * of nothing until it ends.
 *
 * W25-13: while a call is in flight it also keeps `plan.live` on the row
 * ({ call, state: 'waiting' | 'answering', since }): 'waiting' from the moment
 * the call is made, 'answering' once the host's slot is ours and the request
 * is sent (CompleteOpts.onSent). A pass on a one-slot local model looked stuck
 * (11 calls in 3 hours) because the screen could not tell waiting behind other
 * analysis from the model working. Merged into `plan` (jsonb ||), so the
 * judge's and other keys are kept, and removed when no call is in flight.
 */
export function trackPassGateway(
  inner: AnalysisGateway,
  db: Database,
  ids: { workspaceId: number; runId: number },
  /** Calls the pass already made through another tracker (W21-03 verify step). */
  startAt = 0,
  /** W25-06: how often a call in flight checks whether its pass was cancelled. */
  cancelPollMs = PASS_CANCEL_POLL_MS,
): AnalysisGateway {
  let calls = startAt;
  let started = startAt;
  let inFlight = 0;
  const where = and(
    eq(read.aiPassRuns.id, ids.runId),
    eq(read.aiPassRuns.workspaceId, ids.workspaceId),
  );
  const stillRunning = async (): Promise<boolean> => {
    const [row] = await db
      .select({ status: read.aiPassRuns.status })
      .from(read.aiPassRuns)
      .where(where)
      .limit(1);
    return row?.status === 'running';
  };
  /** Merges plan.live into the row while it runs; never fails the call. */
  const writeLive = (live: PassLive): Promise<void> =>
    db
      .update(read.aiPassRuns)
      .set({
        plan: sql`coalesce(${read.aiPassRuns.plan}, '{}'::jsonb) || jsonb_build_object('live', ${JSON.stringify(live)}::jsonb)`,
      })
      .where(and(where, eq(read.aiPassRuns.status, 'running')))
      .then(
        () => undefined,
        () => undefined,
      );
  return {
    async complete(prompt, opts) {
      if (!(await stillRunning())) throw new PassCancelledError();
      // W25-06: a cancel DURING the call aborts it. Before, the row read
      // "cancelled" at once but the model call went on: on the 0.2.0 install
      // saleor's and outline's cancelled judges still wrote verdicts 15-23
      // minutes later and held the one LM Studio slot all that time.
      const controller = new AbortController();
      const timer = setInterval(() => {
        stillRunning()
          .then((running) => {
            if (!running) controller.abort(new PassCancelledError());
          })
          .catch(() => undefined);
      }, cancelPollMs);
      timer.unref?.();
      const signal = opts.signal
        ? AbortSignal.any([opts.signal, controller.signal])
        : controller.signal;
      started += 1;
      inFlight += 1;
      const call = started;
      // Only the newest call's state is shown; writes are chained so an
      // 'answering' never lands after the block was cleared.
      let liveWrites = writeLive({ call, state: 'waiting', since: new Date().toISOString() });
      await liveWrites;
      const onSent = (): void => {
        opts.onSent?.();
        liveWrites = liveWrites.then(() =>
          writeLive({ call, state: 'answering', since: new Date().toISOString() }),
        );
      };
      try {
        return await inner.complete(prompt, { ...opts, signal, onSent });
      } catch (err) {
        if (controller.signal.aborted) throw new PassCancelledError();
        throw err;
      } finally {
        clearInterval(timer);
        calls += 1;
        inFlight -= 1;
        await liveWrites;
        await db
          .update(read.aiPassRuns)
          .set(
            inFlight === 0
              ? { calls, plan: sql`coalesce(${read.aiPassRuns.plan}, '{}'::jsonb) - 'live'` }
              : { calls },
          )
          .where(and(where, eq(read.aiPassRuns.status, 'running')))
          .catch(() => undefined);
      }
    },
    health: (tier) => inner.health(tier),
  };
}

// W30-15: the pass's steps, one function each; `process` in aiPassProcessor
// runs them in order.

type PassRun = typeof read.aiPassRuns.$inferSelect;
type PassPatch = Partial<typeof read.aiPassRuns.$inferInsert>;
type PassFinish = (
  status: 'succeeded' | 'failed' | 'skipped',
  patch?: PassPatch,
) => Promise<AiPassResult>;
type PassFail = (code: string, reason: string, extra?: PassPatch) => Promise<AiPassResult>;
type PassGateway = NonNullable<Awaited<ReturnType<AiPassDeps['gatewayFor']>>>;
type PassSpecialists = Awaited<ReturnType<typeof runSpecialists>>;

/** How a pass ends: `finish` records its outcome, `fail` its failure. */
function passEnders(
  db: Database,
  workspaceId: number,
  runId: number,
  now: () => Date,
): { finish: PassFinish; fail: PassFail } {
  const finish = async (
    status: 'succeeded' | 'failed' | 'skipped',
    patch: Partial<typeof read.aiPassRuns.$inferInsert> = {},
  ): Promise<AiPassResult> => {
    // W20-21 (UX_TODO AI-33): never over a row an admin cancelled meanwhile.
    const ended = await db
      .update(read.aiPassRuns)
      .set({ status, finishedAt: now(), ...patch })
      .where(
        and(
          eq(read.aiPassRuns.id, runId),
          eq(read.aiPassRuns.workspaceId, workspaceId),
          inArray(read.aiPassRuns.status, ['pending', 'running']),
        ),
      )
      .returning({ id: read.aiPassRuns.id });
    if (ended.length === 0) {
      return { status: 'failed', code: 'cancelled', reason: 'The pass was cancelled.' };
    }
    return {
      status,
      ...(patch.reasonCode ? { code: patch.reasonCode } : {}),
      ...(patch.reason ? { reason: patch.reason } : {}),
    };
  };
  const fail = (
    code: string,
    reason: string,
    extra: Partial<typeof read.aiPassRuns.$inferInsert> = {},
  ) => finish('failed', { reasonCode: code, reason: reason.slice(0, 2000), ...extra });
  return { finish, fail };
}

/**
 * Why a queued pass does not run now (AI switched off, scans or a first look
 * still running, cancelled meanwhile), or null once it is marked running.
 */
async function holdOrStart(a: {
  deps: AiPassDeps;
  job: Job<AiPassJobData>;
  run: PassRun;
  now: () => Date;
  finish: PassFinish;
}): Promise<AiPassResult | null> {
  const { deps, job, run, now, finish } = a;
  const { db } = deps;
  const { workspaceId, runId } = job.data;
  // W20-18 (UX_TODO AI-77): AI switched off after this was queued. Nothing
  // is sent; recorded as skipped (it never ran, so it is not a pass today).
  if (await isAiPaused(db, workspaceId)) {
    return finish('skipped', {
      reasonCode: 'ai_paused',
      reason:
        'AI analysis was switched off for this workspace before this pass started, so nothing was sent to a model.',
    });
  }

  // A judge run waits until its repo's scans are done, so it judges the
  // findings (and evidence packets) of this scan, not the last one.
  const j = deps.judge;
  // W25-01: a first look waits the same way, so it ranks files by the
  // findings of the scan that queued it.
  const firstLook = run.mode === 'paths' && run.trigger === 'after_scan';
  if (
    (run.mode === 'judge' || firstLook) &&
    j?.scansPending &&
    j.requeue &&
    now().getTime() - run.createdAt.getTime() < JUDGE_SCAN_WAIT_MAX_MS &&
    (await j.scansPending({ workspaceId, repoId: run.repoId }))
  ) {
    await j.requeue(job.data, JUDGE_SCAN_WAIT_POLL_MS);
    return {
      status: 'skipped',
      code: 'waiting_for_scans',
      reason: "Waiting for this repository's scans to finish.",
    };
  }

  // W27-10: a judge run waits for its repository's first look, so the first
  // look gets the model first. Measured on gin (dca89b5): the judge took the
  // model before the first look and again between its calls, ~15 min.
  if (
    run.mode === 'judge' &&
    j?.requeue &&
    now().getTime() - run.createdAt.getTime() < JUDGE_SCAN_WAIT_MAX_MS &&
    (await firstLookActive(db, workspaceId, run.repoId))
  ) {
    await j.requeue(job.data, JUDGE_SCAN_WAIT_POLL_MS);
    return {
      status: 'skipped',
      code: 'waiting_for_first_look',
      reason: "Waiting for this repository's first look to finish.",
    };
  }

  // Compare-and-set on `pending` (W20-21, AI-33): a pass cancelled while it
  // waited in the queue does not start.
  const started = await db
    .update(read.aiPassRuns)
    .set({ status: 'running', startedAt: now() })
    .where(
      and(
        eq(read.aiPassRuns.id, runId),
        eq(read.aiPassRuns.workspaceId, workspaceId),
        eq(read.aiPassRuns.status, 'pending'),
      ),
    )
    .returning({ id: read.aiPassRuns.id });
  if (started.length === 0) {
    return { status: 'skipped', code: 'already_started', reason: 'No longer queued.' };
  }
  return null;
}

/** What a pass reads and how much of it goes to the model. */
interface PassInput {
  input: Parameters<typeof runSpecialists>[0];
  promptTitle: string;
  filesRead: number;
  filesSkipped: { unsupported: number; tooLarge: number; tests?: number } | null;
  unreadable: string[];
  diffRanges: Map<string, [number, number][]> | null;
  commitSha: string;
  incremental: Extract<ReviewScopePlan, { scope: 'incremental' }> | null;
  reviewScope: { scope: 'full' | 'incremental'; baseRunId?: number };
  /** W27-36: the pull request a pull_request review is about (null for a
   * repository pass or a commit range, and for a PR not ingested yet). */
  reviewedPullRequestId: number | null;
  fullDiff: readonly DiffEntry[];
  /** W25-07: a repository pass over the same paths as an earlier one. */
  pathsIncremental: Extract<PathsScopePlan, { scope: 'incremental' }> | null;
  /** W25-16: test files this pass left out on purpose (they still exist). */
  leftOut: Set<string>;
  fileHashes: Record<string, string> | null;
  allFiles: ReadonlyMap<string, string>;
}

/** Paths mode: the repository's files at its head. */
async function loadPathsInput(a: {
  deps: AiPassDeps;
  job: Job<AiPassJobData>;
  run: PassRun;
  firstLook: boolean;
  fail: PassFail;
  finish: PassFinish;
}): Promise<PassInput | AiPassResult> {
  const { deps, job, run, firstLook, fail, finish } = a;
  const { db } = deps;
  const { workspaceId, runId } = job.data;
  let reviewScope: PassInput['reviewScope'] = { scope: 'full' };
  let pathsIncremental: PassInput['pathsIncremental'] = null;
  let leftOut = new Set<string>();
  let paths = run.paths;
  if (firstLook && paths.length === 0) {
    if (!deps.rankFirstLook) {
      return fail('no_ranking', 'Choosing files for a first look is not available on this server.');
    }
    paths = await deps.rankFirstLook({ workspaceId, repoId: run.repoId });
    if (paths.length === 0) {
      return finish('skipped', {
        reasonCode: 'nothing_to_rank',
        reason:
          'Nothing to read: every file of a type the AI hunt reads was read in the rolling window and has not changed since, or the scan left no open finding, recent commit or code map entry on such a file (JavaScript and TypeScript are left out unless AI_HUNT_SKIP_LANGS says otherwise).',
      });
    }
  }
  const loaded = await deps.loadSources({
    workspaceId,
    repoId: run.repoId,
    paths,
    ...(firstLook ? { fit: true } : {}),
    ...(job.data.includeTests === true ? { includeTests: true } : {}),
  });
  if (!loaded.ok) return fail(loaded.code, loaded.reason);
  const commitSha = loaded.commitSha;
  let sentFiles = loaded.files;
  const fileHashes = Object.fromEntries(loaded.files.map((f) => [f.path, contentHash(f.content)]));
  const allFiles = new Map(loaded.files.map((f) => [f.path, f.content]));
  if (!firstLook) {
    // W25-07: only the files whose content changed since the last clean
    // pass over these same paths go to the model.
    const decision = await decidePathsScope({
      deps,
      run,
      workspaceId,
      files: Object.entries(fileHashes).map(([p, hash]) => ({ path: p, hash })),
      force: job.data.force === true,
    });
    if (decision.scope === 'incremental') {
      // W25-16: a test file left out of this pass still exists; it is
      // not "gone", so its earlier findings are neither closed nor carried.
      leftOut = new Set(loaded.leftOut ?? []);
      pathsIncremental = {
        ...decision,
        removed: decision.removed.filter((p) => !leftOut.has(p)),
      };
      reviewScope = { scope: 'incremental', baseRunId: decision.baseRunId };
      const changed = new Set(decision.changed);
      sentFiles = loaded.files.filter((f) => changed.has(f.path));
    }
  }
  // W25-07: when no file changed, nothing goes to the specialists (an
  // empty input plans none of them, so no call is made); triage of the
  // rule hits in scope still runs, as new scans may have raised some.
  const input: PassInput['input'] = {
    kind: 'module',
    name: `repo-${run.repoId}`,
    // W27-08: a first look or scheduled pass sends each area only the
    // functions it needs. A pass a person started on named paths reads
    // them whole.
    files:
      run.trigger === 'manual'
        ? sentFiles
        : await focusFiles(db, { workspaceId, repoId: run.repoId }, sentFiles),
  };
  if (firstLook) {
    // The row names exactly what was read, best-ranked first.
    paths = loaded.files.map((f) => f.path);
    await db
      .update(read.aiPassRuns)
      .set({ paths })
      .where(and(eq(read.aiPassRuns.id, runId), eq(read.aiPassRuns.workspaceId, workspaceId)));
  }
  const promptTitle = firstLook
    ? `First look after the first scan: the ${paths.length} files with the most findings and churn`
    : `Repository pass over ${paths.join(', ')}`;
  const filesRead = sentFiles.length;
  const filesSkipped = loaded.skipped ?? null;
  return {
    input,
    promptTitle,
    filesRead,
    filesSkipped,
    unreadable: [],
    diffRanges: null,
    commitSha,
    incremental: null,
    reviewScope,
    reviewedPullRequestId: null,
    fullDiff: [],
    pathsIncremental,
    leftOut,
    fileHashes,
    allFiles,
  };
}

/** Diff modes: the changes of a pull request or commit range. */
async function loadDiffInput(a: {
  deps: AiPassDeps;
  run: PassRun;
  workspaceId: number;
  runId: number;
  job: Job<AiPassJobData>;
  fail: PassFail;
}): Promise<PassInput | AiPassResult> {
  const { deps, run, workspaceId, runId, job, fail } = a;
  const { db } = deps;
  let incremental: PassInput['incremental'] = null;
  let reviewScope: PassInput['reviewScope'] = { scope: 'full' };
  let reviewedPullRequestId: number | null = null;
  if (!deps.loadDiff) {
    return fail('no_diff_source', 'Reviewing a diff is not available on this server.');
  }
  const loaded = await deps.loadDiff({
    workspaceId,
    repoId: run.repoId,
    // Only the diff modes reach here: paths, judge and second opinion return earlier.
    mode: run.mode as 'pull_request' | 'commit_range',
    prNumber: run.prNumber,
    base: run.baseRef,
    head: run.headRef,
  });
  if (!loaded.ok) return fail(loaded.code, loaded.reason);
  const commitSha = loaded.commitSha;
  // W23-07: on a new push to a reviewed pull request, only the hunks
  // changed since the prior reviewed head go to the model.
  let sent = loaded.files;
  if (run.mode === 'pull_request' && run.prNumber !== null) {
    const decision = await decideReviewScope({
      deps,
      run,
      workspaceId,
      headSha: loaded.headRef,
      prFiles: loaded.files.map((f) => f.path),
      force: job.data.force === true,
    });
    if (decision.scope === 'incremental') {
      sent = restrictDiff(loaded.files, decision.changed);
      incremental = decision;
      reviewScope = { scope: 'incremental', baseRunId: decision.baseRunId };
    }
  }
  const fullDiff = loaded.files;
  const input: PassInput['input'] = {
    kind: 'diff',
    files: sent.map((f) => ({ path: f.path, patch: f.patch })),
  };
  const promptTitle = loaded.title;
  const filesRead = sent.length;
  const unreadable = loaded.unreadable;
  const diffRanges = rangesByFile(loaded.files);
  await db
    .update(read.aiPassRuns)
    .set({ baseRef: loaded.baseRef, headRef: loaded.headRef })
    .where(eq(read.aiPassRuns.id, runId));
  if (run.mode === 'pull_request' && run.prNumber !== null) {
    const [pr] = await db
      .select({ id: facts.pullRequests.id })
      .from(facts.pullRequests)
      .where(
        and(
          eq(facts.pullRequests.workspaceId, workspaceId),
          eq(facts.pullRequests.repoId, run.repoId),
          eq(facts.pullRequests.number, run.prNumber),
        ),
      )
      .limit(1);
    reviewedPullRequestId = pr?.id ?? null;
  }
  return {
    input,
    promptTitle,
    filesRead,
    filesSkipped: null,
    unreadable,
    diffRanges,
    commitSha,
    incremental,
    reviewScope,
    reviewedPullRequestId,
    fullDiff,
    pathsIncremental: null,
    leftOut: new Set<string>(),
    fileHashes: null,
    allFiles: new Map(),
  };
}

/** The workspace's gateway, every call attributed to this pass; null when it has no model. */
async function passGateway(
  deps: AiPassDeps,
  workspaceId: number,
  runId: number,
): Promise<PassGateway | null> {
  const { db } = deps;
  const built = await deps.gatewayFor(workspaceId);
  const wg = built
    ? { ...built, gateway: trackPassGateway(built.gateway, db, { workspaceId, runId }) }
    : null;
  return wg;
}

/** The commit read and, for reviews, the scope decided, on the run row. */
async function recordScope(
  db: Database,
  run: PassRun,
  runId: number,
  loaded: PassInput,
): Promise<void> {
  const { commitSha, reviewScope, fileHashes } = loaded;
  await db
    .update(read.aiPassRuns)
    .set({
      commitSha,
      ...(run.mode === 'pull_request' || run.mode === 'paths'
        ? {
            scope: reviewScope.scope,
            baseRunId: reviewScope.baseRunId ?? null,
            promptVersion: reviewPromptVersion(),
          }
        : {}),
      ...(run.mode === 'paths' ? { fileHashes } : {}),
    })
    .where(eq(read.aiPassRuns.id, runId));
}

/** The text each reviewed file had, for the verifier. */
function reviewedText(input: PassInput['input']): Map<string, string> {
  return new Map<string, string>(
    input.kind === 'diff'
      ? input.files.map((f) => [f.path, stripPatchPrefix(f.patch ?? '')])
      : input.kind === 'module'
        ? input.files.map((f) => [f.path, f.content])
        : [],
  );
}

/** Step 1: the planned specialists over the input. */
async function runPassSpecialists(a: {
  wg: PassGateway;
  run: PassRun;
  loaded: PassInput;
  firstLook: boolean;
  maxCalls: number;
  db: Database;
}): Promise<PassSpecialists> {
  const { wg, run, firstLook, maxCalls } = a;
  // W22-05: the code map's routes and guards for the files read.
  const routeFacts = await routeFactsFor(
    a.db,
    run.workspaceId,
    run.repoId,
    reviewedPaths(a.loaded.input),
  );
  const { input, incremental, pathsIncremental, promptTitle } = a.loaded;
  const window = (id: SpecialistId): number | null =>
    contextWindowForRole(wg.routing, specialistById(id).role as LlmRole, wg.hosts);

  // 1. The planned specialists. A third of the call cap (at most what triage can
  // use) is held back for triage, so a tight cap cannot starve it entirely; any
  // of it the specialists do not need is still the cap, not extra.
  // W27-04: a first look triages no rule hits (they are the judge's), so its
  // whole cap goes to reading code.
  const triageReserve = triageReserveFor(run, maxCalls);
  // W27-26: a review that is not a first look reasons as much as
  // AI_REVIEW_REASONING says (a call that sets its own effort keeps it).
  const effort = firstLook ? 'full' : reviewReasoning(globalThis.process.env);
  const reviewGateway: typeof wg.gateway =
    effort === 'full'
      ? wg.gateway
      : {
          ...wg.gateway,
          complete: (prompt, opts) =>
            wg.gateway.complete(
              prompt,
              opts.reasoning !== undefined ? opts : { ...opts, reasoning: effort },
            ),
        };
  return await runSpecialists(input, {
    gateway: reviewGateway,
    ...(routeFacts.size > 0 ? { routeFacts } : {}),
    contextWindowFor: window,
    // W27-05: a first look is one combined review per chunk, small budget.
    maxCalls: firstLook
      ? Math.min(firstLookMaxCalls(globalThis.process.env), maxCalls)
      : maxCalls - triageReserve,
    ...(firstLook
      ? {
          combined: true,
          securityReasoning: firstLookSecurityReasoning(globalThis.process.env),
          quickReasoning: firstLookQuickReasoning(globalThis.process.env),
        }
      : {}),
    // W30-10: a small pull request or incremental review is one call.
    ...(!firstLook && (input.kind === 'diff' || incremental !== null || pathsIncremental !== null)
      ? { smallReviewTokens: smallReviewTokens(globalThis.process.env) }
      : {}),
    prTitle: promptTitle,
    // W30-12: the initiator names the step, for the per-step call log.
    meta: {
      repoId: String(run.repoId),
      prNumber: 0,
      initiator: firstLook
        ? 'ai-pass:first-look'
        : input.kind === 'diff'
          ? 'ai-pass:pull-request'
          : 'ai-pass:review',
    },
  });
}

/** The paths a review input holds (file, module or diff). Pure. */
export function reviewedPaths(input: ReviewInput): string[] {
  if (input.kind === 'file') return [input.path];
  return input.files.map((f) => f.path);
}

/**
 * W22-05: the routes and auth guards the repository's code map found in these
 * files, for the authorization review. Workspace- and repository-filtered
 * (Law 5); an empty map when the repository has no code map.
 */
export async function routeFactsFor(
  db: Database,
  workspaceId: number,
  repoId: number,
  paths: readonly string[],
): Promise<Map<string, RouteFact[]>> {
  const out = new Map<string, RouteFact[]>();
  if (paths.length === 0) return out;
  const f = read.codeIndexFacts;
  const rows = await db
    .select({
      path: f.path,
      kind: f.kind,
      framework: f.framework,
      detail: f.detail,
      line: f.startLine,
    })
    .from(f)
    .innerJoin(
      read.codeIndexes,
      and(eq(read.codeIndexes.id, f.indexId), eq(read.codeIndexes.workspaceId, f.workspaceId)),
    )
    .where(
      and(
        eq(f.workspaceId, workspaceId),
        eq(read.codeIndexes.repoId, repoId),
        inArray(f.kind, ['route', 'auth_guard']),
        inArray(f.path, [...paths]),
      ),
    )
    .orderBy(f.path, f.startLine);
  for (const { path, ...fact } of rows) out.set(path, [...(out.get(path) ?? []), fact]);
  return out;
}

/** What the specialists did, as the run row records it. */
function specialistNotes(
  spec: PassSpecialists,
  mergedNote: { merged?: { before: number; after: number } },
  loaded: PassInput,
): Record<string, unknown> {
  const { filesRead, filesSkipped } = loaded;
  return {
    usage: spec.usage,
    ...mergedNote,
    droppedForBudget: spec.droppedForBudget,
    failures: spec.failures,
    rejected: spec.rejected.length,
    ...(spec.combinedLead
      ? {
          combined: {
            lead: spec.combinedLead,
            leftForBudget: spec.leftForBudget ?? [],
            ...(spec.smallReview ? { smallReview: true } : {}),
          },
        }
      : {}),
    filesRead,
    ...(filesSkipped ? { filesSkipped } : {}),
  };
}

/** Step 2: what the specialists found, as ordinary findings, and how each was raised. */
async function persistSpecialistFindings(a: {
  deps: AiPassDeps;
  run: PassRun;
  workspaceId: number;
  runId: number;
  now: () => Date;
  spec: PassSpecialists;
  found: ReturnType<typeof mergeDuplicateFindings<SpecialistFinding>>['findings'];
  reviewedPullRequestId: number | null;
}): Promise<number[]> {
  const { deps, run, workspaceId, runId, now, spec, found, reviewedPullRequestId } = a;
  const { db } = deps;
  const analysisRunIds: number[] = [];
  for (const [id, usage] of Object.entries(spec.usage) as [
    SpecialistId,
    NonNullable<(typeof spec.usage)[SpecialistId]>,
  ][]) {
    const mine = found.filter((f) => f.specialist === id);
    if (mine.length === 0) continue;
    const sp = specialistById(id);
    const [ar] = await db
      .insert(read.analysisRuns)
      .values({
        workspaceId,
        repoId: run.repoId,
        tier: 2,
        dimension: sp.dimension,
        checklistVersion: sp.checklistVersion,
        modelId: usage.models[0] ?? 'unknown',
        status: 'succeeded',
        passKind: 'find',
        chunkCount: usage.chunks,
        promptTokens: usage.tokensIn,
        outputTokens: usage.tokensOut,
        cacheReadTokens: usage.cacheReadTokens,
        startedAt: run.startedAt ?? now(),
        finishedAt: now(),
      })
      .returning({ id: read.analysisRuns.id });
    analysisRunIds.push(ar!.id);

    const incoming = mine.map((f) => ({
      dimension: f.dimension,
      severity: f.severity,
      confidence: f.confidence,
      file: f.file,
      lineStart: Math.max(1, f.line_range[0]),
      lineEnd: Math.max(1, f.line_range[1]),
      title: f.title,
      evidenceQuote: stripPatchPrefix(f.evidence_quote),
      rationale: f.rationale,
      suggestedFix: f.suggested_fix,
      // No scanner and no rule: these are a model's judgement, not a rule's.
      scannerKey: null,
      ruleId: null,
    }));
    // NO reviewedFiles: that is what would let this auto-resolve other findings.
    await persistFindings(db, {
      workspaceId,
      repoId: run.repoId,
      analysisRunId: ar!.id,
      // W27-36: a review of a pull request raises findings ON that pull
      // request, so its page shows them (they exist on no other branch).
      pullRequestId: reviewedPullRequestId,
      tier: 2,
      findings: incoming,
    });

    const keys = incoming.map((f) =>
      dedupKey({
        dimension: f.dimension,
        file: f.file,
        evidenceQuote: f.evidenceQuote,
        lineStart: f.lineStart,
        scannerKey: null,
        ruleId: null,
      }),
    );
    const rows = await db
      .select({ id: read.findings.id, key: read.findings.dedupKey })
      .from(read.findings)
      .where(
        and(
          eq(read.findings.workspaceId, workspaceId),
          eq(read.findings.repoId, run.repoId),
          inArray(read.findings.dedupKey, keys),
        ),
      );
    const idByKey = new Map(rows.map((r) => [r.key, r.id]));
    for (const [i, f] of mine.entries()) {
      const findingId = idByKey.get(keys[i]!);
      if (findingId === undefined) continue;
      await db
        .insert(read.aiFindingProvenance)
        .values({
          workspaceId,
          findingId,
          aiPassRunId: runId,
          specialist: id,
          checklistVersion: f.checklistVersion,
          model: f.model,
          route: (f.route ?? null) as Record<string, unknown> | null,
          ...(f.also ? { mergedQuotes: f.also } : {}),
        })
        .onConflictDoNothing();
    }
  }
  return analysisRunIds;
}

/**
 * Step 2b: an incremental review decides every OTHER finding of the base pass
 * (W23-07 for a pull request, W25-07 for a repository pass).
 */
async function carryForward(a: {
  db: Database;
  run: PassRun;
  workspaceId: number;
  runId: number;
  loaded: PassInput;
}): Promise<{ carried: number; closed: number } | null> {
  const { db, run, workspaceId, runId } = a;
  const { incremental, pathsIncremental, fullDiff, leftOut, allFiles } = a.loaded;
  let carried: { carried: number; closed: number } | null = null;
  if (incremental) {
    const patches = new Map(fullDiff.map((f) => [f.path, f.patch]));
    carried = await carryForwardReview({
      db,
      workspaceId,
      repoId: run.repoId,
      baseAiPassRunId: incremental.baseRunId,
      newAiPassRunId: runId,
      quoteInDiff: (file, quote) => quoteStillPresent(quote, patches.get(file)),
    });
  } else if (pathsIncremental) {
    // W25-07: the base pass's other findings are decided from the files'
    // full text now: quote still there = carried, file or quote gone = closed.
    carried = await carryForwardReview({
      db,
      workspaceId,
      repoId: run.repoId,
      baseAiPassRunId: pathsIncremental.baseRunId,
      newAiPassRunId: runId,
      // A file left out on purpose (W25-16) was not looked at: its
      // findings stand as they were rather than close as "gone".
      quoteInDiff: (file, quote) => leftOut.has(file) || quoteInText(quote, allFiles.get(file)),
    });
  }
  return carried;
}

/** W25-07: the reason a repository pass with no changed file asked the model nothing. */
function noChangeReason(
  pathsIncremental: PassInput['pathsIncremental'],
  carried: { carried: number; closed: number } | null,
): string | null {
  if (!pathsIncremental || pathsIncremental.changed.length !== 0) return null;
  const at = pathsIncremental.sinceSha.slice(0, 8);
  const gone = pathsIncremental.removed.length;
  const closed = carried?.closed ?? 0;
  return gone > 0
    ? `No file under these paths changed since the pass at ${at}, so the model was not asked again. ${gone} ${gone === 1 ? 'file it read is' : 'files it read are'} gone, and ${closed} ${closed === 1 ? 'finding' : 'findings'} in them closed.`
    : `None of the ${pathsIncremental.unchanged.length} files under these paths changed since the pass at ${at}, so the model was not asked again. Its findings still stand.`;
}

/** An incremental review's carry-forward, for the run row. */
function incrementalNote(
  loaded: PassInput,
  carried: { carried: number; closed: number } | null,
): Record<string, unknown> {
  const { incremental, pathsIncremental, fullDiff } = loaded;
  return {
    ...(incremental && carried
      ? {
          incremental: {
            sinceSha: incremental.sinceSha,
            baseRunId: incremental.baseRunId,
            filesChanged: incremental.changed.length,
            filesInPullRequest: fullDiff.length,
            carriedForward: carried.carried,
            closed: carried.closed,
          },
        }
      : {}),
    ...(pathsIncremental && carried
      ? {
          incremental: {
            sinceSha: pathsIncremental.sinceSha,
            baseRunId: pathsIncremental.baseRunId,
            chain: pathsIncremental.chain,
            filesChanged: pathsIncremental.changed.length,
            filesUnchanged: pathsIncremental.unchanged.length,
            filesRemoved: pathsIncremental.removed.length,
            carriedForward: carried.carried,
            closed: carried.closed,
          },
        }
      : {}),
  };
}

/** Why a pass ended as it did, when that needs saying. */
function endReason(
  noChange: string | null,
  nothingRelevant: boolean,
  unusable: boolean,
): PassPatch {
  return noChange
    ? { reasonCode: 'no_change', reason: noChange }
    : nothingRelevant
      ? {
          reasonCode: 'nothing_relevant',
          reason: 'Nothing in scope needed a specialist, and there was nothing to triage.',
        }
      : unusable
        ? {
            reasonCode: 'specialists_unusable',
            reason:
              'No specialist gave a usable answer (each answer was malformed even after a retry, or the model did not finish in time), so this pass reviewed nothing. Try a model that follows JSON instructions more reliably, or a narrower scope.',
          }
        : {};
}

/** The run row's outcome, from every step's result. */
function passOutcome(a: {
  spec: PassSpecialists;
  mergedNote: { merged?: { before: number; after: number } };
  loaded: PassInput;
  carried: { carried: number; closed: number } | null;
  triage: Awaited<ReturnType<typeof triageStep>>;
  verify: Awaited<ReturnType<typeof verifyStep>>;
  analysisRunIds: number[];
}): { status: 'succeeded' | 'failed' | 'skipped'; patch: PassPatch } {
  const { spec, triage, verify, loaded, carried } = a;
  const { unreadable, pathsIncremental } = loaded;
  const planned = spec.plan.waves.flatMap((w) => w.specialists.map((s) => s.specialist.id));
  const summary = {
    waves: spec.plan.waves.map((w) => ({
      wave: w.wave,
      specialists: w.specialists.map((s) => ({ id: s.specialist.id, reason: s.reason })),
    })),
    skipped: spec.plan.skipped,
    counts: spec.plan.counts,
  };
  const nothingRelevant = planned.length === 0 && triage.skipped !== null;
  // W25-07: the reason a repository pass with no changed file asked the model nothing.
  const noChange = nothingRelevant ? noChangeReason(pathsIncremental, carried) : null;
  // W20-06 (UX_TODO AI-59): a pass where every specialist that ran gave only
  // unusable answers (malformed JSON twice, common with local models) and
  // triage reviewed nothing has reviewed NOTHING. Recorded as failed, with
  // the reason, so it can never read as "✓ finished, no findings".
  const ran = planned.filter((id) => !spec.droppedForBudget.includes(id));
  const failedIds = new Set(spec.failures.map((f) => f.specialist));
  // W27-09: a combined call's failure is recorded against each checklist in it.
  const allSpecialistsFailed =
    ran.length > 0 && ran.every((id) => failedIds.has(id) && (spec.usage[id]?.findings ?? 0) === 0);
  const triageReviewed = ((triage.funnel as { triaged?: number } | null)?.triaged ?? 0) > 0;
  const unusable = allSpecialistsFailed && !triageReviewed;
  return {
    status: nothingRelevant ? 'skipped' : unusable ? 'failed' : 'succeeded',
    patch: {
      plan: summary,
      specialists: {
        ...specialistNotes(spec, a.mergedNote, loaded),
        ...(unreadable.length > 0 ? { unreadable } : {}),
        verify: verify.summary,
        ...incrementalNote(loaded, carried),
      },
      triageFunnel: triage.funnel as unknown as Record<string, unknown> | null,
      triageSkipped: triage.skipped,
      calls: spec.calls + triage.calls + verify.calls,
      analysisRunIds: a.analysisRunIds,
      ...endReason(noChange, nothingRelevant, unusable),
    },
  };
}

export function aiPassProcessor(deps: AiPassDeps) {
  const now = deps.now ?? (() => new Date());
  const baseMaxCalls = deps.maxCalls ?? AI_PASS_MAX_CALLS;

  // W20-21 (UX_TODO AI-29): every model call inside the pass is attributed to
  // it on the egress audit.
  return (job: Job<AiPassJobData>): Promise<AiPassResult> =>
    withAiPass(job.data.runId, () => process(job));

  async function process(job: Job<AiPassJobData>): Promise<AiPassResult> {
    const { workspaceId, runId } = job.data;
    const maxCalls = Math.max(1, Math.min(baseMaxCalls, job.data.maxCalls ?? baseMaxCalls));
    const { db } = deps;

    // Always workspace-filtered (Law 5).
    const [run] = await db
      .select()
      .from(read.aiPassRuns)
      .where(and(eq(read.aiPassRuns.id, runId), eq(read.aiPassRuns.workspaceId, workspaceId)))
      .limit(1);
    if (!run) return { status: 'skipped', code: 'not_found', reason: 'No such pass.' };
    if (run.status !== 'pending') {
      return { status: 'skipped', code: 'already_started', reason: `Already ${run.status}.` };
    }

    const { finish, fail } = passEnders(db, workspaceId, runId, now);
    // W20-11 (UX_TODO AI-60): what a pass had already done when it failed
    // partway (LM Studio crashing during triage, say). The calls were made, so
    // they count toward the monthly cap, and the findings the specialists had
    // already written are on the repository; both were dropped from the row.
    // Calls inside a triage step that then threw are not known here, so the
    // count is the specialists' (a floor, never an overcount).
    let progress: Partial<typeof read.aiPassRuns.$inferInsert> = {};

    const held = await holdOrStart({ deps, job, run, now, finish });
    if (held) return held;
    const firstLook = run.mode === 'paths' && run.trigger === 'after_scan';

    if (run.mode === 'second_opinion') {
      try {
        return await secondOpinionStep({ deps, run, workspaceId, runId, maxCalls, fail, finish });
      } catch (err) {
        return fail('error', safeErrorText(err));
      }
    }

    if (run.mode === 'judge') {
      try {
        return await judgeStep({ deps, run, workspaceId, runId, now, fail, finish });
      } catch (err) {
        return fail('error', safeErrorText(err));
      }
    }

    try {
      const wg = await passGateway(deps, workspaceId, runId);
      if (!wg) {
        return fail(
          'no_gateway',
          'No model is configured for this workspace, so there was nothing to run the pass on. Add one in Settings → Models.',
        );
      }

      // What is reviewed: the repository's files at its head (paths mode), or the
      // changes of a pull request / commit range (diff modes).
      const loaded =
        run.mode === 'paths'
          ? await loadPathsInput({ deps, job, run, firstLook, fail, finish })
          : await loadDiffInput({ deps, run, workspaceId, runId, job, fail });
      if (!('input' in loaded)) return loaded;
      await recordScope(db, run, runId, loaded);

      const spec = await runPassSpecialists({ wg, run, loaded, firstLook, maxCalls, db: deps.db });
      // W30-11: copies of one problem (same file, area and overlapping lines)
      // become one finding before anything is stored or verified; the other
      // copies' quotes ride on its provenance row.
      const merge = mergeDuplicateFindings(spec.findings);
      const found = merge.findings;
      const mergedNote =
        merge.after < merge.before ? { merged: { before: merge.before, after: merge.after } } : {};
      progress = { calls: spec.calls, specialists: specialistNotes(spec, mergedNote, loaded) };

      // 2. Persist what they found, as ordinary findings, and how each was raised.
      const analysisRunIds = await persistSpecialistFindings({
        deps,
        run,
        workspaceId,
        runId,
        now,
        spec,
        found,
        reviewedPullRequestId: loaded.reviewedPullRequestId,
      });

      // 2b. W23-07: an incremental review decides every OTHER finding of the base
      // pass from the new full diff: quote still there = carried, gone = closed.
      const carried = await carryForward({ db, run, workspaceId, runId, loaded });

      // 3. Evidence-fed triage of RULE-raised findings in scope.
      const triage = await triageStep({
        deps,
        wg,
        run,
        workspaceId,
        runId,
        callsSoFar: spec.calls,
        maxCalls,
        now,
        diffRanges: loaded.diffRanges,
      });

      // 4. W21-03: a second model's verdict on what the specialists raised
      // (severity 3 and up; every finding on a hunt, W22-04), with the calls
      // the pass has left. A contradiction
      // MARKS a finding; it is never dismissed by a model.
      const verify = await verifyStep({
        deps,
        wg,
        run,
        workspaceId,
        runId,
        callsSoFar: spec.calls + triage.calls,
        maxCalls,
        findings: found,
        fileText: reviewedText(loaded.input),
      });

      const end = passOutcome({
        spec,
        mergedNote,
        loaded,
        carried,
        triage,
        verify,
        analysisRunIds,
      });
      const done = await finish(end.status, end.patch);
      if (firstLook)
        await repriceAfterHunt(deps, verify.summary, { workspaceId, repoId: run.repoId, runId });
      return done;
    } catch (err) {
      // A local-only refusal arrives here with its sentence (role and connection).
      return fail('error', safeErrorText(err), progress);
    }
  }
}

/**
 * W23-07: full or incremental. Looks for the latest FINISHED review of this pull
 * request; the cheap checks (no prior, different prompt version, same head,
 * `force`) decide without a forge call. Any failure to compare is a full review.
 */
async function decideReviewScope(a: {
  deps: AiPassDeps;
  run: typeof read.aiPassRuns.$inferSelect;
  workspaceId: number;
  headSha: string;
  prFiles: string[];
  force: boolean;
}): Promise<ReviewScopePlan> {
  const { db } = a.deps;
  const [row] = await db
    .select()
    .from(read.aiPassRuns)
    .where(
      and(
        eq(read.aiPassRuns.workspaceId, a.workspaceId),
        eq(read.aiPassRuns.repoId, a.run.repoId),
        eq(read.aiPassRuns.mode, 'pull_request'),
        eq(read.aiPassRuns.prNumber, a.run.prNumber as number),
        eq(read.aiPassRuns.status, 'succeeded'),
        sql`${read.aiPassRuns.id} < ${a.run.id}`,
        isNotNull(read.aiPassRuns.commitSha),
      ),
    )
    .orderBy(desc(read.aiPassRuns.id))
    .limit(1);
  const specialists = (row?.specialists ?? {}) as {
    droppedForBudget?: unknown[];
    failures?: unknown[];
    unreadable?: unknown[];
  };
  const prior = row
    ? {
        runId: row.id,
        headSha: row.commitSha as string,
        promptVersion: row.promptVersion,
        completeAndClean:
          (specialists.droppedForBudget ?? []).length === 0 &&
          (specialists.failures ?? []).length === 0 &&
          (specialists.unreadable ?? []).length === 0,
      }
    : null;
  const promptVersion = reviewPromptVersion();
  const args = { prior, newHeadSha: a.headSha, promptVersion, force: a.force };
  const comparison =
    needsCompare(args) === 'compare' && a.deps.compareHeads && prior
      ? await a.deps.compareHeads({
          workspaceId: a.workspaceId,
          repoId: a.run.repoId,
          base: prior.headSha,
          head: a.headSha,
        })
      : null;
  return planReviewScope({ ...args, comparison, prFiles: a.prFiles });
}

/**
 * W25-07: full or incremental for a repository pass. The base is the latest
 * SUCCEEDED pass over exactly the same paths that read a head (a skipped
 * "nothing changed" row is not a base: it reviewed nothing). Its stored file
 * hashes say which files the model already answered for.
 */
async function decidePathsScope(a: {
  deps: AiPassDeps;
  run: typeof read.aiPassRuns.$inferSelect;
  workspaceId: number;
  files: { path: string; hash: string }[];
  force: boolean;
}): Promise<PathsScopePlan> {
  const rows = await a.deps.db
    .select()
    .from(read.aiPassRuns)
    .where(
      and(
        eq(read.aiPassRuns.workspaceId, a.workspaceId),
        eq(read.aiPassRuns.repoId, a.run.repoId),
        eq(read.aiPassRuns.mode, 'paths'),
        eq(read.aiPassRuns.status, 'succeeded'),
        sql`${read.aiPassRuns.id} < ${a.run.id}`,
        isNotNull(read.aiPassRuns.commitSha),
      ),
    )
    .orderBy(desc(read.aiPassRuns.id))
    .limit(20);
  const key = (paths: readonly string[]) => JSON.stringify([...paths].sort());
  const row = rows.find(
    (r) => r.workspaceId === a.workspaceId && key(r.paths) === key(a.run.paths),
  );
  const specialists = (row?.specialists ?? {}) as {
    droppedForBudget?: unknown[];
    failures?: unknown[];
    unreadable?: unknown[];
    incremental?: { chain?: number };
  };
  const prior = row
    ? {
        runId: row.id,
        commitSha: row.commitSha as string,
        promptVersion: row.promptVersion,
        fileHashes: row.fileHashes ?? null,
        completeAndClean:
          (specialists.droppedForBudget ?? []).length === 0 &&
          (specialists.failures ?? []).length === 0 &&
          (specialists.unreadable ?? []).length === 0,
        chain: row.scope === 'incremental' ? (specialists.incremental?.chain ?? 1) : 0,
      }
    : null;
  return planPathsScope({
    prior,
    promptVersion: reviewPromptVersion(),
    files: a.files,
    force: a.force,
  });
}

type SpecialistFinding = Awaited<ReturnType<typeof runSpecialists>>['findings'][number];

/** What the verify step did, on the pass row (specialists.verify). */
export interface PassVerifySummary {
  asked: number;
  confirmed: number;
  contradicted: number;
  /** Findings at or above the floor that got no second opinion, and the first reason why. */
  unverified: number;
  reason: string | null;
}

async function verifyStep(a: {
  deps: AiPassDeps;
  wg: { gateway: AnalysisGateway; hosts: T2Host[] };
  run: typeof read.aiPassRuns.$inferSelect;
  workspaceId: number;
  runId: number;
  callsSoFar: number;
  maxCalls: number;
  findings: readonly SpecialistFinding[];
  fileText: ReadonlyMap<string, string>;
}): Promise<{ summary: PassVerifySummary | null; calls: number }> {
  // W22-04: every finding a hunt raises gets the second opinion, whatever its
  // severity, most severe first so a short cap covers the ones that rank highest.
  const due = verifyQueue(a.run, a.findings);
  if (!a.deps.verifierFor || due.length === 0) return { summary: null, calls: 0 };
  const summary: PassVerifySummary = {
    asked: 0,
    confirmed: 0,
    contradicted: 0,
    unverified: 0,
    reason: null,
  };
  const remaining = Math.max(0, a.maxCalls - a.callsSoFar);
  const verifier = a.deps.verifierFor({
    workspaceId: a.workspaceId,
    repoId: a.run.repoId,
    hosts: a.wg.hosts,
    maxCalls: remaining,
    wrap: (g) =>
      trackPassGateway(g, a.deps.db, { workspaceId: a.workspaceId, runId: a.runId }, a.callsSoFar),
  });
  const verdicts: { dedupKey: string; verify: FindingVerify }[] = [];
  for (const f of due) {
    const evidenceQuote = stripPatchPrefix(f.evidence_quote);
    const lineStart = Math.max(1, f.line_range[0]);
    const before = verifier.calls();
    const v = findingVerdict(
      await verifier.verify({
        title: f.title,
        evidenceQuote,
        file: f.file,
        severity: f.severity,
        dimension: f.dimension,
        rationale: f.rationale,
        excerpt: excerptAround(a.fileText.get(f.file) ?? evidenceQuote, {
          quote: evidenceQuote,
          line: lineStart,
        }),
        finder: { providerId: f.route?.providerId ?? null, model: f.model ?? null },
      }),
    );
    if (verifier.calls() > before) summary.asked += 1;
    if (v.status === 'confirmed') summary.confirmed += 1;
    else if (v.status === 'contradicted') summary.contradicted += 1;
    else {
      summary.unverified += 1;
      summary.reason ??= v.reason;
    }
    verdicts.push({
      dedupKey: dedupKey({
        dimension: f.dimension,
        file: f.file,
        evidenceQuote,
        lineStart,
        scannerKey: null,
        ruleId: null,
      }),
      verify: v,
    });
  }
  await recordVerdicts(a.deps.db, {
    workspaceId: a.workspaceId,
    repoId: a.run.repoId,
    verdicts,
  });
  return { summary, calls: verifier.calls() };
}

/**
 * What the verify step asks about: on a first look or hunt (W22-04) every
 * finding, most severe first; otherwise severity 3 and up (W21-03). Pure.
 */
export function verifyQueue<T extends { severity: number }>(
  run: { mode: string; trigger: string },
  findings: readonly T[],
): T[] {
  if (!isFirstLook(run)) return findings.filter((f) => needsVerification(f.severity));
  return [...findings].sort((x, y) => y.severity - x.severity);
}

/**
 * W22-04: a hunt's verdicts move its findings' ranking today, not at the next
 * scan's reprice (the same hook the judge uses).
 */
async function repriceAfterHunt(
  deps: AiPassDeps,
  summary: PassVerifySummary | null,
  target: { workspaceId: number; repoId: number; runId: number },
): Promise<void> {
  if ((summary?.asked ?? 0) === 0) return;
  await deps.judge?.afterVerdicts?.(target).catch(() => undefined);
}

/**
 * W22-04: calls a hunt holds for the second opinion on top of its review
 * calls, so the review cannot spend them all and leave its findings unverified.
 */
export const HUNT_VERIFY_CALLS = 8;

/** Why a first look's triage step did not run (W27-04). */
export const FIRST_LOOK_TRIAGE_SKIPPED =
  'A first look reviews code only; rule hits from the scan are left to the AI judge.';

/**
 * Calls held back from the specialists for triage: none on a first look
 * (W27-04, it triages nothing), otherwise a third of the cap, at most what
 * triage can use.
 */
export function triageReserveFor(run: { mode: string; trigger: string }, maxCalls: number): number {
  if (isFirstLook(run)) return 0;
  return Math.min(TRIAGE_TOP_N * 2, Math.floor(maxCalls / 3));
}

/** True when a judge run for the repository is waiting or running. Workspace-filtered (Law 5). */
async function activeJudgeRun(db: Database, workspaceId: number, repoId: number): Promise<boolean> {
  const [row] = await db
    .select({ id: read.aiPassRuns.id })
    .from(read.aiPassRuns)
    .where(
      and(
        eq(read.aiPassRuns.workspaceId, workspaceId),
        eq(read.aiPassRuns.repoId, repoId),
        eq(read.aiPassRuns.mode, 'judge'),
        inArray(read.aiPassRuns.status, ['pending', 'running']),
      ),
    )
    .limit(1);
  return row !== undefined;
}

async function triageStep(a: {
  deps: AiPassDeps;
  wg: { gateway: AnalysisGateway; hosts: T2Host[]; routing?: RoutingPolicy };
  run: typeof read.aiPassRuns.$inferSelect;
  workspaceId: number;
  runId: number;
  callsSoFar: number;
  maxCalls: number;
  now: () => Date;
  /** Diff modes: the lines the change adds, per file; triage is limited to findings on them. */
  diffRanges: Map<string, [number, number][]> | null;
}): Promise<{ funnel: object | null; skipped: string | null; calls: number }> {
  const { db } = a.deps;
  // W27-04: rule hits after a scan belong to the AI judge. A first look asking
  // the same hit at the same time would only race it and throw one answer away.
  if (isFirstLook(a.run)) {
    return { funnel: null, skipped: FIRST_LOOK_TRIAGE_SKIPPED, calls: 0 };
  }
  const remaining = a.maxCalls - a.callsSoFar;
  if (remaining < 1) {
    return {
      funnel: null,
      skipped: 'The call cap was used up by the specialists, so triage did not run.',
      calls: 0,
    };
  }

  // Rule-raised, open, with the stored code context (no forge call), in scope,
  // and not already carrying a suggestion - one suggestion per finding, and a
  // person's decision is never re-asked.
  const rows = await db
    .select()
    .from(read.findings)
    .where(
      and(
        eq(read.findings.workspaceId, a.workspaceId),
        eq(read.findings.repoId, a.run.repoId),
        eq(read.findings.status, 'open'),
        eq(read.findings.experimental, false),
        isNotNull(read.findings.scannerKey),
        isNotNull(read.findings.ruleId),
        isNotNull(read.findings.file),
        isNotNull(read.findings.lineStart),
        isNotNull(read.findings.contextLines),
        sql`not exists (select 1 from ai_triage_verdicts v where v.finding_id = ${read.findings.id} and v.workspace_id = ${a.workspaceId})`,
      ),
    )
    .orderBy(desc(read.findings.effectiveRisk))
    .limit(200);
  // W27-04: a judge run waiting or running for this repository takes every open
  // judged-dimension hit without a verdict when it starts, so those are left to it.
  const judgeActive = await activeJudgeRun(db, a.workspaceId, a.run.repoId);
  const judged = new Set<string>(JUDGE_DIMENSIONS);
  const ranges = a.diffRanges;
  const scoped = rows.filter((r) => {
    if (r.file === null) return false;
    // W25-16 / W27-04: no model time on rule hits in test code.
    if (isTestPath(r.file)) return false;
    if (judgeActive && judged.has(r.dimension)) return false;
    // Diff modes: only a finding on lines the change adds or alters.
    if (ranges) {
      const mine = ranges.get(r.file);
      return mine !== undefined && overlaps(mine, r.lineStart!, r.lineEnd ?? r.lineStart!);
    }
    return inScope(r.file, a.run.paths);
  });
  if (scoped.length === 0) {
    return {
      funnel: null,
      skipped: ranges
        ? 'No open rule-raised finding sits on lines this change adds or alters (with stored code context and no earlier suggestion), so there was nothing to triage.'
        : 'No open rule-raised finding in scope has stored code context and no earlier suggestion, so there was nothing to triage.',
      calls: 0,
    };
  }

  const byKey = new Map(scoped.map((r) => [r.dedupKey, r]));
  const candidates: TriageCandidate[] = await triageCandidatesWithMap(db, scoped);

  const result = await runTriage(candidates, {
    gateway: a.wg.gateway,
    contextWindow: contextWindowForRole(a.wg.routing, 'triage', a.wg.hosts),
    limit: TRIAGE_TOP_N,
    maxCalls: remaining,
    meta: { repoId: String(a.run.repoId), prNumber: 0, initiator: 'ai-pass:triage' },
  });

  for (const p of result.proposals) {
    const row = byKey.get(p.dedupKey);
    if (!row) continue;
    await db
      .insert(read.aiTriageVerdicts)
      .values({
        workspaceId: a.workspaceId,
        findingId: row.id,
        aiPassRunId: a.runId,
        verdict: p.verdict,
        confidence: p.confidence,
        model: p.model,
        checklistVersion: p.checklistVersion,
        rationale: p.rationale,
        citations: p.citations,
        vexJustification: p.vex?.justification ?? null,
        vexStatement: p.vex?.statement ?? null,
        impact: p.impact ?? null,
        impactReason: p.impactReason ?? null,
        // Only a patch that a re-scan proved is ever stored.
        patchDiff: p.patch?.status === 'verified' ? p.patch.diff : null,
        patchStatus: p.patch?.status ?? 'not_attempted',
        patchReason: p.patch?.reason ?? null,
        route: p.route as Record<string, unknown> | null,
        // W20-25 (UX_TODO X-10): which connection answered, as columns.
        ...verifierColumns(p.route),
      })
      .onConflictDoNothing();
  }
  return { funnel: result.funnel, skipped: null, calls: result.calls };
}

/**
 * W22-03: a judge run - the open rule hits after a scan, judged one at a time
 * within the workspace's budget (ai-judge.ts). Same gateway, cancel check and
 * call counter as a pass; never changes a finding's status.
 */
async function judgeStep(a: {
  deps: AiPassDeps;
  run: typeof read.aiPassRuns.$inferSelect;
  workspaceId: number;
  runId: number;
  now: () => Date;
  fail: (code: string, reason: string) => Promise<AiPassResult>;
  finish: (
    status: 'succeeded' | 'failed' | 'skipped',
    patch?: Partial<typeof read.aiPassRuns.$inferInsert>,
  ) => Promise<AiPassResult>;
}): Promise<AiPassResult> {
  const { deps, run, workspaceId, runId } = a;
  const built = await (deps.judge?.gatewayFor ?? deps.gatewayFor)(workspaceId);
  if (!built) {
    return a.fail(
      'no_gateway',
      'No model is configured for this workspace, so no rule hit was judged. Add one in Settings → Models.',
    );
  }
  const wg = {
    ...built,
    gateway: trackPassGateway(built.gateway, deps.db, { workspaceId, runId }),
  };
  const fixes = deps.judge?.fixes;
  const fixesOn = fixes !== undefined && fixes.config.enabled && fixes.config.top > 0;
  const judged = await runJudge({
    db: deps.db,
    run,
    workspaceId,
    runId,
    wg,
    config: deps.judge?.config ?? judgeConfigFromEnv(process.env),
    now: a.now,
    ...(deps.judge?.egress ? { egress: deps.judge.egress } : {}),
    ...(fixesOn
      ? {
          fixReserve: {
            share: FIX_RESERVE_SHARE,
            pending:
              (await pickFixTargets(deps.db, workspaceId, run.repoId, 1, a.now())).targets.length >
              0,
          },
        }
      : {}),
  });

  // W22-09: then verified fixes for the top confirmed findings, with what the
  // run has left (its deadline and calls), through the same tracked gateway.
  let status = judged.status;
  let patch = judged.patch;
  if (fixes !== undefined && judged.budget) {
    const drafted = await runFixes({
      db: deps.db,
      workspaceId,
      repoId: run.repoId,
      runBudget: judged.budget.kind,
      gateway: wg.gateway,
      // W30-24: kept fixes get a second check from another connection, through
      // the run's tracked gateway (cancel check, counted on its row).
      deps:
        deps.verifierFor && !fixes.secondCheckFor
          ? {
              ...fixes,
              secondCheckFor: (ws, repoId) =>
                deps.verifierFor!({
                  workspaceId: ws,
                  repoId,
                  hosts: wg.hosts,
                  maxCalls: judged.budget!.callsLeft,
                  wrap: (g) => trackPassGateway(g, deps.db, { workspaceId, runId }),
                }).patchAsk ?? null,
            }
          : fixes,
      deadlineMs: judged.budget.deadlineMs,
      callsLeft: judged.budget.callsLeft,
      now: a.now,
    });
    patch = withFixes(patch, drafted.summary, drafted.calls);
    // Nothing to judge, but fixes were drafted: the run did something.
    if (status === 'skipped' && drafted.summary.attempts.length > 0) {
      status = 'succeeded';
      patch = { ...patch, reasonCode: null, reason: null };
    }
  } else if (fixes !== undefined) {
    patch = withFixes(
      patch,
      emptyFixSummary(fixes.config.top, judged.patch.reasonCode ?? 'judge_stopped'),
      0,
    );
  }
  const result = await a.finish(status, patch);
  if (judged.verdicts > 0) {
    await deps.judge
      ?.afterVerdicts?.({ workspaceId, repoId: run.repoId, runId })
      .catch(() => undefined);
  }
  return result;
}

/** The run's row with the drafting step's summary (plan.fixes) and calls added. */
function withFixes(
  patch: Partial<typeof read.aiPassRuns.$inferInsert>,
  summary: FixSummary,
  calls: number,
): Partial<typeof read.aiPassRuns.$inferInsert> {
  const plan = (patch.plan ?? {}) as Record<string, unknown>;
  return {
    ...patch,
    plan: { ...plan, fixes: summary },
    calls: (patch.calls ?? 0) + calls,
  };
}

/**
 * The connection behind a triage answer (W20-25, UX_TODO X-10), from the route
 * the gateway recorded: its id while it exists, and its name kept beside it.
 */
export function verifierColumns(route: unknown): {
  llmProviderId: number | null;
  connectionName: string | null;
} {
  const r = (route ?? {}) as { providerId?: unknown; providerName?: unknown };
  return {
    llmProviderId:
      typeof r.providerId === 'number' && Number.isInteger(r.providerId) ? r.providerId : null,
    connectionName:
      typeof r.providerName === 'string' && r.providerName !== ''
        ? r.providerName.slice(0, 200)
        : null,
  };
}

/** A rule-raised finding with stored context, as triage reads it. */
export function triageCandidateOf(r: typeof read.findings.$inferSelect): TriageCandidate {
  return {
    finding: {
      dedupKey: r.dedupKey,
      scannerKey: r.scannerKey!,
      ruleId: r.ruleId!,
      title: r.title,
      dimension: r.dimension,
      file: r.file!,
      lineStart: r.lineStart!,
      lineEnd: r.lineEnd ?? r.lineStart!,
      evidenceQuote: r.evidence,
    },
    // Only dependency findings carry a reachability tier; for a rule-raised code
    // finding it is "not computed" and the prompt says so.
    reachability: { tier: null },
    source: r.contextLines!,
    sourceStartLine: r.contextStartLine ?? 1,
    // W22-02: the evidence captured at scan time; null (old rows, unknown
    // shape) leaves the judge with the stored lines alone, as before.
    packet: parseContextPacket(r.contextPacket),
    effectiveRisk: Number(r.effectiveRisk ?? 0),
  };
}

const log = createLogger({ name: 'repopulse-ai-pass' });

/**
 * W22-02 slice 2: the candidates with what the code map knows about each
 * flagged line (graph callers and callees, route and guard facts). The map is
 * read, never built here; no map, a missing file or a failed read leaves that
 * hit with its stored context alone, as before.
 */
export async function triageCandidatesWithMap(
  db: Database,
  rows: readonly (typeof read.findings.$inferSelect)[],
): Promise<TriageCandidate[]> {
  const runIds = [
    ...new Set(rows.flatMap((r) => [r.lastSeenScanRunId ?? r.scanRunId ?? []].flat())),
  ];
  const commits = new Map<number, string>();
  if (runIds.length > 0 && rows.length > 0) {
    const found = await db
      .select({ id: security.scanRuns.id, commitSha: security.scanRuns.commitSha })
      .from(security.scanRuns)
      .where(
        and(
          eq(security.scanRuns.workspaceId, rows[0]!.workspaceId),
          inArray(security.scanRuns.id, runIds),
        ),
      );
    for (const f of found) commits.set(f.id, f.commitSha);
  }
  const out: TriageCandidate[] = [];
  for (const r of rows) {
    const candidate = triageCandidateOf(r);
    try {
      const runId = r.lastSeenScanRunId ?? r.scanRunId;
      candidate.graph = await graphContextOf(
        db,
        { workspaceId: r.workspaceId, repoId: r.repoId },
        {
          file: r.file!,
          line: r.lineStart!,
          commitSha: runId !== null ? (commits.get(runId) ?? null) : null,
        },
      );
    } catch (err) {
      // The map is extra evidence: a failed read never stops triage.
      log.warn({ err, findingId: r.id }, 'ai-pass: code map context read failed');
      candidate.graph = null;
    }
    out.push(candidate);
  }
  return out;
}

/** What POST .../second-opinion stored on the run's plan. */
interface SecondOpinionPlan {
  verdict_id: number;
  finding_id: number;
  provider_id: number;
  model: string;
}

/** Model calls one second opinion may make: one answer and one corrective retry. */
const SECOND_OPINION_CALLS = 2;

/**
 * A SECOND OPINION (W20-18, UX_TODO AI-14): the same evidence-fed triage of one
 * finding, asked of the connection and model the person chose, stored beside
 * the suggestion it checks. Where it may go is checked AGAIN here, at the moment
 * code would be sent: a connection off the network needs the repository's
 * Tier-3 opt-in and local-only off (decision 2026-10-20). The gateway writes the
 * egress audit row for any call that leaves the network.
 */
async function secondOpinionStep(a: {
  deps: AiPassDeps;
  run: typeof read.aiPassRuns.$inferSelect;
  workspaceId: number;
  runId: number;
  maxCalls: number;
  fail: (
    code: string,
    reason: string,
    extra?: Partial<typeof read.aiPassRuns.$inferInsert>,
  ) => Promise<AiPassResult>;
  finish: (
    status: 'succeeded' | 'failed' | 'skipped',
    patch?: Partial<typeof read.aiPassRuns.$inferInsert>,
  ) => Promise<AiPassResult>;
}): Promise<AiPassResult> {
  const { db } = a.deps;
  const plan = (a.run.plan as { second_opinion?: SecondOpinionPlan } | null)?.second_opinion;
  if (!plan || !a.deps.secondOpinionGatewayFor) {
    return a.fail('no_second_opinion', 'Second opinions are not available on this server.');
  }

  const [row] = await db
    .select({ v: read.aiTriageVerdicts, f: read.findings })
    .from(read.aiTriageVerdicts)
    .innerJoin(read.findings, eq(read.findings.id, read.aiTriageVerdicts.findingId))
    .where(
      and(
        eq(read.aiTriageVerdicts.id, plan.verdict_id),
        eq(read.aiTriageVerdicts.findingId, plan.finding_id),
        eq(read.aiTriageVerdicts.workspaceId, a.workspaceId),
        eq(read.findings.workspaceId, a.workspaceId),
        eq(read.findings.repoId, a.run.repoId),
      ),
    )
    .limit(1);
  if (!row) return a.fail('not_found', 'The suggestion or its finding no longer exists.');
  const f = row.f;
  if (!f.scannerKey || !f.ruleId || !f.file || f.lineStart === null || !f.contextLines) {
    return a.fail(
      'no_context',
      'The finding no longer has the stored lines of code a second opinion reads.',
    );
  }

  // Where the code would go, decided from the server's own facts, now.
  const provider = (await providersFor(db, a.workspaceId)).find(
    (p) => p.id === plan.provider_id && p.enabled,
  );
  if (!provider) {
    return a.fail(
      'no_connection',
      'The chosen model connection was removed or switched off before the second opinion ran.',
    );
  }
  if (describeEndpoint(provider.kind, provider.baseUrl).leavesNetwork) {
    const { localOnly } = await loadStoredRouting(db, a.workspaceId);
    if (localOnly) {
      return a.fail(
        'local_only_forbids',
        'Local-only is on, and the chosen model is off your network. Nothing was sent.',
      );
    }
    const [repo] = await db
      .select({ optIn: core.repos.tier3OptIn })
      .from(core.repos)
      .where(and(eq(core.repos.id, a.run.repoId), eq(core.repos.workspaceId, a.workspaceId)))
      .limit(1);
    if (!repo?.optIn) {
      return a.fail(
        'tier3_not_opted_in',
        'The chosen model is off your network, and this repository is not opted in to Tier 3. Nothing was sent.',
      );
    }
  }

  const wg = await a.deps.secondOpinionGatewayFor(a.workspaceId, {
    providerId: plan.provider_id,
    model: plan.model,
  });
  if (!wg) {
    return a.fail(
      'no_connection',
      'The chosen model connection could not be used (it did not resolve). See Settings → Models.',
    );
  }

  const result = await runTriage(await triageCandidatesWithMap(db, [f]), {
    gateway: wg.gateway,
    contextWindow: wg.hosts[0]?.contextWindow ?? null,
    limit: 1,
    maxCalls: Math.min(a.maxCalls, SECOND_OPINION_CALLS),
    meta: { repoId: String(a.run.repoId), prNumber: 0, initiator: 'ai-second-opinion' },
  });
  const funnel = result.funnel as unknown as Record<string, unknown>;
  const p = result.proposals[0];
  if (!p) {
    const why = result.rejections[0];
    return a.fail(
      'no_answer',
      `${plan.model} gave no usable answer${why ? ` (${why.reason}: ${why.detail})` : ''}.`,
      { calls: result.calls, triageFunnel: funnel },
    );
  }
  await db
    .insert(read.aiTriageVerdicts)
    .values({
      workspaceId: a.workspaceId,
      findingId: f.id,
      aiPassRunId: a.runId,
      secondOpinionOf: row.v.id,
      verdict: p.verdict,
      confidence: p.confidence,
      model: p.model,
      checklistVersion: p.checklistVersion,
      rationale: p.rationale,
      citations: p.citations,
      vexJustification: p.vex?.justification ?? null,
      vexStatement: p.vex?.statement ?? null,
      // No patch proof runs for a second opinion: it is a verdict, not a fix.
      patchStatus: 'not_attempted',
      route: p.route as Record<string, unknown> | null,
      ...verifierColumns(p.route),
    })
    .onConflictDoNothing();
  return a.finish('succeeded', { calls: result.calls, triageFunnel: funnel });
}

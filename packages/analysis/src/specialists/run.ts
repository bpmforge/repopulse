import {
  budgetForContext,
  chunkDiff,
  estimateTokens,
  type ChunkBudget,
  type SkippedFile,
} from '../chunker/index.js';
import { buildChunkPrompt } from '../chunker/prompt.js';
import type { RouteFacts } from '../chunker/authz.js';
import type { AnalysisGateway, Dimension } from '../gateway/types.js';
import { FindingParseError, validateFindings, type Finding } from '../schema/finding.js';
import type { RouteRecord } from '../routing/index.js';
import { ModelNoAnswerError, ModelTimeoutError, ProviderError } from '../t2/client.js';
import {
  buildCombinedPrompt,
  combinedBudget,
  COMBINED_CHUNK_TOKENS,
  COMBINED_QUICK_CHUNK_TOKENS,
  splitByDimension,
} from './combined.js';
import { fileAreas, planWaves, securityPriority, type Plan } from './planner.js';
import type { Specialist, SpecialistId } from './registry.js';
import { toCombinedDiffFiles, toDiffFiles, toDiffFilesFor, type ReviewInput } from './units.js';

// Running the roster (W19-03).
//
// plan -> for each wave, for each specialist: chunk to THAT specialist's model's
// context window -> one gateway call per chunk -> validate. Calls go through the
// gateway only (Law 8), so routing, the egress audit and local-only apply with
// no code here. A call budget caps the work, dropping later waves first and
// SAYING SO in the result — a run that quietly did less would read as clean.

export interface SpecialistRunDeps {
  gateway: AnalysisGateway;
  /**
   * W22-05: the routes and auth guards the code map found, by file; the
   * security prompt adds the authorization review for chunks with a route.
   */
  routeFacts?: RouteFacts;
  /** Probed context window of the model that will serve this specialist; null = unknown. */
  contextWindowFor?: (id: SpecialistId) => number | null;
  /** Hard cap on gateway calls for the whole run. Later waves are dropped first. */
  maxCalls?: number;
  prTitle: string;
  prBody?: string | null;
  meta: { repoId: string; prNumber: number; initiator: string };
  only?: readonly SpecialistId[];
  /** Run `only` specialists regardless of relevance (evaluations). */
  force?: boolean;
  /**
   * W27-05: one call per chunk with every planned checklist (the first look),
   * instead of one call per specialist per chunk. Chunks past the call budget
   * are left out and named in `leftForBudget`; the files are ranked best first.
   */
  combined?: boolean;
  /**
   * W27-11: how much the first look's security review reasons. 'low' (the
   * default) took 107-173 s a call on gin; 'full' leaves it to the model
   * (6-14 min a call on gin, and it found an open redirect 'low' missed).
   */
  securityReasoning?: 'low' | 'medium' | 'full';
  /**
   * W27-16: how much the first look's quick group (every area but security)
   * reasons. 'none' (the default) answers in seconds; measured on gin
   * (2026-11-18) it returned an empty list for every call.
   */
  quickReasoning?: 'none' | 'low';
  /**
   * W30-10: a review whose code is at most this many tokens is read in ONE
   * combined call (every planned checklist, the review's own reasoning)
   * instead of one call per area. Above it nothing changes. Absent or 0 = off.
   */
  smallReviewTokens?: number;
}

/** W30-10: the code a review sends, in tokens (what decides a small review). */
export function reviewTokens(input: ReviewInput): number {
  return toDiffFiles(input).reduce((t, f) => t + estimateTokens(f.patch ?? ''), 0);
}

export interface SpecialistFinding extends Finding {
  specialist: SpecialistId;
  checklistVersion: string;
  /** The routing link that served the call that raised it (W19-09). */
  route: RouteRecord | null;
  /** The model that answered. */
  model: string;
}

/** What one specialist cost and found, for the pass record (W19-09). */
export interface SpecialistUsage {
  calls: number;
  chunks: number;
  tokensIn: number;
  tokensOut: number;
  /** Input tokens served from a provider prompt cache (W23-06); inside tokensIn. */
  cacheReadTokens: number;
  /** Models seen, in order of first use. */
  models: string[];
  findings: number;
  rejected: number;
}

export interface SpecialistRunResult {
  plan: Plan;
  findings: SpecialistFinding[];
  /** Dropped because the quote is not in the code shown — counted, never silent. */
  rejected: { specialist: SpecialistId; reason: string }[];
  /** A chunk that could not be answered or parsed, after one retry. */
  failures: { specialist: SpecialistId; paths: string[]; error: string }[];
  skippedFiles: Map<SpecialistId, SkippedFile[]>;
  /** Specialists dropped for the call budget, so a short run is visible. */
  droppedForBudget: SpecialistId[];
  /** Per specialist that ran: calls, chunks, tokens, models, findings. */
  usage: Partial<Record<SpecialistId, SpecialistUsage>>;
  calls: number;
  routes: RouteRecord[];
  /**
   * W27-05, combined runs only: the specialist whose model served the calls.
   * Its usage carries the calls and tokens; the others carry their findings.
   */
  combinedLead?: SpecialistId;
  /** W27-05, combined runs only: files in chunks the call budget left out. */
  leftForBudget?: string[];
  /** W30-10: the review was small enough for one combined call (all areas together). */
  smallReview?: boolean;
}

/** Strips a code fence or prose around the JSON object, which models add. */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(candidate.slice(start, end + 1));
    throw new SyntaxError('no JSON object in the model output');
  }
}

/**
 * The checklist decides what was being reviewed, so the dimension is set from
 * the specialist BEFORE validation. Found against a real model: asked for
 * ai_slop it answered `"dimension":"slop"` (the name of the scanner family its
 * checklist cites) — a correct finding rejected over a label.
 */
function withDimension(raw: unknown, dimension: string): unknown {
  const findings = (raw as { findings?: unknown })?.findings;
  if (!Array.isArray(findings)) return raw;
  return {
    ...(raw as object),
    findings: findings.map((f) => (f && typeof f === 'object' ? { ...f, dimension } : f)),
  };
}

/**
 * A model call that failed on its own (timed out, or the provider errored)
 * rather than a refusal of the whole pass (policy, tier, no host free). W22-03,
 * measured on gin: the second of two review windows hit the 20-minute timeout
 * and the throw discarded the first window's finished review.
 */
function isPerCallFailure(err: unknown): err is Error {
  return err instanceof ModelTimeoutError || err instanceof ProviderError;
}

export async function runSpecialists(
  input: ReviewInput,
  deps: SpecialistRunDeps,
): Promise<SpecialistRunResult> {
  const files = toDiffFiles(input);
  const plan = planWaves(
    files.map((f) => ({ path: f.path, text: f.patch })),
    deps.only ? { only: deps.only, ...(deps.force ? { force: true } : {}) } : {},
  );

  const result: SpecialistRunResult = {
    plan,
    findings: [],
    rejected: [],
    failures: [],
    skippedFiles: new Map(),
    droppedForBudget: [],
    usage: {},
    calls: 0,
    routes: [],
  };
  const maxCalls = deps.maxCalls ?? Number.POSITIVE_INFINITY;
  if (deps.combined) return runCombined(input, files, plan, result, maxCalls, deps);
  const small = deps.smallReviewTokens ?? 0;
  if (small > 0 && reviewTokens(input) <= small) {
    result.smallReview = true;
    return runCombined(input, files, plan, result, maxCalls, deps, small);
  }
  // W27-08: whether a file is an area's kind is decided on the whole file, even
  // when the area then reads only part of it.
  const wholeText = new Map(files.map((f) => [f.path, f.patch]));
  // A call that failed on its own is recorded against its window and the run
  // goes on. Only when NO call answered at all is the first such error thrown,
  // as before: a host that is down should fail the pass, not read as reviewed.
  let answered = false;
  let firstCallError: Error | null = null;

  for (const { specialists } of plan.waves) {
    for (const { specialist } of specialists) {
      const budget: ChunkBudget = budgetForContext(deps.contextWindowFor?.(specialist.id) ?? null);
      // W27-07: each specialist reads only its own kind of code.
      const { mine, others } = splitByArea(
        toDiffFilesFor(input, specialist.id),
        specialist.id,
        deps.force === true,
        wholeText,
      );
      const { chunks, skipped } = chunkDiff(mine, specialist.dimension, budget);
      result.skippedFiles.set(specialist.id, [...skipped, ...others]);
      const usage: SpecialistUsage = {
        calls: 0,
        chunks: chunks.length,
        tokensIn: 0,
        tokensOut: 0,
        cacheReadTokens: 0,
        models: [],
        findings: 0,
        rejected: 0,
      };

      // All-or-nothing per specialist: half a specialist's chunks would be a
      // partial review presented as the specialist's verdict.
      if (result.calls + chunks.length > maxCalls) {
        result.droppedForBudget.push(specialist.id);
        continue;
      }

      for (const chunk of chunks) {
        const prompt = buildChunkPrompt({
          dimension: specialist.dimension,
          chunk,
          prTitle: deps.prTitle,
          prBody: deps.prBody ?? null,
          version: specialist.checklistVersion,
          ...(deps.routeFacts ? { routeFacts: deps.routeFacts } : {}),
        });
        const meta = {
          repoId: deps.meta.repoId,
          prNumber: deps.meta.prNumber,
          dimension: specialist.dimension,
          checklistVersion: specialist.checklistVersion,
          initiator: deps.meta.initiator,
          role: specialist.role,
        };

        let attemptPrompt = prompt.text;
        // W23-06: the retry note rides on the DYNAMIC half, so the static
        // prefix stays byte-identical and cacheable across attempts.
        let attemptParts = prompt.parts;
        let lastError = '';
        for (let attempt = 0; attempt < 2; attempt++) {
          let answer: Awaited<ReturnType<AnalysisGateway['complete']>>;
          try {
            answer = await deps.gateway.complete(attemptPrompt, {
              tier: 'T2',
              maxTokens: 45_000,
              expectJson: true,
              meta,
              ...(attemptParts ? { promptParts: attemptParts } : {}),
            });
          } catch (err) {
            if (err instanceof ModelNoAnswerError) {
              // W25-18: the model reasoned and never answered. A per-call
              // failure, not a failed review: retry ONCE asking for a short
              // answer, then record it against this chunk and go on.
              result.calls += 1;
              usage.calls += 1;
              lastError = err.message;
              if (attempt === 0) {
                const retryNote =
                  '\n\nYour previous reply contained reasoning but no answer. Keep your reasoning short and reply with ONLY the required JSON.';
                attemptPrompt = `${prompt.text}${retryNote}`;
                if (prompt.parts) {
                  attemptParts = {
                    static: prompt.parts.static,
                    dynamic: `${prompt.parts.dynamic}${retryNote}`,
                  };
                }
                continue;
              }
              break;
            }
            if (!isPerCallFailure(err)) throw err;
            result.calls += 1;
            usage.calls += 1;
            firstCallError ??= err;
            // No retry: the same prompt to the same slow host times out again.
            lastError = err.message;
            break;
          }
          answered = true;
          result.calls += 1;
          usage.calls += 1;
          usage.tokensIn += answer.tokensIn;
          usage.tokensOut += answer.tokensOut;
          usage.cacheReadTokens += answer.cacheReadTokens ?? 0;
          if (!usage.models.includes(answer.model)) usage.models.push(answer.model);
          if (answer.route) result.routes.push(answer.route);
          try {
            const parsed = validateFindings(
              withDimension(extractJson(answer.text), specialist.dimension),
              chunk.text,
            );
            for (const f of parsed.findings) {
              result.findings.push({
                ...f,
                // The specialist's own dimension, whatever the model wrote: the
                // checklist decides what was being reviewed, not the answer.
                dimension: specialist.dimension,
                specialist: specialist.id,
                checklistVersion: specialist.checklistVersion,
                route: answer.route ?? null,
                model: answer.model,
              });
              usage.findings += 1;
            }
            for (const r of parsed.rejected) {
              result.rejected.push({ specialist: specialist.id, reason: r.reason });
              usage.rejected += 1;
            }
            lastError = '';
            break;
          } catch (err) {
            if (!(err instanceof FindingParseError || err instanceof SyntaxError)) throw err;
            lastError = err.message;
            // ONE retry with the error appended (ANALYSIS_TIERS.md §4), then
            // a recorded failure — never salvage a response known malformed.
            const retryNote = `\n\nYour previous answer was rejected: ${lastError}\nAnswer again with ONLY the required JSON.`;
            attemptPrompt = `${prompt.text}${retryNote}`;
            if (prompt.parts) {
              attemptParts = {
                static: prompt.parts.static,
                dynamic: `${prompt.parts.dynamic}${retryNote}`,
              };
            }
          }
        }
        if (lastError) {
          result.failures.push({ specialist: specialist.id, paths: chunk.paths, error: lastError });
        }
      }
      result.usage[specialist.id] = usage;
    }
  }
  if (!answered && firstCallError) throw firstCallError;
  return result;
}

/**
 * W27-07: the files of `id`'s kind, and the others as `other_area` skips. A
 * forced run (evaluations) reads everything it is given.
 */
function splitByArea(
  files: ReturnType<typeof toDiffFiles>,
  id: SpecialistId,
  force: boolean,
  wholeText: ReadonlyMap<string, string | null | undefined>,
): { mine: ReturnType<typeof toDiffFiles>; others: SkippedFile[] } {
  if (force) return { mine: [...files], others: [] };
  const mine: ReturnType<typeof toDiffFiles> = [];
  const others: SkippedFile[] = [];
  for (const f of files) {
    // Binary, truncated or empty files keep their own skip reason from the chunker.
    if (
      f.binary ||
      f.patchTruncated ||
      !f.patch ||
      fileAreas(f.path, wholeText.get(f.path) ?? f.patch).has(id)
    ) {
      mine.push(f);
    } else {
      others.push({ path: f.path, reason: 'other_area' });
    }
  }
  return { mine, others };
}

/**
 * W27-05/W27-09: the first look. Measured on gin (103e6c3, local 27B): one
 * call holding all six checklists and ~18k tokens of code reasoned past the
 * 1,200 s timeout on every call, so nothing came back. Replaying it: reasoning
 * low took 556 s, none 32 s. So the first look runs in two groups: every
 * checklist but security in one combined call with reasoning none (W27-10:
 * first, with at most half the calls), then security alone with reasoning
 * low on its own slices (the one area where reasoning found what a fast
 * answer did not). Each call reads at most
 * COMBINED_CHUNK_TOKENS of code. Same rules as the roster: one retry for a
 * reasoning-only answer, one corrective retry for a malformed one, a per-call
 * failure recorded against its chunk, and a run in which nothing answered
 * fails with the first error.
 */
async function runCombined(
  input: ReviewInput,
  files: ReturnType<typeof toDiffFiles>,
  plan: Plan,
  result: SpecialistRunResult,
  maxCalls: number,
  deps: SpecialistRunDeps,
  /** W30-10: set for a small review: one group, every area, read whole. */
  smallTokens?: number,
): Promise<SpecialistRunResult> {
  const planned: Specialist[] = plan.waves
    .flatMap((w) => w.specialists.map((p) => p.specialist))
    // A whole-repository first look reads slices of ranked files, never the
    // tests beside them, so the test-coverage checklist can only say "no test
    // in this change" (4 of 9 quick findings on gin, 2026-11-18, all wrong).
    // Test gaps are the mechanical test-gap scanner's job there.
    .filter((s) => input.kind === 'diff' || s.id !== 'test_coverage');
  if (planned.length === 0) return result;
  result.combinedLead = planned[0]!.id;
  const plannedIds = new Set(planned.map((s) => s.id));
  const wholeText = new Map(files.map((f) => [f.path, f.patch]));
  const kindOf = (path: string): Set<SpecialistId> =>
    new Set(
      [...(deps.force ? plannedIds : fileAreas(path, wholeText.get(path)))].filter((id) =>
        plannedIds.has(id),
      ),
    );
  const security = planned.filter((s) => s.id === 'security');
  const rest = planned.filter((s) => s.id !== 'security');
  // W27-10 (gin on dca89b5): security went first and its slow calls used all
  // four, so the other five areas never ran. The quick group (30-40 s a call)
  // now goes first with at most half the budget; security gets the rest,
  // with reasoning low instead of unbounded.
  const quickCap = Math.ceil(maxCalls / 2);
  const secReasoning = deps.securityReasoning ?? 'low';
  type Group = {
    members: Specialist[];
    reasoning?: 'none' | 'low' | 'medium';
    chunkTokens: number;
    cap: () => number;
  };
  // W30-10: a small review is ONE group led by security (its route serves the
  // call), with the review's own reasoning, read in one chunk where it fits.
  const groups: Group[] =
    smallTokens !== undefined
      ? [
          {
            members: [...security, ...rest],
            chunkTokens: Math.max(COMBINED_CHUNK_TOKENS, smallTokens),
            cap: () => maxCalls,
          },
        ]
      : [
          ...(rest.length > 0
            ? [
                {
                  members: rest,
                  reasoning: deps.quickReasoning ?? ('none' as const),
                  chunkTokens: COMBINED_QUICK_CHUNK_TOKENS,
                  cap: () => Math.min(maxCalls, quickCap),
                },
              ]
            : []),
          ...(security.length > 0
            ? [
                {
                  members: security,
                  ...(secReasoning === 'full' ? {} : { reasoning: secReasoning }),
                  chunkTokens: COMBINED_CHUNK_TOKENS,
                  cap: () => maxCalls,
                },
              ]
            : []),
        ];
  const state: CombinedState = {
    answered: false,
    firstCallError: null,
    leftForBudget: [],
  };
  for (const g of groups) {
    await runCombinedGroup(
      input,
      files,
      g.members,
      g.reasoning,
      g.chunkTokens,
      kindOf,
      result,
      g.cap(),
      deps,
      state,
    );
  }
  result.leftForBudget = state.leftForBudget;
  if (!state.answered && state.firstCallError) throw state.firstCallError;
  return result;
}

interface CombinedState {
  answered: boolean;
  firstCallError: Error | null;
  leftForBudget: string[];
}

/** One group of a first look: its members' checklists in one call per chunk. */
async function runCombinedGroup(
  input: ReviewInput,
  files: ReturnType<typeof toDiffFiles>,
  planned: Specialist[],
  reasoning: 'none' | 'low' | 'medium' | undefined,
  chunkTokens: number,
  kindOfAll: (path: string) => Set<SpecialistId>,
  result: SpecialistRunResult,
  maxCalls: number,
  deps: SpecialistRunDeps,
  state: CombinedState,
): Promise<void> {
  const lead = planned[0]!;
  const windows = planned
    .map((s) => deps.contextWindowFor?.(s.id) ?? null)
    .filter((w): w is number => w !== null);
  const base = budgetForContext(windows.length > 0 ? Math.min(...windows) : null);
  const members = new Set(planned.map((s) => s.id));
  const kindOf = (path: string): Set<SpecialistId> =>
    new Set([...kindOfAll(path)].filter((id) => members.has(id)));
  // W27-08: per file, what the areas of its kind read of it (focus ranges).
  const combinedInput = toCombinedDiffFiles(input, kindOf);
  const areasOf = combinedInput.reads;
  const sendable: ReturnType<typeof toDiffFiles> = [];
  const outOfArea: SkippedFile[] = [];
  const sent = new Set(combinedInput.files.map((f) => f.path));
  for (const f of combinedInput.files) {
    const areas = areasOf.get(f.path) ?? new Set();
    if (areas.size > 0 || f.binary || f.patchTruncated || !f.patch) sendable.push(f);
    else outOfArea.push({ path: f.path, reason: 'other_area' });
  }
  for (const f of files) {
    if (!sent.has(f.path)) outOfArea.push({ path: f.path, reason: 'other_area' });
  }
  // Security alone, with fewer calls than files: the code with the most
  // dangerous sinks and inputs goes first (stable, so ties keep rank order).
  if (planned.length === 1 && lead.id === 'security') {
    const score = new Map(sendable.map((f) => [f.path, securityPriority(f.patch)]));
    sendable.sort((a, b) => (score.get(b.path) ?? 0) - (score.get(a.path) ?? 0));
  }
  const chunked = chunkDiff(sendable, lead.dimension, combinedBudget(base, planned, chunkTokens));
  const chunks = chunked.chunks;
  const skipped = [...chunked.skipped, ...outOfArea];
  const usageOf = new Map<SpecialistId, SpecialistUsage>();
  for (const s of planned) {
    result.skippedFiles.set(s.id, skipped);
    usageOf.set(s.id, {
      calls: 0,
      chunks: chunks.length,
      tokensIn: 0,
      tokensOut: 0,
      cacheReadTokens: 0,
      models: [],
      findings: 0,
      rejected: 0,
    });
  }
  const leadUsage = usageOf.get(lead.id)!;
  const byDimension = new Map(planned.map((s) => [s.dimension as string, s]));
  const meta = {
    repoId: deps.meta.repoId,
    prNumber: deps.meta.prNumber,
    dimension: lead.dimension,
    checklistVersion: lead.checklistVersion,
    initiator: deps.meta.initiator,
    role: lead.role,
  };

  for (const chunk of chunks) {
    // Each chunk costs at least one call; the files are ranked best first, so
    // the chunks past the cap are the least important and are named.
    if (result.calls >= maxCalls) {
      state.leftForBudget.push(...chunk.paths.filter((p) => !state.leftForBudget.includes(p)));
      continue;
    }
    // Only the checklists that cover a file in this chunk, each scoped to its files.
    const inChunk = planned.filter((sp) => chunk.paths.some((p) => areasOf.get(p)?.has(sp.id)));
    if (inChunk.length === 0) continue;
    const scope = new Map<Dimension, string[]>();
    for (const sp of inChunk) {
      const covered = chunk.paths.filter((p) => areasOf.get(p)?.has(sp.id));
      if (covered.length < chunk.paths.length) scope.set(sp.dimension, covered);
    }
    const askedHere = inChunk.map((sp) => sp.dimension);
    const prompt = buildCombinedPrompt({
      specialists: inChunk,
      chunk,
      title: deps.prTitle,
      scope,
      ...(deps.routeFacts ? { routeFacts: deps.routeFacts } : {}),
    });
    let attemptPrompt = prompt.text;
    let lastError = '';
    for (let attempt = 0; attempt < 2 && result.calls < maxCalls; attempt++) {
      let answer: Awaited<ReturnType<AnalysisGateway['complete']>>;
      try {
        answer = await deps.gateway.complete(attemptPrompt, {
          tier: 'T2',
          maxTokens: 45_000,
          expectJson: true,
          meta,
          // W27-09/10/11: none for the combined group, low by default for security.
          ...(reasoning ? { reasoning } : {}),
        });
      } catch (err) {
        result.calls += 1;
        leadUsage.calls += 1;
        if (err instanceof ModelNoAnswerError) {
          lastError = err.message;
          attemptPrompt = `${prompt.text}\n\nYour previous reply contained reasoning but no answer. Keep your reasoning short and reply with ONLY the required JSON.`;
          continue;
        }
        if (!isPerCallFailure(err)) throw err;
        state.firstCallError ??= err;
        lastError = err.message;
        break;
      }
      state.answered = true;
      result.calls += 1;
      leadUsage.calls += 1;
      leadUsage.tokensIn += answer.tokensIn;
      leadUsage.tokensOut += answer.tokensOut;
      leadUsage.cacheReadTokens += answer.cacheReadTokens ?? 0;
      if (answer.route) result.routes.push(answer.route);
      try {
        const split = splitByDimension(extractJson(answer.text), askedHere);
        const parsed = validateFindings(split.raw, chunk.text);
        for (const given of split.dropped) {
          result.rejected.push({
            specialist: lead.id,
            reason: `dimension "${given}" is not one of the checklists asked`,
          });
          leadUsage.rejected += 1;
        }
        for (const f of parsed.findings) {
          const sp = byDimension.get(f.dimension) ?? lead;
          // W27-07: a finding from a checklist that does not cover its file
          // (a performance finding on a file with no loop or query) is refused.
          // A path the model spelled differently is not judged on scope here.
          const areas = areasOf.get(f.file);
          if (areas && !areas.has(sp.id)) {
            result.rejected.push({
              specialist: lead.id,
              reason: `checklist "${sp.dimension}" does not cover ${f.file}`,
            });
            leadUsage.rejected += 1;
            continue;
          }
          const usage = usageOf.get(sp.id)!;
          result.findings.push({
            ...f,
            dimension: sp.dimension,
            specialist: sp.id,
            checklistVersion: sp.checklistVersion,
            route: answer.route ?? null,
            model: answer.model,
          });
          usage.findings += 1;
        }
        for (const r of parsed.rejected) {
          result.rejected.push({ specialist: lead.id, reason: r.reason });
          leadUsage.rejected += 1;
        }
        for (const u of usageOf.values()) {
          if (!u.models.includes(answer.model)) u.models.push(answer.model);
        }
        lastError = '';
        break;
      } catch (err) {
        if (!(err instanceof FindingParseError || err instanceof SyntaxError)) throw err;
        lastError = err.message;
        attemptPrompt = `${prompt.text}\n\nYour previous answer was rejected: ${lastError}\nAnswer again with ONLY the required JSON.`;
      }
    }
    // The call served every checklist in it, so its failure is each of theirs.
    if (lastError) {
      for (const sp of inChunk) {
        result.failures.push({ specialist: sp.id, paths: chunk.paths, error: lastError });
      }
    }
  }
  for (const [id, u] of usageOf) result.usage[id] = u;
}

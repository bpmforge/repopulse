// Analysis gateway contracts (W6-01, ANALYSIS_TIERS.md §1, FR-ANALYSIS-1).
//
// Every Tier-2/Tier-3 call in the product goes through this interface (Law 8).
// Not a style preference: the token cap, the warm-up, the retry policy and the
// egress audit all live behind it, so a caller that reached an LLM directly
// would bypass every one of them at once.

import type { LlmRole, RouteRecord } from '../routing/index.js';

export type Tier = 'T2' | 'T3';

export type Dimension =
  'code_health' | 'security' | 'performance' | 'test_coverage' | 'best_practices' | 'ai_slop';

export interface CompleteMeta {
  repoId: string;
  prNumber: number;
  dimension: Dimension;
  checklistVersion: string;
  initiator: string;
  /**
   * The role this call serves (W19-02). Optional: a pass that only declares a
   * `dimension` is routed by it. Passes that are not a dimension — triage,
   * patch, AI-slop judgement — name their role here.
   */
  role?: LlmRole;
}

/**
 * A prompt split at its cache boundary (W23-06). `static` is identical across
 * chunks of one dimension and prompt version; `dynamic` is per chunk.
 */
export interface PromptParts {
  static: string;
  dynamic: string;
}

export const PROMPT_PART_SEPARATOR = '\n\n';

export const joinPromptParts = (parts: PromptParts): string =>
  `${parts.static}${PROMPT_PART_SEPARATOR}${parts.dynamic}`;

/**
 * The parts to send, or null to send `prompt` as one user message.
 *
 * Parts are honoured ONLY when they reassemble to exactly the prompt the
 * caller passed (and so exactly what the egress audit hashed). A caller that
 * appended a retry note to the prompt but forgot to carry it into the parts
 * falls back to the single message instead of silently dropping the note.
 */
export function usablePromptParts(
  prompt: string,
  parts: PromptParts | undefined,
): PromptParts | null {
  if (!parts || parts.static === '' || parts.dynamic === '') return null;
  return joinPromptParts(parts) === prompt ? parts : null;
}

export interface CompleteOpts {
  tier: Tier;
  /** T2 MUST be 45000 (C2/NFR-8) — enforced by the wrapper, not by callers. */
  maxTokens: number;
  /** Findings, not prose. */
  temperature?: number;
  expectJson: true;
  meta: CompleteMeta;
  /**
   * Optional static/dynamic split of the prompt (W23-06). Transports use it to
   * put the static part where a prefix cache can reuse it; the `prompt`
   * argument stays the full text and remains what is audited.
   */
  promptParts?: PromptParts;
  /**
   * W25-06: aborts the call: while it waits for the host's slot (it leaves the
   * queue) and while the model is answering (the HTTP request is cancelled, so
   * the host's slot is freed). A cancelled AI pass or judge run uses it; the
   * call rejects with the signal's reason. Not honoured by the claude_cli
   * transport.
   */
  signal?: AbortSignal;
  /**
   * W25-19: a short yes/no style answer (a CVE check, a judge verdict) that
   * needs no long reasoning. HTTP transports ask the model for
   * `reasoning_effort: "none"` (measured on LM Studio: one CVE check 125 s ->
   * 17 s, same verdict), unless AI_QUICK_VERDICTS=off. A host that rejects the
   * field is asked again without it and remembered. Never changes max_tokens.
   */
  /**
   * W27-10: 'low' asks for `reasoning_effort: "low"`, for a call that needs
   * some reasoning but not an unbounded amount (the first look's security
   * review: default reasoning took 6-14 min a call and one hit the 20 min
   * timeout on 8.4k tokens). Same fallback as 'none'.
   */
  reasoning?: 'none' | 'low' | 'medium';
  /**
   * W25-13: called once the host's slot is acquired and the request is about
   * to be sent (after any wait behind other analysis), so a caller can show
   * "the model is answering" apart from "waiting for the model". Called again
   * if a routing chain falls back to another link. Never called for a call
   * aborted while it waited. A throw from it is swallowed (notifySent).
   */
  onSent?: () => void;
}

/** W25-13: calls `opts.onSent`, never letting it throw into the model call. */
export function notifySent(opts: Pick<CompleteOpts, 'onSent'>): void {
  try {
    opts.onSent?.();
  } catch {
    // Progress reporting must never fail the call.
  }
}

export interface CompleteResult {
  text: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  /** null for T2 (it runs on your own LAN and costs nothing per call). */
  costUsd: number | null;
  /**
   * Input tokens served from the provider's prompt cache (W23-06), already
   * counted inside `tokensIn`. 0 when the provider does not report one.
   */
  cacheReadTokens?: number;
  durationMs: number;
  /**
   * W30-12: whether the provider reported token usage for this call. False
   * means `tokensIn`/`tokensOut` are 0 because nothing was reported, not
   * because nothing was used. Absent = not known (read as reported when either
   * count is non-zero).
   */
  usageReported?: boolean;
  /**
   * W25-02: of `durationMs`, the part spent waiting for the host's slot behind
   * other analysis (host-slots.ts), before anything was sent. Absent when the
   * transport does not report it.
   */
  queuedMs?: number;
  /** Which routing link served this call (W19-02). Absent for Tier-3. */
  route?: RouteRecord;
}

export interface AnalysisGateway {
  complete(prompt: string, opts: CompleteOpts): Promise<CompleteResult>;
  health(tier: Tier): Promise<{ ok: boolean; model?: string }>;
}

/** Thrown when Tier-3 is requested for a repo that has not opted in. */
export class TierNotPermittedError extends Error {
  constructor(readonly repoId: string) {
    super(
      `Tier-3 analysis requires an explicit per-repo opt-in (repo ${repoId}). ` +
        'Refused rather than downgraded to Tier-2: sending a repository to a third party ' +
        'because a flag was missing is exactly the decision that must never be implicit.',
    );
    this.name = 'TierNotPermittedError';
  }
}

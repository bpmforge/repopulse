import type { FastifyInstance } from 'fastify';
import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { MODEL_CALL_STEP_LABELS, MODEL_CALL_STEPS, type ModelCallStep } from '@repopulse/analysis';
import { read, type Database } from '@repopulse/shared';
import { requireAdmin } from '../../lib/rbac.js';
import { sendProblem } from '../../lib/problem.js';

// Settings -> Models -> prompt-cache hit rate per model (W23-06).
//
// Tier-2/3 prompts are split into a static prefix (checklist + schema + rules)
// and a per-chunk tail so a provider's prompt cache can reuse the prefix. This
// is how an operator sees whether it did: cache-read tokens over input tokens
// across each model's most recent analysis runs. A model whose provider
// reports no cache figure shows 0%, and `reports_cache` says whether any run in
// the window reported one, so the page can tell "not caching" from "not
// measured".

export interface ModelCacheRoutesOptions {
  db: Database;
}

/** How many of a model's most recent runs the rate is computed over. */
export const CACHE_WINDOW_RUNS = 50;
const SCAN_LIMIT = 2000;

export interface CacheRunRow {
  model: string;
  promptTokens: number;
  cacheReadTokens: number;
}

export interface ModelCacheStat {
  model: string;
  runs: number;
  tokens_in: number;
  cache_read_tokens: number;
  /** cache_read / tokens_in, 0..100 with one decimal; null when no input tokens were recorded. */
  hit_pct: number | null;
  /** True when at least one run in the window reported a cache-read figure. */
  reports_cache: boolean;
}

/**
 * Per model, over its first `windowRuns` rows. `rows` must be newest-first, so
 * "the last N" is the first N seen for each model.
 */
export function cacheHitByModel(
  rows: CacheRunRow[],
  windowRuns: number = CACHE_WINDOW_RUNS,
): ModelCacheStat[] {
  const by = new Map<string, ModelCacheStat>();
  for (const r of rows) {
    const s = by.get(r.model) ?? {
      model: r.model,
      runs: 0,
      tokens_in: 0,
      cache_read_tokens: 0,
      hit_pct: null,
      reports_cache: false,
    };
    if (s.runs >= windowRuns) continue;
    s.runs += 1;
    s.tokens_in += r.promptTokens;
    s.cache_read_tokens += r.cacheReadTokens;
    if (r.cacheReadTokens > 0) s.reports_cache = true;
    by.set(r.model, s);
  }
  return [...by.values()]
    .map((s) => ({
      ...s,
      hit_pct: s.tokens_in > 0 ? Math.round((s.cache_read_tokens / s.tokens_in) * 1000) / 10 : null,
    }))
    .sort((a, b) => a.model.localeCompare(b.model));
}

// ---- W30-12: calls and tokens per step -------------------------------------

/** The windows Settings offers, in days. */
export const USAGE_WINDOWS = [1, 7, 30, 90] as const;

/** One step's totals, as the grouped query returns them. */
export interface StepUsageRow {
  step: string;
  calls: number;
  failed: number;
  /** SUM over rows with a reported count; null when no row in the group reported one. */
  tokensIn: number | null;
  tokensOut: number | null;
  callsWithoutUsage: number;
  durationMs: number;
}

export interface StepUsage {
  step: string;
  label: string;
  calls: number;
  failed: number;
  /** Over the calls whose provider reported usage; null when none did ("not reported", never 0). */
  tokens_in: number | null;
  tokens_out: number | null;
  /** Successful calls whose provider reported no usage: their tokens are unknown. */
  calls_without_usage: number;
  duration_ms: number;
}

/** Labelled, in the order a scan runs the steps. */
export function usageByStep(rows: readonly StepUsageRow[]): StepUsage[] {
  const order = (k: string) => {
    const i = (MODEL_CALL_STEPS as readonly string[]).indexOf(k);
    return i < 0 ? MODEL_CALL_STEPS.length : i;
  };
  return [...rows]
    .sort((a, b) => order(a.step) - order(b.step) || a.step.localeCompare(b.step))
    .map((r) => ({
      step: r.step,
      label: MODEL_CALL_STEP_LABELS[r.step as ModelCallStep] ?? r.step,
      calls: Number(r.calls),
      failed: Number(r.failed),
      tokens_in: r.tokensIn === null ? null : Number(r.tokensIn),
      tokens_out: r.tokensOut === null ? null : Number(r.tokensOut),
      calls_without_usage: Number(r.callsWithoutUsage),
      duration_ms: Number(r.durationMs),
    }));
}

/** One workspace's calls per step over the last `days` (Law 5: workspace-filtered). */
export async function stepUsageFor(
  db: Database,
  workspaceId: number,
  days: number,
  now: Date = new Date(),
): Promise<StepUsage[]> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const m = read.modelCalls;
  const rows = await db
    .select({
      step: m.step,
      calls: sql<number>`count(*)::int`,
      failed: sql<number>`count(*) filter (where not ${m.ok})::int`,
      tokensIn: sql<number | null>`sum(${m.tokensIn})::bigint`,
      tokensOut: sql<number | null>`sum(${m.tokensOut})::bigint`,
      callsWithoutUsage: sql<number>`count(*) filter (where ${m.ok} and ${m.tokensIn} is null and ${m.tokensOut} is null)::int`,
      durationMs: sql<number>`coalesce(sum(${m.durationMs}), 0)::bigint`,
    })
    .from(m)
    .where(and(eq(m.workspaceId, workspaceId), gte(m.calledAt, since)))
    .groupBy(m.step);
  return usageByStep(rows);
}

export default async function modelCacheRoutes(
  app: FastifyInstance,
  opts: ModelCacheRoutesOptions,
): Promise<void> {
  const { db } = opts;

  app.get('/admin/models/cache', { preHandler: requireAdmin }, async (request, reply) => {
    const workspaceId = request.workspace?.id;
    if (workspaceId === undefined) {
      sendProblem(request, reply, 401, 'No active session', {});
      return reply;
    }
    const rows = await db
      .select({
        model: read.analysisRuns.modelId,
        promptTokens: read.analysisRuns.promptTokens,
        cacheReadTokens: read.analysisRuns.cacheReadTokens,
      })
      .from(read.analysisRuns)
      .where(
        and(
          eq(read.analysisRuns.workspaceId, workspaceId),
          eq(read.analysisRuns.status, 'succeeded'),
        ),
      )
      .orderBy(desc(read.analysisRuns.startedAt))
      .limit(SCAN_LIMIT);
    return reply.send({ window_runs: CACHE_WINDOW_RUNS, models: cacheHitByModel(rows) });
  });

  app.get<{ Querystring: { days?: string } }>(
    '/admin/models/usage',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const workspaceId = request.workspace?.id;
      if (workspaceId === undefined) {
        sendProblem(request, reply, 401, 'No active session', {});
        return reply;
      }
      const days = Number(request.query.days ?? 7);
      if (!(USAGE_WINDOWS as readonly number[]).includes(days)) {
        sendProblem(request, reply, 400, 'Bad Request', {
          detail: `days must be one of ${USAGE_WINDOWS.join(', ')}`,
        });
        return reply;
      }
      const steps = await stepUsageFor(db, workspaceId, days);
      return reply.send({ days, windows: USAGE_WINDOWS, steps });
    },
  );
}

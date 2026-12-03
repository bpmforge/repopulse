import { and, desc, eq, gte, inArray, isNotNull, or, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { facts, isConstraintViolation, pathRule, read, type Database } from '@repopulse/shared';
import { passEgress, PASS_ROLES } from '../lib/ai-pass-egress.js';
import { isAiPaused } from '../lib/ai-pause.js';
import { firstLookMaxCalls, HUNT_VERIFY_CALLS } from './ai-pass-processor.js';
import { AI_PASS_READABLE } from './ai-pass-sources.js';
import { isTestPath } from './code-kind.js';
import { MIN_CALLS_TO_START, monthlyCallsUsed, monthlyCap } from './ai-pass-scheduler.js';
import type { EgressOf } from './ai-judge.js';

// W25-01: the AI's FIRST LOOK for code issues, queued after a repository's
// first scan.
//
// WHY. On the 0.2.0 install the first scan ran every mechanical scanner and
// then only two things used the model: the CVE verify step inside the
// dependency scan, and the judge over rule hits. The specialists (security,
// performance, best practices, slop, ...) that FIND issues no rule knows about
// ran only when a person pressed the button on the AI review tab or saved a
// schedule, so a fresh install showed 0 AI-raised code findings and the AI
// review tab read "Not yet run" on every repository.
//
// WHAT. One ordinary `paths` pass per repository, trigger `after_scan`, over
// the files the first scan ranked worst: most open findings (weighted by
// severity), then most churn. It is the same pass a person starts, with the
// same caps (40 files, 400 KB, 30 calls) and the same "never writes, never
// dismisses" rules; the row says which files it read. It waits for the
// repository's scans like the judge does, and it uses the FOREGROUND gateway,
// so on a one-slot local model it is served before the judge's background
// calls.
//
// WHEN. Local models: on by default (nothing leaves the network, the same
// rule as the judge, decision 1 of CLOSE_THE_LOOP.md). A model off the network:
// only for a repository an admin opted in to scheduled passes, with the
// acknowledged routing still matching (W19-12). Always within the monthly call
// cap. AI_FIRST_LOOK=off removes it from the server; "AI off" stops it.
// Until one succeeds: at most FIRST_LOOK_ATTEMPTS rows, and none while one is
// queued or running.
//
// W22-04: THE HUNT. After the first look succeeds the same pass runs again
// after a later scan, at most once per AI_HUNT_INTERVAL_HOURS (24 by default,
// 0 = the first look only), over a ranked repo map (rankHunt): files changed
// since the AI last read them first, then files it never read, then files it
// read longer ago than the rolling window (AI_HUNT_WINDOW_DAYS, 30); a file
// read inside the window and unchanged since is not read again. Entry points
// (routes and auth guards from the fact pack) and files next to a confirmed
// finding in the call graph come first within each group. JavaScript and
// TypeScript are left out by default (AI_HUNT_SKIP_LANGS): on the staged
// benchmark the hunt cost far more precision than it added recall there.

/** Most first-look rows per repository (a failed one may be tried again on a later scan). */
export const FIRST_LOOK_ATTEMPTS = 3;
/** Ranked candidates handed to the loader, which reads them in order up to the pass caps. */
export const FIRST_LOOK_CANDIDATES = 120;
/** Churn window for the ranking's second key. */
const CHURN_DAYS = 180;
/** Paths a first look never spends a model call on. */
const NOT_SOURCE = pathRule(['fixture', 'generated'], /(^|\/)\.git\//);

export interface FirstLookConfig {
  enabled: boolean;
  /** W22-04: hunt again after a scan at most this often once the first look succeeded; 0 or absent = never. */
  huntIntervalHours?: number;
}

/** W22-04: what the hunt's ranking needs from the server's settings. */
export interface HuntRankConfig {
  /** A file read inside this many days and unchanged since is not read again. */
  windowDays: number;
  /** Lower-case extensions (with the dot) the hunt never reads. */
  skipExtensions: readonly string[];
}

export const HUNT_INTERVAL_HOURS = 24;
export const HUNT_WINDOW_DAYS = 30;
/** AI_HUNT_SKIP_LANGS names, and the extensions each one stands for. */
const LANG_EXTENSIONS: Record<string, readonly string[]> = {
  javascript: ['.js', '.jsx', '.mjs', '.cjs'],
  typescript: ['.ts', '.tsx', '.mts', '.cts'],
};
const DEFAULT_SKIP_LANGS = 'javascript,typescript';

function wholeNumber(raw: string | undefined, fallback: number, max: number): number {
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= max ? n : fallback;
}

export function firstLookConfigFromEnv(env: Record<string, string | undefined>): FirstLookConfig {
  return {
    enabled: (env.AI_FIRST_LOOK ?? 'on') !== 'off',
    huntIntervalHours: wholeNumber(env.AI_HUNT_INTERVAL_HOURS, HUNT_INTERVAL_HOURS, 24 * 90),
  };
}

/**
 * AI_HUNT_SKIP_LANGS: a comma list of `javascript`, `typescript` or extensions
 * (`.vue`); `none` reads every language. Unknown names are ignored.
 */
export function huntRankConfigFromEnv(env: Record<string, string | undefined>): HuntRankConfig {
  const raw = (env.AI_HUNT_SKIP_LANGS ?? DEFAULT_SKIP_LANGS).trim().toLowerCase();
  const skip = new Set<string>();
  if (raw !== 'none') {
    for (const name of raw.split(',').map((t) => t.trim())) {
      if (LANG_EXTENSIONS[name]) LANG_EXTENSIONS[name]!.forEach((e) => skip.add(e));
      else if (/^\.[a-z0-9]+$/.test(name)) skip.add(name);
    }
  }
  return {
    windowDays: wholeNumber(env.AI_HUNT_WINDOW_DAYS, HUNT_WINDOW_DAYS, 365) || HUNT_WINDOW_DAYS,
    skipExtensions: [...skip],
  };
}

export type QueueFirstLookResult =
  { queued: true; runId: number } | { queued: false; code: string };

/**
 * After a scan: queue the repository's first-look pass when it has not had one
 * and policy allows it. Writes no row when it does not queue (the reason is for
 * the worker's log), like queueJudgeAfterScan.
 */
export async function queueFirstLookAfterScan(
  deps: {
    db: Database;
    config: FirstLookConfig;
    enqueue: (data: { workspaceId: number; runId: number; maxCalls: number }) => Promise<void>;
    now?: () => Date;
    egress?: EgressOf;
  },
  target: { workspaceId: number; repoId: number },
): Promise<QueueFirstLookResult> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const { workspaceId: ws, repoId } = target;
  if (!deps.config.enabled) return { queued: false, code: 'disabled' };
  if (await isAiPaused(db, ws)) return { queued: false, code: 'ai_paused' };

  const earlier = await db
    .select({ status: read.aiPassRuns.status, createdAt: read.aiPassRuns.createdAt })
    .from(read.aiPassRuns)
    .where(
      and(
        eq(read.aiPassRuns.workspaceId, ws),
        eq(read.aiPassRuns.repoId, repoId),
        eq(read.aiPassRuns.mode, 'paths'),
        eq(read.aiPassRuns.trigger, 'after_scan'),
      ),
    )
    .orderBy(desc(read.aiPassRuns.createdAt));
  const notYet = huntNotDue(earlier, deps.config.huntIntervalHours ?? 0, now);
  if (notYet) return { queued: false, code: notYet };

  const egress = await (deps.egress ?? passEgress)(db, ws, PASS_ROLES);
  if (egress.destinations.length === 0) return { queued: false, code: 'no_gateway' };
  if (egress.leaves_network) {
    if (egress.local_only) return { queued: false, code: 'local_only_forbids' };
    const [schedule] = await db
      .select({ digest: read.aiPassSchedules.egressDigest })
      .from(read.aiPassSchedules)
      .where(
        and(
          eq(read.aiPassSchedules.workspaceId, ws),
          eq(read.aiPassSchedules.repoId, repoId),
          eq(read.aiPassSchedules.enabled, true),
        ),
      )
      .limit(1);
    if (!schedule) return { queued: false, code: 'not_opted_in' };
    if (schedule.digest !== egress.digest) return { queued: false, code: 'routing_changed' };
  }

  const remaining = (await monthlyCap(db, ws)) - (await monthlyCallsUsed(db, ws, now));
  if (remaining < MIN_CALLS_TO_START) return { queued: false, code: 'cap_reached' };

  let runId: number;
  try {
    const [run] = await db
      .insert(read.aiPassRuns)
      .values({
        workspaceId: ws,
        repoId,
        // Chosen when the pass STARTS (rankFirstLookPaths), after the scans
        // it waits for have written their findings.
        paths: [],
        mode: 'paths',
        trigger: 'after_scan',
        createdAt: now,
      })
      .returning({ id: read.aiPassRuns.id });
    runId = run!.id;
  } catch (err) {
    // A person's pass (or a scheduled one) is already active: it reviews the
    // repository; the first look tries again after a later scan.
    if (isConstraintViolation(err, 'ai_pass_runs_one_active_key')) {
      return { queued: false, code: 'active_pass' };
    }
    throw err;
  }
  await deps.enqueue({
    workspaceId: ws,
    runId,
    // W22-04: the review's calls plus the ones held for the second opinion.
    maxCalls: Math.min(firstLookMaxCalls(globalThis.process.env) + HUNT_VERIFY_CALLS, remaining),
  });
  return { queued: true, runId };
}

/**
 * Why no first look or hunt is due, or null when one is. Before a first look
 * succeeds: none while one is queued or running, at most FIRST_LOOK_ATTEMPTS.
 * After: at most one row per interval (W22-04), any outcome counting, so a
 * failing model is not asked again after every scan. `earlier` newest first.
 */
export function huntNotDue(
  earlier: readonly { status: string; createdAt: Date }[],
  intervalHours: number,
  now: Date,
): string | null {
  if (earlier.some((r) => r.status === 'pending' || r.status === 'running')) return 'already_done';
  if (!earlier.some((r) => r.status === 'succeeded')) {
    return earlier.length >= FIRST_LOOK_ATTEMPTS ? 'attempts_used' : null;
  }
  if (intervalHours <= 0) return 'already_done';
  const last = earlier[0]!.createdAt.getTime();
  return now.getTime() - last < intervalHours * 60 * 60 * 1000 ? 'hunt_not_due' : null;
}

/** True when a pass row is a first look (its paths are ranked when it starts). */
export function isFirstLook(run: { mode: string; trigger: string }): boolean {
  return run.mode === 'paths' && run.trigger === 'after_scan';
}

/** The repository's code map row, if it has one. Workspace-filtered (Law 5). */
async function codeMapOf(db: Database, workspaceId: number, repoId: number) {
  const [map] = await db
    .select({ id: read.codeIndexes.id })
    .from(read.codeIndexes)
    .where(and(eq(read.codeIndexes.workspaceId, workspaceId), eq(read.codeIndexes.repoId, repoId)))
    .limit(1);
  return map ?? null;
}

/** Most map files, past runs and confirmed-finding files the ranking reads. */
const MAP_FILES_READ = 20_000;
const REVIEW_RUNS_READ = 400;
const CONFIRMED_FILES_READ = 50;
const NEIGHBOURS_READ = 200;

/**
 * W22-04: the latest time each file was read by a finished repository pass,
 * and its content hash then. Any trigger counts: a person's pass reads the
 * file as well as a hunt does.
 */
async function lastReviews(
  db: Database,
  workspaceId: number,
  repoId: number,
): Promise<Map<string, { at: number; hash: string }>> {
  const runs = await db
    .select({ hashes: read.aiPassRuns.fileHashes, at: read.aiPassRuns.createdAt })
    .from(read.aiPassRuns)
    .where(
      and(
        eq(read.aiPassRuns.workspaceId, workspaceId),
        eq(read.aiPassRuns.repoId, repoId),
        eq(read.aiPassRuns.mode, 'paths'),
        eq(read.aiPassRuns.status, 'succeeded'),
        isNotNull(read.aiPassRuns.fileHashes),
      ),
    )
    .orderBy(desc(read.aiPassRuns.createdAt))
    .limit(REVIEW_RUNS_READ);
  const out = new Map<string, { at: number; hash: string }>();
  for (const r of runs) {
    for (const [path, hash] of Object.entries(r.hashes ?? {})) {
      if (!out.has(path)) out.set(path, { at: r.at.getTime(), hash });
    }
  }
  return out;
}

/**
 * W22-04: files next to a confirmed finding in the call graph: its own file,
 * the ones that call a function defined in it, and the ones defining what it
 * calls. Confirmed = a person confirmed it, or a second model did and it is open.
 */
async function nearConfirmed(
  db: Database,
  workspaceId: number,
  repoId: number,
  indexId: number,
): Promise<Set<string>> {
  const confirmed = (
    await db
      .selectDistinct({ file: read.findings.file })
      .from(read.findings)
      .where(
        and(
          eq(read.findings.workspaceId, workspaceId),
          eq(read.findings.repoId, repoId),
          isNotNull(read.findings.file),
          or(
            eq(read.findings.status, 'confirmed'),
            and(eq(read.findings.status, 'open'), eq(read.findings.verifyStatus, 'confirmed')),
          ),
        ),
      )
      .limit(CONFIRMED_FILES_READ)
  ).map((r) => r.file!);
  if (confirmed.length === 0) return new Set();
  const { codeIndexDefs: defs, codeIndexCalls: calls } = read;
  const inMap = <T extends { workspaceId: AnyPgColumn; indexId: AnyPgColumn }>(t: T) =>
    and(eq(t.workspaceId, workspaceId), eq(t.indexId, indexId));
  const callers = await db
    .selectDistinct({ path: calls.path })
    .from(calls)
    .where(
      and(
        inMap(calls),
        inArray(
          calls.callee,
          db
            .selectDistinct({ symbol: defs.symbol })
            .from(defs)
            .where(and(inMap(defs), inArray(defs.path, confirmed))),
        ),
      ),
    )
    .limit(NEIGHBOURS_READ);
  const callees = await db
    .selectDistinct({ path: defs.path })
    .from(defs)
    .where(
      and(
        inMap(defs),
        inArray(
          defs.symbol,
          db
            .selectDistinct({ callee: calls.callee })
            .from(calls)
            .where(and(inMap(calls), inArray(calls.path, confirmed))),
        ),
      ),
    )
    .limit(NEIGHBOURS_READ);
  // The confirmed finding's own file counts as near: issues cluster.
  return new Set([...confirmed, ...[...callers, ...callees].map((r) => r.path)]);
}

/**
 * The files a first look or a hunt reads, best first (rankHunt): production
 * source before config before tests (W25-09); within each, changed since the
 * AI last read it, never read, read before the rolling window (W22-04); then
 * entry points and files near a confirmed finding; then open findings on the
 * file (severity-weighted, shadow rules left out), commits that touched it in
 * the last CHURN_DAYS, definitions in the code map, and the rest of the map.
 * Only file types a pass reads, never vendored or built paths. Workspace- and
 * repository-filtered (Law 5); reads only our database.
 */
export async function rankFirstLookPaths(
  db: Database,
  workspaceId: number,
  repoId: number,
  now: Date,
  limit = FIRST_LOOK_CANDIDATES,
  hunt: HuntRankConfig = { windowDays: HUNT_WINDOW_DAYS, skipExtensions: [] },
): Promise<string[]> {
  const byFindings = await db
    .select({
      file: read.findings.file,
      weight: sql<number>`sum(${read.findings.severity})::int`,
    })
    .from(read.findings)
    .where(
      and(
        eq(read.findings.workspaceId, workspaceId),
        eq(read.findings.repoId, repoId),
        eq(read.findings.status, 'open'),
        eq(read.findings.experimental, false),
        isNotNull(read.findings.file),
      ),
    )
    .groupBy(read.findings.file)
    .orderBy(desc(sql`sum(${read.findings.severity})`), read.findings.file)
    .limit(limit * 4);

  const since = new Date(now.getTime() - CHURN_DAYS * 24 * 60 * 60 * 1000);
  const byChurn = await db
    .select({
      path: facts.commitFiles.path,
      n: sql<number>`count(*)::int`,
      last: sql<Date>`max(${facts.commits.committedAt})`,
    })
    .from(facts.commitFiles)
    .innerJoin(facts.commits, eq(facts.commits.id, facts.commitFiles.commitId))
    .where(
      and(
        eq(facts.commitFiles.workspaceId, workspaceId),
        eq(facts.commitFiles.repoId, repoId),
        inArray(facts.commitFiles.status, ['added', 'modified', 'renamed']),
        gte(facts.commits.committedAt, since),
      ),
    )
    .groupBy(facts.commitFiles.path)
    .orderBy(desc(sql`count(*)`), facts.commitFiles.path)
    .limit(limit * 4);

  const map = await codeMapOf(db, workspaceId, repoId);
  const signals: HuntSignals = {
    lists: [
      byFindings.map((r) => ({ path: r.file ?? '' })),
      byChurn.map((r) => ({ path: r.path })),
    ],
    limit,
    now: now.getTime(),
    windowMs: hunt.windowDays * 24 * 60 * 60 * 1000,
    skipExtensions: hunt.skipExtensions,
    reviewed: await lastReviews(db, workspaceId, repoId),
    current: new Map(
      byChurn.map((r) => [r.path, { touchedAt: new Date(r.last).getTime() }] as const),
    ),
  };
  if (map) await addMapSignals(db, workspaceId, map.id, signals);
  if (map) signals.boost = await mapBoost(db, workspaceId, repoId, map.id);
  return rankHunt(signals);
}

/**
 * The code map's part (W25-09, W27-12, W22-04): definitions per file as the
 * third key, every mapped file after it, which files define a function, and
 * each file's content hash at the map's commit.
 */
async function addMapSignals(
  db: Database,
  workspaceId: number,
  indexId: number,
  s: HuntSignals,
): Promise<void> {
  const { codeIndexDefs: defs, codeIndexFiles: files } = read;
  const inMap = <T extends { workspaceId: AnyPgColumn; indexId: AnyPgColumn }>(t: T) =>
    and(eq(t.workspaceId, workspaceId), eq(t.indexId, indexId));
  // A mirror with no recent commits and few findings on source (gin) still has
  // its core files: the ones that define the most functions and types.
  const byDefs = await db
    .select({ path: defs.path, n: sql<number>`count(*)::int` })
    .from(defs)
    .where(inMap(defs))
    .groupBy(defs.path)
    .orderBy(desc(sql`count(*)`), defs.path)
    .limit(s.limit * 4);
  const mapped = await db
    .select({ path: files.path, hash: files.contentHash })
    .from(files)
    .where(inMap(files))
    .orderBy(files.path)
    .limit(MAP_FILES_READ);
  s.lists.push(byDefs, mapped);
  for (const f of mapped) s.current!.set(f.path, { ...s.current!.get(f.path), hash: f.hash });
  if (byDefs.length === 0) return;
  // W27-12: on saleor the first look read account/error_codes.py, a list of
  // constants. A source file with no function in the map drops a tier.
  // W27-34: a class's methods are functions too.
  s.withFunctions = new Set(
    (
      await db
        .selectDistinct({ path: defs.path })
        .from(defs)
        .where(and(inMap(defs), inArray(defs.kind, ['function', 'method'])))
    ).map((r) => r.path),
  );
}

/** W22-04: entry points (routes, auth guards) and files next to a confirmed finding. */
async function mapBoost(
  db: Database,
  workspaceId: number,
  repoId: number,
  indexId: number,
): Promise<Set<string>> {
  const entry = await db
    .selectDistinct({ path: read.codeIndexFacts.path })
    .from(read.codeIndexFacts)
    .where(
      and(
        eq(read.codeIndexFacts.workspaceId, workspaceId),
        eq(read.codeIndexFacts.indexId, indexId),
        inArray(read.codeIndexFacts.kind, ['route', 'auth_guard']),
      ),
    )
    .limit(NEIGHBOURS_READ);
  const near = await nearConfirmed(db, workspaceId, repoId, indexId);
  return new Set([...entry.map((r) => r.path), ...near]);
}

// W25-09. Test files collect the most rule hits (fixtures, fake secrets,
// copy-paste setups), so ranking by findings alone made them the first look's
// favourite: on gin 13 of 17 files read were tests or config (go.mod,
// a CI yml, doc.go) and 4 were production code. A first look is for the
// code that runs, so it is ranked in tiers: production source, then config
// and other readable non-code, then tests, each tier findings-then-churn.
// Tests stay as the fallback for a repository that is mostly tests. What
// counts as a test is code-kind.ts (W25-16), shared with the judge.
/** Readable but not code that runs: manifests, CI and tool config, package docs, generated code. */
const NOT_RUNTIME =
  /\.(ya?ml)$|(^|\/)(go\.mod|doc\.go)$|(\.pb\.go|_gen\.go|\.generated\.[a-z]+|\.d\.ts)$|(^|\/)(examples?|docs?|scripts)\//;

// W27-33: code a developer runs by hand, not code the product runs. On saleor
// the first look gave 17 of its 23 findings to core/development/random_data.py
// (a 2,379-line demo-data script, second by lint volume) and read a database
// migration, while order and checkout code went unread. Database migrations,
// seed and demo-data scripts and one-off management commands rank with the
// non-runtime files: still read when a repository has little else.
const DEV_TOOLING =
  /(^|\/)(migrations|alembic\/versions|management\/commands|development|seeds?|seeders?|db\/migrate)\/|(^|\/)(seeds?|seeders?|populate(_?db|_?data)?|random_data|fake_data|sample_data|demo_data|dummy_data)\.[a-z]+$/;

/** 0 production source, 1 config and other non-runtime files, 2 tests. Pure, for tests. */
export function pathTier(path: string): 0 | 1 | 2 {
  if (isTestPath(path)) return 2;
  if (NOT_RUNTIME.test(path) || DEV_TOOLING.test(path)) return 1;
  return 0;
}

/**
 * Production source first, then non-runtime files, then tests; within a tier
 * findings, then churn, then definitions in the code map; readable source only; no duplicates. Pure, for tests.
 */
export function rankPaths(
  byFindings: readonly { path: string; weight: number }[],
  byChurn: readonly { path: string; weight: number }[],
  limit = FIRST_LOOK_CANDIDATES,
  byDefs: readonly { path: string; weight: number }[] = [],
  /** Paths the code map says define a function; absent = no map, rank as before. */
  withFunctions?: ReadonlySet<string>,
): string[] {
  return rankHunt({
    lists: [byFindings, byChurn, byDefs],
    limit,
    ...(withFunctions ? { withFunctions } : {}),
  });
}

/** What rankHunt orders by. Every field but `lists` and `limit` is optional: absent = no signal. */
export interface HuntSignals {
  /** Candidates in key order: findings, churn, definitions, the rest of the map. */
  lists: (readonly { path: string }[])[];
  limit: number;
  /** Paths the code map says define a function (W27-12). */
  withFunctions?: ReadonlySet<string>;
  /** W22-04: when the AI last read each file, and its hash then. */
  reviewed?: ReadonlyMap<string, { at: number; hash: string }>;
  /** W22-04: each file's hash in the code map, and its last commit. */
  current?: Map<string, { hash?: string; touchedAt?: number }>;
  now?: number;
  windowMs?: number;
  /** W22-04: entry points and files next to a confirmed finding. */
  boost?: ReadonlySet<string>;
  /** W22-04: lower-case extensions never read (AI_HUNT_SKIP_LANGS). */
  skipExtensions?: readonly string[];
}

/**
 * W22-04: 0 changed since the AI last read it, 1 never read, 2 read before the
 * rolling window, null read inside the window and unchanged (not read again).
 */
export function reviewGroup(
  path: string,
  s: Pick<HuntSignals, 'reviewed' | 'current' | 'now' | 'windowMs'>,
): 0 | 1 | 2 | null {
  const last = s.reviewed?.get(path);
  if (!last) return 1;
  const cur = s.current?.get(path);
  const changed =
    (cur?.hash !== undefined && cur.hash !== last.hash) ||
    (cur?.touchedAt !== undefined && cur.touchedAt > last.at);
  if (changed) return 0;
  const age = (s.now ?? Date.now()) - last.at;
  return age > (s.windowMs ?? HUNT_WINDOW_DAYS * 24 * 60 * 60 * 1000) ? 2 : null;
}

/**
 * Production source first, then non-runtime files, then tests (W25-09); within
 * a tier the review group (reviewGroup), then the boost, then key order. Readable
 * source only, no duplicates, no skipped extension. Pure, for tests.
 */
export function rankHunt(s: HuntSignals): string[] {
  const ranked: { path: string; key: number; order: number }[] = [];
  const seen = new Set<string>();
  const skip = new Set(s.skipExtensions ?? []);
  for (const list of s.lists) {
    for (const { path } of list) {
      const clean = path.replace(/^\.?\/+/, '');
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      const base = clean.split('/').pop() ?? clean;
      if (!AI_PASS_READABLE.test(base) || NOT_SOURCE.test(clean)) continue;
      const ext = /\.[^.]+$/.exec(base)?.[0]?.toLowerCase();
      if (ext !== undefined && skip.has(ext)) continue;
      const group = reviewGroup(clean, s);
      if (group === null) continue;
      let tier = pathTier(clean);
      // W27-12: production source with no function in the map (constants,
      // re-exports) ranks with the non-runtime files.
      if (tier === 0 && s.withFunctions && !s.withFunctions.has(clean)) tier = 1;
      const boosted = s.boost?.has(clean) ? 0 : 1;
      ranked.push({ path: clean, key: tier * 6 + group * 2 + boosted, order: ranked.length });
    }
  }
  return ranked
    .sort((a, b) => a.key - b.key || a.order - b.order)
    .slice(0, s.limit)
    .map((r) => r.path);
}

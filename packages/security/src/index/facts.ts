import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { and, asc, eq } from 'drizzle-orm';
import { read, type Database } from '@repopulse/shared';
import {
  runSemgrepScan,
  type SemgrepRunArgs,
  type SemgrepRunResult,
} from '../scanners/semgrep/scanner.js';
import type { CodeIndexKey } from './code-index-store.js';

// Code facts (W22-01, docs/design/CLOSE_THE_LOOP.md): routes, authentication
// guards, sanitizers and sinks, per file, from the Opengrep fact pack
// (rulepacks/facts). Facts raise no finding. They are stored beside the code
// map and replaced with it, names, paths and lines only (decision 4): a
// route's method and path, a guard's name, a sink's class. The triage packer
// (W22-02) and the missing-authorization review (W22-05) read them.

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FACTS_RULEPACK_DIR = path.resolve(HERE, '../../rulepacks/facts');
export const FACTS_RULEPACK_FILE = 'bpm-fact.v1.yaml';

export const FACT_KINDS = ['route', 'auth_guard', 'sanitizer', 'sink'] as const;
export type FactKind = (typeof FACT_KINDS)[number];

export interface CodeFact {
  path: string;
  kind: FactKind;
  framework: string;
  detail: string;
  ruleId: string;
  startLine: number;
  endLine: number;
}

/** Longest detail kept: a route path or a guard name, never a line of code. */
export const FACT_DETAIL_MAX = 200;

/** "bpm-fact.v1.yaml@<sha256 prefix>": a pack edit re-runs the facts on the same commit. */
export function factsPackVersion(dir = FACTS_RULEPACK_DIR): string {
  const text = readFileSync(path.join(dir, FACTS_RULEPACK_FILE));
  return `${FACTS_RULEPACK_FILE}@${createHash('sha256').update(text).digest('hex').slice(0, 12)}`;
}

/**
 * One engine match as a fact: the message is `kind|framework|detail` (the
 * pack's contract). Anything else, or an unknown kind, is not a fact. Pure.
 */
export function factOf(f: {
  ruleId: string;
  file: string;
  lineStart: number;
  lineEnd: number;
  message: string;
}): CodeFact | null {
  if (!f.ruleId.startsWith('bpm-fact-')) return null;
  const [kind, framework, ...rest] = f.message.split('|');
  if (!kind || !framework || !(FACT_KINDS as readonly string[]).includes(kind)) return null;
  const detail = rest
    .join('|')
    .replace(/["'`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, FACT_DETAIL_MAX);
  return {
    path: f.file,
    kind: kind as FactKind,
    framework,
    detail,
    ruleId: f.ruleId,
    startLine: f.lineStart,
    endLine: Math.max(f.lineStart, f.lineEnd),
  };
}

/** Facts from a run's matches: one per rule, file and first line, in path order. Pure. */
export function factsFrom(findings: SemgrepRunResult['findings']): CodeFact[] {
  const out = new Map<string, CodeFact>();
  for (const f of findings) {
    const fact = factOf(f);
    if (!fact) continue;
    const key = `${fact.ruleId}\0${fact.path}\0${fact.startLine}`;
    if (!out.has(key)) out.set(key, fact);
  }
  return [...out.values()].sort(
    (a, b) =>
      a.path.localeCompare(b.path) || a.startLine - b.startLine || a.ruleId.localeCompare(b.ruleId),
  );
}

export interface FactsRun {
  status: 'succeeded' | 'failed';
  facts: CodeFact[];
  /** Why the run failed; null when it succeeded. */
  reason: string | null;
}

/** Runs the fact pack over a snapshot, in the scan sandbox like every pack. */
export async function extractFacts(args: {
  targetDir: string;
  budget?: SemgrepRunArgs['budget'];
  image?: string;
  /** Test seam: the Opengrep run. */
  run?: (a: SemgrepRunArgs) => Promise<SemgrepRunResult>;
}): Promise<FactsRun> {
  const run = args.run ?? runSemgrepScan;
  const result = await run({
    targetDir: args.targetDir,
    budget: args.budget ?? { wallClockMs: 10 * 60_000 },
    ...(args.image ? { image: args.image } : {}),
    rulepackDir: FACTS_RULEPACK_DIR,
    rulepackFiles: (f) => f === FACTS_RULEPACK_FILE,
  });
  if (result.status !== 'succeeded') {
    return { status: 'failed', facts: [], reason: result.error ?? `fact pack ${result.status}` };
  }
  return { status: 'succeeded', facts: factsFrom(result.findings), reason: null };
}

/**
 * Stores the facts for the repository's current map, replacing any it had,
 * and stamps the pack on the map. Skips when the map already holds this
 * pack's facts, or when there is no map. Workspace-filtered (Law 5).
 */
export async function refreshCodeFacts(
  db: Database,
  key: CodeIndexKey,
  dir: string,
  extract: (dir: string) => Promise<FactsRun>,
  pack = factsPackVersion(),
): Promise<
  | { status: 'stored'; facts: number }
  | { status: 'up_to_date' | 'no_map' }
  | { status: 'failed'; reason: string }
> {
  const [map] = await db
    .select({ id: read.codeIndexes.id, factsPack: read.codeIndexes.factsPack })
    .from(read.codeIndexes)
    .where(
      and(
        eq(read.codeIndexes.workspaceId, key.workspaceId),
        eq(read.codeIndexes.repoId, key.repoId),
      ),
    )
    .limit(1);
  if (!map) return { status: 'no_map' };
  if (map.factsPack === pack) return { status: 'up_to_date' };
  const run = await extract(dir);
  if (run.status !== 'succeeded') return { status: 'failed', reason: run.reason ?? 'failed' };
  await db.transaction(async (tx) => {
    await tx
      .delete(read.codeIndexFacts)
      .where(
        and(
          eq(read.codeIndexFacts.workspaceId, key.workspaceId),
          eq(read.codeIndexFacts.indexId, map.id),
        ),
      );
    for (let i = 0; i < run.facts.length; i += 2_000) {
      await tx
        .insert(read.codeIndexFacts)
        .values(
          run.facts
            .slice(i, i + 2_000)
            .map((f) => ({ ...f, workspaceId: key.workspaceId, indexId: map.id })),
        );
    }
    await tx
      .update(read.codeIndexes)
      .set({ factsPack: pack })
      .where(
        and(eq(read.codeIndexes.workspaceId, key.workspaceId), eq(read.codeIndexes.id, map.id)),
      );
  });
  return { status: 'stored', facts: run.facts.length };
}

/** The facts of the repository's current map, optionally of one file or kind. */
export async function factsOf(
  db: Database,
  key: CodeIndexKey,
  filter: { path?: string; kind?: FactKind } = {},
): Promise<CodeFact[]> {
  const rows = await db
    .select({
      path: read.codeIndexFacts.path,
      kind: read.codeIndexFacts.kind,
      framework: read.codeIndexFacts.framework,
      detail: read.codeIndexFacts.detail,
      ruleId: read.codeIndexFacts.ruleId,
      startLine: read.codeIndexFacts.startLine,
      endLine: read.codeIndexFacts.endLine,
    })
    .from(read.codeIndexFacts)
    .innerJoin(
      read.codeIndexes,
      and(
        eq(read.codeIndexes.id, read.codeIndexFacts.indexId),
        eq(read.codeIndexes.workspaceId, read.codeIndexFacts.workspaceId),
      ),
    )
    .where(
      and(
        eq(read.codeIndexFacts.workspaceId, key.workspaceId),
        eq(read.codeIndexes.repoId, key.repoId),
        filter.path ? eq(read.codeIndexFacts.path, filter.path) : undefined,
        filter.kind ? eq(read.codeIndexFacts.kind, filter.kind) : undefined,
      ),
    )
    .orderBy(asc(read.codeIndexFacts.path), asc(read.codeIndexFacts.startLine));
  return rows as CodeFact[];
}

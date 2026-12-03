import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { isCrossFileGraphReliable } from '@bpmforge/lodestone/graph';
import { read, type Database } from '@repopulse/shared';
import type { CodeIndex } from './code-index.js';
import type { CodeIndexKey } from './code-index-store.js';
import type { CodeFact } from './facts.js';
import type { GraphCaller, GraphContext, GraphFact } from '../triage/graph.js';

// W22-02 slice 2: the code map's view of one flagged line, read at triage time.
// Names, paths, lines and fact strings only (decision 4). The stored map is
// read through a MapSource, every statement workspace-filtered through the map
// row (Law 5); the staged benchmark reads an in-memory map through the same
// selection (graphContextFromIndex), so what it measures is what the judge gets.

export const GRAPH_CALLERS_SHOWN = 12;
export const GRAPH_CALLEES_SHOWN = 20;

type Def = { symbol: string; kind: string; startLine: number; endLine: number };
type DefAt = { symbol: string; path: string; line: number; kind: string };
type Out = { callee: string; receiver: string | null; line: number };

/** What the selection needs from a map, stored or in memory. */
interface MapSource {
  fileMethod(path: string): Promise<string | null | undefined>;
  defsIn(path: string): Promise<Def[]>;
  callsTo(symbol: string): Promise<GraphCaller[]>;
  countDefs(symbol: string): Promise<number>;
  callsFrom(path: string, caller: string): Promise<Out[]>;
  defsNamed(names: string[]): Promise<DefAt[]>;
  factsIn(path: string): Promise<GraphFact[]>;
}

const TEST_PATH = /(^|\/)(tests?|spec|__tests__)\/|[._-](test|spec)\./i;

async function assemble(
  src: MapSource,
  at: { file: string; line: number },
  mapCommit: string,
  sameCommit: boolean,
): Promise<GraphContext | null> {
  const method = await src.fileMethod(at.file);
  if (method === undefined) return null;
  // The innermost definition whose span holds the line.
  const enclosing =
    (await src.defsIn(at.file))
      .filter((d) => d.startLine <= at.line && at.line <= d.endLine)
      .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0] ?? null;

  let callers: GraphContext['callers'] = null;
  let callees: GraphContext['callees'] = [];
  let calleesTotal = 0;
  if (enclosing) {
    const symbol = enclosing.symbol;
    const rows = await src.callsTo(symbol);
    // Same file first, then product code, then tests: the order a reader checks them.
    const rank = (p: string) => (p === at.file ? 0 : TEST_PATH.test(p) ? 2 : 1);
    callers = {
      symbol,
      shown: [...rows].sort((a, b) => rank(a.path) - rank(b.path)).slice(0, GRAPH_CALLERS_SHOWN),
      total: rows.length,
      definitions: await src.countDefs(symbol),
      crossFileGraphReliable: method === 'tree-sitter' && isCrossFileGraphReliable(at.file),
    };
    const inSpan = (await src.callsFrom(at.file, symbol)).filter(
      (c) => c.line >= enclosing.startLine && c.line <= enclosing.endLine,
    );
    calleesTotal = inSpan.length;
    const shown = inSpan.slice(0, GRAPH_CALLEES_SHOWN);
    const defs = await src.defsNamed([...new Set(shown.map((c) => c.callee))]);
    callees = shown.map((c) => ({
      ...c,
      defs: defs
        .filter((d) => d.symbol === c.callee)
        // This file's own definition first: the likeliest target of a plain call.
        .sort((a, b) => Number(b.path === at.file) - Number(a.path === at.file))
        .map((d) => ({ path: d.path, line: d.line, kind: d.kind })),
    }));
  }
  const inFunction = (f: GraphFact) =>
    enclosing !== null && f.line >= enclosing.startLine && f.line <= enclosing.endLine;
  const facts = (await src.factsIn(at.file)).filter(
    (f) => f.kind === 'route' || f.kind === 'auth_guard' || inFunction(f),
  );
  return {
    mapCommit,
    sameCommit,
    method: method ?? null,
    enclosing,
    callers,
    callees,
    calleesTotal,
    facts,
  };
}

function dbSource(db: Database, key: CodeIndexKey, indexId: number): MapSource {
  const mine = (t: { workspaceId: AnyPgColumn; indexId: AnyPgColumn }) =>
    and(eq(t.workspaceId, key.workspaceId), eq(t.indexId, indexId));
  const { codeIndexFiles: files, codeIndexDefs: defs, codeIndexCalls: calls } = read;
  return {
    async fileMethod(path) {
      const [f] = await db
        .select({ method: files.method })
        .from(files)
        .where(and(mine(files), eq(files.path, path)))
        .limit(1);
      return f ? f.method : undefined;
    },
    defsIn: (path) =>
      db
        .select({
          symbol: defs.symbol,
          kind: defs.kind,
          startLine: defs.startLine,
          endLine: defs.endLine,
        })
        .from(defs)
        .where(and(mine(defs), eq(defs.path, path))),
    callsTo: (symbol) =>
      db
        .select({
          path: calls.path,
          caller: calls.caller,
          line: calls.line,
          receiver: calls.receiver,
        })
        .from(calls)
        .where(and(mine(calls), eq(calls.callee, symbol)))
        .orderBy(asc(calls.path), asc(calls.line)),
    async countDefs(symbol) {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(defs)
        .where(and(mine(defs), eq(defs.symbol, symbol)));
      return row?.n ?? 0;
    },
    callsFrom: (path, caller) =>
      db
        .select({ callee: calls.callee, receiver: calls.receiver, line: calls.line })
        .from(calls)
        .where(and(mine(calls), eq(calls.path, path), eq(calls.caller, caller)))
        .orderBy(asc(calls.line)),
    defsNamed: async (names) =>
      names.length === 0
        ? []
        : db
            .select({
              symbol: defs.symbol,
              path: defs.path,
              line: defs.startLine,
              kind: defs.kind,
            })
            .from(defs)
            .where(and(mine(defs), inArray(defs.symbol, names)))
            .orderBy(asc(defs.path), asc(defs.startLine)),
    factsIn: (path) =>
      db
        .select({
          kind: read.codeIndexFacts.kind,
          framework: read.codeIndexFacts.framework,
          detail: read.codeIndexFacts.detail,
          line: read.codeIndexFacts.startLine,
        })
        .from(read.codeIndexFacts)
        .where(and(mine(read.codeIndexFacts), eq(read.codeIndexFacts.path, path)))
        .orderBy(asc(read.codeIndexFacts.startLine)),
  };
}

/**
 * The stored map's context for `file:line`, or null when the repository has no
 * map or the map does not hold the file. `commitSha` is the finding's commit,
 * to say whether the map's line numbers are the finding's.
 */
export async function graphContextOf(
  db: Database,
  key: CodeIndexKey,
  at: { file: string; line: number; commitSha: string | null },
): Promise<GraphContext | null> {
  const [map] = await db
    .select({ id: read.codeIndexes.id, commitSha: read.codeIndexes.commitSha })
    .from(read.codeIndexes)
    .where(
      and(
        eq(read.codeIndexes.workspaceId, key.workspaceId),
        eq(read.codeIndexes.repoId, key.repoId),
      ),
    )
    .limit(1);
  if (!map) return null;
  return assemble(
    dbSource(db, key, map.id),
    at,
    map.commitSha,
    at.commitSha !== null && at.commitSha === map.commitSha,
  );
}

/**
 * The same context from a map in memory (buildCodeIndex) and its facts, for
 * the staged benchmark: the tree is the finding's, so the commit always matches.
 */
export function graphContextFromIndex(
  index: Pick<CodeIndex, 'files' | 'defs' | 'calls'>,
  facts: readonly CodeFact[],
  at: { file: string; line: number },
  label = 'in-memory',
): Promise<GraphContext | null> {
  const src: MapSource = {
    fileMethod: async (path) => index.files.find((f) => f.path === path)?.method,
    defsIn: async (path) => index.defs.filter((d) => d.path === path),
    callsTo: async (symbol) =>
      index.calls
        .filter((c) => c.callee === symbol)
        .map(({ path, caller, line, receiver }) => ({ path, caller, line, receiver }))
        .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line),
    countDefs: async (symbol) => index.defs.filter((d) => d.symbol === symbol).length,
    callsFrom: async (path, caller) =>
      index.calls
        .filter((c) => c.path === path && c.caller === caller)
        .map(({ callee, receiver, line }) => ({ callee, receiver, line }))
        .sort((a, b) => a.line - b.line),
    defsNamed: async (names) =>
      index.defs
        .filter((d) => names.includes(d.symbol))
        .map((d) => ({ symbol: d.symbol, path: d.path, line: d.startLine, kind: d.kind }))
        .sort((a, b) => a.path.localeCompare(b.path) || a.line - b.line),
    factsIn: async (path) =>
      facts
        .filter((f) => f.path === path)
        .map((f) => ({ kind: f.kind, framework: f.framework, detail: f.detail, line: f.startLine }))
        .sort((a, b) => a.line - b.line),
  };
  return assemble(src, at, label, true);
}

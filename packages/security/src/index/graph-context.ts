import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { isCrossFileGraphReliable } from '@bpmforge/lodestone/graph';
import { read, type Database } from '@repopulse/shared';
import type { CodeIndexKey } from './code-index-store.js';
import type { GraphCallee, GraphContext, GraphFact } from '../triage/graph.js';

// W22-02 slice 2: the code map's view of one flagged line, read at triage time.
// Names, paths, lines and fact strings only (decision 4). Every statement is
// workspace-filtered through the map row (Law 5).

export const GRAPH_CALLERS_SHOWN = 12;
export const GRAPH_CALLEES_SHOWN = 20;

/**
 * The map's context for `file:line`, or null when the repository has no map
 * or the map does not hold the file. `commitSha` is the finding's commit, to
 * say whether the map's line numbers are the finding's.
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
  const mine = (t: { workspaceId: AnyPgColumn; indexId: AnyPgColumn }) =>
    and(eq(t.workspaceId, key.workspaceId), eq(t.indexId, map.id));

  const [file] = await db
    .select({ method: read.codeIndexFiles.method })
    .from(read.codeIndexFiles)
    .where(and(mine(read.codeIndexFiles), eq(read.codeIndexFiles.path, at.file)))
    .limit(1);
  if (!file) return null;

  // The innermost definition whose span holds the line.
  const defs = await db
    .select({
      symbol: read.codeIndexDefs.symbol,
      kind: read.codeIndexDefs.kind,
      startLine: read.codeIndexDefs.startLine,
      endLine: read.codeIndexDefs.endLine,
    })
    .from(read.codeIndexDefs)
    .where(and(mine(read.codeIndexDefs), eq(read.codeIndexDefs.path, at.file)));
  const holding = defs
    .filter((d) => d.startLine <= at.line && at.line <= d.endLine)
    .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine));
  const enclosing = holding[0] ?? null;

  let callers: GraphContext['callers'] = null;
  let callees: GraphCallee[] = [];
  let calleesTotal = 0;
  if (enclosing) {
    const symbol = enclosing.symbol;
    const callerRows = await db
      .select({
        path: read.codeIndexCalls.path,
        caller: read.codeIndexCalls.caller,
        line: read.codeIndexCalls.line,
        receiver: read.codeIndexCalls.receiver,
      })
      .from(read.codeIndexCalls)
      .where(and(mine(read.codeIndexCalls), eq(read.codeIndexCalls.callee, symbol)))
      .orderBy(asc(read.codeIndexCalls.path), asc(read.codeIndexCalls.line));
    const [{ n }] = (await db
      .select({ n: sql<number>`count(*)::int` })
      .from(read.codeIndexDefs)
      .where(and(mine(read.codeIndexDefs), eq(read.codeIndexDefs.symbol, symbol)))) as [
      { n: number },
    ];
    // Same file first, then product code, then tests: the order a reader checks them.
    const rank = (p: string) =>
      p === at.file ? 0 : /(^|\/)(tests?|spec|__tests__)\/|[._-](test|spec)\./i.test(p) ? 2 : 1;
    const ordered = [...callerRows].sort((a, b) => rank(a.path) - rank(b.path));
    callers = {
      symbol,
      shown: ordered.slice(0, GRAPH_CALLERS_SHOWN),
      total: callerRows.length,
      definitions: n,
      crossFileGraphReliable: file.method === 'tree-sitter' && isCrossFileGraphReliable(at.file),
    };

    const out = await db
      .select({
        callee: read.codeIndexCalls.callee,
        receiver: read.codeIndexCalls.receiver,
        line: read.codeIndexCalls.line,
      })
      .from(read.codeIndexCalls)
      .where(
        and(
          mine(read.codeIndexCalls),
          eq(read.codeIndexCalls.path, at.file),
          eq(read.codeIndexCalls.caller, symbol),
        ),
      )
      .orderBy(asc(read.codeIndexCalls.line));
    const inSpan = out.filter((c) => c.line >= enclosing.startLine && c.line <= enclosing.endLine);
    calleesTotal = inSpan.length;
    const shown = inSpan.slice(0, GRAPH_CALLEES_SHOWN);
    const names = [...new Set(shown.map((c) => c.callee))];
    const defRows =
      names.length === 0
        ? []
        : await db
            .select({
              symbol: read.codeIndexDefs.symbol,
              path: read.codeIndexDefs.path,
              line: read.codeIndexDefs.startLine,
              kind: read.codeIndexDefs.kind,
            })
            .from(read.codeIndexDefs)
            .where(and(mine(read.codeIndexDefs), inArray(read.codeIndexDefs.symbol, names)))
            .orderBy(asc(read.codeIndexDefs.path), asc(read.codeIndexDefs.startLine));
    callees = shown.map((c) => ({
      callee: c.callee,
      receiver: c.receiver,
      line: c.line,
      defs: defRows
        .filter((d) => d.symbol === c.callee)
        // This file's own definition first: the likeliest target of a plain call.
        .sort((a, b) => Number(b.path === at.file) - Number(a.path === at.file))
        .map((d) => ({ path: d.path, line: d.line, kind: d.kind })),
    }));
  }

  const factRows = await db
    .select({
      kind: read.codeIndexFacts.kind,
      framework: read.codeIndexFacts.framework,
      detail: read.codeIndexFacts.detail,
      line: read.codeIndexFacts.startLine,
    })
    .from(read.codeIndexFacts)
    .where(and(mine(read.codeIndexFacts), eq(read.codeIndexFacts.path, at.file)))
    .orderBy(asc(read.codeIndexFacts.startLine));
  const inFunction = (f: { line: number }) =>
    enclosing !== null && f.line >= enclosing.startLine && f.line <= enclosing.endLine;
  const facts: GraphFact[] = factRows.filter(
    (f) => f.kind === 'route' || f.kind === 'auth_guard' || inFunction(f),
  );

  return {
    mapCommit: map.commitSha,
    sameCommit: at.commitSha !== null && at.commitSha === map.commitSha,
    method: file.method,
    enclosing,
    callers,
    callees,
    calleesTotal,
    facts,
  };
}

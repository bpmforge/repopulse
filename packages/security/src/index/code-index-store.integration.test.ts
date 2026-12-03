import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { core, createDb, read } from '@repopulse/shared';
import type { CodeIndex } from './code-index.js';
import {
  callersOf,
  definitionsOf,
  indexSnapshot,
  saveCodeIndex,
  storedCodeIndex,
} from './code-index-store.js';
import { factsOf, refreshCodeFacts, type CodeFact, type FactsRun } from './facts.js';
import { graphContextOf } from './graph-context.js';

// W22-01: one code map per repository, replaced per commit, workspace-filtered
// on every read (Law 5). Two workspaces with the same names, so a leak would
// return plausible rows rather than crash.

const databaseUrl = process.env.DATABASE_URL;
const describeIfDb = databaseUrl ? describe : describe.skip;

function mapOf(tag: string, extra: Partial<CodeIndex> = {}): CodeIndex {
  return {
    extractor: 'lodestone@test',
    files: [
      {
        path: `src/${tag}.ts`,
        contentHash: 'a'.repeat(64),
        language: 'typescript',
        method: 'tree-sitter',
        lineCount: 9,
      },
    ],
    defs: [{ path: `src/${tag}.ts`, symbol: 'helper', kind: 'function', startLine: 1, endLine: 3 }],
    refs: [{ path: `src/${tag}.ts`, symbol: 'helper', lines: [5, 7] }],
    calls: [{ path: `src/${tag}.ts`, caller: 'run', callee: 'helper', line: 5, receiver: 'svc' }],
    imports: [{ path: `src/${tag}.ts`, target: './util', line: 1 }],
    truncated: false,
    buildMs: 12,
    ...extra,
  };
}

describeIfDb('code map store (W22-01)', () => {
  const db = createDb(databaseUrl as string);
  const ws: number[] = [];
  const repo: Record<number, number> = {};

  async function workspace(slug: string) {
    await db.insert(core.workspaces).values({ slug, name: slug }).onConflictDoNothing();
    return (
      await db
        .select({ id: core.workspaces.id })
        .from(core.workspaces)
        .where(eq(core.workspaces.slug, slug))
    )[0]!.id;
  }

  beforeAll(async () => {
    await db
      .insert(core.users)
      .values({
        authProvider: 'local',
        authSubject: 'w22-01@example.test',
        login: 'w22-01',
        email: 'w22-01@example.test',
      })
      .onConflictDoNothing();
    const userId = (
      await db
        .select({ id: core.users.id })
        .from(core.users)
        .where(eq(core.users.authSubject, 'w22-01@example.test'))
    )[0]!.id;
    for (const slug of ['w22-01-a', 'w22-01-b']) {
      const id = await workspace(slug);
      ws.push(id);
      await db.delete(read.codeIndexes).where(eq(read.codeIndexes.workspaceId, id));
      const [conn] = await db
        .insert(core.forgeConnections)
        .values({
          workspaceId: id,
          provider: 'github',
          authKind: 'pat',
          credentialCiphertext: Buffer.from('x'),
          credentialIv: Buffer.from('iv-1234567890123'),
          keyVersion: 1,
          credentialFingerprint: `w22-01-${id}-${Date.now()}`,
          status: 'active',
          createdBy: userId,
        })
        .returning({ id: core.forgeConnections.id });
      const [r] = await db
        .insert(core.repos)
        .values({
          workspaceId: id,
          connectionId: conn!.id,
          forgeRepoId: `w22-01-${id}-${Date.now()}`,
          org: 'w22-01',
          name: 'same-name',
          defaultBranch: 'main',
          isPrivate: false,
          isArchived: false,
          syncStatus: 'live',
          tier2Auto: false,
        })
        .returning({ id: core.repos.id });
      repo[id] = r!.id;
    }
  });

  afterAll(async () => {
    await db.delete(read.codeIndexes).where(inArray(read.codeIndexes.workspaceId, ws));
  });

  it('saves a map and reads it back only in its own workspace', async () => {
    const [a, b] = ws as [number, number];
    await saveCodeIndex(db, { workspaceId: a, repoId: repo[a]!, commitSha: 'c1' }, mapOf('a'));
    await saveCodeIndex(db, { workspaceId: b, repoId: repo[b]!, commitSha: 'c1' }, mapOf('b'));

    const callers = await callersOf(db, { workspaceId: a, repoId: repo[a]! }, 'helper');
    expect(callers).toEqual([
      { path: 'src/a.ts', caller: 'run', callee: 'helper', line: 5, receiver: 'svc' },
    ]);
    const defs = await definitionsOf(db, { workspaceId: a, repoId: repo[a]! }, 'helper');
    expect(defs.map((d) => d.path)).toEqual(['src/a.ts']);

    // Workspace A asking about B's repository id gets nothing.
    expect(await callersOf(db, { workspaceId: a, repoId: repo[b]! }, 'helper')).toEqual([]);
    expect(await definitionsOf(db, { workspaceId: a, repoId: repo[b]! }, 'helper')).toEqual([]);
    expect(await storedCodeIndex(db, { workspaceId: a, repoId: repo[b]! })).toBeNull();
  });

  it('a newer commit replaces the map; no row of the old one is left', async () => {
    const [a, b] = ws as [number, number];
    const key = { workspaceId: a, repoId: repo[a]! };
    const before = await storedCodeIndex(db, key);
    expect(before?.commitSha).toBe('c1');
    await saveCodeIndex(db, { ...key, commitSha: 'c2' }, mapOf('a2'));
    expect((await storedCodeIndex(db, key))?.commitSha).toBe('c2');

    const rows = await db
      .select()
      .from(read.codeIndexes)
      .where(eq(read.codeIndexes.workspaceId, a));
    expect(rows).toHaveLength(1);
    for (const t of [
      read.codeIndexFiles,
      read.codeIndexDefs,
      read.codeIndexRefs,
      read.codeIndexCalls,
      read.codeIndexImports,
    ]) {
      const kids = await db.select().from(t).where(eq(t.workspaceId, a));
      expect(kids.every((k) => k.indexId === rows[0]!.id)).toBe(true);
      expect(kids.every((k) => k.path === 'src/a2.ts')).toBe(true);
    }
    // B's map is untouched.
    expect((await storedCodeIndex(db, { workspaceId: b, repoId: repo[b]! }))?.commitSha).toBe('c1');
  });

  it('indexSnapshot builds once per commit and extractor', async () => {
    const [a] = ws as [number];
    const key = { workspaceId: a, repoId: repo[a]!, commitSha: 'c3' };
    let builds = 0;
    const build = async () => {
      builds++;
      return mapOf('a3');
    };
    expect((await indexSnapshot(db, key, '/nowhere', build, 'lodestone@test')).status).toBe(
      'built',
    );
    expect((await indexSnapshot(db, key, '/nowhere', build, 'lodestone@test')).status).toBe(
      'up_to_date',
    );
    expect(builds).toBe(1);
    // A newer Lodestone rebuilds the same commit.
    expect((await indexSnapshot(db, key, '/nowhere', build, 'lodestone@next')).status).toBe(
      'built',
    );
    expect(builds).toBe(2);
  });

  it('stores facts beside the map, once per pack, workspace-filtered (W22-01 facts)', async () => {
    const [a, b] = ws as [number, number];
    const fact = (path: string): CodeFact => ({
      path,
      kind: 'route',
      framework: 'express',
      detail: 'get /users/:id',
      ruleId: 'bpm-fact-route-express',
      startLine: 4,
      endLine: 6,
    });
    let runs = 0;
    const extract = (facts: CodeFact[]) => async (): Promise<FactsRun> => {
      runs++;
      return { status: 'succeeded', facts, reason: null };
    };
    for (const w of [a, b]) {
      await saveCodeIndex(db, { workspaceId: w, repoId: repo[w]!, commitSha: 'f1' }, mapOf('f1'));
    }
    const keyA = { workspaceId: a, repoId: repo[a]! };
    const keyB = { workspaceId: b, repoId: repo[b]! };
    expect(await refreshCodeFacts(db, keyA, '/x', extract([fact('src/a.js')]), 'pack@1')).toEqual({
      status: 'stored',
      facts: 1,
    });
    expect(await refreshCodeFacts(db, keyB, '/x', extract([fact('src/b.js')]), 'pack@1')).toEqual({
      status: 'stored',
      facts: 1,
    });
    // Same pack on the same map: not run again.
    expect((await refreshCodeFacts(db, keyA, '/x', extract([]), 'pack@1')).status).toBe(
      'up_to_date',
    );
    expect(runs).toBe(2);
    // Each workspace reads only its own facts, though the repos share a name.
    expect((await factsOf(db, keyA)).map((f) => f.path)).toEqual(['src/a.js']);
    expect((await factsOf(db, keyB, { kind: 'route' })).map((f) => f.path)).toEqual(['src/b.js']);
    expect(await factsOf(db, keyA, { kind: 'sink' })).toEqual([]);
    // A newer pack replaces them; a failed run keeps what was stored.
    await refreshCodeFacts(db, keyA, '/x', extract([fact('src/a2.js')]), 'pack@2');
    expect((await factsOf(db, keyA)).map((f) => f.path)).toEqual(['src/a2.js']);
    const failed = await refreshCodeFacts(
      db,
      keyA,
      '/x',
      async () => ({ status: 'failed', facts: [], reason: 'engine down' }),
      'pack@3',
    );
    expect(failed).toEqual({ status: 'failed', reason: 'engine down' });
    expect((await factsOf(db, keyA)).map((f) => f.path)).toEqual(['src/a2.js']);
    // A new map (new commit) drops the old facts with it.
    await saveCodeIndex(db, { ...keyA, commitSha: 'f2' }, mapOf('f2'));
    expect(await factsOf(db, keyA)).toEqual([]);
  });

  it('every code-map table carries workspace_id NOT NULL and leads its indexes with it', async () => {
    const tables = [
      'code_indexes',
      'code_index_files',
      'code_index_defs',
      'code_index_refs',
      'code_index_calls',
      'code_index_imports',
      'code_index_facts',
    ];
    for (const t of tables) {
      const cols = (await db.execute(
        `select is_nullable from information_schema.columns where table_name = '${t}' and column_name = 'workspace_id'` as never,
      )) as unknown as { is_nullable: string }[];
      expect(cols, t).toEqual([{ is_nullable: 'NO' }]);
      const idx = (await db.execute(
        `select indexdef from pg_indexes where tablename = '${t}' and indexname not like '%_pkey'` as never,
      )) as unknown as { indexdef: string }[];
      expect(idx.length, t).toBeGreaterThan(0);
      for (const i of idx) expect(i.indexdef, t).toMatch(/\(workspace_id,/);
    }
  });

  it('gives the judge the map view of a flagged line: graph callers, callees, facts (W22-02)', async () => {
    const [a, b] = ws as [number, number];
    const file = (path: string, method: 'tree-sitter' | 'regex' = 'tree-sitter') => ({
      path,
      contentHash: 'c'.repeat(64),
      language: 'typescript',
      method,
      lineCount: 40,
    });
    const map: CodeIndex = {
      extractor: 'lodestone@test',
      files: [
        file('src/orders.ts'),
        file('src/repo.ts'),
        file('src/admin.ts'),
        file('test/orders.test.ts'),
      ],
      defs: [
        { path: 'src/orders.ts', symbol: 'Orders', kind: 'class', startLine: 1, endLine: 30 },
        { path: 'src/orders.ts', symbol: 'show', kind: 'method', startLine: 3, endLine: 12 },
        { path: 'src/repo.ts', symbol: 'load', kind: 'method', startLine: 4, endLine: 9 },
        { path: 'src/admin.ts', symbol: 'show', kind: 'function', startLine: 1, endLine: 5 },
      ],
      refs: [],
      calls: [
        { path: 'src/orders.ts', caller: 'show', callee: 'load', line: 6, receiver: 'repo' },
        {
          path: 'test/orders.test.ts',
          caller: '<module>',
          callee: 'show',
          line: 2,
          receiver: 'orders',
        },
        { path: 'src/admin.ts', caller: 'render', callee: 'show', line: 9, receiver: null },
      ],
      imports: [],
      truncated: false,
      buildMs: 1,
    };
    await saveCodeIndex(db, { workspaceId: a, repoId: repo[a]!, commitSha: 'g1' }, map);
    await saveCodeIndex(db, { workspaceId: b, repoId: repo[b]!, commitSha: 'g1' }, mapOf('g1'));
    const key = { workspaceId: a, repoId: repo[a]! };
    const fact = (kind: CodeFact['kind'], line: number, detail: string): CodeFact => ({
      path: 'src/orders.ts',
      kind,
      framework: 'express',
      detail,
      ruleId: `bpm-fact-${kind}`,
      startLine: line,
      endLine: line,
    });
    await refreshCodeFacts(
      db,
      key,
      '/x',
      async () => ({
        status: 'succeeded',
        facts: [
          fact('route', 2, 'get /orders/:id'),
          fact('sink', 7, 'sql'),
          fact('sink', 25, 'command'),
        ],
        reason: null,
      }),
      'pack@g',
    );

    const g = await graphContextOf(db, key, { file: 'src/orders.ts', line: 7, commitSha: 'g1' });
    expect(g).not.toBeNull();
    expect(g!.sameCommit).toBe(true);
    // The innermost definition holding line 7 is the method, not the class.
    expect(g!.enclosing).toMatchObject({ symbol: 'show', kind: 'method', startLine: 3 });
    expect(g!.callers).toMatchObject({ symbol: 'show', total: 2, definitions: 2 });
    expect(g!.callers!.crossFileGraphReliable).toBe(true);
    // Product code before tests.
    expect(g!.callers!.shown.map((c) => c.path)).toEqual(['src/admin.ts', 'test/orders.test.ts']);
    expect(g!.callers!.shown[1]!.receiver).toBe('orders');
    expect(g!.callees).toEqual([
      {
        callee: 'load',
        receiver: 'repo',
        line: 6,
        defs: [{ path: 'src/repo.ts', line: 4, kind: 'method' }],
      },
    ]);
    // Routes anywhere in the file; sinks only inside the function.
    expect(g!.facts.map((f) => `${f.kind}:${f.line}`)).toEqual(['route:2', 'sink:7']);

    // Another commit says so; a file the map lacks, or another workspace, gets nothing.
    expect(
      (await graphContextOf(db, key, { file: 'src/orders.ts', line: 7, commitSha: 'zz' }))!
        .sameCommit,
    ).toBe(false);
    expect(
      await graphContextOf(db, key, { file: 'src/none.ts', line: 1, commitSha: 'g1' }),
    ).toBeNull();
    expect(
      await graphContextOf(
        db,
        { workspaceId: b, repoId: repo[a]! },
        { file: 'src/orders.ts', line: 7, commitSha: 'g1' },
      ),
    ).toBeNull();
  });
});

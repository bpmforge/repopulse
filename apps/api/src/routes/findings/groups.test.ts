import 'dotenv/config';
import { and, inArray, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { core, createDb, read, security, type Database } from '@repopulse/shared';
import { listFilters } from './index.js';
import { findingGroups } from './groups.js';

// W25-14: findings rolled up by rule and folder. The groups must add up to
// the list's own total, and each group's filter must return exactly its rows.

const dialect = new PgDialect();
const render = (q: Record<string, string>) => {
  const { filters } = listFilters({} as Database, 1, q);
  return dialect.sqlToQuery(and(...filters)!);
};

describe('group filters on the list', () => {
  it('reads rule_id=none as "no rule"', () => {
    expect(render({ rule_id: 'none' }).sql).toMatch(/"rule_id" is null/);
    expect(render({ rule_id: 'bpm-x' }).params).toContain('bpm-x');
  });

  it('filters one folder by the same key the groups use', () => {
    const q = render({ folder: 'apps/api' });
    expect(q.sql).toMatch(/string_to_array/);
    expect(q.params).toContain('apps/api');
  });
});

const databaseUrl = process.env.DATABASE_URL;
const describeIfDb = databaseUrl ? describe : describe.skip;

describeIfDb('findingGroups (W25-14)', () => {
  let db: Database;
  let ws: number;
  let other: number;

  async function wipe(ids: number[]): Promise<void> {
    const f = (
      await db
        .select({ id: read.findings.id })
        .from(read.findings)
        .where(inArray(read.findings.workspaceId, ids))
    ).map((r) => r.id);
    if (f.length > 0)
      await db.delete(read.findingEvents).where(inArray(read.findingEvents.findingId, f));
    await db.delete(read.findings).where(inArray(read.findings.workspaceId, ids));
    await db.delete(security.scanRuns).where(inArray(security.scanRuns.workspaceId, ids));
    await db.delete(core.repos).where(inArray(core.repos.workspaceId, ids));
    await db.delete(core.forgeConnections).where(inArray(core.forgeConnections.workspaceId, ids));
  }

  beforeAll(async () => {
    db = createDb(databaseUrl as string);
    const mkWs = async (slug: string) => {
      const [w] = await db
        .insert(core.workspaces)
        .values({ slug, name: slug })
        .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: slug } })
        .returning();
      return w!.id;
    };
    ws = await mkWs('w25-14-a');
    other = await mkWs('w25-14-b');
    await wipe([ws, other]);

    const seed = async (w: number, rows: { file: string | null; rule: string | null }[]) => {
      const [conn] = await db
        .insert(core.forgeConnections)
        .values({
          workspaceId: w,
          provider: 'github',
          authKind: 'pat',
          credentialCiphertext: Buffer.alloc(8),
          credentialIv: Buffer.alloc(12),
          keyVersion: 1,
          credentialFingerprint: `w25-14-${w}`,
          status: 'active',
        })
        .returning();
      const [repo] = await db
        .insert(core.repos)
        .values({
          workspaceId: w,
          connectionId: conn!.id,
          forgeRepoId: `w25-14-${w}`,
          org: 'acme',
          name: 'big',
          defaultBranch: 'main',
          isPrivate: false,
          isArchived: false,
          syncStatus: 'live',
          tier2Auto: false,
        })
        .returning();
      const [run] = await db
        .insert(security.scanRuns)
        .values({
          workspaceId: w,
          repoId: repo!.id,
          scannerKey: 'semgrep',
          scannerVersion: '1',
          commitSha: 'abc',
          trigger: 'manual',
          status: 'succeeded',
        })
        .returning();
      let n = 0;
      for (const r of rows) {
        n += 1;
        await db.insert(read.findings).values({
          workspaceId: w,
          repoId: repo!.id,
          scanRunId: run!.id,
          dimension: 'code_health',
          severity: 2,
          confidence: 3,
          title: `f${n}`,
          file: r.file,
          lineStart: 1,
          lineEnd: 1,
          evidence: 'e',
          recommendation: 'r',
          tier: 1,
          dedupKey: `w25-14-${w}-${n}`,
          status: 'open',
          ruleId: r.rule,
        });
      }
    };
    await seed(ws, [
      { file: 'apps/api/src/a.ts', rule: 'bpm-a' },
      { file: 'apps/api/src/deep/b.ts', rule: 'bpm-a' },
      { file: 'apps/web/c.ts', rule: 'bpm-a' },
      { file: 'apps/d.ts', rule: 'bpm-b' },
      { file: 'README.md', rule: null },
      { file: null, rule: null },
    ]);
    await seed(other, [{ file: 'apps/api/x.ts', rule: 'bpm-a' }]);
  });

  afterAll(async () => {
    await wipe([ws, other]);
  });

  const list = (q: Record<string, string>) => listFilters(db, ws, q).filters;

  it('groups by rule, biggest first, with no-rule findings as `none`', async () => {
    const g = await findingGroups(db, list({ status: 'active' }), 'rule');
    expect(g.groups.map((x) => [x.key, x.count])).toEqual([
      ['bpm-a', 3],
      ['none', 2],
      ['bpm-b', 1],
    ]);
    expect(g.total).toBe(6);
    expect(g.rest).toEqual({ groups: 0, count: 0, model: 0 });
  });

  it('groups by the first two folder levels, root and no-file apart', async () => {
    const g = await findingGroups(db, list({ status: 'active' }), 'folder');
    const by = Object.fromEntries(g.groups.map((x) => [x.key, x.count]));
    expect(by).toEqual({ 'apps/api': 2, 'apps/web': 1, apps: 1, '.': 1, '-': 1 });
  });

  it('adds up to the list total, and each group filter returns exactly its rows', async () => {
    for (const by of ['rule', 'folder'] as const) {
      const g = await findingGroups(db, list({ status: 'active' }), by);
      const [total] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(read.findings)
        .where(and(...list({ status: 'active' })));
      expect(g.total).toBe(total!.n);
      expect(g.groups.reduce((n, x) => n + x.count, 0) + g.rest.count).toBe(g.total);
      for (const group of g.groups) {
        const q = by === 'rule' ? { rule_id: group.key } : { folder: group.key };
        const [rows] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(read.findings)
          .where(and(...list({ status: 'active', ...q })));
        expect(rows!.n, `${by}:${group.key}`).toBe(group.count);
      }
    }
  });

  it('never reads another workspace', async () => {
    const g = await findingGroups(db, listFilters(db, other, { status: 'active' }).filters, 'rule');
    expect(g.total).toBe(1);
  });
});

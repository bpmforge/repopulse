import 'dotenv/config';
import { and, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { core, createDb, read, security, type Database } from '@repopulse/shared';
import {
  countedOutsideTestsSql,
  findingHiddenAsTestCode,
  findingInTests,
} from '@repopulse/insights';
import { listFilters } from './index.js';

// W25-17: findings in test code. Code-quality findings there are held back by
// default and counted; secrets and dependency findings are always listed; one
// filter shows the rest.

describe('the "in tests" mark', () => {
  it('marks test files by the shared rule, whatever the dimension', () => {
    expect(findingInTests('pkg/server_test.go')).toBe(true);
    expect(findingInTests('./tests/fixtures/keys.json')).toBe(true);
    expect(findingInTests('src/latest.go')).toBe(false);
    expect(findingInTests(null)).toBe(false);
  });

  it('hides code quality in tests, never secrets or dependencies', () => {
    const file = 'src/__tests__/a.test.ts';
    expect(findingHiddenAsTestCode({ file, dimension: 'code_health' })).toBe(true);
    expect(findingHiddenAsTestCode({ file, dimension: 'secrets' })).toBe(false);
    expect(findingHiddenAsTestCode({ file, dimension: 'dependency' })).toBe(false);
    expect(findingHiddenAsTestCode({ file: 'src/a.ts', dimension: 'code_health' })).toBe(false);
  });
});

const databaseUrl = process.env.DATABASE_URL;
const describeIfDb = databaseUrl ? describe : describe.skip;

describeIfDb('test-code findings in the list and the counts (W25-17)', () => {
  let db: Database;
  let ws: number;

  async function wipe(): Promise<void> {
    await db.delete(read.findings).where(inArray(read.findings.workspaceId, [ws]));
    await db.delete(security.scanRuns).where(inArray(security.scanRuns.workspaceId, [ws]));
    await db.delete(core.repos).where(inArray(core.repos.workspaceId, [ws]));
    await db.delete(core.forgeConnections).where(inArray(core.forgeConnections.workspaceId, [ws]));
  }

  beforeAll(async () => {
    db = createDb(databaseUrl as string);
    const [w] = await db
      .insert(core.workspaces)
      .values({ slug: 'w25-17', name: 'w25-17' })
      .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: 'w25-17' } })
      .returning();
    ws = w!.id;
    await wipe();
    const [conn] = await db
      .insert(core.forgeConnections)
      .values({
        workspaceId: ws,
        provider: 'github',
        authKind: 'pat',
        credentialCiphertext: Buffer.alloc(8),
        credentialIv: Buffer.alloc(12),
        keyVersion: 1,
        credentialFingerprint: 'w25-17',
        status: 'active',
      })
      .returning();
    const [repo] = await db
      .insert(core.repos)
      .values({
        workspaceId: ws,
        connectionId: conn!.id,
        forgeRepoId: 'w25-17',
        org: 'acme',
        name: 'gin',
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
        workspaceId: ws,
        repoId: repo!.id,
        scannerKey: 'code_health',
        scannerVersion: '1',
        commitSha: 'abc',
        trigger: 'manual',
        status: 'succeeded',
      })
      .returning();
    const rows: [string, string | null][] = [
      ['code_health', 'context_test.go'], // hidden
      ['code_health', 'testdata/big.go'], // hidden
      ['code_health', 'context.go'],
      ['code_health', null],
      ['secrets', 'tests/fixtures/aws.env'], // in tests, listed
      ['dependency', 'test/package.json'], // in tests, listed
    ];
    let n = 0;
    for (const [dimension, file] of rows) {
      n += 1;
      await db.insert(read.findings).values({
        workspaceId: ws,
        repoId: repo!.id,
        scanRunId: run!.id,
        dimension,
        severity: 2,
        confidence: 3,
        title: `f${n}`,
        file,
        lineStart: file ? 1 : null,
        lineEnd: file ? 1 : null,
        evidence: 'e',
        recommendation: 'r',
        tier: 1,
        dedupKey: `w25-17-${n}`,
        status: 'open',
      });
    }
  });

  afterAll(async () => {
    await wipe();
  });

  const titles = async (q: Record<string, string>) =>
    (
      await db
        .select({ title: read.findings.title })
        .from(read.findings)
        .where(and(...listFilters(db, ws, q).filters))
        .orderBy(read.findings.title)
    ).map((r) => r.title);

  it('leaves code quality in tests out by default, secrets and dependencies in', async () => {
    expect(await titles({ status: 'active' })).toEqual(['f3', 'f4', 'f5', 'f6']);
  });

  it('one filter shows them: only, or everything', async () => {
    expect(await titles({ status: 'active', tests: 'only' })).toEqual(['f1', 'f2', 'f5', 'f6']);
    expect(await titles({ status: 'active', tests: 'include' })).toHaveLength(6);
  });

  it('counts what the default held back against the other filters', async () => {
    const { withoutTestsFacet } = listFilters(db, ws, { status: 'active' });
    const [held] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(read.findings)
      .where(and(...withoutTestsFacet, sql`not (${countedOutsideTestsSql()})`));
    expect(held!.n).toBe(2);
  });

  it('the counts and the score read the same set (countedOutsideTestsSql)', async () => {
    const [counted] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(read.findings)
      .where(and(inArray(read.findings.workspaceId, [ws]), countedOutsideTestsSql()));
    expect(counted!.n).toBe(4);
  });
});

import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { core, createDb, read, security, type Database } from '@repopulse/shared';
import { repoReviewSections } from './repo-review.js';
import type { ReportSection } from '../types/index.js';

// W30-17: the repository review, against stored findings and the AI register.

const databaseUrl = process.env.DATABASE_URL;
const describeIfLiveInfra = databaseUrl ? describe : describe.skip;

const FP = 'w30-17-fp';
const PIN = new Date('2026-11-30T12:00:00.000Z');
const BEFORE = new Date('2026-11-20T00:00:00.000Z');
const AFTER = new Date('2026-12-01T00:00:00.000Z');

function byId(sections: readonly ReportSection[], id: string): ReportSection | undefined {
  return sections.find((s) => 'id' in s && s.id === id);
}
function table(sections: readonly ReportSection[], id: string) {
  const s = byId(sections, id);
  if (s?.kind !== 'table') throw new Error(`${id} is ${s?.kind ?? 'missing'}, not a table`);
  return s;
}

describeIfLiveInfra('repository review (W30-17)', () => {
  const db: Database = createDb(databaseUrl as string);
  let workspaceId = 0;
  let userId = 0;
  let repoId = 0;
  let otherRepoId = 0;
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    const [ws] = await db
      .insert(core.workspaces)
      .values({ slug: 'default', name: 'Default' })
      .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: 'Default' } })
      .returning();
    workspaceId = ws!.id;
    const [user] = await db
      .insert(core.users)
      .values({
        authProvider: 'github',
        authSubject: 'w30-17-user',
        forgeUserId: 'w30-17-user',
        login: 'w30-17-user',
      })
      .onConflictDoUpdate({ target: core.users.forgeUserId, set: { login: 'w30-17-user' } })
      .returning();
    userId = user!.id;
    const [conn] = await db
      .insert(core.forgeConnections)
      .values({
        workspaceId,
        provider: 'github',
        authKind: 'pat',
        credentialCiphertext: Buffer.from('x'),
        credentialIv: Buffer.from('iv-1234567890123'),
        keyVersion: 1,
        credentialFingerprint: FP,
        status: 'active',
        createdBy: userId,
      })
      .returning();
    const repoRow = (name: string) => ({
      workspaceId,
      connectionId: conn!.id,
      forgeRepoId: `w30-17-${name}`,
      org: 'acme',
      name,
      defaultBranch: 'main',
      isPrivate: true,
      isArchived: false,
      syncStatus: 'live',
      tier2Auto: false,
    });
    const [repo, other] = await db
      .insert(core.repos)
      .values([repoRow('review'), repoRow('review-other')])
      .returning();
    repoId = repo!.id;
    otherRepoId = other!.id;

    const [run] = await db
      .insert(security.scanRuns)
      .values({
        workspaceId,
        repoId,
        scannerKey: 'semgrep',
        scannerVersion: 'test',
        commitSha: 'w30-17-sha',
        trigger: 'manual',
        status: 'succeeded',
      })
      .returning();

    const finding = (
      key: string,
      over: Partial<typeof read.findings.$inferInsert>,
    ): typeof read.findings.$inferInsert => ({
      workspaceId,
      repoId,
      scanRunId: run!.id,
      dimension: 'code_health',
      severity: 3,
      confidence: 4,
      title: key,
      file: `src/${key}.ts`,
      lineStart: 7,
      lineEnd: 7,
      evidence: 'e',
      recommendation: `Fix ${key}. Then add a test for it.`,
      tier: 1,
      dedupKey: `w30-17-${key}`,
      status: 'open',
      firstSeenAt: BEFORE,
      lastSeenAt: BEFORE,
      ...over,
    });
    const rows = await db
      .insert(read.findings)
      .values([
        finding('sqli', {
          dimension: 'sast',
          severity: 5,
          ruleId: 'bpm-inj-sql-js',
          effectiveRisk: '80.00',
          riskBand: 'act',
        }),
        finding('secret', { dimension: 'secrets', severity: 4, riskBand: 'schedule' }),
        finding('n-plus-one', { dimension: 'performance', ruleId: 'bpm-perf-n-plus-one' }),
        finding('model-loop', {
          dimension: 'performance',
          ruleId: 'bpm-perf-ai-call-in-loop',
          severity: 4,
          effectiveRisk: '40.00',
          riskBand: 'act',
        }),
        finding('long-fn', { dimension: 'code_health', severity: 2 }),
        finding('slop', { dimension: 'slop', severity: 2 }),
        // None of these may count: confirmed counts, the rest do not.
        finding('confirmed', { dimension: 'iac', status: 'confirmed', severity: 3 }),
        finding('fixed', { dimension: 'sast', status: 'resolved', severity: 5 }),
        finding('shadow', { dimension: 'sast', experimental: true, severity: 5, riskBand: 'act' }),
        finding('later', { dimension: 'sast', severity: 5, firstSeenAt: AFTER, lastSeenAt: AFTER }),
        finding('other-repo', { repoId: otherRepoId, dimension: 'sast', severity: 5 }),
      ])
      .returning({ id: read.findings.id, title: read.findings.title });
    for (const r of rows) ids[r.title] = r.id;

    await db.insert(security.aiInventories).values([
      {
        workspaceId,
        repoId,
        commitSha: 'w30-17-old',
        status: 'succeeded',
        version: 'test',
        entries: [{ kind: 'sdk', name: 'stale-sdk', file: 'package.json', line: 1 }],
        createdAt: new Date('2026-11-10T00:00:00.000Z'),
      },
      {
        workspaceId,
        repoId,
        commitSha: 'w30-17-new',
        status: 'succeeded',
        version: 'test',
        entries: [
          { kind: 'sdk', name: 'openai', file: 'package.json', line: 3 },
          { kind: 'sdk', name: '@anthropic-ai/sdk', file: 'package.json', line: 4 },
          { kind: 'model', name: 'gpt-4o', file: 'src/a.ts', line: 9 },
          { kind: 'mcp', name: 'github', file: '.mcp.json', line: 2 },
        ],
        createdAt: BEFORE,
      },
      {
        // After the pin: a regeneration of the same report must not see it.
        workspaceId,
        repoId,
        commitSha: 'w30-17-after',
        status: 'failed',
        version: 'test',
        createdAt: AFTER,
      },
    ]);
  });

  afterAll(async () => {
    await db
      .delete(security.aiInventories)
      .where(inArray(security.aiInventories.repoId, [repoId, otherRepoId]));
    await db.delete(read.findings).where(inArray(read.findings.repoId, [repoId, otherRepoId]));
    await db.delete(security.scanRuns).where(eq(security.scanRuns.repoId, repoId));
    await db.delete(core.repos).where(inArray(core.repos.id, [repoId, otherRepoId]));
    await db
      .delete(core.forgeConnections)
      .where(eq(core.forgeConnections.credentialFingerprint, FP));
    await db.delete(core.users).where(eq(core.users.id, userId));
    await db.$client.end();
  });

  it('answers in short: the total, the act band, and the first step', async () => {
    const sections = await repoReviewSections(db, { workspaceId, repoId, snapshotAt: PIN });
    const answer = byId(sections, 'review_answer');
    expect(answer?.kind).toBe('summary');
    const md = answer?.kind === 'summary' ? answer.markdown : '';
    // sqli, secret, n-plus-one, model-loop, long-fn, slop, confirmed = 7.
    expect(md).toContain('acme/review');
    expect(md).toContain('7 open findings, 2 in the risk engine');
    expect(md).toContain('Start with **sqli**');
  });

  it('counts each area from open findings at the pin, linking every row to its list', async () => {
    const sections = await repoReviewSections(db, { workspaceId, repoId, snapshotAt: PIN });
    const areas = table(sections, 'review_areas');
    const row = (label: string) => areas.rows.find((r) => r[0] === label)!;
    // Security: sqli, secret, confirmed iac. Not fixed, shadow, later or the other repo.
    expect(row('Security').slice(1, 3)).toEqual([3, 1]);
    expect(row('Security')[5]).toBe(ids.sqli);
    expect(row('Performance')[1]).toBe(1);
    expect(row('Model cost').slice(1, 3)).toEqual([1, 1]);
    expect(row('Model cost')[5]).toBe(ids['model-loop']);
    expect(row('Code health')[1]).toBe(1);
    expect(row('AI slop')[1]).toBe(1);
    expect(areas.findingIdColumn).toBe(5);
    expect(areas.rowHrefs).toHaveLength(areas.rows.length);
    for (const href of areas.rowHrefs!)
      expect(href).toMatch(new RegExp(`^/findings\\?repos=${repoId}`));
    expect(areas.rowHrefs![0]).toContain('dimension_group=security');
  });

  it('lists the top items per area, each a finding link', async () => {
    const sections = await repoReviewSections(db, { workspaceId, repoId, snapshotAt: PIN });
    const sec = table(sections, 'review_top_security');
    expect(sec.findingIdColumn).toBe(0);
    expect(sec.rows.map((r) => r[0])).toEqual([ids.sqli, ids.secret, ids.confirmed]);
    expect(sec.rows[0]!.slice(2)).toEqual(['src/sqli.ts:7', 'critical', 'act']);
    for (const r of sec.rows) expect([ids.fixed, ids.shadow, ids.later]).not.toContain(r[0]);
    expect(table(sections, 'review_top_slop').rows.map((r) => r[0])).toEqual([ids.slop]);
  });

  it('orders the plan by band, then area, every step naming its finding', async () => {
    const sections = await repoReviewSections(db, { workspaceId, repoId, snapshotAt: PIN });
    const plan = table(sections, 'review_plan');
    expect(plan.findingIdColumn).toBe(4);
    // Act band first (security before model cost), then schedule, then the rest.
    expect(plan.rows.map((r) => r[4])).toEqual([
      ids.sqli,
      ids['model-loop'],
      ids.secret,
      ids.confirmed,
      ids['n-plus-one'],
      ids['long-fn'],
      ids.slop,
    ]);
    expect(plan.rows[0]).toEqual([1, 'Security', 'Fix sqli.', 'sqli', ids.sqli]);
  });

  it('carries the AI register as it stood at the pin', async () => {
    const sections = await repoReviewSections(db, { workspaceId, repoId, snapshotAt: PIN });
    const inv = table(sections, 'review_ai_inventory');
    expect(inv.rows).toEqual([
      ['AI SDKs', 2, '@anthropic-ai/sdk, openai'],
      ['Models named in code', 1, 'gpt-4o'],
      ['MCP servers', 1, 'github'],
    ]);
    expect(inv.rowHrefs).toEqual(inv.rows.map(() => `/repos/${repoId}/security`));
  });

  it('carries no grade (N-9): no score, no letter, no pass or fail', async () => {
    const sections = await repoReviewSections(db, { workspaceId, repoId, snapshotAt: PIN });
    expect(sections.some((s) => s.kind === 'score_breakdown')).toBe(false);
    const text = JSON.stringify(sections);
    expect(text).not.toMatch(/health score|\/100|\bgrade [A-F]\b|\bpass\b|score_breakdown/i);
  });

  it('says when there is nothing, rather than leaving a blank', async () => {
    const sections = await repoReviewSections(db, {
      workspaceId,
      repoId: otherRepoId,
      snapshotAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    expect(byId(sections, 'review_answer')?.kind).toBe('summary');
    expect(byId(sections, 'review_plan')?.kind).toBe('no_data');
    expect(byId(sections, 'review_top_security')?.kind).toBe('no_data');
    const inv = byId(sections, 'review_ai_inventory');
    expect(inv?.kind === 'no_data' && inv.reason).toContain('not been inventoried');
  });
});

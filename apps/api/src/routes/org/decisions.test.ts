import 'dotenv/config';
import { inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { core, createDb, plans, read, security, type Database } from '@repopulse/shared';
import { collectDecisions, coverageStateOf } from './decisions.js';

// The Overview's Decide and Coverage blocks (W30-16).

describe('coverageStateOf', () => {
  it('names each latest-run state in a word', () => {
    expect(coverageStateOf(undefined)).toBe('never');
    expect(coverageStateOf({ status: 'queued', partial: false })).toBe('running');
    expect(coverageStateOf({ status: 'running', partial: false })).toBe('running');
    expect(coverageStateOf({ status: 'succeeded', partial: false })).toBe('ran');
    expect(coverageStateOf({ status: 'succeeded', partial: true })).toBe('partial');
    expect(coverageStateOf({ status: 'failed', partial: false })).toBe('failed');
    expect(coverageStateOf({ status: 'budget_exceeded', partial: false })).toBe('failed');
  });
});

const databaseUrl = process.env.DATABASE_URL;
const describeIfDb = databaseUrl ? describe : describe.skip;

describeIfDb('collectDecisions (W30-16)', () => {
  let db: Database;
  let ws: number;
  let other: number;
  let repoA: number;
  let repoB: number;
  let otherRepo: number;

  async function wipe(ids: number[]): Promise<void> {
    const items = (
      await db
        .select({ id: plans.planItems.id })
        .from(plans.planItems)
        .where(inArray(plans.planItems.workspaceId, ids))
    ).map((r) => r.id);
    if (items.length > 0) {
      await db.delete(plans.planItemEvents).where(inArray(plans.planItemEvents.planItemId, items));
    }
    await db.delete(plans.planItems).where(inArray(plans.planItems.workspaceId, ids));
    await db.delete(plans.improvementPlans).where(inArray(plans.improvementPlans.workspaceId, ids));
    const findings = (
      await db
        .select({ id: read.findings.id })
        .from(read.findings)
        .where(inArray(read.findings.workspaceId, ids))
    ).map((r) => r.id);
    if (findings.length > 0) {
      await db.delete(read.findingEvents).where(inArray(read.findingEvents.findingId, findings));
    }
    await db.delete(read.findings).where(inArray(read.findings.workspaceId, ids));
    await db.delete(read.aiPassRuns).where(inArray(read.aiPassRuns.workspaceId, ids));
    await db.delete(security.scanRuns).where(inArray(security.scanRuns.workspaceId, ids));
    await db
      .delete(security.repoScannerConfig)
      .where(inArray(security.repoScannerConfig.workspaceId, ids));
    await db.delete(security.ruleRegistry).where(inArray(security.ruleRegistry.workspaceId, ids));
    await db.delete(core.repos).where(inArray(core.repos.workspaceId, ids));
    await db.delete(core.forgeConnections).where(inArray(core.forgeConnections.workspaceId, ids));
  }

  beforeAll(async () => {
    db = createDb(databaseUrl as string);
    const mkWs = async (slug: string): Promise<number> => {
      const [w] = await db
        .insert(core.workspaces)
        .values({ slug, name: slug })
        .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: slug } })
        .returning();
      return w!.id;
    };
    ws = await mkWs('w30-16-a');
    other = await mkWs('w30-16-b');
    await wipe([ws, other]);

    const mkConn = async (w: number, fp: string): Promise<number> => {
      const [c] = await db
        .insert(core.forgeConnections)
        .values({
          workspaceId: w,
          provider: 'github',
          authKind: 'pat',
          credentialCiphertext: Buffer.alloc(8),
          credentialIv: Buffer.alloc(12),
          keyVersion: 1,
          credentialFingerprint: fp,
          status: 'active',
        })
        .returning();
      return c!.id;
    };
    const mkRepo = async (w: number, conn: number, forgeId: string, archived = false) => {
      const [r] = await db
        .insert(core.repos)
        .values({
          workspaceId: w,
          connectionId: conn,
          forgeRepoId: forgeId,
          org: 'acme',
          name: forgeId,
          defaultBranch: 'main',
          isPrivate: false,
          isArchived: archived,
          syncStatus: 'live',
          tier2Auto: false,
        })
        .returning();
      return r!.id;
    };
    const connA = await mkConn(ws, 'w30-16-fp-a');
    const connB = await mkConn(other, 'w30-16-fp-b');
    repoA = await mkRepo(ws, connA, 'w30-16-alpha');
    repoB = await mkRepo(ws, connA, 'w30-16-beta');
    await mkRepo(ws, connA, 'w30-16-archived', true);
    otherRepo = await mkRepo(other, connB, 'w30-16-other');

    const run = async (
      w: number,
      repo: number,
      scannerKey: string,
      status: string,
      partial = false,
    ): Promise<number> => {
      const at = new Date('2026-12-01T10:00:00Z');
      const [r] = await db
        .insert(security.scanRuns)
        .values({
          workspaceId: w,
          repoId: repo,
          scannerKey,
          scannerVersion: '1',
          commitSha: 'abc',
          trigger: 'manual',
          status,
          partial,
          startedAt: at,
          ...(status === 'running' ? {} : { finishedAt: at }),
        })
        .returning();
      return r!.id;
    };
    // secrets: an older failure on A superseded by a success; B partial.
    await run(ws, repoA, 'secrets', 'failed');
    const secretsA = await run(ws, repoA, 'secrets', 'succeeded');
    await run(ws, repoB, 'secrets', 'succeeded', true);
    // semgrep: A failed, B never ran but is switched on.
    await run(ws, repoA, 'semgrep', 'failed');
    await db.insert(security.repoScannerConfig).values({
      workspaceId: ws,
      repoId: repoB,
      scannerKey: 'dependency',
      enabled: true,
    });
    // The repository-wide AI review: A's latest failed; a judge run after it
    // re-reads findings, not code, and does not count.
    await db.insert(read.aiPassRuns).values([
      {
        workspaceId: ws,
        repoId: repoA,
        paths: [],
        status: 'failed',
        finishedAt: new Date('2026-12-01T09:00:00Z'),
      },
      { workspaceId: ws, repoId: repoA, paths: [], mode: 'judge', status: 'succeeded' },
    ]);
    // The other workspace must not leak into any count.
    const otherRun = await run(other, otherRepo, 'secrets', 'failed');

    let seq = 0;
    const finding = async (
      w: number,
      repo: number,
      scanRunId: number,
      verifyStatus: string,
      status = 'open',
    ) => {
      seq += 1;
      await db.insert(read.findings).values({
        workspaceId: w,
        repoId: repo,
        scanRunId,
        dimension: 'security',
        severity: 3,
        confidence: 3,
        title: `f${seq}`,
        file: 'a.ts',
        lineStart: 1,
        lineEnd: 1,
        evidence: 'e',
        recommendation: 'r',
        tier: 2,
        dedupKey: `w30-16-${seq}`,
        status,
        verifyStatus,
      });
    };
    await finding(ws, repoA, secretsA, 'contradicted');
    await finding(ws, repoA, secretsA, 'confirmed');
    await finding(ws, repoA, secretsA, 'unverified');
    await finding(ws, repoA, secretsA, 'contradicted', 'dismissed');
    await finding(other, otherRepo, otherRun, 'contradicted');

    const [plan] = await db
      .insert(plans.improvementPlans)
      .values({
        workspaceId: ws,
        repoIds: [repoA],
        window: '30d',
        catalogVersion: 'c1',
        status: 'active',
      })
      .returning();
    for (const status of ['proposed', 'proposed', 'accepted']) {
      await db.insert(plans.planItems).values({
        workspaceId: ws,
        planId: plan!.id,
        rank: 1,
        catalogId: 'review-coverage-low',
        source: 'metric',
        evidence: {},
        recommendation: 'r',
        effort: 'M',
        status,
        verifyCriterion: {},
      });
    }

    await db.insert(security.ruleRegistry).values([
      { workspaceId: ws, ruleId: 'w30.one', status: 'proposed', provenance: { by: 'test' } },
      {
        workspaceId: ws,
        ruleId: 'w30.two',
        status: 'active',
        provenance: { by: 'test' },
        demotionCandidate: true,
      },
      { workspaceId: ws, ruleId: 'w30.three', status: 'candidate', provenance: { by: 'test' } },
    ]);
  });

  afterAll(async () => {
    await wipe([ws, other]);
  });

  it('counts what waits on a person, and leaves out what does not', async () => {
    const r = await collectDecisions(db, ws, []);
    const byKey = Object.fromEntries(r.decide.map((d) => [d.key, d]));
    expect(byKey.contradicted_findings?.count).toBe(1);
    // The label takes the count: one finding, two plan items.
    expect(byKey.contradicted_findings?.label).toMatch(/^finding where a second model/);
    expect(byKey.proposed_plan_items?.label).toMatch(/^plan items proposed/);
    expect(byKey.contradicted_findings?.href).toBe('/findings?verify_status=contradicted');
    expect(byKey.proposed_plan_items?.count).toBe(2);
    expect(byKey.rules_to_review).toMatchObject({ count: 1, admin_only: true });
    expect(byKey.rules_to_demote).toMatchObject({ count: 1, admin_only: true });
    // Open or confirmed, every kind: the dismissed one is out.
    expect(r.open_findings).toBe(3);
  });

  it('reports each scanner per repository from its latest run, archived repos excluded', async () => {
    const r = await collectDecisions(db, ws, []);
    expect(r.coverage.repos).toBe(2);
    const by = Object.fromEntries(r.coverage.scanners.map((s) => [s.scanner_key, s]));
    expect(by.secrets).toMatchObject({ ran: 1, partial: 1, failed: 0, never: 0 });
    expect(by.semgrep).toMatchObject({ ran: 0, failed: 1, never: 1 });
    expect(by.dependency).toMatchObject({ ran: 0, never: 2 });
    expect(by.ai_review).toMatchObject({ failed: 1, never: 1, ran: 0 });
    expect(by.secrets?.last_finished_at).toBe('2026-12-01T10:00:00.000Z');
  });

  it('narrows to the repositories in view', async () => {
    const r = await collectDecisions(db, ws, [repoB]);
    expect(r.open_findings).toBe(0);
    expect(r.decide.find((d) => d.key === 'contradicted_findings')).toBeUndefined();
    expect(r.decide.find((d) => d.key === 'proposed_plan_items')).toBeUndefined();
    expect(r.coverage.repos).toBe(1);
    const by = Object.fromEntries(r.coverage.scanners.map((s) => [s.scanner_key, s]));
    expect(by.secrets).toMatchObject({ partial: 1, ran: 0 });
    expect(by.semgrep).toBeUndefined();
  });

  it('never reads another workspace', async () => {
    const r = await collectDecisions(db, other, []);
    expect(r.open_findings).toBe(1);
    expect(r.decide.map((d) => d.key)).toEqual(['contradicted_findings']);
    expect(r.coverage.scanners).toEqual([
      expect.objectContaining({ scanner_key: 'secrets', failed: 1, ran: 0 }),
    ]);
  });
});

import 'dotenv/config';
import Fastify, { type FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { core, createDb, read, security } from '@repopulse/shared';
import { credentials } from '@repopulse/auth';
import {
  SCANNER_DEFAULTS,
  isEnabled,
  listScanners,
  registerBuiltinScanners,
  type ScanProbe,
} from '@repopulse/security';
import type { Queue } from 'bullmq';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import runRoutes, { runWindowKey } from './index.js';
import errorEnvelopePlugin from '../../plugins/error-envelope.js';

// W16-10 (F15). Nothing in this product could be started by hand: every scan and
// sync was cron-driven, so a fresh install looked identical to a broken one
// until the following Sunday.
//
// The two properties worth testing are not "it enqueues":
//
//   pressing twice must not start twice
//   a spent forge budget must REFUSE, not queue a job that can only fail

const databaseUrl = process.env.DATABASE_URL;
const describeIfLiveInfra = databaseUrl ? describe : describe.skip;

const CSRF = { 'x-requested-with': 'repopulse' };
const WS_SLUG = 'w16-10-runs';
const USER_SUBJECT = 'w16-10-runs@example.com';
const FORGE_REPO_ID = 'w16-10-runs-repo';

describeIfLiveInfra('run it now (W16-10)', () => {
  let app: FastifyInstance;
  const db = createDb(databaseUrl as string);
  const added: { name: string; data: unknown; jobId: string }[] = [];
  // Models BullMQ's actual contract: adding with an existing jobId returns the
  // EXISTING job rather than creating a second one. That behaviour is the whole
  // double-start guard, so a stub that ignored it would test nothing.
  const existing = new Map<string, { id: string; state: string }>();
  let repoId = 0;
  let workspaceId = 0;
  let userId = 0;
  let connectionId = 0;
  // W23-01: what the injected semgrep probe answers. Mutable per test so each
  // one chooses the commit and tool versions the "run" would use.
  let probeAnswer: Awaited<ReturnType<ScanProbe>> = null;

  const fakeQueue = {
    // Models BullMQ's actual contract in the one way that matters: `getJob`
    // answers for an id already taken, and `add` with a taken id is a no-op
    // returning something indistinguishable from a fresh job. A stub whose
    // `add` reported which happened would let a route pass that cannot work.
    getJob: vi.fn(async (jobId: string) => {
      const job = existing.get(jobId);
      if (!job) return undefined;
      // The two Job methods the route reads: BullMQ keeps a finished job under
      // its id, so `getState` is how the route tells over from in flight.
      return {
        ...job,
        getState: async () => job.state,
        remove: async () => {
          existing.delete(jobId);
        },
      };
    }),
    add: vi.fn(async (name: string, data: unknown, opts: { jobId: string }) => {
      if (existing.has(opts.jobId)) return { id: opts.jobId };
      existing.set(opts.jobId, { id: opts.jobId, state: 'waiting' });
      added.push({ name, data, jobId: opts.jobId });
      return { id: opts.jobId };
    }),
    close: async () => {},
  } as unknown as Queue;

  beforeAll(async () => {
    // W16-28. buildApp() does this for the real API; this suite mounts the
    // route directly, so without it listScanners() is empty here and the route
    // has nothing it will agree to start.
    registerBuiltinScanners();
    // FULLY OWN FIXTURES. Three attempts got here:
    //
    //   reading whatever `pnpm seed` left → passed or failed on FILE ORDER,
    //     because sibling suites delete users in their cleanup;
    //   reseeding to compensate → broke four other suites, since seedWarehouse
    //     recreates repos with fresh ids that they were still holding;
    //   reusing the seeded repo read-only → still failed, because some suite
    //     clears `repos` outright partway through a full run.
    //
    // So this file builds its own workspace → user → connection → repo and
    // removes exactly those rows again. repos.connection_id is NOT NULL, which
    // is why a fixture repo drags a forge connection along with it.
    const [ws] = await db
      .insert(core.workspaces)
      .values({ slug: WS_SLUG, name: 'W16-10 runs' })
      .onConflictDoNothing()
      .returning({ id: core.workspaces.id });
    workspaceId =
      ws?.id ??
      (
        await db
          .select({ id: core.workspaces.id })
          .from(core.workspaces)
          .where(eq(core.workspaces.slug, WS_SLUG))
          .limit(1)
      )[0]!.id;

    const [u] = await db
      .insert(core.users)
      .values({
        authProvider: 'local',
        authSubject: USER_SUBJECT,
        login: 'w16-10-runs',
        email: USER_SUBJECT,
      })
      .onConflictDoNothing()
      .returning({ id: core.users.id });
    userId =
      u?.id ??
      (
        await db
          .select({ id: core.users.id })
          .from(core.users)
          .where(eq(core.users.authSubject, USER_SUBJECT))
          .limit(1)
      )[0]!.id;

    const enc = credentials.encryptCredential('w16-10-fixture-token', Buffer.alloc(32, 3));
    const [c] = await db
      .insert(core.forgeConnections)
      .values({
        workspaceId,
        provider: 'github',
        authKind: 'pat',
        credentialCiphertext: enc.ciphertext,
        credentialIv: enc.iv,
        keyVersion: enc.keyVersion,
        credentialFingerprint: enc.fingerprint,
        status: 'active',
        createdBy: userId,
      })
      .returning({ id: core.forgeConnections.id });
    connectionId = c!.id;

    const [r] = await db
      .insert(core.repos)
      .values({
        workspaceId,
        connectionId,
        forgeRepoId: FORGE_REPO_ID,
        org: 'w16-10',
        name: 'runs',
        defaultBranch: 'main',
        isPrivate: false,
        isArchived: false,
        syncStatus: 'live',
        tier2Auto: false,
      })
      .returning({ id: core.repos.id });
    repoId = r!.id;

    // NO repo_scanner_config ROWS, deliberately (W16-20).
    //
    // The previous version of this file inserted `semgrep, enabled: true` here,
    // and that single row is what made the feature look green while it was
    // dead: with a row present the route's row-reading query found something.
    // Every repository on a fresh install has NO rows and falls back to
    // SCANNER_DEFAULTS, which is the state that must be covered.

    app = Fastify();
    await app.register(errorEnvelopePlugin);
    app.addHook('onRequest', async (request) => {
      request.workspace = { id: workspaceId, slug: WS_SLUG, name: 'W16-10 runs' };
      request.role = 'admin';
      (request as { session?: { get: (k: string) => unknown } }).session = {
        get: (k: string) => (k === 'userId' ? userId : undefined),
      };
    });
    await app.register(runRoutes, {
      db,
      queueFor: () => fakeQueue,
      probes: { semgrep: async () => probeAnswer },
    });
    await app.ready();
  });

  afterAll(async () => {
    // Defensive: if beforeAll threw, `app` was never assigned and an unguarded
    // close buries the real error under a TypeError.
    await app?.close();
    // Reverse order of creation — every row here is referenced by the one above.
    if (repoId) {
      await db.delete(read.findings).where(eq(read.findings.repoId, repoId));
      await db.delete(security.scanRuns).where(eq(security.scanRuns.repoId, repoId));
      await db
        .delete(security.repoScannerConfig)
        .where(eq(security.repoScannerConfig.repoId, repoId));
      await db.delete(core.repos).where(eq(core.repos.id, repoId));
    }
    if (connectionId)
      await db.delete(core.forgeConnections).where(eq(core.forgeConnections.id, connectionId));
    if (userId) {
      await db.delete(core.workspaceMembers).where(eq(core.workspaceMembers.userId, userId));
      await db.delete(core.users).where(eq(core.users.id, userId));
    }
    if (workspaceId) await db.delete(core.workspaces).where(eq(core.workspaces.id, workspaceId));
    await db.$client.end();
  });

  beforeEach(async () => {
    added.length = 0;
    existing.clear();
    vi.clearAllMocks();
    probeAnswer = null;
    // Runs seeded by the W23-01 tests must not leak into the next one.
    if (repoId) {
      await db.delete(read.findings).where(eq(read.findings.repoId, repoId));
      await db.delete(security.scanRuns).where(eq(security.scanRuns.repoId, repoId));
    }
  });

  it('starts the default-enabled scanners on a repo with NO config rows', async () => {
    // The fresh-install state. Before W16-20 this answered "Nothing to run"
    // while the coverage table showed four scanners as enabled.
    const res = await app.inject({
      method: 'POST',
      url: `/repos/${repoId}/scan`,
      headers: CSRF,
      payload: {},
    });
    expect(res.statusCode).toBe(202);
    expect(res.json().started.length, 'defaults must be honoured with no rows').toBeGreaterThan(0);
    // Exactly the set the coverage table calls enabled — same helper, so the
    // two cannot disagree again.
    // Enabled AND startable: a scanner only declares `manual` when the worker
    // has a runner for it (W16-28), and the button must not report a start for
    // a job that could only reach "no history runner is wired".
    const startable = new Set(
      listScanners()
        .filter((s) => s.triggers.includes('manual'))
        .map((s) => s.key),
    );
    const expected = [
      ...new Set([...listScanners().map((s) => s.key), ...SCANNER_DEFAULTS.map((d) => d.key)]),
    ].filter((key) => startable.has(key) && isEnabled(key, undefined));
    expect([...res.json().started].sort()).toEqual([...expected].sort());
    expect(added[0]?.data).toMatchObject({ repoId, trigger: 'manual' });
  });

  it('enqueues ONE batch job for the whole press, not one per scanner (W23-02)', async () => {
    // One job = one commit resolved, one archive fetched for every snapshot
    // scanner. N jobs would be N tarballs of the same tree.
    const res = await app.inject({
      method: 'POST',
      url: `/repos/${repoId}/scan`,
      headers: CSRF,
      payload: {},
    });
    expect(res.statusCode).toBe(202);
    expect(res.json().started.length).toBeGreaterThan(1);
    expect(added).toHaveLength(1);
    expect(added[0]?.jobId).toMatch(new RegExp(`^sec-batch-${repoId}-\\d+$`));
    const data = added[0]?.data as { mode: string; scannerKeys: string[] };
    expect(data.mode).toBe('batch');
    expect([...data.scannerKeys].sort()).toEqual([...res.json().started].sort());
  });

  it('pressing twice does not start twice', async () => {
    // Absorbed by the queue's own id semantics rather than by a flag in the
    // route — a second API replica would not share such a flag.
    const first = await app.inject({
      method: 'POST',
      url: `/repos/${repoId}/scan`,
      headers: CSRF,
      payload: {},
    });
    const enqueuedAfterFirst = added.length;
    expect(enqueuedAfterFirst).toBeGreaterThan(0);

    const second = await app.inject({
      method: 'POST',
      url: `/repos/${repoId}/scan`,
      headers: CSRF,
      payload: {},
    });

    // The SECOND press adds nothing — the count is unchanged.
    expect(added).toHaveLength(enqueuedAfterFirst);
    // And the person is told which happened — "already running" and "started"
    // are different news.
    expect(second.json().started).toEqual([]);
    expect([...second.json().already_running].sort()).toEqual([...first.json().started].sort());
  });

  it('a job that FINISHED inside the window is started again, not reported running (W17-30)', async () => {
    // The journey's missing-database drill: dependency_cve fails in 30 ms,
    // the operator attaches the database and presses again within five
    // minutes. BullMQ still holds the failed job under the window's id, and
    // the route used to read "id taken" as "still running".
    const first = await app.inject({
      method: 'POST',
      url: `/repos/${repoId}/scan`,
      headers: CSRF,
      payload: { scanner_key: 'dependency_cve' },
    });
    expect(first.json().started).toEqual(['dependency_cve']);
    const jobId = added.at(-1)!.jobId;
    existing.get(jobId)!.state = 'failed';
    const enqueuedAfterFirst = added.length;

    const again = await app.inject({
      method: 'POST',
      url: `/repos/${repoId}/scan`,
      headers: CSRF,
      payload: { scanner_key: 'dependency_cve' },
    });
    expect(again.json().started).toEqual(['dependency_cve']);
    expect(again.json().already_running).toEqual([]);
    expect(added).toHaveLength(enqueuedAfterFirst + 1);

    // Still in flight stays "already running".
    existing.get(jobId)!.state = 'active';
    const third = await app.inject({
      method: 'POST',
      url: `/repos/${repoId}/scan`,
      headers: CSRF,
      payload: { scanner_key: 'dependency_cve' },
    });
    expect(third.json().started).toEqual([]);
    expect(third.json().already_running).toEqual(['dependency_cve']);
  });

  it('records the request id and the actor on the job, so a failure traces back to the click', async () => {
    // W16-18. job_failure stores the whole payload as jsonb, so both land in the
    // dead-letter ledger with no migration — and "I pressed Run scans and
    // nothing happened" becomes a row someone can find. Without it a failed job
    // is anonymous: the queue knows what ran, nothing knows who asked.
    await app.inject({ method: 'POST', url: `/repos/${repoId}/scan`, headers: CSRF, payload: {} });

    const payload = added[0]?.data as { requestId?: string; requestedBy?: number };
    expect(payload.requestId, 'the request id must reach the job').toBeTruthy();
    expect(payload.requestedBy).toBe(userId);
  });

  it('refuses a scanner this repository has explicitly disabled', async () => {
    // Running one because someone pressed a general button would quietly undo a
    // deliberate decision that has an audit row behind it. Needs an EXPLICIT
    // row now: with defaults honoured, "no row" no longer means disabled, so
    // asserting against an absent row would prove nothing.
    await db
      .insert(security.repoScannerConfig)
      .values({ workspaceId, repoId, scannerKey: 'semgrep', enabled: false })
      .onConflictDoUpdate({
        target: [
          security.repoScannerConfig.workspaceId,
          security.repoScannerConfig.repoId,
          security.repoScannerConfig.scannerKey,
        ],
        set: { enabled: false },
      });

    try {
      const res = await app.inject({
        method: 'POST',
        url: `/repos/${repoId}/scan`,
        headers: CSRF,
        payload: { scanner_key: 'semgrep' },
      });
      expect(res.statusCode).toBe(409);
      expect(res.json().detail).toMatch(/not enabled/i);

      // And a stored `false` must beat the default in the general run too.
      const all = await app.inject({
        method: 'POST',
        url: `/repos/${repoId}/scan`,
        headers: CSRF,
        payload: {},
      });
      expect(all.json().started).not.toContain('semgrep');
    } finally {
      await db
        .delete(security.repoScannerConfig)
        .where(eq(security.repoScannerConfig.repoId, repoId));
    }
  });

  describe('up to date and force (W23-01)', () => {
    const SHA = 'w23-01-head-sha';
    const VERSIONS = { opengrep: '1.2.3', rulepack: 'a.yaml,b.yaml' };

    async function seedSucceededRun(over: Partial<typeof security.scanRuns.$inferInsert> = {}) {
      const [row] = await db
        .insert(security.scanRuns)
        .values({
          workspaceId,
          repoId,
          scannerKey: 'semgrep',
          scannerVersion: 'opengrep@1.2.3 rulepack@a.yaml,b.yaml',
          commitSha: SHA,
          trigger: 'schedule',
          status: 'succeeded',
          findingCount: 7,
          toolVersions: VERSIONS,
          ...over,
        })
        .returning({ id: security.scanRuns.id });
      return row!.id;
    }

    it('reports a scanner whose last run still answers as up_to_date, not started', async () => {
      await seedSucceededRun();
      probeAnswer = { commitSha: SHA, toolVersions: { ...VERSIONS } };

      const res = await app.inject({
        method: 'POST',
        url: `/repos/${repoId}/scan`,
        headers: CSRF,
        payload: { scanner_key: 'semgrep' },
      });

      expect(res.statusCode).toBe(202);
      expect(res.json().up_to_date).toEqual(['semgrep']);
      expect(res.json().started).toEqual([]);
      // Still enqueued, so the worker records the `skipped` row the coverage
      // table reads — but not forced.
      expect(added).toHaveLength(1);
      expect(added[0]?.data).not.toHaveProperty('force');
    });

    it('starts it when the tool versions changed or the head moved', async () => {
      await seedSucceededRun();

      probeAnswer = { commitSha: SHA, toolVersions: { ...VERSIONS, opengrep: '9.9.9' } };
      const changedTool = await app.inject({
        method: 'POST',
        url: `/repos/${repoId}/scan`,
        headers: CSRF,
        payload: { scanner_key: 'semgrep' },
      });
      expect(changedTool.json().started).toEqual(['semgrep']);
      expect(changedTool.json().up_to_date).toEqual([]);

      existing.clear();
      probeAnswer = { commitSha: 'a-newer-sha', toolVersions: { ...VERSIONS } };
      const movedHead = await app.inject({
        method: 'POST',
        url: `/repos/${repoId}/scan`,
        headers: CSRF,
        payload: { scanner_key: 'semgrep' },
      });
      expect(movedHead.json().started).toEqual(['semgrep']);
    });

    it('does not count a failed, partial or skipped run as up to date', async () => {
      probeAnswer = { commitSha: SHA, toolVersions: { ...VERSIONS } };
      const first = await seedSucceededRun({ status: 'failed' });
      await seedSucceededRun({ partial: true });
      await seedSucceededRun({ scope: 'skipped', baseRunId: first });
      const res = await app.inject({
        method: 'POST',
        url: `/repos/${repoId}/scan`,
        headers: CSRF,
        payload: { scanner_key: 'semgrep' },
      });
      expect(res.json().started).toEqual(['semgrep']);
      expect(res.json().up_to_date).toEqual([]);
    });

    it('force:true skips the check and propagates to the job, under its own job id', async () => {
      await seedSucceededRun();
      probeAnswer = { commitSha: SHA, toolVersions: { ...VERSIONS } };

      // A normal press first: it takes the plain id for this window.
      await app.inject({
        method: 'POST',
        url: `/repos/${repoId}/scan`,
        headers: CSRF,
        payload: { scanner_key: 'semgrep' },
      });
      expect(added).toHaveLength(1);

      const forced = await app.inject({
        method: 'POST',
        url: `/repos/${repoId}/scan`,
        headers: CSRF,
        payload: { scanner_key: 'semgrep', force: true },
      });

      expect(forced.statusCode).toBe(202);
      // Not absorbed by the non-forced press, and not reported as up to date.
      expect(forced.json().started).toEqual(['semgrep']);
      expect(forced.json().up_to_date).toEqual([]);
      expect(forced.json().already_running).toEqual([]);
      expect(added).toHaveLength(2);
      expect(added[1]?.data).toMatchObject({
        repoId,
        scannerKeys: ['semgrep'],
        force: true,
      });
      expect(added[1]?.jobId).not.toBe(added[0]?.jobId);
      expect(added[1]?.jobId).toContain('force');
    });

    it('rejects a force that is not a boolean', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/repos/${repoId}/scan`,
        headers: CSRF,
        payload: { force: 'false' },
      });
      expect(res.statusCode).toBe(400);
      expect(added).toHaveLength(0);
    });

    it('lists scope on GET /scan-runs so the UI can tell a skip from a scan', async () => {
      const base = await seedSucceededRun();
      await seedSucceededRun({ scope: 'skipped', baseRunId: base, trigger: 'manual' });
      const res = await app.inject({
        method: 'GET',
        url: `/repos/${repoId}/scan-runs?since=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}`,
      });
      expect(res.statusCode).toBe(200);
      const scopes = (res.json().runs as { scope: string }[]).map((r) => r.scope).sort();
      expect(scopes).toEqual(['full', 'skipped']);
    });

    it("lists a secrets history sweep as ONE run, with its commits' new findings (W25-15)", async () => {
      const sweep = await seedSucceededRun({ scannerKey: 'secrets', findingCount: 1 });
      const children = [];
      for (const sha of ['w25-15-a', 'w25-15-b', 'w25-15-c']) {
        children.push(
          await seedSucceededRun({
            scannerKey: 'secrets',
            commitSha: sha,
            scope: 'sweep_commit',
            baseRunId: sweep,
            findingCount: sha === 'w25-15-a' ? 1 : 0,
          }),
        );
      }
      await db.insert(read.findings).values({
        workspaceId,
        repoId,
        scanRunId: children[0]!,
        dimension: 'secrets',
        severity: 4,
        confidence: 3,
        title: 'AWS access key',
        file: 'src/s3.ts',
        lineStart: 1,
        lineEnd: 1,
        evidence: 'e',
        recommendation: 'r',
        tier: 1,
        dedupKey: `w25-15-${repoId}`,
        status: 'open',
        ruleId: 'aws-access-key-id',
      });
      const res = await app.inject({
        method: 'GET',
        url: `/repos/${repoId}/scan-runs?since=${encodeURIComponent(new Date(Date.now() - 3_600_000).toISOString())}`,
      });
      const runs = res.json().runs as { id: number; scanner_key: string; new_count: number }[];
      const secrets = runs.filter((r) => r.scanner_key === 'secrets');
      expect(secrets).toHaveLength(1);
      expect(secrets[0]).toMatchObject({ id: sweep, new_count: 1 });
    });
  });

  describe('PUT /repos/:id/exposure (W30-18)', () => {
    const put = (exposure: unknown) =>
      app.inject({
        method: 'PUT',
        url: `/repos/${repoId}/exposure`,
        headers: CSRF,
        payload: { exposure },
      });
    const stored = async () =>
      (
        await db
          .select({ exposure: core.repos.exposure })
          .from(core.repos)
          .where(eq(core.repos.id, repoId))
      )[0]!.exposure;

    it('tags the repository and queues a reprice at once', async () => {
      const res = await put('internal');
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ exposure: 'internal', reprice: 'queued' });
      expect(await stored()).toBe('internal');
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({
        name: 'reprice',
        data: { workspaceId, repoId, repriceOnly: true },
      });
      expect(added[0]!.jobId).toMatch(new RegExp(`^reprice-exposure-${repoId}-\\d+$`));
    });

    it('queues nothing when the tag did not change', async () => {
      const res = await put('internal');
      expect(res.json()).toEqual({ exposure: 'internal', reprice: 'unchanged' });
      expect(added).toHaveLength(0);
    });

    it('null clears the tag', async () => {
      const res = await put(null);
      expect(res.json()).toEqual({ exposure: null, reprice: 'queued' });
      expect(await stored()).toBeNull();
    });

    it('refuses a value outside the three tags, and a missing one', async () => {
      for (const bad of ['public', 'INTERNAL', 1, undefined]) {
        const res = await put(bad);
        expect(res.statusCode).toBe(400);
      }
      expect(await stored()).toBeNull();
      expect(added).toHaveLength(0);
    });

    it('404s for a repository outside the workspace', async () => {
      const res = await app.inject({
        method: 'PUT',
        url: `/repos/999999999/exposure`,
        headers: CSRF,
        payload: { exposure: 'internal' },
      });
      expect(res.statusCode).toBe(404);
    });
  });

  it('404s for a repository outside the workspace', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/repos/999999999/scan',
      headers: CSRF,
      payload: {},
    });
    expect(res.statusCode).toBe(404);
  });

  describe('sync', () => {
    it('queues a delta sync', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/repos/${repoId}/sync`,
        headers: CSRF,
      });
      expect(res.statusCode).toBe(202);
      expect(res.json().started).toBe(true);
      expect(added[0]?.data).toMatchObject({ repoId, trigger: 'manual' });
      // Every job names a kind the delta processor pulls and the repository's
      // full name: a job without them is skipped by the processor at once.
      expect(added.map((j) => (j.data as { kind?: string }).kind)).toEqual([
        'push_commits',
        'pull_requests',
        'issues',
        'releases',
        'deployments',
      ]);
      for (const j of added) {
        expect((j.data as { repo?: string }).repo).toMatch(/^[^/]+\/[^/]+$/);
      }
    });

    it('refuses when the forge budget is spent, rather than queueing a doomed job', async () => {
      // Law 7. A job queued against a spent budget fails an hour later, and
      // nothing connects that failure back to this click.
      const [before] = await db
        .select({ status: core.repos.syncStatus })
        .from(core.repos)
        .where(eq(core.repos.id, repoId))
        .limit(1);
      await db
        .update(core.repos)
        .set({ syncStatus: 'paused_budget' })
        .where(eq(core.repos.id, repoId));

      try {
        const res = await app.inject({
          method: 'POST',
          url: `/repos/${repoId}/sync`,
          headers: CSRF,
        });
        expect(res.statusCode).toBe(429);
        expect(res.json().detail).toMatch(/rate-limit window resets/i);
        expect(added).toHaveLength(0);
      } finally {
        await db
          .update(core.repos)
          .set({ syncStatus: before?.status ?? 'live' })
          .where(eq(core.repos.id, repoId));
      }
    });
  });

  it('says the queue is unavailable rather than pretending it started', async () => {
    const noQueue = Fastify();
    await noQueue.register(errorEnvelopePlugin);
    noQueue.addHook('onRequest', async (request) => {
      request.workspace = { id: workspaceId, slug: 't', name: 't' };
      request.role = 'admin';
      (request as { session?: { get: (k: string) => unknown } }).session = { get: () => 1 };
    });
    // No redisUrl and no injected queue: exactly a deployment whose API cannot
    // reach Redis.
    await noQueue.register(runRoutes, { db });
    await noQueue.ready();

    const res = await noQueue.inject({
      method: 'POST',
      url: `/repos/${repoId}/scan`,
      headers: CSRF,
      payload: {},
    });
    expect(res.statusCode).toBe(503);
    await noQueue.close();
  });
});

describe('the manual-run dedup window', () => {
  it('collapses two presses inside five minutes and separates them after', () => {
    const t = 1_700_000_000_000;
    expect(runWindowKey(t)).toBe(runWindowKey(t + 60_000));
    expect(runWindowKey(t)).not.toBe(runWindowKey(t + 6 * 60_000));
  });
});

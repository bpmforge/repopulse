import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  core,
  createDb,
  facts,
  read,
  security,
  trackRoutes,
  type Database,
  type DiscoveredRoute,
} from '@repopulse/shared';
import { buildApp } from '../../app.js';
import { mintCiToken } from '../../lib/ci-token.js';
import { checkDiffTool, packageCheckTool, verifyFixTool } from './tools.js';

// The read-only MCP endpoint (W30-01). Exercised as a coding agent would call
// it: JSON-RPC over POST with a bearer token, no session and no CSRF header.

const databaseUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
const describeIfLiveInfra = databaseUrl && redisUrl ? describe : describe.skip;

const FP = 'w30-01-fp';
const SHA = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';

describeIfLiveInfra('MCP endpoint (W30-01)', () => {
  const db: Database = createDb(databaseUrl as string);
  let app: ReturnType<typeof buildApp>;
  let routes: () => DiscoveredRoute[];
  let workspaceId = 0;
  let otherWorkspaceId = 0;
  let connectionId = 0;
  let otherConnectionId = 0;
  let repoA = 0;
  let repoB = 0;
  let otherRepo = 0;
  let identityId = 0;
  let mcpToken = '';
  let prToken = '';
  const ids: Record<string, number> = {};
  let rpcId = 0;

  async function rpc(method: string, params: unknown, token = mcpToken) {
    rpcId += 1;
    return app.inject({
      method: 'POST',
      url: '/api/v1/mcp',
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        'mcp-protocol-version': '2025-11-25',
      },
      payload: { jsonrpc: '2.0', id: rpcId, method, params },
    });
  }

  async function call(name: string, args: Record<string, unknown>) {
    const res = await rpc('tools/call', { name, arguments: args });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      result: { content: { type: string; text: string }[]; isError?: boolean };
    };
    const text = body.result.content[0]!.text;
    return body.result.isError
      ? { error: text }
      : { data: JSON.parse(text) as Record<string, unknown> };
  }

  beforeAll(async () => {
    app = buildApp({
      db,
      tokenKey: Buffer.alloc(32),
      webhookUrl: 'http://localhost/hook',
      redisUrl: redisUrl as string,
      sessionSecret: 'w30-01-session-secret-that-is-long-enough-here',
      idleTimeoutMs: 60_000,
      absoluteLifetimeMs: 600_000,
      cookieSecure: false,
      githubOAuth: { clientId: 'x', clientSecret: 'y', redirectUri: 'http://localhost/cb' },
      githubEndpoints: {
        tokenUrl: 'http://127.0.0.1:9/token',
        userUrl: 'http://127.0.0.1:9/user',
      },
      loginRedirectUrl: 'http://localhost/',
    });
    routes = trackRoutes(app as unknown as Parameters<typeof trackRoutes>[0]);
    await app.ready();

    const [ws] = await db
      .insert(core.workspaces)
      .values({ slug: 'default', name: 'Default' })
      .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: 'Default' } })
      .returning();
    workspaceId = ws!.id;
    const [other] = await db
      .insert(core.workspaces)
      .values({ slug: 'w30-01-other', name: 'Other' })
      .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: 'Other' } })
      .returning();
    otherWorkspaceId = other!.id;

    const conn = async (ws: number, fp: string) => {
      const [c] = await db
        .insert(core.forgeConnections)
        .values({
          workspaceId: ws,
          provider: 'github',
          authKind: 'pat',
          credentialCiphertext: Buffer.from('x'),
          credentialIv: Buffer.from('iv-1234567890123'),
          keyVersion: 1,
          credentialFingerprint: fp,
          status: 'active',
        })
        .returning();
      return c!.id;
    };
    connectionId = await conn(workspaceId, FP);
    otherConnectionId = await conn(otherWorkspaceId, `${FP}-other`);
    const repo = async (ws: number, connection: number, name: string) => {
      const [r] = await db
        .insert(core.repos)
        .values({
          workspaceId: ws,
          connectionId: connection,
          forgeRepoId: `w30-01-${name}`,
          org: 'w30-01',
          name,
          defaultBranch: 'main',
          isPrivate: true,
          isArchived: false,
          syncStatus: 'live',
          tier2Auto: false,
        })
        .returning();
      return r!.id;
    };
    repoA = await repo(workspaceId, connectionId, 'api');
    repoB = await repo(workspaceId, connectionId, 'billing');
    otherRepo = await repo(otherWorkspaceId, otherConnectionId, 'theirs');

    const [run] = await db
      .insert(security.scanRuns)
      .values({
        workspaceId,
        repoId: repoA,
        scannerKey: 'semgrep',
        scannerVersion: 'test',
        commitSha: SHA,
        trigger: 'schedule',
        status: 'succeeded',
      })
      .returning();

    const [laterRun] = await db
      .insert(security.scanRuns)
      .values({
        workspaceId,
        repoId: repoA,
        scannerKey: 'semgrep',
        scannerVersion: 'test',
        commitSha: 'ffff000011112222333344445555666677778888',
        trigger: 'schedule',
        status: 'succeeded',
      })
      .returning();

    const finding = async (
      key: string,
      over: Partial<typeof read.findings.$inferInsert> = {},
      ws = workspaceId,
      repoId = repoA,
    ) => {
      const [f] = await db
        .insert(read.findings)
        .values({
          workspaceId: ws,
          repoId,
          tier: 1,
          confidence: 4,
          severity: 4,
          title: key,
          evidence: `evidence for ${key}`,
          recommendation: 'Use a parameterised query.',
          status: 'open',
          dimension: 'sast',
          scannerKey: 'semgrep',
          ruleId: 'bpm-sql-injection',
          file: 'src/db.ts',
          lineStart: 10,
          lineEnd: 12,
          dedupKey: `w30-01-${key}`,
          scanRunId: run!.id,
          ...over,
        })
        .returning();
      ids[key] = f!.id;
    };
    await finding('sql');
    await finding('other_file', { file: 'src/http.ts', ruleId: 'bpm-ssrf', severity: 3 });
    await finding('shadow', { experimental: true, ruleId: 'bpm-shadow-rule' });
    await finding('resolved', { status: 'resolved' });
    await finding('no_commit', { file: 'src/late.ts', scanRunId: laterRun!.id });
    await finding('in_b', {}, workspaceId, repoB);
    await finding('theirs', {}, otherWorkspaceId, otherRepo);

    await db.insert(read.verifiedPatches).values({
      workspaceId,
      repoId: repoA,
      findingId: ids['sql']!,
      commitSha: SHA,
      targetDedupKey: 'w30-01-key',
      status: 'verified',
      proofLevel: 'rule_cleared',
      diff: '--- a/src/db.ts\n+++ b/src/db.ts\n@@ -10 +10 @@\n-q(x)\n+q($1, [x])\n',
    });
    // A rejected draft is never handed to an agent.
    await db.insert(read.verifiedPatches).values({
      workspaceId,
      repoId: repoA,
      findingId: ids['other_file']!,
      commitSha: SHA,
      targetDedupKey: 'w30-01-key-2',
      status: 'rejected',
      diff: 'rejected diff',
    });

    const [ident] = await db
      .insert(core.identities)
      .values({
        workspaceId,
        provider: 'github',
        forgeLogin: 'w30-01-dev',
        forgeUserId: 'w30-01-dev',
        displayName: 'dev',
      })
      .returning();
    identityId = ident!.id;
    const [commit] = await db
      .insert(facts.commits)
      .values({
        workspaceId,
        repoId: repoA,
        sha: SHA,
        authorIdentityId: identityId,
        committerIdentityId: identityId,
        authoredAt: new Date(Date.now() - 5 * 86_400_000),
        committedAt: new Date(Date.now() - 5 * 86_400_000),
        isMerge: false,
        messageHead: 'w30-01',
        isRevertHeuristic: false,
      })
      .returning();
    await db.insert(facts.commitFiles).values({
      workspaceId,
      repoId: repoA,
      commitId: commit!.id,
      path: 'src/db.ts',
      additions: 30,
      deletions: 10,
      status: 'modified',
    });

    const mint = async (scope: 'mcp:read' | 'pr_findings:read', name: string) => {
      const m = mintCiToken();
      await db.insert(core.ciTokens).values({
        workspaceId,
        name,
        tokenHash: m.hash,
        tokenPrefix: m.displayPrefix,
        scope,
        repoIds: [repoA],
        expiresAt: new Date(Date.now() + 86_400_000),
      });
      return m.token;
    };
    mcpToken = await mint('mcp:read', 'w30-01 agent');
    prToken = await mint('pr_findings:read', 'w30-01 ci');
  });

  afterAll(async () => {
    await db.delete(core.ciTokens).where(inArray(core.ciTokens.repoIds, [[repoA]]));
    await db.delete(read.findings).where(inArray(read.findings.repoId, [repoA, repoB, otherRepo]));
    await db.delete(security.scanRuns).where(eq(security.scanRuns.repoId, repoA));
    await db.delete(facts.commitFiles).where(eq(facts.commitFiles.repoId, repoA));
    await db.delete(facts.commits).where(eq(facts.commits.repoId, repoA));
    await db.delete(core.identities).where(eq(core.identities.id, identityId));
    await db.delete(core.repos).where(inArray(core.repos.id, [repoA, repoB, otherRepo]));
    await db
      .delete(core.forgeConnections)
      .where(inArray(core.forgeConnections.id, [connectionId, otherConnectionId]));
    await db.delete(core.workspaces).where(eq(core.workspaces.id, otherWorkspaceId));
    await app.close();
    await db.$client.end();
  });

  it('initialises over Streamable HTTP and lists exactly its tools', async () => {
    const init = await rpc('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'w30-01-test', version: '1' },
    });
    expect(init.statusCode).toBe(200);
    const result = (init.json() as { result: Record<string, unknown> }).result;
    expect(result['protocolVersion']).toBe('2025-11-25');
    expect(result['serverInfo']).toMatchObject({ name: 'repopulse' });
    // Stateless: no session is issued.
    expect(init.headers['mcp-session-id']).toBeUndefined();

    const list = await rpc('tools/list', {});
    const tools = (
      list.json() as {
        result: { tools: { name: string; annotations?: Record<string, unknown> }[] };
      }
    ).result.tools;
    expect(tools.map((t) => t.name).sort()).toEqual([
      // W30-02: asked through the worker's queue, so listed when it has one.
      'check_diff',
      'findings',
      // W30-04: answered by the worker from the synced databases.
      'package_check',
      'repo_rules',
      'risk_context',
      'verified_patch',
      // W30-03: records the agent's attempt in Repo Pulse, changes nothing else.
      'verify_fix',
    ]);
    for (const t of tools) {
      expect(t.annotations).toMatchObject(
        t.name === 'verify_fix'
          ? { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
          : { readOnlyHint: true },
      );
    }
  });

  it('findings: by file, by commit, and the riskiest overall; shadow rules only on request', async () => {
    const byFile = await call('findings', { repo: 'w30-01/api', file: 'src/db.ts' });
    const items = byFile.data!['findings'] as { id: number; fix: unknown }[];
    expect(items.map((i) => i.id)).toEqual([ids['sql']]);
    // The ready fix is named by its level of proof (W30-23).
    expect(items[0]!.fix).toEqual({
      proof_level: 'rule_cleared',
      proof: 'Rule no longer matches',
    });

    const withShadow = await call('findings', {
      repo: 'w30-01/api',
      file: 'src/db.ts',
      include_shadow: true,
    });
    expect((withShadow.data!['findings'] as { id: number }[]).map((i) => i.id).sort()).toEqual(
      [ids['sql'], ids['shadow']].sort(),
    );

    const byCommit = await call('findings', { repo: 'w30-01/api', commit: SHA.slice(0, 8) });
    const commitIds = (byCommit.data!['findings'] as { id: number }[]).map((i) => i.id);
    expect(commitIds.sort()).toEqual([ids['sql'], ids['other_file']].sort());

    const all = await call('findings', { repo: String(repoA) });
    const allIds = (all.data!['findings'] as { id: number }[]).map((i) => i.id);
    expect(allIds).toContain(ids['no_commit']);
    expect(allIds).not.toContain(ids['resolved']);
    expect(allIds).not.toContain(ids['shadow']);

    const pr = await call('findings', { repo: 'w30-01/api', pull_request: 99 });
    expect(pr.error).toMatch(/no pull request #99/);
  });

  it('verified_patch: the kept fix with its proof in words; never a rejected draft', async () => {
    const ready = await call('verified_patch', { finding_id: ids['sql'] });
    expect(ready.data).toMatchObject({
      finding_id: ids['sql'],
      proof: { level: 'rule_cleared', label: 'Rule no longer matches' },
      commit_sha: SHA,
    });
    expect(ready.data!['diff']).toContain('+q($1, [x])');
    expect(ready.data!['apply']).toMatch(/git apply .*Repo Pulse does not apply it/);
    expect(JSON.stringify(ready.data)).not.toMatch(/"verified"/);

    const rejected = await call('verified_patch', { finding_id: ids['other_file'] });
    expect(rejected.data).toMatchObject({ status: 'none' });
    expect(JSON.stringify(rejected.data)).not.toContain('rejected diff');
  });

  it('repo_rules: the scanners that run and the rules holding findings open', async () => {
    const r = await call('repo_rules', { repo: 'w30-01/api' });
    const scanners = r.data!['scanners'] as { key: string; enabled: boolean }[];
    expect(scanners.find((s) => s.key === 'secrets')?.enabled).toBe(true);
    expect(scanners.find((s) => s.key === 'container_image')?.enabled).toBe(false);
    const rules = r.data!['rules_with_open_findings'] as {
      rule_id: string;
      open_findings: number;
    }[];
    expect(rules.find((x) => x.rule_id === 'bpm-sql-injection')?.open_findings).toBe(2);
    expect((r.data!['shadow_rules'] as { rule_id: string }[]).map((x) => x.rule_id)).toEqual([
      'bpm-shadow-rule',
    ]);
  });

  it('risk_context: churn, owners, open and past findings for one file', async () => {
    const r = await call('risk_context', { repo: 'w30-01/api', file: 'src/db.ts' });
    expect(r.data).toMatchObject({
      file: 'src/db.ts',
      churn_90_days: { commits: 1, lines_changed: 40 },
      owners: [{ login: 'w30-01-dev', share: 1 }],
      open_findings: { high: 1 },
      past_findings: { fixed: 1, dismissed: 0 },
    });
    const unknown = await call('risk_context', { repo: 'w30-01/api', file: 'nope.ts' });
    expect(unknown.data!['note']).toMatch(/no history for this path/);
  });

  // W30-02: the route side of check_diff. The worker's check itself is
  // covered in packages/security (check-diff, check-diff-job).
  it('check_diff asks the worker for the token’s repository only, and passes its answer on', async () => {
    const asked: unknown[] = [];
    const scope = { workspaceId, repoIds: [repoA] };
    const ok = await checkDiffTool(db, scope, { repo: 'w30-01/api', diff: 'd' }, async (job) => {
      asked.push(job);
      return { ok: true, base_commit: SHA, status: 'complete', new_findings: [] };
    });
    expect(asked).toEqual([{ kind: 'check_diff', workspaceId, repoId: repoA, diff: 'd' }]);
    expect(ok).toEqual({
      ok: true,
      data: {
        repository: 'w30-01/api',
        base_commit: SHA,
        status: 'complete',
        new_findings: [],
      },
    });
    const other = await checkDiffTool(
      db,
      scope,
      { repo: 'w30-01/billing', diff: 'd' },
      async () => {
        throw new Error('must not be asked');
      },
    );
    expect(other).toMatchObject({ ok: false });
    const slow = await checkDiffTool(db, scope, { repo: 'w30-01/api', diff: 'd' }, async () => {
      throw new Error('Job wait mcp.check timed out before finishing');
    });
    expect(slow).toMatchObject({ ok: false, reason: expect.stringMatching(/two minutes/) });
  });

  // W30-03: the route side of verify_fix. The re-scan and the row it writes
  // are covered in packages/security (verify-fix-job).
  it('verify_fix asks the worker for a finding the token can read, and marks the answer as the agent’s', async () => {
    const asked: unknown[] = [];
    const scope = { workspaceId, repoIds: [repoA] };
    const ok = await verifyFixTool(
      db,
      scope,
      { finding_id: ids['sql']!, diff: 'd' },
      async (job) => {
        asked.push(job);
        return { ok: true, verdict: 'proven', proof: { level: 'rule_cleared' } };
      },
    );
    expect(asked).toEqual([{ kind: 'verify_fix', workspaceId, findingId: ids['sql'], diff: 'd' }]);
    expect(ok).toEqual({
      ok: true,
      data: { verdict: 'proven', proof: { level: 'rule_cleared' }, submitted_by: 'agent' },
    });
    const never = async () => {
      throw new Error('must not be asked');
    };
    expect(
      await verifyFixTool(db, scope, { finding_id: ids['in_b']!, diff: 'd' }, never),
    ).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/No finding/),
    });
    expect(
      await verifyFixTool(
        db,
        scope,
        { finding_id: ids['sql']!, diff: 'x'.repeat(256 * 1024 + 1) },
        never,
      ),
    ).toMatchObject({ ok: false, reason: expect.stringMatching(/256 KB/) });
  });

  // W30-25: verify_fix also takes the agent's own run of a shipped test.
  it('verify_fix takes a test result instead of a diff, and never asks the worker for it', async () => {
    const scope = { workspaceId, repoIds: [repoA], tokenId: 3 };
    const never = async () => {
      throw new Error('must not be asked');
    };
    expect(await verifyFixTool(db, scope, { finding_id: ids['sql']! }, never)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/diff to prove, or a test_result/),
    });
    const r = await verifyFixTool(
      db,
      scope,
      {
        finding_id: ids['sql']!,
        test_result: { before: 'fail', after: 'pass', commit_sha: 'abc1234' },
      },
      never,
    );
    // No kept fix for this finding: said so, and nothing recorded.
    expect(r).toMatchObject({ ok: false });
  });

  // W30-04: the route side of package_check; the verdict is covered in
  // packages/security (package-check).
  it('package_check asks the worker and passes an incomplete answer on as such', async () => {
    const asked: unknown[] = [];
    const scope = { workspaceId, repoIds: [repoA] };
    const r = await packageCheckTool(
      scope,
      { ecosystem: 'npm', name: 'lodahs', version: '1.0.0' },
      async (job) => {
        asked.push(job);
        return {
          ok: true,
          status: 'incomplete',
          exists: 'no',
          not_checked: [{ check: 'malicious' }],
        };
      },
    );
    expect(asked).toEqual([
      { kind: 'package_check', workspaceId, ecosystem: 'npm', name: 'lodahs', version: '1.0.0' },
    ]);
    expect(r).toEqual({
      ok: true,
      data: { status: 'incomplete', exists: 'no', not_checked: [{ check: 'malicious' }] },
    });
    expect(
      await packageCheckTool(scope, { ecosystem: 'npm', name: 'x' }, async () => ({
        ok: false,
        reason: 'That is not a version.',
      })),
    ).toEqual({ ok: false, reason: 'That is not a version.' });
  });

  // W30-31: `repopulse fix apply` reads the proven fix with the CI token,
  // through the real /api/v1 guard; the MCP token cannot.
  it('GET /api/v1/findings/:id/fix answers a pr_findings:read token, not an mcp:read one', async () => {
    const get = (token: string) =>
      app.inject({
        method: 'GET',
        url: `/api/v1/findings/${ids['sql']}/fix`,
        headers: { authorization: `Bearer ${token}` },
      });
    // Past the guard to the route itself: this fixture's kept fix is for an
    // older snapshot than the finding's current one, so the route says so.
    // (The answer itself is covered in routes/patches.)
    const ci = await get(prToken);
    expect(ci.statusCode).toBe(404);
    expect(ci.json()).toMatchObject({ title: 'No proven fix' });
    expect((await get(mcpToken)).statusCode).toBe(403);
  });

  it('reads only the token’s repositories and workspace: others answer as absent', async () => {
    expect((await call('findings', { repo: 'w30-01/billing' })).error).toMatch(/No repository/);
    expect((await call('findings', { repo: 'w30-01/theirs' })).error).toMatch(/No repository/);
    expect((await call('repo_rules', { repo: String(otherRepo) })).error).toMatch(/No repository/);
    expect((await call('verified_patch', { finding_id: ids['in_b']! })).error).toMatch(
      /No finding/,
    );
    expect((await call('verified_patch', { finding_id: ids['theirs']! })).error).toMatch(
      /No finding/,
    );
  });

  it('refuses no token, a bad token and a CI token of the other scope', async () => {
    const none = await app.inject({
      method: 'POST',
      url: '/api/v1/mcp',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'repopulse' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    });
    expect(none.statusCode).toBe(401);
    expect((await rpc('tools/list', {}, 'rpci_bogus')).statusCode).toBe(401);
    const ci = await rpc('tools/list', {}, prToken);
    expect(ci.statusCode).toBe(403);
    // GET has no stream in stateless mode.
    const get = await app.inject({
      method: 'GET',
      url: '/api/v1/mcp',
      headers: { authorization: `Bearer ${mcpToken}` },
    });
    expect(get.statusCode).toBe(405);
  });

  it('an mcp:read token cannot call ANY other /api/v1 endpoint (full route walk)', async () => {
    const allowed = new Set(['POST /api/v1/mcp', 'GET /api/v1/mcp']);
    const walked = routes().filter(
      (r) =>
        r.url.startsWith('/api/v1/') &&
        !r.url.startsWith('/api/v1/webhooks') &&
        r.url !== '/api/v1/openapi.json',
    );
    expect(walked.length).toBeGreaterThan(50);
    const leaks: string[] = [];
    for (const r of walked) {
      const key = `${r.method} ${r.url}`;
      if (allowed.has(key)) continue;
      const url = r.url.replace(/:[a-zA-Z_]+/g, String(repoA)).replace(/\*$/, 'x');
      const res = await app.inject({
        method: r.method as 'GET',
        url,
        headers: { authorization: `Bearer ${mcpToken}`, 'x-requested-with': 'repopulse' },
        ...(r.method === 'GET' || r.method === 'DELETE' ? {} : { payload: {} }),
      });
      if (res.statusCode !== 403) leaks.push(`${key} → ${res.statusCode}`);
    }
    expect(leaks).toEqual([]);
    const seen = new Set(walked.map((r) => `${r.method} ${r.url}`));
    for (const a of allowed) expect(seen.has(a)).toBe(true);
  }, 60_000);

  it('writes nothing: every row it read is unchanged after a full round of calls', async () => {
    const snapshot = async () =>
      JSON.stringify([
        await db.select().from(read.findings).where(eq(read.findings.repoId, repoA)),
        await db.select().from(read.verifiedPatches).where(eq(read.verifiedPatches.repoId, repoA)),
      ]);
    const before = await snapshot();
    await call('findings', { repo: 'w30-01/api' });
    await call('verified_patch', { finding_id: ids['sql'] });
    await call('repo_rules', { repo: 'w30-01/api' });
    await call('risk_context', { repo: 'w30-01/api', file: 'src/db.ts' });
    expect(await snapshot()).toBe(before);
  });
});

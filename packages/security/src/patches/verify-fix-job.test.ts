import 'dotenv/config';
import { and, eq } from 'drizzle-orm';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { core, createDb, read, security, type Database } from '@repopulse/shared';
import type { ForgeProvider } from '@repopulse/forge';
import { runVerifyFixJob } from './verify-fix-job.js';
import { hitDedupKey, type FileRuleRunner, type RuleHit } from './verify.js';

// verify_fix (W30-03): a fix a coding agent wrote goes through the same re-scan
// as Repo Pulse's own, is recorded as submitted by an agent, never as drafted
// by Repo Pulse, and nothing is applied anywhere (the forge is only read).

const databaseUrl = process.env.DATABASE_URL;
const describeIfDb = databaseUrl ? describe : describe.skip;

const FP = 'w30-03-verify-fix-fp';
const FILE = 'src/run.js';
const SOURCE = 'function run(cmd) {\n  return eval(cmd);\n}\n\nmodule.exports = { run };\n';
const SHA = 'b'.repeat(40);

function evalHits(file: string, source: string): RuleHit[] {
  return source.split('\n').flatMap((t, i) =>
    t.includes('eval(') || t.includes('innerHTML')
      ? [
          {
            scannerKey: 'semgrep',
            ruleId: t.includes('eval(') ? 'bpm-eval' : 'bpm-inner-html',
            dimension: 'sast',
            file,
            lineStart: i + 1,
            evidenceQuote: `${file}:${i + 1} — ${t.includes('eval(') ? 'bpm-eval' : 'bpm-inner-html'}`,
            title: 'stub',
          },
        ]
      : [],
  );
}

const runner: FileRuleRunner = {
  key: 'stub_pack',
  scannerKeys: ['semgrep'],
  async run(input) {
    return { status: 'succeeded', hits: evalHits(input.file, input.source) };
  },
};

const diffWith = (line: string) =>
  [
    `--- a/${FILE}`,
    `+++ b/${FILE}`,
    '@@ -1,3 +1,3 @@',
    ' function run(cmd) {',
    '-  return eval(cmd);',
    `+${line}`,
    ' }',
  ].join('\n');
const FIX = diffWith('  return JSON.parse(cmd);');
const NEW_FINDING = diffWith('  return (document.body.innerHTML = cmd);');
const NO_FIX = diffWith('  return eval(String(cmd));');

/** Read-only forge: any member other than the reads a patch needs throws (D9a). */
function readOnlyForge(touched: string[]): ForgeProvider {
  const allowed = new Set(['kind', 'capabilities', 'getFileContent']);
  const impl: Partial<ForgeProvider> = {
    kind: 'github',
    capabilities: { supportsTarball: false } as ForgeProvider['capabilities'],
    async getFileContent(_ctx, _repo, filePath, ref) {
      return { path: filePath, ref, sizeBytes: SOURCE.length, content: SOURCE, truncated: false };
    },
  };
  return new Proxy(impl as ForgeProvider, {
    get(target, prop, receiver) {
      if (typeof prop === 'string') {
        touched.push(prop);
        if (!allowed.has(prop) && prop !== 'then') {
          throw new Error(`forge member "${prop}" is not permitted on the verify path (D9a)`);
        }
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

describeIfDb('runVerifyFixJob (W30-03)', () => {
  const db: Database = createDb(databaseUrl as string);
  let workspaceId = 0;
  let otherWorkspaceId = 0;
  let repoId = 0;
  let userId = 0;
  let findingId = 0;
  let dedupKey = '';
  let root = '';

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'rp-verify-fix-'));
    const [ws] = await db
      .insert(core.workspaces)
      .values({ slug: 'default', name: 'Default' })
      .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: 'Default' } })
      .returning();
    workspaceId = ws!.id;
    const [other] = await db
      .insert(core.workspaces)
      .values({ slug: 'w30-03-other', name: 'Other' })
      .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: 'Other' } })
      .returning();
    otherWorkspaceId = other!.id;
    const [user] = await db
      .insert(core.users)
      .values({
        authProvider: 'github',
        authSubject: 'w30-03-user',
        forgeUserId: 'w30-03-user',
        login: 'w30-03-user',
      })
      .onConflictDoUpdate({ target: core.users.forgeUserId, set: { login: 'w30-03-user' } })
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
    const [repo] = await db
      .insert(core.repos)
      .values({
        workspaceId,
        connectionId: conn!.id,
        forgeRepoId: 'w30-03-repo',
        org: 'acme',
        name: 'verify-fix',
        defaultBranch: 'main',
        isPrivate: true,
        isArchived: false,
        syncStatus: 'live',
        tier2Auto: false,
      })
      .returning();
    repoId = repo!.id;
    const [run] = await db
      .insert(security.scanRuns)
      .values({
        workspaceId,
        repoId,
        scannerKey: 'semgrep',
        scannerVersion: 'test',
        commitSha: SHA,
        trigger: 'schedule',
        status: 'succeeded',
      })
      .returning();
    const hit = evalHits(FILE, SOURCE)[0]!;
    dedupKey = hitDedupKey(hit);
    const [finding] = await db
      .insert(read.findings)
      .values({
        workspaceId,
        repoId,
        scanRunId: run!.id,
        dimension: 'sast',
        severity: 4,
        confidence: 3,
        title: 'eval of input',
        file: FILE,
        lineStart: 2,
        lineEnd: 2,
        evidence: hit.evidenceQuote,
        recommendation: 'Do not eval input.',
        tier: 1,
        dedupKey,
        status: 'open',
        scannerKey: 'semgrep',
        ruleId: 'bpm-eval',
      })
      .returning();
    findingId = finding!.id;
  });

  beforeEach(async () => {
    await db.delete(read.verifiedPatches).where(eq(read.verifiedPatches.findingId, findingId));
  });

  afterAll(async () => {
    await db.delete(read.verifiedPatches).where(eq(read.verifiedPatches.repoId, repoId));
    await db.delete(read.findings).where(eq(read.findings.repoId, repoId));
    await db.delete(security.scanRuns).where(eq(security.scanRuns.repoId, repoId));
    await db.delete(core.repos).where(eq(core.repos.id, repoId));
    await db
      .delete(core.forgeConnections)
      .where(eq(core.forgeConnections.credentialFingerprint, FP));
    await db.delete(core.users).where(eq(core.users.id, userId));
    await db.delete(core.workspaces).where(eq(core.workspaces.id, otherWorkspaceId));
    await db.$client.end();
    await rm(root, { recursive: true, force: true });
  });

  const job = (diff: string, touched: string[] = [], ws = workspaceId) =>
    runVerifyFixJob({
      db,
      workspaceId: ws,
      findingId,
      diff,
      forge: { provider: readOnlyForge(touched), repoFullName: 'acme/verify-fix' },
      runners: [runner],
      root,
    });

  const rows = () =>
    db
      .select()
      .from(read.verifiedPatches)
      .where(
        and(
          eq(read.verifiedPatches.workspaceId, workspaceId),
          eq(read.verifiedPatches.findingId, findingId),
        ),
      );

  it('proves a fix that clears the finding, and records it as submitted by an agent', async () => {
    // Repo Pulse's own attempt for the same finding and commit stands beside it.
    await db.insert(read.verifiedPatches).values({
      workspaceId,
      repoId,
      findingId,
      commitSha: SHA,
      targetDedupKey: dedupKey,
      tier: 2,
      requestedBy: userId,
      status: 'rejected',
      reasonCode: 'still_fires',
      reason: 'kept',
    });
    const touched: string[] = [];
    const r = await job(FIX, touched);
    expect(r).toMatchObject({
      ok: true,
      finding_id: findingId,
      verdict: 'proven',
      commit_sha: SHA,
      proof: { level: 'rule_cleared' },
    });
    expect(r.ok && r.diff).toContain('+  return JSON.parse(cmd);');
    const all = await rows();
    const agent = all.find((x) => x.source === 'agent')!;
    expect(agent).toMatchObject({
      status: 'verified',
      proofLevel: 'rule_cleared',
      modelId: null,
      promptVersion: null,
      tokensIn: null,
      requestedBy: null,
    });
    // Never recorded as drafted by Repo Pulse; Repo Pulse's own row untouched.
    const own = all.find((x) => x.source === 'repopulse')!;
    expect(own).toMatchObject({ status: 'rejected', reason: 'kept' });
    // D9a: read only.
    expect(
      [...new Set(touched)].every((m) => ['kind', 'capabilities', 'getFileContent'].includes(m)),
    ).toBe(true);
    expect(await readdir(root)).toEqual([]);
  });

  it('says so when the fix brings in a new finding, or does not clear it', async () => {
    expect(await job(NEW_FINDING)).toMatchObject({
      ok: true,
      verdict: 'new_findings_introduced',
      proof: null,
      diff: null,
    });
    expect(await job(NO_FIX)).toMatchObject({ ok: true, verdict: 'not_proven', diff: null });
  });

  it('a second submission replaces the agent’s last one; it never adds rows', async () => {
    await job(NO_FIX);
    await job(FIX);
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ source: 'agent', status: 'verified' });
  });

  it('a diff that is not one, or a finding from another workspace, is refused', async () => {
    expect(await job('hello')).toMatchObject({ ok: true, verdict: 'not_proven' });
    expect(await job(FIX, [], otherWorkspaceId)).toMatchObject({ ok: false });
  });
});

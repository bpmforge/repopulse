import 'dotenv/config';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { core, createDb, security, type Database } from '@repopulse/shared';
import type { ForgeProvider } from '@repopulse/forge';
import { runCheckDiffJob } from './check-diff-job.js';
import type { FileRuleRunner, RuleHit } from './verify.js';

// The check_diff job (W30-02): the base is the last default-branch scan (or
// the commit given), the files are READ through the forge port (no other
// member is touched), and no model is involved.

const databaseUrl = process.env.DATABASE_URL;
const describeIfDb = databaseUrl ? describe : describe.skip;

const evalRunner: FileRuleRunner = {
  key: 'stub',
  scannerKeys: ['semgrep'],
  async run(input) {
    const hits: RuleHit[] = input.source.split('\n').flatMap((t, i) =>
      t.includes('eval(')
        ? [
            {
              scannerKey: 'semgrep',
              ruleId: 'bpm-eval',
              dimension: 'sast',
              file: input.file,
              lineStart: i + 1,
              evidenceQuote: 'x',
              title: 'eval',
            },
          ]
        : [],
    );
    return { status: 'succeeded', hits };
  },
};

function fakeForge(files: Record<string, string>, touched: string[], refs: string[]) {
  const provider = new Proxy(
    {
      capabilities: { supportsTarball: false },
      async getFileContent(_ctx: unknown, _repo: string, file: string, ref: string) {
        refs.push(ref);
        return { content: files[file] ?? null };
      },
    },
    {
      get(target, prop) {
        if (typeof prop === 'string' && prop !== 'then') touched.push(prop);
        return (target as Record<string | symbol, unknown>)[prop];
      },
    },
  ) as unknown as ForgeProvider;
  return { provider, repoFullName: 'acme/x' };
}

describeIfDb('runCheckDiffJob (W30-02)', () => {
  const db: Database = createDb(databaseUrl as string);
  let workspaceId = 0;
  let repoId = 0;
  let root = '';

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'rp-check-job-'));
    const [ws] = await db
      .insert(core.workspaces)
      .values({ slug: 'default', name: 'Default' })
      .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: 'Default' } })
      .returning();
    workspaceId = ws!.id;
    repoId = 990_000_000 + Math.floor(Math.random() * 1_000_000);
    const run = (commitSha: string, trigger: string) => ({
      workspaceId,
      repoId,
      scannerKey: 'semgrep',
      scannerVersion: 't',
      commitSha,
      trigger,
      status: 'succeeded',
    });
    await db.insert(security.scanRuns).values(run('aaaa1111', 'schedule'));
    // A later pull-request run scans a branch head: not a base.
    await db.insert(security.scanRuns).values(run('bbbb2222', 'pr_synced'));
    // The registers run last in a full scan and record no commit: not a base.
    await db
      .insert(security.scanRuns)
      .values({ ...run('', 'schedule'), scannerKey: 'code_scanning_pull' });
  });
  afterAll(async () => {
    await db.delete(security.scanRuns).where(eq(security.scanRuns.repoId, repoId));
    await rm(root, { recursive: true, force: true });
    await db.$client.end();
  });

  const diff = [
    '--- a/src/a.js',
    '+++ b/src/a.js',
    '@@ -1 +1,2 @@',
    ' const a = 1;',
    '+const b = eval(x);',
  ].join('\n');

  it('applies the change to the last default-branch scan and reports what it adds', async () => {
    const touched: string[] = [];
    const refs: string[] = [];
    const r = await runCheckDiffJob({
      db,
      workspaceId,
      repoId,
      diff,
      forge: fakeForge({ 'src/a.js': 'const a = 1;\n' }, touched, refs),
      runners: [evalRunner],
      root,
    });
    expect(r).toMatchObject({ ok: true, base_commit: 'aaaa1111', base_source: 'last_scan' });
    expect(r.ok && r.new_findings.map((f) => [f.file, f.line, f.rule_id])).toEqual([
      ['src/a.js', 2, 'bpm-eval'],
    ]);
    expect(refs).toEqual(['aaaa1111']);
    // D9a: read only.
    expect([...new Set(touched)].sort()).toEqual(['capabilities', 'getFileContent']);
    expect(await readdir(root)).toEqual([]);
  });

  it('uses the commit given, and refuses one that is not a SHA', async () => {
    const refs: string[] = [];
    const r = await runCheckDiffJob({
      db,
      workspaceId,
      repoId,
      diff,
      baseCommit: 'CCCC3333',
      forge: fakeForge({ 'src/a.js': 'const a = 1;\n' }, [], refs),
      runners: [evalRunner],
      root,
    });
    expect(r).toMatchObject({ ok: true, base_commit: 'cccc3333', base_source: 'given' });
    expect(refs).toEqual(['cccc3333']);
    const bad = await runCheckDiffJob({
      db,
      workspaceId,
      repoId,
      diff,
      baseCommit: 'main; rm -rf',
      forge: fakeForge({}, [], []),
      runners: [evalRunner],
      root,
    });
    expect(bad).toMatchObject({ ok: false, reason: expect.stringMatching(/hexadecimal/) });
  });

  it('says so when there is no connection or no scan to apply the change to', async () => {
    expect(
      await runCheckDiffJob({ db, workspaceId, repoId, diff, forge: null, runners: [] }),
    ).toMatchObject({ ok: false, reason: expect.stringMatching(/no active forge connection/) });
    expect(
      await runCheckDiffJob({
        db,
        workspaceId,
        repoId: repoId + 1,
        diff,
        forge: fakeForge({}, [], []),
        runners: [],
      }),
    ).toMatchObject({ ok: false, reason: expect.stringMatching(/not scanned this repository/) });
  });
});

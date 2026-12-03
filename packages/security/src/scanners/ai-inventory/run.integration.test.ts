import 'dotenv/config';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { core, createDb, security, type Database } from '@repopulse/shared';
import { inventorySnapshot } from './run.js';

// W30-05: one row per repository and commit, replaced on a re-scan, and a
// failure stored as failed rather than as an empty register.

const databaseUrl = process.env.DATABASE_URL;
const describeIfDb = databaseUrl ? describe : describe.skip;

describeIfDb('inventorySnapshot (W30-05)', () => {
  const db: Database = createDb(databaseUrl as string);
  let workspaceId = 0;
  const repoId = 980_000_000 + Math.floor(Math.random() * 1_000_000);
  let dir = '';

  beforeAll(async () => {
    const [ws] = await db
      .insert(core.workspaces)
      .values({ slug: 'default', name: 'Default' })
      .onConflictDoUpdate({ target: core.workspaces.slug, set: { name: 'Default' } })
      .returning();
    workspaceId = ws!.id;
    dir = mkdtempSync(path.join(tmpdir(), 'rp-ai-inv-run-'));
    writeFileSync(path.join(dir, 'AGENTS.md'), '# rules\n');
  });
  afterAll(async () => {
    await db.delete(security.aiInventories).where(eq(security.aiInventories.repoId, repoId));
    rmSync(dir, { recursive: true, force: true });
    await db.$client.end();
  });

  const rows = () =>
    db
      .select()
      .from(security.aiInventories)
      .where(
        and(
          eq(security.aiInventories.workspaceId, workspaceId),
          eq(security.aiInventories.repoId, repoId),
        ),
      );

  it('stores the register for the commit, and a re-scan of it replaces the row', async () => {
    expect(await inventorySnapshot({ db, workspaceId, repoId, commitSha: 'c1', dir })).toEqual({
      status: 'succeeded',
      entries: 1,
    });
    writeFileSync(path.join(dir, 'CLAUDE.md'), '# more\n');
    await inventorySnapshot({ db, workspaceId, repoId, commitSha: 'c1', dir });
    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]!.entries).toHaveLength(2);
    expect(all[0]!.status).toBe('succeeded');
  });

  it('a directory that cannot be read is stored as failed, not as none found', async () => {
    const r = await inventorySnapshot({
      db,
      workspaceId,
      repoId,
      commitSha: 'c2',
      dir: path.join(dir, 'missing'),
    });
    expect(r).toEqual({ status: 'failed', entries: 0 });
    const row = (await rows()).find((x) => x.commitSha === 'c2')!;
    expect(row).toMatchObject({ status: 'failed', error: expect.stringMatching(/does not exist/) });
  });
});

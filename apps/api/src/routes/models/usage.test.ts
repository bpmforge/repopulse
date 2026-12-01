import 'dotenv/config';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { core, createDb, read } from '@repopulse/shared';
import { modelCallRecorder } from '../../workers/gateway.js';
import { stepUsageFor, usageByStep } from './index.js';

// W30-12: calls and tokens per step, recorded by the worker gateway and read
// back for one workspace only (Law 5).

describe('usageByStep', () => {
  it('orders steps as a scan runs them and keeps unknown tokens null', () => {
    const rows = [
      {
        step: 'fix',
        calls: 2,
        failed: 0,
        tokensIn: null,
        tokensOut: null,
        callsWithoutUsage: 2,
        durationMs: 10,
      },
      {
        step: 'first_look',
        calls: 3,
        failed: 1,
        tokensIn: '900' as unknown as number,
        tokensOut: 30,
        callsWithoutUsage: 0,
        durationMs: 50,
      },
    ];
    const out = usageByStep(rows);
    expect(out.map((s) => s.step)).toEqual(['first_look', 'fix']);
    expect(out[0]).toMatchObject({ label: 'First look', tokens_in: 900, failed: 1 });
    expect(out[1]).toMatchObject({ label: 'Fix', tokens_in: null, calls_without_usage: 2 });
  });
});

const databaseUrl = process.env.DATABASE_URL;
const describeIfDb = databaseUrl ? describe : describe.skip;

describeIfDb('model call log (W30-12)', () => {
  const db = createDb(databaseUrl as string);
  const ws: number[] = [];

  beforeAll(async () => {
    for (const slug of ['w30-12-a', 'w30-12-b']) {
      const [w] = await db.insert(core.workspaces).values({ slug, name: slug }).returning();
      ws.push(w!.id);
    }
  });

  afterAll(async () => {
    await db.delete(read.modelCalls).where(inArray(read.modelCalls.workspaceId, ws));
    await db.delete(core.workspaces).where(inArray(core.workspaces.id, ws));
    await db.$client.end();
  });

  it('records each call against the gateway workspace and reads back that workspace only', async () => {
    const [a, b] = ws as [number, number];
    const base = { repoId: '0', role: 'triage', providerId: null, model: 'm', durationMs: 1200 };
    await modelCallRecorder(
      db,
      a,
    )({ ...base, step: 'judge', tokensIn: 100, tokensOut: 5, ok: true });
    await modelCallRecorder(
      db,
      a,
    )({ ...base, step: 'judge', tokensIn: null, tokensOut: null, ok: true });
    await modelCallRecorder(
      db,
      a,
    )({ ...base, step: 'fix', tokensIn: null, tokensOut: null, ok: true });
    await modelCallRecorder(
      db,
      b,
    )({ ...base, step: 'judge', tokensIn: 9_999, tokensOut: 9, ok: true });

    const steps = await stepUsageFor(db, a, 7);
    expect(steps.map((s) => s.step)).toEqual(['judge', 'fix']);
    expect(steps[0]).toMatchObject({
      calls: 2,
      tokens_in: 100,
      tokens_out: 5,
      calls_without_usage: 1,
    });
    expect(steps[1]).toMatchObject({ calls: 1, tokens_in: null, tokens_out: null });

    const other = await stepUsageFor(db, b, 7);
    expect(other).toHaveLength(1);
    expect(other[0]).toMatchObject({ tokens_in: 9_999 });
  });

  it('leaves out calls older than the window', async () => {
    const [a] = ws as [number];
    const rows = await db.select().from(read.modelCalls).where(eq(read.modelCalls.workspaceId, a));
    const later = new Date(Date.now() + 2 * 86_400_000);
    expect(await stepUsageFor(db, a, 1, later)).toEqual([]);
    expect(rows.length).toBeGreaterThan(0);
  });

  it('does not record a call whose workspace cannot be resolved', async () => {
    const before = (await db.select().from(read.modelCalls)).length;
    await modelCallRecorder(
      db,
      undefined,
    )({
      repoId: '0',
      role: null,
      providerId: null,
      model: 'm',
      durationMs: 1,
      step: 'other',
      tokensIn: 1,
      tokensOut: 1,
      ok: true,
    });
    expect((await db.select().from(read.modelCalls)).length).toBe(before);
  });
});

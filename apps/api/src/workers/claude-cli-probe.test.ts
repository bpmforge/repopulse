import 'dotenv/config';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requestWorkerCliProbe, serveCliProbes, type CliProbeResult } from './claude-cli-probe.js';

// W27-27. Test connection for the Claude Code CLI runs in the worker. Live
// Redis, like the heartbeat tests: the blocking pop and the expiring result are
// exactly what a mock would get wrong. Each test uses its own request list, so
// a real worker on the same machine never sees these requests.

const redisUrl = process.env.REDIS_URL;
const describeIfRedis = redisUrl ? describe : describe.skip;

describeIfRedis('Claude Code CLI probe through the worker (W27-27)', () => {
  let asker: Redis;

  beforeAll(() => {
    asker = new Redis(redisUrl as string);
  });
  afterAll(async () => {
    await asker.quit();
  });

  const key = (name: string) => `repopulse:test:cli-probe:${name}:${process.pid}`;

  it('the worker runs the probe and the asker reads its answer', async () => {
    const seen: string[] = [];
    const server = serveCliProbes(new Redis(redisUrl as string), {
      key: key('round-trip'),
      blockSeconds: 1,
      run: async (model): Promise<CliProbeResult> => {
        seen.push(model);
        return { ok: true, ranIn: 'worker', model: 'claude-haiku-x', sample: 'ok', latencyMs: 5 };
      },
    });
    try {
      const r = await requestWorkerCliProbe(asker, 'haiku', {
        key: key('round-trip'),
        timeoutMs: 10_000,
        pollMs: 50,
      });
      expect(r).toEqual({
        ok: true,
        ranIn: 'worker',
        model: 'claude-haiku-x',
        sample: 'ok',
        latencyMs: 5,
      });
      expect(seen).toEqual(['haiku']);
    } finally {
      await server.stop();
    }
  });

  it('answers null when no worker takes the request in time', async () => {
    const r = await requestWorkerCliProbe(asker, 'haiku', {
      key: key('nobody'),
      timeoutMs: 300,
      pollMs: 50,
    });
    expect(r).toBeNull();
    await asker.del(key('nobody'));
  });

  it('drops a request whose asker has already given up, without running it', async () => {
    await asker.lpush(
      key('expired'),
      JSON.stringify({ id: 'old', model: 'haiku', expiresAt: Date.now() - 1 }),
    );
    let runs = 0;
    const server = serveCliProbes(new Redis(redisUrl as string), {
      key: key('expired'),
      blockSeconds: 1,
      run: async () => {
        runs += 1;
        return { ok: true, ranIn: 'worker' };
      },
    });
    try {
      // Long enough for the loop to pop and drop it.
      await new Promise((r) => setTimeout(r, 300));
      expect(runs).toBe(0);
      expect(await asker.llen(key('expired'))).toBe(0);
    } finally {
      await server.stop();
    }
  });
});

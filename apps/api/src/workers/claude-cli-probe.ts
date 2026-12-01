import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { claudeCliStatus, runClaudeCli, type CliDeps } from '@repopulse/analysis';

// W27-27. Test connection for the Claude Code CLI runs in the WORKER.
//
// The worker is the container that runs every pass, and the CLI is installed
// for it: the worker image is Debian (glibc) and npm installs the glibc build
// of the CLI into the shared volume. The API image is Alpine (musl), so the
// same binary cannot run there, and a Test run by the api failed for a CLI the
// worker was using without trouble (found on the M4, 2026-11-19). Asking the
// worker answers the question that matters: can the passes use it?
//
// A Redis list rather than a BullMQ queue, on purpose: this is one short,
// interactive request with a person waiting, no retries, no history and no
// dead-letter copy. A request carries its own deadline; a worker that pops one
// after the api has given up drops it instead of spending a model call nobody
// will read.

export const CLI_PROBE_REQUESTS = 'repopulse:claude-cli:probe:requests';
const RESULT_PREFIX = 'repopulse:claude-cli:probe:result:';
/** How long a result waits to be read. Longer than any api wait. */
const RESULT_TTL_SECONDS = 300;
export const CLI_PROBE_TIMEOUT_MS = 90_000;

export interface CliProbeResult {
  ok: boolean;
  /** Where it ran: the worker answers for the passes, the api only for itself. */
  ranIn: 'worker' | 'api';
  stage?: 'config' | 'transport';
  detail?: string;
  latencyMs?: number;
  model?: string;
  sample?: string;
}

interface ProbeRequest {
  id: string;
  model: string;
  /** Epoch ms after which the asker no longer waits. */
  expiresAt: number;
}

/** One Test run of the CLI in THIS process: presence first, then a tiny real call. */
export async function probeCliHere(
  model: string,
  ranIn: CliProbeResult['ranIn'],
  cli?: CliDeps,
): Promise<CliProbeResult> {
  const started = Date.now();
  try {
    const status = await claudeCliStatus(cli);
    if (!status.found) return { ok: false, ranIn, stage: 'config', detail: status.reason ?? '' };
    const r = await runClaudeCli('Reply with the single word: ok', model, cli);
    return {
      ok: true,
      ranIn,
      latencyMs: Date.now() - started,
      model: r.model,
      sample: r.text.slice(0, 120),
    };
  } catch (err) {
    return {
      ok: false,
      ranIn,
      stage: 'transport',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Ask a worker to run the probe and wait for its answer. Null when no worker
 * answered in time (none running, or all busy past the deadline).
 */
export async function requestWorkerCliProbe(
  redis: Redis,
  model: string,
  opts: { timeoutMs?: number; pollMs?: number; key?: string } = {},
): Promise<CliProbeResult | null> {
  const timeoutMs = opts.timeoutMs ?? CLI_PROBE_TIMEOUT_MS;
  const pollMs = opts.pollMs ?? 250;
  const key = opts.key ?? CLI_PROBE_REQUESTS;
  const req: ProbeRequest = { id: randomUUID(), model, expiresAt: Date.now() + timeoutMs };
  await redis.lpush(key, JSON.stringify(req));
  const resultKey = `${RESULT_PREFIX}${req.id}`;
  while (Date.now() < req.expiresAt) {
    const raw = await redis.get(resultKey);
    if (raw !== null) {
      await redis.del(resultKey).catch(() => 0);
      try {
        return JSON.parse(raw) as CliProbeResult;
      } catch {
        return null;
      }
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  return null;
}

export interface CliProbeServer {
  /** Stop taking requests; resolves when the loop has exited. */
  stop: () => Promise<void>;
}

/**
 * The worker's side: take requests one at a time and answer each. `redis` must
 * be a connection of its own, because BRPOP blocks it.
 */
export function serveCliProbes(
  redis: Redis,
  opts: {
    run?: (model: string) => Promise<CliProbeResult>;
    key?: string;
    /** Seconds BRPOP waits before re-checking for stop. */
    blockSeconds?: number;
    onError?: (err: unknown) => void;
  } = {},
): CliProbeServer {
  const key = opts.key ?? CLI_PROBE_REQUESTS;
  const run = opts.run ?? ((model: string) => probeCliHere(model, 'worker'));
  let stopped = false;

  const loop = (async () => {
    while (!stopped) {
      let popped: [string, string] | null = null;
      try {
        popped = await redis.brpop(key, opts.blockSeconds ?? 5);
      } catch (err) {
        if (stopped) break;
        opts.onError?.(err);
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      if (!popped) continue;
      let req: ProbeRequest;
      try {
        req = JSON.parse(popped[1]) as ProbeRequest;
      } catch {
        continue;
      }
      if (typeof req.id !== 'string' || typeof req.model !== 'string') continue;
      // The asker has given up: answering would spend a model call for nobody.
      if (typeof req.expiresAt !== 'number' || Date.now() > req.expiresAt) continue;
      const result = await run(req.model);
      try {
        await redis.set(
          `${RESULT_PREFIX}${req.id}`,
          JSON.stringify(result),
          'EX',
          RESULT_TTL_SECONDS,
        );
      } catch (err) {
        opts.onError?.(err);
      }
    }
  })();

  return {
    stop: async () => {
      stopped = true;
      // Unblock a pending BRPOP rather than waiting out its timeout.
      redis.disconnect();
      await loop.catch(() => {
        /* the loop ends by the disconnect above; its rejection is that disconnect, not a fault */
      });
    },
  };
}

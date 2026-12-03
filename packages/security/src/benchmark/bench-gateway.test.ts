import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { benchGateway, benchModelFlags } from './bench-gateway.js';

// The bench CLIs audit every call off the network (NFR-9) to a file, so a
// cloud model is reached instead of refused, and every attempt is on record.
const dir = mkdtempSync(path.join(tmpdir(), 'bench-gw-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('benchGateway', () => {
  it('audits a call to a host off the network to the file instead of refusing it', async () => {
    const egressLog = path.join(dir, 'egress.jsonl');
    const { gateway, label } = benchGateway({
      baseUrl: 'http://bench.invalid:9/v1',
      model: 'm',
      concurrency: 1,
      egressLog,
    });
    expect(label).toBe('m');
    const err = await gateway
      .complete('hello', {
        tier: 'T2',
        maxTokens: 45_000,
        expectJson: true,
        meta: {
          repoId: '0',
          prNumber: 0,
          initiator: 'bench-test',
          dimension: 'security',
          checklistVersion: 'bench',
        },
      })
      .then(
        () => null,
        (e: unknown) => String(e),
      );
    expect(err).not.toBeNull();
    expect(err).not.toContain('NFR-9');
    const rows = readFileSync(egressLog, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { outcome: string; destinationHost: string; bytesSent: number });
    expect(rows[0]).toMatchObject({ outcome: 'attempted', destinationHost: 'bench.invalid:9' });
    expect(rows[0]!.bytesSent).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain('hello');
  }, 60_000);

  it('reads the model flags, with the audit file beside the output by default', () => {
    const f = benchModelFlags(['--cli', 'haiku', '--concurrency', '2'], '/out');
    expect(f).toMatchObject({ cli: 'haiku', concurrency: 2, egressLog: '/out/egress-audit.jsonl' });
  });
});

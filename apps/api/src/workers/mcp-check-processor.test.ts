import type { Job } from 'bullmq';
import { describe, expect, it } from 'vitest';
import type { Database } from '@repopulse/shared';
import { mcpCheckProcessor, type McpCheckJobData } from './mcp-check-processor.js';

// The worker side of the MCP checks: each kind goes to its own job, and
// package_check (W30-04) touches neither the database nor a forge.

const job = (data: McpCheckJobData) => ({ data }) as Job<McpCheckJobData>;
const noDb = new Proxy(
  {},
  {
    get() {
      throw new Error('package_check must not read the database');
    },
  },
) as Database;

describe('mcpCheckProcessor', () => {
  it('package_check runs over the synced databases only, and a bad version is an answer', async () => {
    const process = mcpCheckProcessor({
      db: noDb,
      forgeFor: async () => {
        throw new Error('package_check must not use a forge');
      },
    });
    const bad = await process(
      job({
        kind: 'package_check',
        workspaceId: 1,
        ecosystem: 'npm',
        name: 'lodash',
        version: '1; x',
      }),
    );
    expect(bad).toEqual({ ok: false, reason: 'That is not a version.' });
    const unsupported = await process(
      job({ kind: 'package_check', workspaceId: 1, ecosystem: 'hex', name: 'phoenix' }),
    );
    expect(unsupported).toMatchObject({ ok: true, status: 'unsupported' });
  });
});

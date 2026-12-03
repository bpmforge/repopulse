import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../../api/queryClient.js';
import { AiInventoryPanel, type AiInventoryResponse } from './AiInventoryPanel.js';

// W30-05: the AI inventory register on the Security tab.

function serve(body: AiInventoryResponse) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    ),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <AiInventoryPanel repoId="7" />
    </QueryClientProvider>,
  );
}
afterEach(() => vi.unstubAllGlobals());

const base: AiInventoryResponse = {
  status: 'scanned',
  commit_sha: 'abcdef1234567',
  scanned_at: '2026-12-02T00:00:00Z',
  entries: [],
  checked: [],
  not_checked: [],
  error: null,
};

describe('AiInventoryPanel', () => {
  it('lists each entry with its file and line, by kind', async () => {
    serve({
      ...base,
      entries: [
        { kind: 'sdk', name: 'openai', detail: '^4.20.0', file: 'package.json', line: 4 },
        { kind: 'mcp', name: 'github', detail: 'local: npx', file: '.mcp.json', line: 3 },
      ],
    });
    expect(await screen.findByText('openai')).toBeTruthy();
    expect(screen.getByText('package.json:4')).toBeTruthy();
    expect(screen.getByText('.mcp.json:3')).toBeTruthy();
    expect(screen.getByTestId('ai-inventory-model-none').textContent).toBe('None found.');
  });

  it('names what it could not check, so none found is not read as clean', async () => {
    serve({
      ...base,
      not_checked: [{ what: 'SDKs declared in Gradle', reason: 'Not read.' }],
    });
    expect((await screen.findByTestId('ai-inventory-not-checked')).textContent).toContain(
      'SDKs declared in Gradle',
    );
  });

  it('says not read yet, and a failed read is not a clean result', async () => {
    serve({ ...base, status: 'not_scanned', commit_sha: null });
    expect(await screen.findByTestId('ai-inventory-not-scanned')).toBeTruthy();
  });
});

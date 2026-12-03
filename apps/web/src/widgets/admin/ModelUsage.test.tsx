import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient } from '../../api/queryClient.js';
import { ModelUsage, durationLabel, tokenLabel } from './ModelUsage.js';

// W30-12. Calls and tokens per step; a step whose provider reports no usage
// says "not reported", never 0.

const fetchMock = vi.fn();
let body: unknown;

beforeEach(() => {
  fetchMock.mockImplementation(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const step = (over: Record<string, unknown>) => ({
  step: 'judge',
  label: 'Judge',
  calls: 10,
  failed: 0,
  tokens_in: 12_000,
  tokens_out: 900,
  calls_without_usage: 0,
  duration_ms: 95_000,
  ...over,
});

describe('labels', () => {
  it('says not reported for unknown usage and formats counts and time', () => {
    expect(tokenLabel(null)).toBe('not reported');
    expect(tokenLabel(0)).toBe('0');
    expect(tokenLabel(12_400)).toBe('12k');
    expect(durationLabel(95_000)).toBe('2 min');
    expect(durationLabel(4_000)).toBe('4 s');
  });
});

describe('Settings -> Models -> calls and tokens by step (W30-12)', () => {
  it('shows each step, and not reported where the provider gave no usage', async () => {
    body = {
      days: 7,
      windows: [1, 7, 30, 90],
      steps: [
        step({}),
        step({
          step: 'fix',
          label: 'Fix',
          calls: 2,
          tokens_in: null,
          tokens_out: null,
          calls_without_usage: 2,
        }),
      ],
    };
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ModelUsage />
      </QueryClientProvider>,
    );
    expect(await screen.findByTestId('model-usage-judge')).toHaveTextContent('Judge');
    expect(screen.getByTestId('model-usage-in-judge')).toHaveTextContent('12k');
    expect(screen.getByTestId('model-usage-in-fix')).toHaveTextContent('not reported');
    expect(screen.getByTestId('model-usage-in-fix')).not.toHaveTextContent(/^0$/);
  });

  it('asks the API for the chosen window', async () => {
    body = { days: 7, windows: [1, 7, 30, 90], steps: [step({})] };
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ModelUsage />
      </QueryClientProvider>,
    );
    await screen.findByTestId('model-usage-judge');
    fireEvent.change(screen.getByTestId('model-usage-window'), { target: { value: '30' } });
    await vi.waitFor(() =>
      expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('days=30'))).toBe(true),
    );
  });
});

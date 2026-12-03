import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import {
  DecisionsHome,
  coverageLine,
  searchOf,
  pathOf,
  type DecisionsResponse,
} from './DecisionsHome.js';

// The Overview's first card (W30-16): Decide, Fix first, Coverage.

const DECISIONS: DecisionsResponse = {
  decide: [
    {
      key: 'contradicted_findings',
      count: 2,
      label:
        'findings where a second model disagreed with the first, waiting for a person to decide',
      href: '/findings?verify_status=contradicted',
      admin_only: false,
    },
    {
      key: 'rules_to_demote',
      count: 1,
      label: 'rules over the false-positive limit, to demote or fix',
      href: '/admin/rules',
      admin_only: true,
    },
  ],
  open_findings: 7114,
  coverage: {
    repos: 4,
    scanners: [
      {
        scanner_key: 'secrets',
        ran: 3,
        partial: 1,
        failed: 0,
        running: 0,
        never: 0,
        last_finished_at: null,
      },
      {
        scanner_key: 'semgrep',
        ran: 2,
        partial: 0,
        failed: 1,
        running: 0,
        never: 1,
        last_finished_at: null,
      },
    ],
  },
  generated_at: '2026-12-02T00:00:00Z',
};

const RISKS = {
  items: [1, 2, 3, 4, 5, 6].map((n) => ({
    finding_id: n,
    repo: { id: 10, org: 'acme', name: 'api' },
    dimension: 'security',
    severity: 4,
    title: `risk ${n}`,
    file: `src/f${n}.ts`,
    effective_risk: 90 - n,
    risk_band: 'act',
    risk_factors: null,
  })),
  counts: { open: 6, act: 6, schedule: 0, track: 0, unpriced: 0 },
};

function renderWith(over: {
  decisions?: DecisionsResponse;
  risks?: unknown;
  fixes?: { finding_id: number }[];
  role?: 'admin' | 'member';
}) {
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      let body: unknown = {};
      if (url.includes('/org/decisions')) body = over.decisions ?? DECISIONS;
      else if (url.includes('/risk/top')) body = over.risks ?? RISKS;
      else if (url.includes('/patches/ready')) body = { items: over.fixes ?? [] };
      else if (url.includes('/me/context')) body = { role: over.role ?? 'member' };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const rootRoute = createRootRoute();
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => <DecisionsHome />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('DecisionsHome', () => {
  it('lists what waits on a person, with verified fixes first', async () => {
    renderWith({ fixes: [{ finding_id: 2 }, { finding_id: 9 }] });
    const decide = await screen.findByTestId('decide');
    expect(within(decide).getByTestId('decide-fixes_ready').textContent).toBe(
      '2 verified fixes are ready to apply',
    );
    const contradicted = within(decide).getByTestId('decide-contradicted_findings');
    expect(contradicted.textContent).toMatch(/^2 findings where a second model disagreed/);
    expect(contradicted.querySelector('a')?.getAttribute('href')).toBe(
      '/findings?verify_status=contradicted',
    );
  });

  it('hides admin-only decisions from a member and shows them to an admin', async () => {
    renderWith({ role: 'member' });
    await screen.findByTestId('decide');
    expect(screen.queryByTestId('decide-rules_to_demote')).toBeNull();
  });

  it('shows admin-only decisions to an admin', async () => {
    renderWith({ role: 'admin' });
    expect(await screen.findByTestId('decide-rules_to_demote')).toBeInTheDocument();
  });

  it('labels the open total so it cannot be mistaken for the Findings badge', async () => {
    renderWith({});
    const total = await screen.findByTestId('open-findings-total');
    expect(total.textContent).toContain('7114 open findings in total, of every kind and severity');
    expect(total.textContent).toContain('The Findings badge counts only new serious ones');
  });

  it('says plainly when nothing waits', async () => {
    renderWith({ decisions: { ...DECISIONS, decide: [] } });
    expect((await screen.findByTestId('decide-empty')).textContent).toBe(
      'Nothing is waiting on you.',
    );
  });

  it('shows the top five risks and marks the ones with a verified fix', async () => {
    renderWith({ fixes: [{ finding_id: 3 }] });
    const block = await screen.findByTestId('fix-first');
    await within(block).findByTestId('fix-first-1');
    expect(within(block).queryByTestId('fix-first-6')).toBeNull();
    expect(within(block).getByTestId('fix-ready-3').textContent).toBe('Verified fix ready');
    expect(within(block).queryByTestId('fix-ready-1')).toBeNull();
  });

  it('says what ran and what did not, per scanner', async () => {
    renderWith({});
    const block = await screen.findByTestId('coverage');
    expect(within(block).getByTestId('coverage-secrets').textContent).toBe(
      'Secretsran on 4 of 4 · 1 partly',
    );
    expect(within(block).getByTestId('coverage-semgrep').textContent).toBe(
      'Static analysis (SAST)ran on 2 of 4 · 1 failed · 1 never ran',
    );
  });

  it('says when no scanner has run yet', async () => {
    renderWith({ decisions: { ...DECISIONS, coverage: { repos: 1, scanners: [] } } });
    expect((await screen.findByTestId('coverage-empty')).textContent).toBe(
      'No scanner has run on this repository yet.',
    );
  });
});

describe('helpers', () => {
  it('splits a server href for the router', () => {
    expect(pathOf('/findings?verify_status=contradicted')).toBe('/findings');
    expect(searchOf('/findings?verify_status=contradicted')).toEqual({
      verify_status: 'contradicted',
    });
    expect(searchOf('/plans')).toEqual({});
  });

  it('writes a coverage line with only the parts that apply', () => {
    expect(
      coverageLine(
        {
          scanner_key: 'x',
          ran: 1,
          partial: 0,
          failed: 0,
          running: 1,
          never: 0,
          last_finished_at: null,
        },
        2,
      ),
    ).toBe('ran on 1 of 2 · 1 running now');
  });
});

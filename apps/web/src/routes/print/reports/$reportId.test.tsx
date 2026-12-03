import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router';
import { Route as rootRoute, type RouterContext } from '../../__root.js';
import {
  cell,
  coverScope,
  findingHref,
  measureHref,
  Route as printRoute,
  weightsLine,
} from './$reportId.js';
import { createQueryClient } from '../../../api/queryClient.js';

// Print layout (W17-26). The PDF is what a customer is handed, and the two ways
// it broke were a table row split across a page boundary and a long value in
// the last column pushed past the printable width and clipped. Neither is
// visible in a viewport test, so what is pinned is the CSS that prevents them
// on every row and cell, and that a cell never prints "[object Object]".

const LONG =
  'packages/analysis/src/gateway/providers/lmstudio/chunked-diff-retry-warmup-strategy.ts';

const DATA = {
  params: {
    type: 'code_health',
    windowDays: 30,
    snapshotAt: '2026-09-10T00:00:00.000Z',
    windowEnd: '2026-09-10T00:00:00.000Z',
  },
  sections: [
    { kind: 'summary', markdown: 'Scored 72 (B).' },
    {
      kind: 'table',
      id: 'hotspots',
      columns: ['File', 'Churn', 'Owners'],
      rows: [[LONG, 12, ['ann', 'bo']]],
    },
    {
      kind: 'score_breakdown',
      rows: [
        {
          subScore: 'ci',
          input: 'M1',
          rawValue: 0.5,
          normalized: 50,
          weight: 0.2,
          contribution: 10,
        },
      ],
    },
  ],
  appendix: {
    definitions: [{ id: 'M1', name: 'CI pass rate', formula: 'passed / total', unit: '%' }],
  },
  dataQuality: [
    { repoId: '1', repoName: 'acme/api', phase: 'live', partial: false, syncLagHours: 1 },
  ],
};

function renderPrint() {
  const queryClient = createQueryClient();
  const route = printRoute.update({
    id: '/print/reports/$reportId',
    path: '/print/reports/$reportId',
    getParentRoute: () => rootRoute,
  } as never) as never as typeof printRoute;
  const router = createRouter({
    routeTree: rootRoute.addChildren([route as never]),
    context: { queryClient } satisfies RouterContext,
    history: createMemoryHistory({ initialEntries: ['/print/reports/5'] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  delete (window as unknown as { __REPORT_DATA?: unknown }).__REPORT_DATA;
  delete (window as unknown as { __REPORT_READY?: unknown }).__REPORT_READY;
  delete (window as unknown as { __REPORT_LINK_BASE?: unknown }).__REPORT_LINK_BASE;
});

describe('print route layout (W17-26)', () => {
  it('every table row avoids a page break and every cell wraps long values', async () => {
    (window as unknown as { __REPORT_DATA: unknown }).__REPORT_DATA = DATA;
    renderPrint();
    const report = await screen.findByTestId('print-report');

    const rows = [...report.querySelectorAll('tbody tr')];
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const tr of rows) expect(tr.className).toContain('break-inside-avoid');

    const cells = [...report.querySelectorAll('tbody td')];
    expect(cells.length).toBeGreaterThan(0);
    for (const td of cells) expect(td.className).toContain('[overflow-wrap:anywhere]');

    // The long path is IN a cell, so wrapping is what stands between it and
    // the clipped last column.
    expect(cells.some((td) => td.textContent === LONG)).toBe(true);

    // A heading never sits alone at the foot of a page.
    for (const h2 of report.querySelectorAll('section h2')) {
      if (h2.closest('[data-testid="print-basis"]')) continue;
      expect(h2.className).toContain('break-after-avoid');
    }
    // The screen padding is dropped in print: the A4 body already has margins.
    expect(report.className).toContain('print:p-0');
  });

  it('names Code Health on the cover and signals ready once the content is in the DOM', async () => {
    (window as unknown as { __REPORT_DATA: unknown }).__REPORT_DATA = DATA;
    renderPrint();
    expect(await screen.findByTestId('print-title')).toHaveTextContent('Code Health');
    expect((window as unknown as { __REPORT_READY?: boolean }).__REPORT_READY).toBe(true);
  });

  it('a cell never prints [object Object]', () => {
    expect(cell(['ann', 'bo'])).toBe('ann, bo');
    expect(cell({ a: 1 })).toBe('{"a":1}');
    expect(cell(true)).toBe('yes');
    expect(cell(null)).toBe('—');
    expect(cell(1.2345)).toBe('1.23');
    (window as unknown as { __REPORT_DATA: unknown }).__REPORT_DATA = DATA;
    renderPrint();
    expect(screen.queryByText(/\[object Object\]/)).toBeNull();
  });
});

// W20-04 (UX_TODO ADM-09). The in-app viewer checked only success: any error
// read "Loading…" for ever, and a queued or failed report claimed to have "no
// stored data".
describe('in-app viewer states (W20-04)', () => {
  function answer(status: number, body: unknown) {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );
  }
  afterEach(() => vi.unstubAllGlobals());

  it('an error says so, with the request id and a way back, instead of Loading for ever', async () => {
    answer(404, { title: 'Not Found', status: 404, request_id: 'req-404' });
    renderPrint();
    expect(await screen.findByTestId('print-report-error')).toHaveTextContent('Not Found');
    expect(screen.getByTestId('print-report-error-request-id')).toHaveTextContent('req-404');
    expect(screen.getByTestId('print-back')).toBeInTheDocument();
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('a report still generating says it will update, not that it has no data', async () => {
    answer(200, { id: 5, type: 'code_health', status: 'running', error: null, data: null });
    renderPrint();
    expect(await screen.findByTestId('print-report-generating')).toHaveTextContent(
      /still generating/,
    );
    expect(screen.queryByText(/no stored data/)).toBeNull();
  });

  it('a failed report gives its reason', async () => {
    answer(200, {
      id: 5,
      type: 'code_health',
      status: 'failed',
      error: 'chromium exploded',
      data: null,
    });
    renderPrint();
    expect(await screen.findByTestId('print-report-failed')).toHaveTextContent(
      'This report failed: chromium exploded',
    );
  });
});

describe('weights and the plan hand-off (W20-09)', () => {
  afterEach(() => vi.unstubAllGlobals());
  const WEIGHTS = { activity: 0.1, reviewHygiene: 0.4, ciHealth: 0.25, delivery: 0.25 };

  it('the Basis box lists the pinned weights, or says the defaults were used (ADM-71)', async () => {
    expect(weightsLine(undefined)).toMatch(/product defaults/);
    expect(weightsLine(WEIGHTS)).toContain('review hygiene 0.40');
    (window as unknown as { __REPORT_DATA: unknown }).__REPORT_DATA = {
      ...DATA,
      params: { ...DATA.params, healthWeights: WEIGHTS },
    };
    renderPrint();
    expect(await screen.findByTestId('print-weights')).toHaveTextContent(
      'activity 0.10 · review hygiene 0.40 · CI health 0.25 · delivery 0.25',
    );
    // A printed PDF carries no button: the run is injected, not a session.
    expect(screen.queryByTestId('report-make-plan-5')).toBeNull();
  });

  it('the in-app viewer offers Make a plan with the report’s own scope (DSH-59)', async () => {
    const calls: { method: string; url: string; body?: unknown }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: unknown, init?: { method?: string; body?: string }) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ method, url, body: init?.body ? JSON.parse(init.body) : undefined });
        const body =
          method === 'POST'
            ? { id: 7, item_count: 1, reused: false, repo_ids: [3], window: '30d' }
            : {
                id: 5,
                type: 'code_health',
                status: 'ready',
                error: null,
                data: { ...DATA, params: { ...DATA.params, repoIds: ['3'] } },
              };
        return Promise.resolve(
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }),
    );
    renderPrint();
    const button = await screen.findByTestId('report-make-plan-5');
    button.click();
    await screen.findByTestId('report-plan-link-5');
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      window: '30d',
      repo_ids: [3],
      from_report_id: 5,
    });
  });
});

describe('finding rows link back to the finding (W20-15, UX_TODO X-23)', () => {
  const WITH_FINDINGS = {
    ...DATA,
    sections: [
      {
        kind: 'table',
        id: 'open_security_findings',
        columns: ['Finding #', 'Repository', 'Severity', 'Finding'],
        findingIdColumn: 0,
        rows: [[812, 'acme/api', 'critical', 'Leaked token']],
      },
    ],
  };

  it('links the id cell to /findings?finding=<id> at the public address', async () => {
    (window as unknown as { __REPORT_DATA: unknown }).__REPORT_DATA = WITH_FINDINGS;
    (window as unknown as { __REPORT_LINK_BASE: unknown }).__REPORT_LINK_BASE =
      'https://pulse.example.com/';
    renderPrint();
    const link = await screen.findByTestId('report-finding-link');
    expect(link).toHaveAttribute('href', 'https://pulse.example.com/findings?finding=812');
    expect(link).toHaveTextContent('#812');
  });

  it('uses the page origin in the app, and refuses anything that is not an id', () => {
    expect(findingHref(7)).toBe(`${window.location.origin}/findings?finding=7`);
    expect(findingHref(null)).toBeNull();
    expect(findingHref('x')).toBeNull();
  });
});

describe('measure rows link to their list (W30-17)', () => {
  const REVIEW = {
    ...DATA,
    params: { ...DATA.params, type: 'repo_review' },
    sections: [
      {
        kind: 'table',
        id: 'review_areas',
        columns: ['Area', 'Open', 'Act now', 'Raised by a model', 'First item', 'Finding #'],
        findingIdColumn: 5,
        rows: [
          ['Security', 3, 1, 0, 'SQL built from input', 41],
          ['AI slop', 0, 0, 0, 'None open', null],
        ],
        rowHrefs: ['/findings?repos=3&dimension_group=security', null],
      },
    ],
  };

  it('links the area to its findings list, and the first item to its finding', async () => {
    (window as unknown as { __REPORT_DATA: unknown }).__REPORT_DATA = REVIEW;
    (window as unknown as { __REPORT_LINK_BASE: unknown }).__REPORT_LINK_BASE =
      'https://pulse.example.com/';
    renderPrint();
    const measures = await screen.findAllByTestId('report-measure-link');
    expect(measures).toHaveLength(1);
    expect(measures[0]).toHaveAttribute(
      'href',
      'https://pulse.example.com/findings?repos=3&dimension_group=security',
    );
    expect(measures[0]).toHaveTextContent('Security');
    expect(screen.getByTestId('report-finding-link')).toHaveAttribute(
      'href',
      'https://pulse.example.com/findings?finding=41',
    );
    expect(screen.getByRole('heading', { name: 'By area' })).toBeInTheDocument();
  });

  it('links only an app path, never another site', () => {
    expect(measureHref('/repos/3/security')).toBe(`${window.location.origin}/repos/3/security`);
    expect(measureHref('//evil.example/x')).toBeNull();
    expect(measureHref('https://evil.example/x')).toBeNull();
    expect(measureHref(null)).toBeNull();
  });
});

// W20-22 (UX_TODO ADM-23): the cover names scope, workspace and author, and
// the in-app viewer has Download PDF, Print and Copy link with a note on who
// can open the link; a printed PDF carries none of it.
describe('report cover and toolbar (W20-22)', () => {
  it('says the scope by name, or all repositories', () => {
    expect(coverScope({ ...DATA, params: { ...DATA.params, repoIds: ['1'] } })).toBe('acme/api');
    expect(coverScope(DATA)).toBe('All repositories');
  });

  it('prints workspace and author on the cover, with no toolbar in a print run', async () => {
    (window as unknown as { __REPORT_DATA: unknown }).__REPORT_DATA = {
      ...DATA,
      params: { ...DATA.params, workspaceName: 'Acme', generatedBy: 'ada' },
    };
    renderPrint();
    expect(await screen.findByTestId('print-workspace')).toHaveTextContent('Acme');
    expect(screen.getByTestId('print-author')).toHaveTextContent('ada');
    expect(screen.getByTestId('print-scope')).toHaveTextContent('All repositories');
    expect(screen.queryByTestId('report-toolbar')).toBeNull();
  });

  it('the in-app viewer offers Download PDF, Print and Copy link', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({
              id: 5,
              type: 'code_health',
              status: 'ready',
              error: null,
              has_pdf: true,
              generated_by: 'bo',
              data: DATA,
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        ),
      ),
    );
    renderPrint();
    expect(await screen.findByTestId('report-toolbar-pdf')).toHaveAttribute(
      'href',
      '/api/v1/reports/5/download',
    );
    expect(screen.getByTestId('report-toolbar-print')).toBeInTheDocument();
    expect(screen.getByTestId('report-toolbar-note')).toHaveTextContent(
      'needs a RepoPulse account in this workspace',
    );
    // An older report with no author in its params falls back to the row's.
    expect(screen.getByTestId('print-author')).toHaveTextContent('bo');
  });
});

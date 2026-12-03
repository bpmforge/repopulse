import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FindingGroupsPanel,
  GROUP_THRESHOLD,
  effectiveGroupBy,
  groupLabel,
  type FindingGroupsResponse,
} from './FindingGroups.js';

// W25-14: findings rolled up by rule and folder.

const GROUPS: FindingGroupsResponse = {
  by: 'rule',
  total: 9120,
  groups: [
    { key: 'bpm-perf-n-plus-one', count: 9000, model: 0 },
    { key: 'none', count: 85, model: 85 },
  ],
  rest: { groups: 3, count: 35, model: 0 },
};

function renderPanel(onShowGroup = vi.fn(), onOpen = vi.fn(), onUngroup = vi.fn()) {
  const calls: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      const body = url.includes('/findings/groups')
        ? GROUPS
        : {
            items: Array.from({ length: 12 }, (_, i) => ({
              id: 100 + i,
              title: `finding ${i}`,
              file: `src/f${i}.ts`,
              repo: { id: 1, org: 'acme', name: 'saleor' },
            })),
            next_cursor: null,
            total: 85,
          };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FindingGroupsPanel
        by="rule"
        query={{ status: 'active', found_by: 'model' }}
        onShowGroup={onShowGroup}
        onOpen={onOpen}
        onUngroup={onUngroup}
      />
    </QueryClientProvider>,
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('effectiveGroupBy', () => {
  it('opens a large list grouped by rule, a small one flat', () => {
    expect(effectiveGroupBy(undefined, GROUP_THRESHOLD + 1, false)).toBe('rule');
    expect(effectiveGroupBy(undefined, GROUP_THRESHOLD, false)).toBe('none');
    expect(effectiveGroupBy(undefined, undefined, false)).toBe('none');
  });

  it('lets an explicit choice win, and lists a group that is already narrowed', () => {
    expect(effectiveGroupBy('none', 50_000, false)).toBe('none');
    expect(effectiveGroupBy('folder', 10, false)).toBe('folder');
    expect(effectiveGroupBy('rule', 50_000, true)).toBe('none');
  });
});

describe('groupLabel', () => {
  it('names the special groups in words', () => {
    expect(groupLabel('rule', 'none')).toBe('No rule (model-raised or tool findings)');
    expect(groupLabel('folder', '.')).toBe('Repository root');
    expect(groupLabel('folder', '-')).toBe('No file');
    expect(groupLabel('folder', 'apps/api')).toBe('apps/api/');
  });
});

describe('FindingGroupsPanel', () => {
  it('asks for the groups under the list filters, model-assisted chip included', async () => {
    const calls = renderPanel();
    await screen.findByTestId('group-bpm-perf-n-plus-one');
    const url = calls.find((c) => c.includes('/findings/groups'))!;
    expect(url).toContain('by=rule');
    expect(url).toContain('found_by=model');
  });

  it('shows counts with the model-assisted share, and says the total matches', async () => {
    renderPanel();
    expect((await screen.findByTestId('group-count-bpm-perf-n-plus-one')).textContent).toBe(
      '9,000',
    );
    expect(screen.getByTestId('group-model-none').textContent).toBe('85 model-assisted');
    expect(screen.queryByTestId('group-model-bpm-perf-n-plus-one')).toBeNull();
    expect(screen.getByTestId('groups-total').textContent).toContain(
      '9,120 findings in 5 groups, the same total as the ungrouped list',
    );
    expect(screen.getByTestId('groups-rest').textContent).toContain(
      '3 smaller groups hold the other 35 findings',
    );
  });

  it('opens a group to its first rows, then to the whole list filtered to it', async () => {
    const onShowGroup = vi.fn();
    const onOpen = vi.fn();
    const calls = renderPanel(onShowGroup, onOpen);
    const group = await screen.findByTestId('group-none');
    const toggle = within(group).getAllByRole('button')[0]!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    const rows = await screen.findByTestId('group-rows-none');
    expect(calls.some((c) => c.includes('/findings?') && c.includes('rule_id=none'))).toBe(true);
    // A peek, not the page: ten rows, then the way to all of them.
    await within(rows).findByText('finding 0');
    expect(within(rows).getAllByRole('listitem')).toHaveLength(10);
    fireEvent.click(within(rows).getByText('finding 0'));
    expect(onOpen).toHaveBeenCalledWith(100);
    fireEvent.click(screen.getByTestId('group-show-all-none'));
    expect(onShowGroup).toHaveBeenCalledWith({ rule_id: 'none' });
  });

  it('goes back to the flat list on request', async () => {
    const onUngroup = vi.fn();
    renderPanel(vi.fn(), vi.fn(), onUngroup);
    fireEvent.click(await screen.findByTestId('groups-ungroup'));
    expect(onUngroup).toHaveBeenCalled();
  });
});

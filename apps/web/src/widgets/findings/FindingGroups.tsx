import { useState } from 'react';
import { WidgetFrame, frameState } from '../../components/index.js';
import { useApiQuery } from '../../api/useApiQuery.js';
import type { Finding } from './contracts.js';

// Findings rolled up by rule or folder (W25-14).
//
// On a large repository the flat list is pages of one rule firing on every
// file, and the model-assisted findings (85 of 35,010 on saleor) sit somewhere
// on page 300. Grouped, the first screen is "this rule, 9,000 times" with the
// model-assisted count beside each group. Every group opens to its rows (the
// first page inline, then the whole list filtered to that group), and the
// groups add up to the list's total, which the panel says.

export type GroupBy = 'rule' | 'folder' | 'none';

/** Above this many matching findings the list opens grouped by rule. */
export const GROUP_THRESHOLD = 1000;

/** Rows shown inside an opened group before "Show all … in the list". */
const PEEK = 10;

export interface FindingGroup {
  key: string;
  count: number;
  model: number;
}

/** Mirrors FindingGroups in apps/api/src/routes/findings/groups.ts. */
export interface FindingGroupsResponse {
  by: 'rule' | 'folder';
  total: number;
  groups: FindingGroup[];
  rest: { groups: number; count: number; model: number };
}

/**
 * The grouping in force. An explicit choice in the URL wins; otherwise a list
 * over the threshold opens grouped by rule, unless it is already narrowed to
 * one group or to named findings (a group's own rows are a list, not groups).
 */
export function effectiveGroupBy(
  chosen: GroupBy | undefined,
  total: number | undefined,
  narrowed: boolean,
): GroupBy {
  if (narrowed) return 'none';
  if (chosen) return chosen;
  return total !== undefined && total > GROUP_THRESHOLD ? 'rule' : 'none';
}

/** A group's key in words. */
export function groupLabel(by: 'rule' | 'folder', key: string): string {
  if (by === 'rule') return key === 'none' ? 'No rule (model-raised or tool findings)' : key;
  if (key === '.') return 'Repository root';
  if (key === '-') return 'No file';
  return `${key}/`;
}

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

function GroupRows({
  by,
  group,
  query,
  onOpen,
  onShowAll,
}: {
  by: 'rule' | 'folder';
  group: FindingGroup;
  query: Record<string, string>;
  onOpen: (id: number) => void;
  onShowAll: () => void;
}) {
  const filter = by === 'rule' ? { rule_id: group.key } : { folder: group.key };
  const { data, isLoading } = useApiQuery<{ items: Finding[] }>({
    endpoint: '/findings',
    query: { ...query, ...filter },
  });
  const items = (data?.items ?? []).slice(0, PEEK);
  return (
    <div className="flex flex-col gap-2 pb-3 pl-4" data-testid={`group-rows-${group.key}`}>
      {isLoading && <p className="text-sm text-fg-muted">Loading…</p>}
      <ul className="flex flex-col gap-1 text-sm">
        {items.map((f) => (
          <li key={f.id}>
            <button
              type="button"
              className="min-h-10 text-left underline underline-offset-2"
              onClick={() => onOpen(f.id)}
            >
              {f.title}
            </button>
            <span className="text-fg-muted">
              {' '}
              · {f.repo.name}
              {f.file ? ` · ${f.file}` : ''}
            </span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="inline-flex h-10 w-fit items-center rounded-md border border-border px-3 hover:border-accent"
        onClick={onShowAll}
        data-testid={`group-show-all-${group.key}`}
      >
        Show all {plural(group.count, 'finding', 'findings')} in the list
      </button>
    </div>
  );
}

export function FindingGroupsPanel({
  by,
  query,
  onShowGroup,
  onOpen,
  onUngroup,
}: {
  by: 'rule' | 'folder';
  /** The list's own filters, so the groups count what the list counts. */
  query: Record<string, string>;
  /** Narrow the list to one group (`rule_id` or `folder`). */
  onShowGroup: (filter: { rule_id: string } | { folder: string }) => void;
  onOpen: (id: number) => void;
  /** Back to the flat list. */
  onUngroup: () => void;
}) {
  const { data, isLoading, isError, error, refetch } = useApiQuery<FindingGroupsResponse>({
    endpoint: '/findings/groups',
    query: { ...query, by },
  });
  const [open, setOpen] = useState<string | null>(null);
  const groups = data?.groups ?? [];

  return (
    <WidgetFrame
      title={by === 'rule' ? 'Findings by rule' : 'Findings by folder'}
      state={frameState({ isLoading, isError, isEmpty: data !== undefined && groups.length === 0 })}
      {...(error ? { errorMessage: error.message, error } : {})}
      onRetry={() => void refetch()}
      emptyMessage="No findings match these filters."
      testId="finding-groups"
    >
      {data && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-fg-muted" data-testid="groups-total">
            {plural(data.total, 'finding', 'findings')} in{' '}
            {plural(data.groups.length + data.rest.groups, 'group', 'groups')}, the same total as
            the ungrouped list.
          </p>
          <button
            type="button"
            className="inline-flex h-10 items-center rounded-md border border-border px-3 text-sm hover:border-accent"
            onClick={onUngroup}
            data-testid="groups-ungroup"
          >
            Show as a list
          </button>
        </div>
      )}
      <ul className="flex flex-col divide-y divide-border">
        {groups.map((g) => {
          const isOpen = open === g.key;
          return (
            <li key={g.key} data-testid={`group-${g.key}`}>
              <button
                type="button"
                aria-expanded={isOpen}
                className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left"
                onClick={() => setOpen(isOpen ? null : g.key)}
              >
                <span className="min-w-0 truncate font-medium">{groupLabel(by, g.key)}</span>
                <span className="flex shrink-0 items-center gap-3 text-sm text-fg-muted">
                  {g.model > 0 && (
                    <span className="text-fg" data-testid={`group-model-${g.key}`}>
                      {plural(g.model, 'model-assisted', 'model-assisted')}
                    </span>
                  )}
                  <span className="tabular-nums" data-testid={`group-count-${g.key}`}>
                    {g.count.toLocaleString()}
                  </span>
                </span>
              </button>
              {isOpen && (
                <GroupRows
                  by={by}
                  group={g}
                  query={query}
                  onOpen={onOpen}
                  onShowAll={() =>
                    onShowGroup(by === 'rule' ? { rule_id: g.key } : { folder: g.key })
                  }
                />
              )}
            </li>
          );
        })}
      </ul>
      {data && data.rest.groups > 0 && (
        <p className="mt-3 text-sm text-fg-muted" data-testid="groups-rest">
          {plural(data.rest.groups, 'smaller group', 'smaller groups')} hold the other{' '}
          {plural(data.rest.count, 'finding', 'findings')}
          {data.rest.model > 0 ? ` (${data.rest.model.toLocaleString()} model-assisted)` : ''}.
          Narrow the filters, or turn grouping off, to list them.
        </p>
      )}
    </WidgetFrame>
  );
}

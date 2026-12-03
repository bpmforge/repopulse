import { useState } from 'react';
import { WidgetFrame, frameState } from '../../components/index.js';
import { useApiQuery } from '../../api/useApiQuery.js';

// Settings -> Models -> calls and tokens per step (W30-12).
//
// Every model call is logged with the step that asked for it (first look,
// judge, CVE check, slop judgement, fix, verify, pull request review), its
// tokens and its time. This is where an admin sees which step their model
// budget goes to. A provider that reports no usage shows "not reported", never
// 0: zero would read as "measured, and free".

interface StepUsage {
  step: string;
  label: string;
  calls: number;
  failed: number;
  tokens_in: number | null;
  tokens_out: number | null;
  calls_without_usage: number;
  duration_ms: number;
}
interface UsageResponse {
  days: number;
  windows: number[];
  steps: StepUsage[];
}

const WINDOWS = [1, 7, 30, 90] as const;

export const compact = (n: number): string =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(1)}M`
    : n >= 1000
      ? `${Math.round(n / 1000)}k`
      : String(n);

/** "12k", or "not reported" when no call of the step reported usage. */
export function tokenLabel(n: number | null): string {
  return n === null ? 'not reported' : compact(n);
}

export function durationLabel(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${(m / 60).toFixed(1)} h`;
}

export function ModelUsage() {
  const [days, setDays] = useState<number>(7);
  const query = useApiQuery<UsageResponse>({
    endpoint: '/admin/models/usage',
    query: { days: String(days) },
  });
  const steps = query.data?.steps ?? [];
  return (
    <WidgetFrame
      title="Calls and tokens by step"
      state={frameState({
        isLoading: query.isLoading,
        isError: query.isError,
        isEmpty: query.data !== undefined && steps.length === 0,
      })}
      {...(query.error ? { errorMessage: query.error.message } : {})}
      onRetry={() => void query.refetch()}
      emptyMessage={`No model calls in the last ${days === 1 ? 'day' : `${days} days`}.`}
    >
      <div className="flex flex-col gap-2" data-testid="model-usage">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm text-fg-muted" htmlFor="model-usage-window">
            Window
          </label>
          <select
            id="model-usage-window"
            data-testid="model-usage-window"
            className="rounded-sm border border-border bg-surface-2 px-2 py-1 text-sm"
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {WINDOWS.map((d) => (
              <option key={d} value={d}>
                {d === 1 ? 'Last day' : `Last ${d} days`}
              </option>
            ))}
          </select>
        </div>
        <div className="overflow-x-auto">
          <table
            className="table-plain w-full min-w-[32rem] text-sm"
            data-testid="model-usage-table"
          >
            <caption className="sr-only">Model calls and tokens per step</caption>
            <thead>
              <tr className="text-left text-xs text-fg-muted">
                <th scope="col">Step</th>
                <th scope="col" className="text-right">
                  Calls
                </th>
                <th scope="col" className="text-right">
                  Tokens in
                </th>
                <th scope="col" className="text-right">
                  Tokens out
                </th>
                <th scope="col" className="text-right">
                  Time
                </th>
              </tr>
            </thead>
            <tbody>
              {steps.map((s) => (
                <tr
                  key={s.step}
                  className="border-t border-border"
                  data-testid={`model-usage-${s.step}`}
                >
                  <td className="py-1">
                    {s.label}
                    {s.failed > 0 ? (
                      <span className="block text-xs text-fg-muted">{s.failed} failed</span>
                    ) : null}
                  </td>
                  <td className="py-1 text-right tabular-nums text-xs">{s.calls}</td>
                  <td
                    className="py-1 text-right tabular-nums text-xs"
                    data-testid={`model-usage-in-${s.step}`}
                  >
                    {s.tokens_in === null ? (
                      <span className="text-fg-muted">{tokenLabel(null)}</span>
                    ) : (
                      tokenLabel(s.tokens_in)
                    )}
                    {s.tokens_in !== null && s.calls_without_usage > 0 ? (
                      <span className="block text-xs text-fg-muted">
                        {s.calls_without_usage} not reported
                      </span>
                    ) : null}
                  </td>
                  <td className="py-1 text-right tabular-nums text-xs">
                    {s.tokens_out === null ? (
                      <span className="text-fg-muted">{tokenLabel(null)}</span>
                    ) : (
                      tokenLabel(s.tokens_out)
                    )}
                  </td>
                  <td className="py-1 text-right tabular-nums text-xs">
                    {durationLabel(s.duration_ms)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </WidgetFrame>
  );
}

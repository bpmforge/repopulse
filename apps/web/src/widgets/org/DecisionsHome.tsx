import { Link } from '@tanstack/react-router';
import { WidgetFrame, frameState } from '../../components/index.js';
import { RiskBandChip } from '../../components/risk/RiskBandChip.js';
import { useApiQuery } from '../../api/useApiQuery.js';
import { useReadyFixes } from '../findings/ReadyFixes.js';
import { dimensionLabel } from '../findings/contracts.js';
import type { TopRisksResponse } from '../risk/contracts.js';
import { withRepos } from '../scopeRepos.js';
import type { MeContext } from './contracts.js';

// The decisions-first Overview (W30-16, PRODUCT_REVIEW_2026-12-01 "How it
// looks"). The tour's Overview led with absence: five KPI tiles saying "not
// measured", a table of 0.00 rows, three red scores. These three blocks lead
// instead with what a person can act on:
//
//   Decide     — what is waiting on a person (GET /org/decisions, plus the
//                verified fixes GET /patches/ready lists);
//   Fix first  — the risk engine's top five (GET /risk/top), each marked when
//                a verified fix is ready;
//   Coverage   — each scanner's latest run per repository: what ran, what
//                failed, what never ran.
//
// It renders and counts; it ranks nothing. The ranking is the risk engine's,
// the counts are the server's.

export interface DecisionItem {
  key: string;
  count: number;
  label: string;
  href: string;
  admin_only: boolean;
}

export interface ScannerCoverage {
  scanner_key: string;
  ran: number;
  partial: number;
  failed: number;
  running: number;
  never: number;
  last_finished_at: string | null;
}

/** Mirrors `DecisionsResponse` in apps/api/src/routes/org/decisions.ts. */
export interface DecisionsResponse {
  decide: DecisionItem[];
  open_findings: number;
  coverage: { repos: number; scanners: ScannerCoverage[] };
  generated_at: string;
}

/** Scanner keys in words; an unknown key falls back to its own words. */
const SCANNER_LABEL: Record<string, string> = {
  secrets: 'Secrets',
  dependency: 'Dependencies',
  dependency_cve: 'Known vulnerabilities (CVE)',
  semgrep: 'Static analysis (SAST)',
  opengrep: 'Static analysis (SAST)',
  iac: 'Infrastructure as code',
  container_image: 'Container images',
  slopsquat: 'Package name checks',
  owasp_web: 'OWASP web checks',
  anti_slop: 'AI slop (scanner)',
  logging_hygiene: 'Logging',
  performance: 'Performance',
  code_health_tools: 'Code health',
  analysis: 'AI review',
  ai_review: 'AI review (whole repository)',
};

export function scannerLabel(key: string): string {
  return SCANNER_LABEL[key] ?? dimensionLabel(key);
}

const FIX_FIRST = 5;

/** One scanner's line in words, e.g. "ran on 3 of 4 · 1 failed". */
export function coverageLine(s: ScannerCoverage, repos: number): string {
  const parts = [`ran on ${s.ran + s.partial} of ${repos}`];
  if (s.partial > 0) parts.push(`${s.partial} partly`);
  if (s.failed > 0) parts.push(`${s.failed} failed`);
  if (s.running > 0) parts.push(`${s.running} running now`);
  if (s.never > 0) parts.push(`${s.never} never ran`);
  return parts.join(' · ');
}

/** The server's href, split for the router: path, then its query as an object. */
export function pathOf(href: string): string {
  return href.split('?')[0] ?? href;
}
export function searchOf(href: string): Record<string, string> {
  const q = href.split('?')[1];
  return q ? Object.fromEntries(new URLSearchParams(q)) : {};
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function DecideBlock({
  data,
  fixesReady,
  isAdmin,
}: {
  data: DecisionsResponse;
  fixesReady: number;
  isAdmin: boolean;
}) {
  const items = data.decide.filter((d) => !d.admin_only || isAdmin);
  return (
    <section aria-labelledby="decide-heading" className="flex flex-col gap-2" data-testid="decide">
      <h3 id="decide-heading" className="text-sm font-semibold">
        Decide
      </h3>
      {fixesReady === 0 && items.length === 0 ? (
        <p className="text-sm text-fg-muted" data-testid="decide-empty">
          Nothing is waiting on you.
        </p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {fixesReady > 0 && (
            <li data-testid="decide-fixes_ready">
              <Link to="/findings" className="underline underline-offset-2">
                <span className="font-semibold tabular-nums">{fixesReady}</span>{' '}
                {fixesReady === 1 ? 'verified fix is' : 'verified fixes are'} ready to apply
              </Link>
            </li>
          )}
          {items.map((d) => (
            <li key={d.key} data-testid={`decide-${d.key}`}>
              <Link
                to={pathOf(d.href) as never}
                search={searchOf(d.href) as never}
                className="underline underline-offset-2"
              >
                <span className="font-semibold tabular-nums">{d.count}</span> {d.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {/* The Overview's total and the Findings badge count different things;
          each says which (review: "7,114 open" beside a badge of 603). */}
      <p className="text-sm text-fg-muted" data-testid="open-findings-total">
        {plural(data.open_findings, 'open finding', 'open findings')} in total, of every kind and
        severity. The Findings badge counts only new serious ones since you last opened the inbox.
      </p>
    </section>
  );
}

function FixFirstBlock({
  risks,
  ready,
}: {
  risks: TopRisksResponse | undefined;
  ready: ReadonlySet<number>;
}) {
  const items = (risks?.items ?? []).slice(0, FIX_FIRST);
  return (
    <section
      aria-labelledby="fix-first-heading"
      className="flex flex-col gap-2"
      data-testid="fix-first"
    >
      <h3 id="fix-first-heading" className="text-sm font-semibold">
        Fix first
      </h3>
      {items.length === 0 ? (
        <p className="text-sm text-fg-muted" data-testid="fix-first-empty">
          No priced findings yet. Findings are priced after a scan; an empty list means nothing is
          priced yet, not that there is no risk.
        </p>
      ) : (
        <ol className="flex flex-col gap-2 text-sm">
          {items.map((item) => (
            <li key={item.finding_id} className="flex flex-col gap-0.5">
              <div className="flex min-w-0 items-center gap-2">
                <RiskBandChip band={item.risk_band} testId={`fix-first-band-${item.finding_id}`} />
                <Link
                  to="/repos/$repoId/findings"
                  params={{ repoId: String(item.repo.id) }}
                  search={{ finding: item.finding_id } as never}
                  className="truncate underline underline-offset-2"
                  data-testid={`fix-first-${item.finding_id}`}
                >
                  {item.title}
                </Link>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                <span className="truncate">
                  {item.repo.name}
                  {item.file ? ` · ${item.file}` : ''}
                </span>
                {ready.has(item.finding_id) && (
                  <span
                    className="rounded border border-ok px-2 py-0.5 font-medium text-ok"
                    data-testid={`fix-ready-${item.finding_id}`}
                  >
                    Verified fix ready
                  </span>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function CoverageBlock({ data }: { data: DecisionsResponse }) {
  const { scanners, repos } = data.coverage;
  return (
    <section
      aria-labelledby="coverage-heading"
      className="flex flex-col gap-2"
      data-testid="coverage"
    >
      <h3 id="coverage-heading" className="text-sm font-semibold">
        Coverage
      </h3>
      {scanners.length === 0 ? (
        <p className="text-sm text-fg-muted" data-testid="coverage-empty">
          No scanner has run on {repos === 1 ? 'this repository' : `these ${repos} repositories`}{' '}
          yet.
        </p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {scanners.map((s) => (
            <li
              key={s.scanner_key}
              className="flex flex-wrap items-baseline justify-between gap-x-2"
              data-testid={`coverage-${s.scanner_key}`}
            >
              <span className={s.failed > 0 ? 'font-medium text-crit' : ''}>
                {scannerLabel(s.scanner_key)}
              </span>
              <span className="text-xs text-fg-muted">{coverageLine(s, repos)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function DecisionsHome({ repos }: { repos?: string | undefined }) {
  const decisions = useApiQuery<DecisionsResponse>({
    endpoint: '/org/decisions',
    query: withRepos({}, repos),
  });
  const risks = useApiQuery<TopRisksResponse>({
    endpoint: '/risk/top',
    query: withRepos({}, repos),
  });
  const fixes = useReadyFixes(repos);
  const { data: me } = useApiQuery<MeContext>({ endpoint: '/me/context' });

  const ready = new Set((fixes.data?.items ?? []).map((f) => f.finding_id));
  const state = frameState({
    isLoading: decisions.isLoading,
    isError: decisions.isError,
    isEmpty: false,
  });

  return (
    <WidgetFrame
      title="What needs you"
      state={state}
      onRetry={() => void decisions.refetch()}
      {...(decisions.error
        ? { errorMessage: decisions.error.message, error: decisions.error }
        : {})}
      testId="decisions-home"
    >
      {decisions.data && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <DecideBlock
            data={decisions.data}
            fixesReady={ready.size}
            isAdmin={me?.role === 'admin'}
          />
          <FixFirstBlock risks={risks.data} ready={ready} />
          <CoverageBlock data={decisions.data} />
        </div>
      )}
    </WidgetFrame>
  );
}

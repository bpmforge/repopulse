import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../../api/queryClient.js';
import { ScannerStatusList, ScanToolingNote } from './ScannerStatusList.js';
import { SCANNER_STATE_LABEL, type ScannerStatus } from './contracts.js';

// The Security tab's honest half (W8-10, NFR-15).

const scanner = (over: Partial<ScannerStatus> = {}): ScannerStatus => ({
  key: 'secrets',
  display_name: 'Secrets',
  registered: true,
  enabled: true,
  state: 'ok',
  last_run_at: '2026-08-19T00:00:00.000Z',
  last_run_status: 'succeeded',
  error: null,
  scanner_version: 'secrets.v1',
  validation_funnel: null,
  open_findings: 0,
  ...over,
});

describe('scanner coverage table', () => {
  it('shows a DASH, not a zero, for a scanner that has never looked', () => {
    // A zero is a claim. "0 open findings" from a scanner nobody enabled is
    // the sentence this whole screen exists to avoid printing.
    render(
      <ScannerStatusList
        scanners={[
          scanner({ key: 'off', state: 'not_enabled', enabled: false, open_findings: 0 }),
          scanner({ key: 'new', state: 'never_run', open_findings: 0 }),
        ]}
      />,
    );
    const off = screen.getByTestId('scanner-row-off');
    const never = screen.getByTestId('scanner-row-new');
    expect(off.textContent).toContain('—');
    expect(never.textContent).toContain('—');
    expect(off.textContent).toContain(SCANNER_STATE_LABEL.not_enabled);
    expect(never.textContent).toContain(SCANNER_STATE_LABEL.never_run);
  });

  it('shows a real zero for a scanner that RAN and found nothing', () => {
    render(<ScannerStatusList scanners={[scanner({ state: 'ok', open_findings: 0 })]} />);
    const row = screen.getByTestId('scanner-row-secrets');
    expect(row.textContent).toContain('0');
    expect(screen.getByTestId('scanner-state-secrets').textContent).toBe(SCANNER_STATE_LABEL.ok);
  });

  it('does not put a tick on a run that scanned nothing (W16-31)', () => {
    // The state W16-28 created rows for. "✓ ran clean" on a sweep with no
    // commits in range is a measurement claimed for work that did not happen,
    // and the sentence underneath was contradicting the label above it.
    render(
      <ScannerStatusList
        scanners={[
          scanner({
            state: 'nothing_scanned',
            open_findings: 0,
            error: 'No commits in range to sweep — nothing was scanned.',
          }),
        ]}
      />,
    );
    const label = screen.getByTestId('scanner-state-secrets').textContent ?? '';
    expect(label).toBe(SCANNER_STATE_LABEL.nothing_scanned);
    expect(label).not.toContain('✓');
    expect(label).not.toContain('clean');
    // A dash, like the other states where nobody looked: a zero here would be
    // the same claim in the count column.
    expect(screen.getByTestId('scanner-row-secrets').textContent).toContain('—');
    expect(screen.getByTestId('scanner-error-secrets').textContent).toContain(
      'nothing was scanned',
    );
  });

  it('shows a scan in flight as running, with a dash for its count (W16-38)', () => {
    render(<ScannerStatusList scanners={[scanner({ state: 'running', open_findings: 0 })]} />);
    expect(screen.getByTestId('scanner-state-secrets').textContent).toBe(
      SCANNER_STATE_LABEL.running,
    );
    // Not a tick, and not a zero: there is no result yet to describe.
    expect(screen.getByTestId('scanner-state-secrets').textContent).not.toContain('✓');
    expect(screen.getByTestId('scanner-row-secrets').textContent).toContain('—');
  });

  it('says an interrupted scan was interrupted, not that it is running (W16-39)', () => {
    render(<ScannerStatusList scanners={[scanner({ state: 'stale', open_findings: 0 })]} />);
    const label = screen.getByTestId('scanner-state-secrets').textContent ?? '';
    expect(label).toBe(SCANNER_STATE_LABEL.stale);
    expect(label).toContain('never finished');
    expect(label).not.toContain('running now');
    expect(screen.getByTestId('scanner-row-secrets').textContent).toContain('—');
  });

  it('says how many findings were rejected, not just that some were (W16-38)', () => {
    render(
      <ScannerStatusList
        scanners={[
          scanner({
            state: 'all_rejected',
            open_findings: 0,
            validation_funnel: { proposed: 4, rejected: 4, created: 0 },
          }),
        ]}
      />,
    );
    const label = screen.getByTestId('scanner-state-secrets').textContent ?? '';
    expect(label).toBe(SCANNER_STATE_LABEL.all_rejected);
    expect(label).not.toContain('✓');
    const note = screen.getByTestId('scanner-rejected-secrets').textContent ?? '';
    expect(note).toContain('4 findings');
    expect(note).toContain('not a clean repository');
    // A dash, not a zero: the count column must not make the claim the label
    // just refused.
    expect(screen.getByTestId('scanner-row-secrets').textContent).toContain('—');
  });

  it('says why a dependency scan asked no second opinion (W27-32)', () => {
    render(
      <ScannerStatusList
        scanners={[
          scanner({
            key: 'dependency_cve',
            second_opinion_note: 'this repository is not opted in to Tier 3.',
          }),
        ]}
      />,
    );
    expect(screen.getByTestId('scanner-second-opinion-dependency_cve')).toHaveTextContent(
      'No second opinion on these CVEs: this repository is not opted in to Tier 3.',
    );
  });

  it('says a partial run is partial — an unflagged one reads as clean', () => {
    render(<ScannerStatusList scanners={[scanner({ state: 'partial', open_findings: 3 })]} />);
    expect(screen.getByTestId('scanner-state-secrets').textContent).toContain('incomplete');
  });

  it('says what to DO about a missing scan image, not just that it failed (W16-11)', () => {
    // F16: a screen that states a tool is missing and stops there has told
    // someone their scan failed and left them to guess. The scanners run in a
    // sandbox image, and one command builds it.
    render(
      <ScannerStatusList scanners={[scanner({ state: 'error', error: 'spawn podman ENOENT' })]} />,
    );
    const fix = screen.getByTestId('scanner-fix-secrets');
    expect(fix.textContent).toContain('Containerfile.scan');
    expect(fix.textContent).toContain('deploy/up.sh');
    // The scanner's own words are still there — the guidance is added, never
    // substituted for the error.
    expect(screen.getByTestId('scanner-error-secrets').textContent).toContain(
      'spawn podman ENOENT',
    );
  });

  it('recognises the shapes a missing image ACTUALLY produces (W16-11)', () => {
    // Observed by running the demo against SCAN_IMAGE pointed at an image that
    // does not exist. The first heuristic matched neither of these, so the rows
    // that most needed the build command were the ones that did not get it.
    for (const error of [
      'dependency_cruiser: exit 125',
      'perf pack run failed: opengrep produced no output',
    ]) {
      const { unmount } = render(
        <ScannerStatusList scanners={[scanner({ state: 'error', error })]} />,
      );
      expect(screen.getByTestId('scanner-fix-secrets').textContent, error).toContain(
        'Containerfile.scan',
      );
      unmount();
    }
  });

  it('does NOT offer the image command for a failure that is not about tools', () => {
    render(
      <ScannerStatusList scanners={[scanner({ state: 'error', error: 'ciphertext too short' })]} />,
    );
    expect(screen.queryByTestId('scanner-fix-secrets')).toBeNull();
  });

  it('an unregistered scanner is "not in this build", not "(not installed)" (W16-11)', () => {
    // "(not installed)" read as a missing TOOL — something you could go and
    // install — and for these rows it never was.
    render(<ScannerStatusList scanners={[scanner({ registered: false })]} />);
    const row = screen.getByTestId('scanner-row-secrets');
    expect(row.textContent).toContain('not in this build');
    expect(row.textContent).not.toContain('not installed');
  });

  it('offers the DATABASE command, not the image one, for a stale vuln db (W16-36)', () => {
    // The first real dependency scan failed with grype's own words: "the
    // vulnerability database was built 1 week ago (max allowed age is 5
    // days)". That needs deploy/scan-db-sync.sh, not a rebuild of the image —
    // and the image deliberately cannot carry a database, because a baked-in
    // copy would ship stale and look current.
    render(
      <ScannerStatusList
        scanners={[
          scanner({
            state: 'error',
            error:
              'grype exited 1: failed to load vulnerability db: the vulnerability database was built 1 week ago (max allowed age is 5 days)',
          }),
        ]}
      />,
    );
    expect(screen.getByTestId('scanner-db-secrets').textContent).toContain('scan-db-sync.sh');
    // And NOT both at once: two commands under one error is a reader guessing.
    expect(screen.queryByTestId('scanner-fix-secrets')).toBeNull();
  });

  it('prints the failure verbatim, so "why is this red" needs no log search', () => {
    render(
      <ScannerStatusList
        scanners={[scanner({ state: 'error', error: 'archive request returned 404' })]}
      />,
    );
    expect(screen.getByTestId('scanner-error-secrets').textContent).toBe(
      'archive request returned 404',
    );
  });

  it('keeps a documented-but-absent scanner visible', () => {
    // Hiding it would make its absence look deliberate. The WORDING changed in
    // W16-11 — "(not installed)" implied a tool you could go and install, and
    // it never was one — but the row still has to be there.
    render(<ScannerStatusList scanners={[scanner({ key: 'iac', registered: false })]} />);
    expect(screen.getByTestId('scanner-row-iac').textContent).toContain('not in this build');
  });

  it('states each state in WORDS, never colour alone (UX_SPEC §7)', () => {
    for (const label of Object.values(SCANNER_STATE_LABEL)) {
      expect(label.replace(/[○·✓✕!]/g, '').trim().length).toBeGreaterThan(3);
    }
  });
});

// What the sandbox can run, stated (W17-27, acceptance 3).
describe('scan tooling note', () => {
  const tooling = {
    vuln_db: {
      present: true,
      schema: '6',
      builtAt: '2026-08-20T00:15:42Z',
      ageDays: 21,
      maxAgeDays: 5,
      stale: true,
      source: null,
      reason: null,
    },
    scan_tools: ['opengrep', 'grype'],
    unsupported_tools: [{ tool: 'govulncheck', reason: 'Not in the scan image.' }],
  };

  it('says a stale database WILL fail the CVE scan, with the age and the fix', () => {
    render(<ScanToolingNote tooling={tooling} />);
    const db = screen.getByTestId('vuln-db-status');
    expect(db.textContent).toContain('21 days old');
    expect(db.textContent).toContain('stale');
    expect(db.textContent).toContain('scan-db-sync');
    expect(db.getAttribute('data-stale')).toBe('true');
  });

  it('says a missing database is not a clean bill of health', () => {
    render(
      <ScanToolingNote
        tooling={{
          ...tooling,
          vuln_db: {
            ...tooling.vuln_db,
            present: false,
            stale: null,
            ageDays: null,
            builtAt: null,
            reason: 'no vulnerability database at /x — run deploy/scan-db-sync.sh',
          },
        }}
      />,
    );
    const db = screen.getByTestId('vuln-db-status');
    expect(db.textContent).toContain('not synced');
    expect(db.textContent).toContain('not a clean bill of health');
  });

  it('lists the unsupported tools by name, each carrying its reason', () => {
    render(<ScanToolingNote tooling={tooling} />);
    const list = screen.getByTestId('unsupported-tools');
    expect(list.textContent).toContain('govulncheck');
    expect(screen.getByTitle('Not in the scan image.').textContent).toBe('govulncheck');
  });
});

describe('coverage order (W20-13, FND-31)', () => {
  it('lists problem states first, then alphabetically, and counts them', () => {
    render(
      <ScannerStatusList
        scanners={[
          scanner({ key: 'a', display_name: 'Alpha', state: 'ok' }),
          scanner({ key: 'b', display_name: 'Beta', state: 'never_run' }),
          scanner({ key: 'c', display_name: 'Gamma', state: 'error', error: 'boom' }),
          scanner({ key: 'd', display_name: 'Delta', state: 'not_enabled', enabled: false }),
        ]}
      />,
    );
    const keys = [...document.querySelectorAll('[data-testid^="scanner-row-"]')].map((r) =>
      r.getAttribute('data-testid'),
    );
    expect(keys).toEqual(['scanner-row-c', 'scanner-row-b', 'scanner-row-d', 'scanner-row-a']);
    expect(screen.getByTestId('scanner-status-caption')).toHaveTextContent(
      '1 of 4 scanners need attention',
    );
  });

  // 2026-10-27 walkthrough: "4 of 19 need attention" where three were benign
  // "nothing to scan" rows (GitHub-only import on Gitea, no commits in range).
  it('does not count "nothing was scanned" as needing attention, and says it apart', () => {
    render(
      <ScannerStatusList
        scanners={[
          scanner({ key: 'a', display_name: 'Alpha', state: 'ok' }),
          scanner({
            key: 'b',
            display_name: 'Beta',
            state: 'nothing_scanned',
            error: 'No commits in range',
          }),
          scanner({ key: 'c', display_name: 'Gamma', state: 'error', error: 'boom' }),
          scanner({
            key: 'd',
            display_name: 'Delta',
            state: 'nothing_scanned',
            error: 'not supported on Gitea',
          }),
        ]}
      />,
    );
    expect(screen.getByTestId('scanner-status-caption')).toHaveTextContent(
      '1 of 4 scanners need attention; they are listed first. 2 had nothing to scan this time.',
    );
  });

  it('says so when nothing is wrong but some scanners had nothing to scan', () => {
    render(
      <ScannerStatusList
        scanners={[
          scanner({ key: 'a', display_name: 'Alpha', state: 'ok' }),
          scanner({
            key: 'b',
            display_name: 'Beta',
            state: 'nothing_scanned',
            error: 'No SBOM yet',
          }),
        ]}
      />,
    );
    expect(screen.getByTestId('scanner-status-caption')).toHaveTextContent(
      '2 scanners. 1 had nothing to scan this time.',
    );
  });
});

describe('Scope column (W23-01, W23-03, W23-08)', () => {
  it('says "up to date as of <date>" for a skipped run, not "never" and not a bare date', () => {
    render(
      <ScannerStatusList
        scanners={[
          scanner({
            key: 'semgrep',
            state: 'ok',
            open_findings: 3,
            last_run_scope: 'skipped',
            last_run_base_run_id: 41,
            last_run_at: '2026-10-31T09:00:00.000Z',
            error: null,
          }),
        ]}
      />,
    );
    expect(screen.getByTestId('scanner-last-run-semgrep').textContent).not.toMatch(/never/i);
    expect(screen.getByTestId('scanner-scope-semgrep').textContent).toMatch(/^up to date as of /);
    // Not "ran clean" — it did not run; the earlier result still stands.
    const label = screen.getByTestId('scanner-state-semgrep').textContent ?? '';
    expect(label).toContain('up to date');
    expect(label).not.toContain('ran clean');
  });

  it('says "full" for a full run without calling it up to date', () => {
    render(<ScannerStatusList scanners={[scanner({ key: 'semgrep', last_run_scope: 'full' })]} />);
    expect(screen.getByTestId('scanner-scope-semgrep').textContent).toMatch(/^full/);
    expect(screen.getByTestId('scanner-scope-semgrep').textContent).not.toMatch(/up to date/i);
  });

  it('has a Scope column header and a dash when there is no run or no scope', () => {
    render(
      <ScannerStatusList
        scanners={[
          scanner({ key: 'semgrep', state: 'never_run', last_run_at: null, last_run_scope: null }),
        ]}
      />,
    );
    expect(screen.getByRole('columnheader', { name: 'Scope' })).toBeInTheDocument();
    expect(screen.getByTestId('scanner-last-run-semgrep').textContent).toBe('—');
    expect(screen.queryByTestId('scanner-scope-semgrep')).toBeNull();
  });

  it('says what an incremental run was measured from, with a last-full tooltip that is also readable text', () => {
    render(
      <ScannerStatusList
        scanners={[
          scanner({
            key: 'semgrep',
            state: 'ok',
            last_run_scope: 'incremental',
            last_run_base_sha: 'a1b2c3d4e5f6a7b8',
            last_full_at: '2026-10-14T09:00:00.000Z',
            last_run_at: '2026-10-31T09:00:00.000Z',
            error: null,
          }),
        ]}
      />,
    );
    const cell = screen.getByTestId('scanner-scope-semgrep');
    expect(cell.textContent).toMatch(/^incremental since a1b2c3d/);
    expect(cell.getAttribute('title')).toMatch(/^Last full scan: .*2026/);
    expect(screen.getByTestId('scanner-last-full-semgrep').textContent).toMatch(/2026/);
    expect(screen.getByTestId('scanner-last-run-semgrep').textContent).not.toMatch(/up to date/i);
  });

  it('leaves out what an older payload does not carry', () => {
    render(
      <ScannerStatusList
        scanners={[
          scanner({
            key: 'semgrep',
            last_run_scope: 'incremental',
            last_run_at: '2026-10-31T09:00:00.000Z',
          }),
        ]}
      />,
    );
    expect(screen.getByTestId('scanner-scope-semgrep').textContent).toMatch(/^incremental/);
    expect(screen.getByTestId('scanner-last-full-semgrep')).toHaveTextContent(
      'No full scan on record',
    );
  });
});

describe('Full rescan from the table (W23-08)', () => {
  function renderManaged(over: Partial<ScannerStatus>) {
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ScannerStatusList
          scanners={[scanner({ key: 'semgrep', display_name: 'Semgrep', ...over })]}
          manage={{ repoId: '42', invalidate: [] }}
        />
      </QueryClientProvider>,
    );
  }
  const bodyOf = () => {
    const calls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls as [
      string,
      { method?: string; body?: string },
    ][];
    const post = calls.filter(([, init]) => init?.method === 'POST').at(-1);
    return JSON.parse(post?.[1].body ?? 'null') as unknown;
  };

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(
            JSON.stringify({ started: ['semgrep'], already_running: [], up_to_date: [] }),
            { status: 202, headers: { 'content-type': 'application/json' } },
          ),
        ),
      ),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('offers a labelled Full rescan button on an up-to-date row that sends force for that scanner only', async () => {
    renderManaged({ last_run_scope: 'skipped', state: 'ok' });
    await userEvent.click(screen.getByRole('button', { name: 'Full rescan: Semgrep' }));
    await screen.findByRole('status');
    expect(bodyOf()).toEqual({ scanner_key: 'semgrep', force: true });
  });

  it('does not offer it on a full run, or without the manage role', () => {
    renderManaged({ last_run_scope: 'full', state: 'ok' });
    expect(screen.queryByTestId('scanner-full-rescan-semgrep')).toBeNull();
  });

  it('Re-run sends no force by default and force when the labelled checkbox is ticked', async () => {
    renderManaged({ state: 'error', error: 'boom', last_run_scope: 'full' });
    await userEvent.click(screen.getByRole('button', { name: 'Re-run: Semgrep' }));
    await screen.findByRole('status');
    expect(bodyOf()).toEqual({ scanner_key: 'semgrep' });

    await userEvent.click(screen.getByLabelText('Full rescan of Semgrep'));
    await userEvent.click(screen.getByRole('button', { name: 'Re-run: Semgrep' }));
    await vi.waitFor(() => expect(bodyOf()).toEqual({ scanner_key: 'semgrep', force: true }));
  });
});

describe('one run action when nothing has run (W29-04, LW-6)', () => {
  const renderManaged = (scanners: ScannerStatus[]) =>
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ScannerStatusList scanners={scanners} manage={{ repoId: '42', invalidate: [] }} />
      </QueryClientProvider>,
    );
  const unrun = (key: string) =>
    scanner({
      key,
      display_name: key,
      state: 'never_run',
      last_run_at: null,
      last_run_status: null,
    });

  it('drops the per-row "Run it now" when no scanner has ever run', () => {
    renderManaged([unrun('semgrep'), unrun('gitleaks')]);
    expect(screen.queryByRole('button', { name: /Run it now/ })).toBeNull();
    expect(screen.getByTestId('scanner-last-run-semgrep').textContent).toBe('—');
  });

  it('keeps it once another scanner has run, since then it is the odd one out', () => {
    renderManaged([unrun('semgrep'), scanner({ key: 'secrets' })]);
    expect(screen.getByRole('button', { name: /Run it now: semgrep/ })).toBeInTheDocument();
  });
});

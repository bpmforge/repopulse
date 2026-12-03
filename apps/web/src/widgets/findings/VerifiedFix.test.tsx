import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VerifiedFix, type PatchResponse } from './VerifiedFix.js';

// "Verified fix" in the finding drawer (W18-19). The API decides what each
// caller may see; what is pinned here is that the panel shows a verified patch
// with copy and download and the re-scan note, never shows a rejected diff (an
// admin also gets the reason), and offers a draft only when the finding is
// eligible. W20-06: a rejection keeps the section with Try again (AI-13), and
// the drafting connection is named before the button (AI-12).

const state = vi.hoisted(() => ({
  data: undefined as unknown,
  mutate: vi.fn(),
  isPending: false,
}));
vi.mock('../../api/useApiQuery.js', () => ({
  useApiQuery: () => ({ data: state.data }),
  useApiMutation: () => ({ mutate: state.mutate, isPending: state.isPending, error: null }),
  queryKeyFor: () => [],
}));

const DIFF = [
  '--- a/src/run.js',
  '+++ b/src/run.js',
  '@@ -1,3 +1,3 @@',
  ' function run(cmd) {',
  '-  return eval(cmd);',
  '+  return JSON.parse(cmd);',
  ' }',
  '',
].join('\n');

function respond(r: PatchResponse) {
  state.data = r;
}

const base = {
  id: 9,
  commit_sha: 'abcdef1234567',
  tier: 2,
  created_at: '2026-10-15T00:00:00Z',
  finished_at: null,
};

beforeEach(() => {
  state.data = undefined;
  state.isPending = false;
  state.mutate.mockReset();
});

describe('VerifiedFix', () => {
  it('shows a verified patch, the re-scan note, and copy + download — and no PR action', async () => {
    respond({
      eligible: true,
      patch: {
        ...base,
        status: 'verified',
        diff: DIFF,
        filename: 'repopulse-finding-5-run.js.patch',
        model_id: 'qwen-local',
        verification: { rule_sets: ['semgrep_pack', 'anti_slop_fast_lane'], runs: 4 },
      },
    });
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    render(<VerifiedFix findingId={5} />);

    // W30-23: the level of proof in words (none sent: the first level).
    expect(screen.getByTestId('verified-fix-badge')).toHaveTextContent(
      'Fix: rule no longer matches',
    );
    expect(screen.queryByText(/^verified/i)).toBeNull();
    const note = screen.getByTestId('verified-fix-note').textContent ?? '';
    expect(note).toContain('Re-scanned');
    expect(note).toContain('abcdef1');
    expect(note).toContain('security rules, code-health checks');
    expect(note).toContain('nothing has been written to your repository');
    // W26-02: drawn by the shared diff view, which marks the line as added.
    expect(screen.getByTestId('verified-fix-diff').textContent).toContain(
      'added:   return JSON.parse(cmd);',
    );

    fireEvent.click(screen.getByTestId('verified-fix-copy'));
    expect(writeText).toHaveBeenCalledWith(DIFF);
    expect(await screen.findByText('Copied')).toBeTruthy();

    const createObjectURL = vi.fn(() => 'blob:x');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const clicked: string[] = [];
    const spy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push(this.download);
    });
    fireEvent.click(screen.getByTestId('verified-fix-download'));
    expect(clicked).toEqual(['repopulse-finding-5-run.js.patch']);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    // W20-16 (UX_TODO AI-70): how to apply it, and the commit it was made on.
    expect(screen.getByTestId('verified-fix-apply')).toHaveTextContent(
      /git apply repopulse-finding-5-run\.js\.patch.*made against commit/,
    );

    // D9a: the panel has no way to write to the forge.
    expect(screen.queryByText(/pull request|open a pr|commit this/i)).toBeNull();
  });

  it('W20-06 (UX_TODO AI-13): a rejected attempt says it did not pass, with Try again, and no diff or reason for a developer', () => {
    respond({ eligible: true, patch: { ...base, status: 'rejected' } });
    render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-rejected')).toHaveTextContent(
      /A drafted fix did not pass the re-scan/,
    );
    expect(screen.queryByTestId('verified-fix-admin-reason')).toBeNull();
    expect(screen.queryByTestId('verified-fix-diff')).toBeNull();
    fireEvent.click(screen.getByTestId('verified-fix-retry'));
    // An explicit retry: the API returns a decided answer otherwise.
    expect(state.mutate).toHaveBeenCalledWith({ tier: 't2', retry: true });
  });

  it('shows an admin the rejection reason, as diagnostics', () => {
    respond({
      eligible: true,
      patch: {
        ...base,
        status: 'rejected',
        reason: 'The patch introduces a new finding in the file: bpm-inner-html.',
      },
    });
    render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-admin-reason').textContent).toContain('bpm-inner-html');
    expect(screen.queryByTestId('verified-fix-diff')).toBeNull();
  });

  it('W20-06 (UX_TODO AI-12): names the drafting connection and whether the file leaves, before the button', () => {
    respond({
      eligible: true,
      patch: null,
      drafter: {
        local_only: false,
        leaves_network: true,
        destinations: [
          {
            provider_name: 'Gemini',
            host: 'generativelanguage.googleapis.com',
            leaves_network: true,
            models: ['gemini-2.5-flash'],
          },
          {
            provider_name: 'LM Studio',
            host: '10.0.0.5:1234',
            leaves_network: false,
            models: ['m'],
          },
        ],
      },
    });
    render(<VerifiedFix findingId={5} />);
    const note = screen.getByTestId('verified-fix-drafter');
    expect(note).toHaveTextContent(
      /Drafted by Gemini \(gemini-2\.5-flash\) · leaves your network: the file is sent to generativelanguage\.googleapis\.com, or if it is down, LM Studio \(m\) · stays on your network/,
    );
    expect(
      note.compareDocumentPosition(screen.getByTestId('verified-fix-draft')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('W30-24: says what the second check found, with its evidence when it disagrees', () => {
    respond({
      eligible: true,
      patch: {
        ...base,
        status: 'verified',
        diff: DIFF,
        second_check: {
          status: 'disagrees',
          by: 'model',
          cwe: 'CWE-94',
          checker_model: 'checker',
          reason:
            'The second model (checker) says the weakness is still present at line 2: parses input.',
          evidence: { line: 2, quote: 'return JSON.parse(cmd);' },
        },
      },
    });
    const { unmount } = render(<VerifiedFix findingId={5} />);
    const line = screen.getByTestId('verified-fix-second-check');
    expect(line).toHaveAttribute('data-second-check', 'disagrees');
    expect(line.textContent).toContain('stays at the first level');
    expect(line.textContent).toContain('line 2: return JSON.parse(cmd);');
    unmount();
    respond({
      eligible: true,
      patch: {
        ...base,
        status: 'verified',
        diff: DIFF,
        proof: {
          level: 'second_check',
          label: 'Second check agrees',
          sentence: 'The rule no longer matches the patched file, and a second check agrees.',
        },
        second_check: {
          status: 'agrees',
          by: null,
          cwe: 'CWE-94',
          checker_model: 'checker',
          reason: 'found it gone.',
          evidence: null,
        },
      },
    });
    render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-badge')).toHaveTextContent('Fix: second check agrees');
    expect(screen.getByTestId('verified-fix-second-check').textContent).toBe(
      'Second check agrees: found it gone.',
    );
  });

  it('W30-25: shows the shipped test, that Repo Pulse has not run it, and the CI report', () => {
    const test = {
      path: 'src/run.repopulse-fix.test.js',
      diff: '--- /dev/null\n+++ b/src/run.repopulse-fix.test.js\n@@ -0,0 +1,1 @@\n+test()\n',
      result: null,
    };
    respond({ eligible: true, patch: { ...base, status: 'verified', diff: DIFF, test } });
    const { unmount } = render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-test').textContent).toContain(
      'src/run.repopulse-fix.test.js',
    );
    expect(screen.getByTestId('verified-fix-test-result').textContent).toMatch(
      /Repo Pulse does not run it/,
    );
    unmount();
    respond({
      eligible: true,
      patch: {
        ...base,
        status: 'verified',
        diff: DIFF,
        test: {
          ...test,
          result: {
            before: 'fail',
            after: 'pass',
            commit_sha: 'abcdef1234',
            reported_by: 'ci_token:7',
            via: 'cli',
            reported_at: '2026-12-02T00:00:00Z',
            counts: true,
            reason: 'The test failed without the fix and passed with it, in your CI.',
          },
        },
      },
    });
    render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-test-result').textContent).toContain(
      'at commit abcdef1: failed without the fix, passed with it.',
    );
  });

  it('says when no model is set up to draft fixes', () => {
    respond({
      eligible: true,
      patch: null,
      drafter: { local_only: false, leaves_network: false, destinations: [] },
    });
    render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-drafter')).toHaveTextContent(/No model is set up/);
  });

  it('offers a local draft for an eligible finding, and nothing for an ineligible one', () => {
    respond({ eligible: true, patch: null });
    const { unmount } = render(<VerifiedFix findingId={5} />);
    fireEvent.click(screen.getByTestId('verified-fix-draft'));
    expect(state.mutate).toHaveBeenCalledWith({ tier: 't2' });
    unmount();

    // W20-16 (UX_TODO AI-69): not eligible says why, in one muted line, and
    // offers nothing to click; with no reason it stays silent.
    respond({ eligible: false, reason: 'model finding', patch: null });
    const second = render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-ineligible')).toHaveTextContent(
      'No verified fix for this finding: model finding',
    );
    expect(screen.queryByRole('button')).toBeNull();
    second.unmount();
    respond({ eligible: false, patch: null });
    const { container } = render(<VerifiedFix findingId={5} />);
    expect(container.textContent).toBe('');
  });

  it('says it is working while a draft is pending, and offers a retry after a failure', () => {
    respond({ eligible: true, patch: { ...base, status: 'pending' } });
    const { unmount } = render(<VerifiedFix findingId={5} />);
    expect(screen.getByRole('status').textContent).toContain('re-scanning');
    unmount();

    respond({ eligible: true, patch: { ...base, status: 'failed' } });
    render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-failed')).toBeTruthy();
    expect(screen.getByTestId('verified-fix-draft').textContent).toBe('Try again');
  });

  it('renders a hostile diff as text', () => {
    respond({
      eligible: true,
      patch: {
        ...base,
        status: 'verified',
        diff: '+<img src=x onerror="window.__pwned=1">\n',
        filename: 'x.patch',
      },
    });
    const { container } = render(<VerifiedFix findingId={5} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img src=x');
  });
  // W20-11 (UX_TODO AI-45, AI-46).
  it('says next to a verified diff what was not tested, and the diff is reachable by keyboard', () => {
    respond({
      eligible: true,
      patch: { ...base, status: 'verified', diff: DIFF, filename: 'x.patch' },
    });
    render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-limits')).toHaveTextContent(
      /not built and no tests were run/,
    );
    const region = within(screen.getByTestId('verified-fix-diff')).getByRole('region');
    expect(region.getAttribute('tabindex')).toBe('0');
  });

  // W30-23: a fix that passed the user's CI says so instead of "not tested".
  it('names a higher level of proof, and drops "not tested" once CI tests passed', () => {
    respond({
      eligible: true,
      patch: {
        ...base,
        status: 'verified',
        diff: DIFF,
        filename: 'x.patch',
        proof: {
          level: 'ci_tests',
          label: 'Tests pass in your CI',
          sentence: 'The rule no longer matches the patched file, and your own tests passed.',
        },
      },
    });
    render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-badge')).toHaveTextContent(
      'Fix: tests pass in your ci',
    );
    expect(screen.getByTestId('verified-fix-limits')).toHaveTextContent(/your own tests passed/);
    expect(screen.getByTestId('verified-fix-limits')).not.toHaveTextContent(/Not tested/);
  });

  // W20-11 (UX_TODO AI-66): an admin can see the diff that failed, collapsed.
  it('shows an admin the rejected diff, collapsed and marked not to apply', () => {
    respond({ eligible: true, patch: { ...base, status: 'rejected', reason: 'r', diff: DIFF } });
    render(<VerifiedFix findingId={5} />);
    const d = screen.getByTestId('verified-fix-rejected-diff');
    expect(d.tagName).toBe('DETAILS');
    expect(d).toHaveTextContent(/do not apply it/);
    expect(d).toHaveTextContent('return eval(cmd);');
  });

  // W20-11 (UX_TODO AI-65): the failure in words, by its code.
  it('puts a failed attempt in plain words by its reason code', () => {
    respond({
      eligible: true,
      patch: { ...base, status: 'failed', reason_code: 'model_busy', reason: 'ECONNRESET' },
    });
    render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-failed')).toHaveTextContent(
      /the model was busy or down/,
    );
  });

  // W20-11 (UX_TODO AI-65): no model, no button that can only fail.
  it('offers no draft button when no model is set up', () => {
    respond({
      eligible: true,
      patch: null,
      drafter: { local_only: false, leaves_network: false, destinations: [] },
    });
    render(<VerifiedFix findingId={5} />);
    expect(screen.queryByTestId('verified-fix-draft')).toBeNull();
  });

  // W20-11 (UX_TODO AI-64): a draft no worker took says so.
  it('says when a pending draft has not been picked up for minutes', () => {
    respond({
      eligible: true,
      patch: {
        ...base,
        status: 'pending',
        created_at: new Date(Date.now() - 9 * 60 * 1000).toISOString(),
      },
    });
    render(<VerifiedFix findingId={5} />);
    expect(screen.getByTestId('verified-fix-stalled')).toHaveTextContent(
      'It has waited 9 minutes and no worker has picked it up',
    );
  });
});

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  areaOf,
  explanationFor,
  readAccuracy,
  releaseProblems,
  renderSelfScan,
  SECURITY_DIMENSIONS,
} from '../../scripts/self-scan.mjs';

// W30-20. The release self-scan page, and the check that stops a tag while an
// act-band finding has no reason or a scanner read another commit.

const SHA = 'b'.repeat(40);
const f = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  dimension: 'sast',
  rule_id: 'bpm-js-eval-dynamic',
  title: `finding ${id}`,
  file: 'src/a.ts',
  line_range: [3, 3] as [number, number],
  risk_band: 'schedule',
  severity: 3,
  ...over,
});
const ok = [{ key: 'semgrep', status: 'succeeded', commit: SHA }];

describe('self-scan', () => {
  it('sorts findings into the Repository Review areas', () => {
    // The product's own list (insights score/security-inputs.ts), read as text:
    // this tool does not depend on the insights package.
    const source = readFileSync(
      new URL('../../packages/insights/src/score/security-inputs.ts', import.meta.url),
      'utf8',
    );
    const list = /SECURITY_DIMENSIONS = \[([^\]]*)\]/.exec(source)![1]!;
    expect(SECURITY_DIMENSIONS).toEqual([...list.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]));
    expect(areaOf({ dimension: 'secrets', rule_id: null })).toBe('Security');
    expect(areaOf({ dimension: 'performance', rule_id: 'bpm-perf-ai-loop' })).toBe('Model cost');
    expect(areaOf({ dimension: 'performance', rule_id: 'bpm-perf-n1' })).toBe('Performance');
    expect(areaOf({ dimension: 'slop', rule_id: null })).toBe('AI slop');
    expect(areaOf({ dimension: 'complexity', rule_id: null })).toBe('Code health');
  });

  it('is ready with no act-band finding and every scanner on the release commit', () => {
    expect(releaseProblems({ findings: [f(1)], explained: [], commit: SHA, scanners: ok })).toEqual(
      [],
    );
  });

  it('refuses an unexplained act-band finding, and accepts it once explained', () => {
    const act = f(2, { risk_band: 'act' });
    expect(releaseProblems({ findings: [act], explained: [], commit: SHA, scanners: ok })).toEqual([
      'act-band finding without an explanation: bpm-js-eval-dynamic in src/a.ts',
    ]);
    const explained = [
      { rule_id: 'bpm-js-eval-dynamic', file: 'src/a.ts', reason: 'test fixture' },
    ];
    expect(explanationFor(act, explained)?.reason).toBe('test fixture');
    expect(releaseProblems({ findings: [act], explained, commit: SHA, scanners: ok })).toEqual([]);
    // Another file is another finding: the reason does not carry over.
    expect(explanationFor(f(3, { file: 'src/b.ts' }), explained)).toBeNull();
  });

  it('refuses a scanner that read another commit or did not succeed', () => {
    const problems = releaseProblems({
      findings: [],
      explained: [],
      commit: SHA,
      scanners: [
        { key: 'semgrep', status: 'succeeded', commit: 'c'.repeat(40) },
        { key: 'secrets', status: 'failed', commit: SHA },
      ],
    });
    expect(problems).toEqual([
      'semgrep read cccccccccccc, not the release commit',
      'secrets ended failed',
    ]);
  });

  it('writes counts by area and band, the act list with reasons, and the accuracy', () => {
    const page = renderSelfScan({
      version: '9.9.9',
      commit: SHA,
      date: '2026-12-02',
      findings: [
        f(1),
        f(2, { risk_band: 'act', title: 'a | b' }),
        f(3, { dimension: 'complexity', rule_id: null, risk_band: null }),
      ],
      explained: [{ rule_id: 'bpm-js-eval-dynamic', file: 'src/a.ts', reason: 'fixture' }],
      scanners: ok,
      accuracy: { precision: 0.779, recall: 0.601, fixer: null },
    });
    expect(page).toContain('| Security | 1 | 1 | 0 | 0 | 2 |');
    expect(page).toContain('| Code health | 0 | 0 | 0 | 1 | 1 |');
    expect(page).toContain('| **All** | 1 | 1 | 0 | 1 | 3 |');
    expect(page).toContain('| a \\| b | `bpm-js-eval-dynamic` | `src/a.ts:3` | fixture |');
    expect(page).toContain('precision 77.9%, recall 60.1%');
  });

  it('reads the committed benchmark figures', () => {
    const acc = readAccuracy();
    expect(acc.precision).toBeGreaterThan(0);
    expect(acc.recall).toBeGreaterThan(0);
  });
});

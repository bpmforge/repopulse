import { describe, expect, it } from 'vitest';
import { LAB_MEASURED_MANIFEST } from './lab-measured.data.js';
import {
  isLabLiveRule,
  LAB_BAR,
  labDemotionFlag,
  meetsLabBar,
  type LabRuleEntry,
} from './lab-measured.js';
import {
  countingGateway,
  deriveLabMeasured,
  labApi,
  labCandidate,
  labMeasuredModule,
  measureRules,
  renderLabMeasured,
  type LabFinding,
} from './lab-measure.js';
import { rulePrecisionRows } from './rulepack-precision.js';
import { shippedRuleIds } from './shipped-ids.js';
import { PROMOTION_GATE } from './lifecycle.js';

const finding = (id: number, over: Partial<LabFinding> = {}): LabFinding => ({
  id,
  repo: 'o/n',
  rule_id: 'bpm-lab-x',
  scanner_key: 'semgrep',
  dimension: 'sast',
  title: 'x',
  file: 'src/a.js',
  line_range: [12, 12],
  evidence: 'src/a.js:12 — bpm-lab-x',
  context: { start_line: 10, lines: ['a', 'b', 'eval(x)', 'c'] },
  ...over,
});

const entry = (over: Partial<LabRuleEntry>): LabRuleEntry => ({
  ruleId: 'r',
  hits: 30,
  judged: 30,
  real: 0,
  false: 0,
  unsure: 0,
  precision: null,
  repos: [],
  ...over,
});

describe('Rule Lab measurement (W30-29)', () => {
  it('uses the install promotion gate as its bar, and its own demotion line', () => {
    expect(LAB_BAR).toEqual({
      minJudged: PROMOTION_GATE.minFindings,
      maxFalseRate: PROMOTION_GATE.maxFpRate,
    });
    expect(meetsLabBar({ real: 17, false: 3 })).toBe(true); // 15% false over 20
    expect(meetsLabBar({ real: 16, false: 4 })).toBe(false); // 20% is not under 20%
    expect(meetsLabBar({ real: 19, false: 0 })).toBe(false); // too few
    expect(labDemotionFlag({ findings: 20, daysActive: 1, fpRate: 0.2 })).toBe(true);
    expect(labDemotionFlag({ findings: 19, daysActive: 1, fpRate: 0.9 })).toBe(false);
    expect(labDemotionFlag({ findings: 50, daysActive: 1, fpRate: null })).toBe(false);
  });

  it('keeps the committed manifest honest: live entries clear the bar, the rest do not, all are shipped rules', () => {
    const shipped = shippedRuleIds();
    for (const e of LAB_MEASURED_MANIFEST.rules) {
      expect(meetsLabBar(e), e.ruleId).toBe(true);
      expect(shipped.has(e.ruleId), e.ruleId).toBe(true);
      expect(isLabLiveRule(e.ruleId)).toBe(true);
    }
    for (const e of LAB_MEASURED_MANIFEST.notLive) {
      expect(meetsLabBar(e), e.ruleId).toBe(false);
      expect(isLabLiveRule(e.ruleId)).toBe(false);
    }
  });

  it('judges a capped spread per rule, counts a failed call as unsure, and splits by the bar', async () => {
    const findings = Array.from({ length: 40 }, (_, i) => finding(i));
    const seen: number[] = [];
    const [m] = await measureRules(
      [{ ruleId: 'bpm-lab-x', hits: 40, repos: ['o/n@abc'], findings }],
      async (f) => {
        seen.push(f.id);
        if (f.id === 0) throw new Error('model crashed');
        return f.id % 10 === 4 ? 'false' : 'real';
      },
      { maxPerRule: 25 },
    );
    expect(seen).toHaveLength(25);
    expect(new Set(seen).size).toBe(25);
    expect(m).toMatchObject({ hits: 40, judged: 25, unsure: 1 });
    expect(m!.real + m!.false).toBe(24);
    const manifest = deriveLabMeasured([m!, entry({ ruleId: 'quiet', real: 3, false: 0 })], {
      date: '2026-12-02',
      server: 'lab.example',
      judge: { model: 'haiku', calls: 25, tokensIn: 1000, tokensOut: 200 },
    });
    expect(manifest.rules.map((r) => r.ruleId)).toEqual(meetsLabBar(m!) ? ['bpm-lab-x'] : []);
    expect(manifest.notLive.map((r) => r.ruleId)).toContain('quiet');
    expect(renderLabMeasured(manifest)).toContain('25 calls, 1000 tokens in, 200 out');
    expect(labMeasuredModule(manifest)).toContain('export const LAB_MEASURED_MANIFEST');
  });

  it('builds the judge candidate from the stored context only', () => {
    const c = labCandidate(finding(1))!;
    expect(c.sourceStartLine).toBe(10);
    expect(c.source.split('\n')[2]).toBe('eval(x)');
    expect(labCandidate(finding(2, { context: null }))).toBeNull();
  });

  it('pages through the install for shadow findings with the session cookie', async () => {
    const urls: string[] = [];
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      const url = new URL(String(input));
      urls.push(url.pathname + url.search);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url.pathname === '/auth/local/login') {
        return new Response('{}', { status: 200, headers: { 'set-cookie': 'sid=1; Path=/' } });
      }
      if (headers.cookie !== 'sid=1') return new Response('{}', { status: 401 });
      const page = url.searchParams.get('cursor') ? 2 : 1;
      const body = {
        items: [{ ...finding(page), repo: { org: 'o', name: 'n' } }],
        next_cursor: page === 1 ? 'c2' : null,
      };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof fetch;
    const api = labApi({ server: 'https://lab.example', fetch: fetchImpl });
    await api.login('e', 'p');
    const got = await api.shadowFindings(7, 'bpm-lab-x', 10);
    expect(got.map((f) => [f.id, f.repo])).toEqual([
      [1, 'o/n'],
      [2, 'o/n'],
    ]);
    expect(urls[1]).toContain('experimental=only');
    expect(urls.every((u) => u.startsWith('/auth/') || u.startsWith('/api/v1/'))).toBe(true);
  });

  it('counts calls and tokens through the gateway', async () => {
    const base = {
      complete: async () => ({ text: '{}', model: 'm', tokensIn: 10, tokensOut: 3 }),
      other: () => 'kept',
    };
    const { gateway, usage } = countingGateway(base as never);
    await gateway.complete('p', {} as never);
    await gateway.complete('p', {} as never);
    expect(usage).toEqual({ calls: 2, tokensIn: 20, tokensOut: 6, model: 'm' });
    expect((gateway as unknown as typeof base).other()).toBe('kept');
  });

  it('lists every shipped rule with each measurement apart, or "not measured"', () => {
    const rows = rulePrecisionRows({
      shipped: ['a', 'b', 'c'],
      report: {
        byRule: [
          { rule: 'a', engine: 'yaml', score: { tp: 8, fp: 2, precision: 0.8 } },
          { rule: 'b', engine: 'yaml', score: { tp: 0, fp: 0, precision: null } },
        ],
      },
      lab: {
        ...LAB_MEASURED_MANIFEST,
        notLive: [entry({ ruleId: 'c', real: 5, false: 5, precision: 0.5 })],
      },
    });
    expect(rows).toEqual([
      { ruleId: 'a', benchmark: { tp: 8, fp: 2, precision: 0.8 }, lab: null },
      { ruleId: 'b', benchmark: null, lab: null },
      {
        ruleId: 'c',
        benchmark: null,
        lab: { judged: 30, real: 5, false: 5, precision: 0.5, live: false },
      },
    ]);
  });
});

describe('the published per-rule precision (W30-29)', () => {
  it('docs/benchmarks/rule-precision.md matches the committed report and Lab data', async () => {
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const { renderRulePrecision } = await import('./rulepack-precision.js');
    const { RULEPACKS_DIR } = await import('./shipped-ids.js');
    const docs = path.resolve(RULEPACKS_DIR, '../../../docs/benchmarks');
    const expected = renderRulePrecision({
      shipped: [...shippedRuleIds()],
      report: JSON.parse(readFileSync(path.join(docs, 'report.json'), 'utf8')),
      lab: LAB_MEASURED_MANIFEST,
    });
    // Stale after a rulepack or benchmark change: run
    // `pnpm --filter @repopulse/security rule-lab:measure --render-only`.
    expect(readFileSync(path.join(docs, 'rule-precision.md'), 'utf8')).toBe(expected);
  });
});

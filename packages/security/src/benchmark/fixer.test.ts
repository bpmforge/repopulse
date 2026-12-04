import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FileRuleRunner, RuleRunInput } from '../patches/verify.js';
import type { Suite } from './corpus.js';
import {
  fixCases,
  fixOne,
  hitOf,
  loadFixPairs,
  mergeFixerReport,
  modelReport,
  renderFixer,
  runFixer,
  spread,
  tally,
  type FixCase,
  type FixDrafter,
  type FixOutcome,
} from './fixer.js';
import type { BenchFinding, Label } from './match.js';

const SOURCE = ['export function calc(expr) {', '  return eval(expr);', '}', ''].join('\n');
const FIXED_DIFF = [
  '--- a/src/calc.js',
  '+++ b/src/calc.js',
  '@@ -1,3 +1,3 @@',
  ' export function calc(expr) {',
  '-  return eval(expr);',
  '+  return Number(expr);',
  ' }',
  '',
].join('\n');

const finding: BenchFinding = {
  suite: 'changes',
  tree: 'sast-eval/after',
  file: 'src/calc.js',
  lineStart: 2,
  lineEnd: 2,
  ruleId: 'bpm-js-eval',
  dimension: 'sast',
  cwe: 95,
};

/** Stands in for the packs: one rule, `eval(` on a line. */
const evalRunner: FileRuleRunner = {
  key: 'fake_eval',
  scannerKeys: ['semgrep'],
  scansDir: true,
  async run(input: RuleRunInput) {
    const source = readFileSync(path.join(input.dir, input.file), 'utf8');
    const hits = source
      .split('\n')
      .flatMap((l, i) => (l.includes('eval(') ? [hitOf({ ...finding, lineStart: i + 1 })] : []));
    return { status: 'succeeded' as const, hits };
  },
};

const drafter = (text: string, model = 'drafter-a'): FixDrafter => ({
  model,
  draft: async () => ({ text, model }),
});

let dir: string;
let fixCase: FixCase;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'rp-fixer-test-'));
  mkdirSync(path.join(dir, 'tree/src'), { recursive: true });
  writeFileSync(path.join(dir, 'tree/src/calc.js'), SOURCE);
  fixCase = {
    key: 'changes/sast-eval/after/src/calc.js:2:bpm-js-eval',
    suite: 'changes',
    tree: 'sast-eval/after',
    dir: path.join(dir, 'tree'),
    file: 'src/calc.js',
    language: 'javascript',
    finding,
    known: 'pair',
  };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('fixer benchmark (W30-26)', () => {
  it('keeps a fix the re-scan clears, at rule_cleared without a checker', async () => {
    const o = await fixOne(fixCase, {
      drafter: drafter(JSON.stringify({ diff: FIXED_DIFF })),
      runners: [evalRunner],
    });
    expect(o.outcome).toBe('rule_cleared');
    expect(o.secondCheck).toBe('not_run');
    expect(o.diff).toContain('+  return Number(expr);');
  });

  it('records why a kept fix shipped no test (W30-34)', async () => {
    const none = await fixOne(fixCase, {
      drafter: drafter(JSON.stringify({ diff: FIXED_DIFF })),
      runners: [evalRunner],
    });
    expect(none.test).toBe(false);
    expect(none.testNote).toBe('The model wrote no test for this fix.');
    const kept = await fixOne(fixCase, {
      drafter: drafter(
        JSON.stringify({
          diff: FIXED_DIFF,
          test: { path: 'src/calc.repopulse-fix.test.js', content: 'test("x", () => {});\n' },
        }),
      ),
      runners: [evalRunner],
    });
    expect(kept.test).toBe(true);
    expect(kept.testNote).toBeUndefined();
  });

  it('raises it to second_check only when another model agrees', async () => {
    const agree = async () => ({
      text: JSON.stringify({ still_present: false, line: null, quote: '', reason: 'gone' }),
      model: 'checker-b',
      connection: 'b',
    });
    const o = await fixOne(fixCase, {
      drafter: drafter(JSON.stringify({ diff: FIXED_DIFF })),
      runners: [evalRunner],
      checker: agree,
    });
    expect(o.outcome).toBe('second_check');
    // The drafter checking itself is not a second check.
    const self = await fixOne(fixCase, {
      drafter: drafter(JSON.stringify({ diff: FIXED_DIFF }), 'checker-b'),
      runners: [evalRunner],
      checker: agree,
    });
    expect(self.outcome).toBe('rule_cleared');
  });

  it('names why there was no kept fix', async () => {
    const still = FIXED_DIFF.replace('+  return Number(expr);', '+  return eval(String(expr));');
    const cases = await runFixer([fixCase, fixCase, fixCase, fixCase], {
      drafter: {
        model: 'm',
        draft: (() => {
          const answers = [
            JSON.stringify({ no_safe_fix: 'the input is trusted' }),
            'not a diff at all',
            JSON.stringify({ diff: still }),
          ];
          let i = 0;
          return async () => {
            const text = answers[i++];
            if (text === undefined) throw new Error('model crashed');
            return { text, model: 'm' };
          };
        })(),
      },
      runners: [evalRunner],
      concurrency: 1,
    });
    expect(cases.map((c) => [c.outcome, c.code])).toEqual([
      ['no_safe_fix', 'no_safe_fix'],
      ['diff_rejected', expect.stringMatching(/^diff_/)],
      ['rejected', 'target_still_present'],
      ['no_draft', 'model_error'],
    ]);
    const row = tally(cases);
    expect(row.cases).toBe(4);
    expect(row.drafted).toBe(1);
    expect(row.counts.rule_cleared + row.counts.second_check).toBe(0);
  });

  it('takes its cases from true positives of pack rules on prepared suites, spread when capped', () => {
    const label = (id: string, tree: string, line: number): Label => ({
      suite: 'changes',
      tree,
      id,
      file: 'src/calc.js',
      lines: [line, line],
      rule: 'bpm-js-eval',
      dimension: 'sast',
      expect: 'finding',
    });
    const suite = {
      manifest: { id: 'changes' },
      dir,
      prepared: true,
      trees: ['a/after', 'a/before', 'b/after', 'c/after'].map((id) => ({
        suite: 'changes',
        id,
        dir,
      })),
      labels: [label('a', 'a/after', 2), label('b', 'b/after', 2), label('c', 'c/after', 9)],
      policy: 'fp',
    } as unknown as Suite;
    const findings: BenchFinding[] = [
      { ...finding, tree: 'a/after' },
      { ...finding, tree: 'b/after' },
      // A false positive (no label on line 4) is not a case.
      { ...finding, tree: 'b/after', lineStart: 4, lineEnd: 4 },
    ];
    const match = {
      labels: suite.labels,
      rulesRun: new Set(['bpm-js-eval']),
      dimensionsRun: new Set(['sast']),
      policy: () => 'fp' as const,
    };
    const all = fixCases({
      suites: [suite],
      findings,
      match,
      yamlRules: new Set(['bpm-js-eval']),
      maxPerSuite: 10,
    });
    expect(all.map((c) => c.tree)).toEqual(['a/after', 'b/after']);
    expect(all.map((c) => c.known)).toEqual(['pair', 'suite']);
    // A fast-lane rule cannot be re-run on a patch here, so it is not a case.
    expect(
      fixCases({ suites: [suite], findings, match, yamlRules: new Set(), maxPerSuite: 10 }),
    ).toEqual([]);
    expect(spread([1, 2, 3, 4, 5, 6], 3)).toEqual([1, 3, 5]);
  });

  it('reads the real-CVE pair manifest and refuses ids that are not full commits', () => {
    const pairsDir = path.join(dir, 'pairs');
    mkdirSync(pairsDir);
    const pair = {
      id: 'demo-pair',
      advisory: 'CVE-0000-0000',
      language: 'javascript',
      cwe: 79,
      source: {
        repository: 'owner/name',
        licence: 'MIT',
        vulnerable_commit: 'a'.repeat(40),
        fixed_commit: 'b'.repeat(40),
      },
      file: 'lib/render.js',
    };
    writeFileSync(path.join(pairsDir, 'pairs.json'), JSON.stringify({ pairs: [pair] }));
    expect(loadFixPairs(pairsDir).map((p) => p.id)).toEqual(['demo-pair']);
    writeFileSync(
      path.join(pairsDir, 'pairs.json'),
      JSON.stringify({ pairs: [{ ...pair, source: { ...pair.source, fixed_commit: 'abc123' } }] }),
    );
    expect(() => loadFixPairs(pairsDir)).toThrow();
    writeFileSync(
      path.join(pairsDir, 'pairs.json'),
      JSON.stringify({ pairs: [{ ...pair, file: '../escape.js' }] }),
    );
    expect(() => loadFixPairs(pairsDir)).toThrow();
    // The committed manifest parses.
    expect(Array.isArray(loadFixPairs())).toBe(true);
  });

  it('reports per language and suite, one entry per drafting model', () => {
    const o = (outcome: FixOutcome['outcome'], language: string, test = false): FixOutcome => ({
      key: `${language}-${outcome}`,
      suite: language === 'java' ? 'juliet-java' : 'changes',
      language,
      ruleId: 'r',
      cwe: null,
      known: 'suite',
      outcome,
      code: outcome,
      reason: '',
      test,
    });
    const measured = { date: '2026-12-02', commit: null };
    const a = modelReport({
      model: 'haiku',
      checker: 'sonnet',
      engine: 'semgrep x',
      measured,
      outcomes: [
        o('second_check', 'java'),
        o('rule_cleared', 'java'),
        o('rejected', 'java'),
        o('rule_cleared', 'javascript', true),
      ],
    });
    expect(a.byLanguage.java).toMatchObject({ cases: 3, drafted: 3 });
    expect(a.total.withTest).toBe(1);
    const b = modelReport({ model: 'sonnet', checker: null, engine: 'e', measured, outcomes: [] });
    const merged = mergeFixerReport(mergeFixerReport(null, a), b);
    expect(merged.models.map((m) => m.model)).toEqual(['haiku', 'sonnet']);
    expect(mergeFixerReport(merged, { ...a, checker: null }).models).toHaveLength(2);
    const md = renderFixer(merged);
    expect(md).toContain('| java | 3 | 100.0% | 66.7% | 33.3% | 0.0% |');
    expect(md).toContain('`ci_tests` is not');
  });
});

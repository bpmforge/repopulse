import { describe, expect, it } from 'vitest';
import { score, type BenchFinding, type Label, type Outcome } from './match.js';
import { prepareBenchmark } from './run.js';
import {
  addHunt,
  huntFiles,
  languageOf,
  runStages,
  stageSuites,
  type StageModel,
  type JudgeEvidence,
} from './stages.js';
import { suiteEvidence } from './stages-evidence.js';

// W22-10: the staged benchmark's arithmetic, with a scripted model.
const prep = prepareBenchmark({ yaml: false });
const input = { suites: prep.suites, findings: prep.findings, match: prep.match };
const model = (over: Partial<StageModel>): StageModel => ({
  model: 'scripted',
  judge: async () => 'real',
  hunt: async () => [],
  ...over,
});
const now = () => new Date('2026-12-01T00:00:00Z');

describe('staged benchmark (W22-10)', () => {
  it('a judge that calls everything real and a hunt that finds nothing change nothing', async () => {
    const r = await runStages(input, model({}), { now });
    expect(r.judge.all).toEqual(r.rules.all);
    expect(r.hunt.all).toEqual(r.rules.all);
    expect(r.complete).toBe(true);
    expect(r.rules.all.tp).toBeGreaterThan(0);
  });

  it('runs on unseen code only: no adapter suite and no rule fixtures', () => {
    const ids = stageSuites(prep.suites).map((s) => s.manifest.id);
    expect(ids).not.toContain('rule-fixtures');
    expect(ids).not.toContain('iac-adapters');
    expect(ids).toContain('juice-shop');
  });

  it('a judge that calls everything false drops every finding, and counts what it dropped', async () => {
    const r = await runStages(input, model({ judge: async () => 'likely_false_positive' }), {
      now,
    });
    expect(r.judge.all.tp + r.judge.all.fp).toBe(0);
    expect(r.judge.droppedTp).toBe(r.rules.all.tp);
    expect(r.judge.all.fn).toBe(r.rules.all.fn + r.rules.all.tp);
  });

  it('a failed judge call keeps its finding and makes the run incomplete', async () => {
    const r = await runStages(
      input,
      model({
        judge: async () => {
          throw new Error('provider down');
        },
      }),
      { now },
    );
    expect(r.judge.all).toEqual(r.rules.all);
    expect(r.judge.errors).toBe(
      prep.findings.filter((f) => stageSuites(prep.suites).some((s) => s.manifest.id === f.suite))
        .length,
    );
    expect(r.complete).toBe(false);
  });

  it('gives the judge the packet and the code map when asked, and records it (W22-02)', async () => {
    const seen: (JudgeEvidence | null | undefined)[] = [];
    const r = await runStages(
      input,
      model({
        judge: async (_f, _s, evidence) => {
          seen.push(evidence);
          return 'real';
        },
      }),
      { now, judgeMaxPerSuite: 2, evidence: suiteEvidence({ facts: false }) },
    );
    expect(r.judge.evidence).toBe('scan-time packet + code map');
    expect(Object.keys(r.judge.byFinding)).toHaveLength(r.judge.sample.judged);
    expect(Object.values(r.judge.byFinding).every((v) => v === 'real')).toBe(true);
    expect(seen).toHaveLength(r.judge.sample.judged);
    // Every judged file is in its tree's map, parsed; juice-shop's login.ts hit
    // sits inside verifyPreLoginChallenges, and both views agree on that.
    expect(seen.every((e) => e?.graph?.method === 'tree-sitter')).toBe(true);
    const inside = seen.filter((e) => e?.graph?.enclosing);
    expect(inside.length).toBeGreaterThan(0);
    for (const e of inside) expect(e!.packet?.enclosing?.name).toBe(e!.graph!.enclosing!.symbol);
    // Without it, the judge gets the file alone.
    const plain: unknown[] = [];
    const r0 = await runStages(
      input,
      model({ judge: async (_f, _s, e) => (plain.push(e), 'real') }),
      { now, judgeMaxPerSuite: 2 },
    );
    expect(r0.judge.evidence).toBeNull();
    expect(plain.every((e) => e === null)).toBe(true);
  }, 120_000);

  it('a judge sample reads at most N findings a suite, keeps the rest, and reports precision on the sample', async () => {
    const r = await runStages(input, model({ judge: async () => 'likely_false_positive' }), {
      now,
      judgeMaxPerSuite: 2,
    });
    const suites = new Set(prep.findings.map((f) => f.suite));
    expect(r.judge.sample.judged).toBeLessThanOrEqual(2 * suites.size);
    expect(r.judge.sample.judged).toBeLessThan(r.judge.sample.of);
    expect(r.judge.verdicts.likely_false_positive).toBe(r.judge.sample.judged);
    expect(r.judge.droppedTp).toBe(r.judge.sample.tp);
    expect(r.judge.sample.precisionAfter).toBeNull();
    expect(r.judge.errors).toBe(0);
  });

  it('the hunt reads every source file of the stage suites, not only labelled ones', () => {
    const files = huntFiles(prep.suites);
    expect(files.length).toBeGreaterThan(0);
    expect(files.every((f) => languageOf(f.file) !== 'other')).toBe(true);
    // A cap of 3 takes 3 from each suite, or all of a smaller one (rust-ctf is one file).
    const per = new Map<string, number>();
    for (const f of files) per.set(f.suite.manifest.id, (per.get(f.suite.manifest.id) ?? 0) + 1);
    const want = stageSuites(prep.suites).reduce(
      (n, s) => n + Math.min(3, per.get(s.manifest.id) ?? 0),
      0,
    );
    expect(huntFiles(prep.suites, 3)).toHaveLength(want);
  });
});

describe('addHunt', () => {
  const label = (id: string, over: Partial<Label> = {}): Label => ({
    suite: 's',
    tree: 't',
    id,
    file: 'a.ts',
    lines: [10, 12],
    dimension: 'sast',
    expect: 'finding',
    ...over,
  });
  const hunt = (line: number, dim = 'security'): BenchFinding & { hunt: string } => ({
    suite: 's',
    tree: 't',
    file: 'a.ts',
    lineStart: line,
    lineEnd: line,
    ruleId: `ai.hunt.${dim}`,
    dimension: 'sast',
    cwe: null,
    hunt: dim,
  });
  const fn = (l: Label): Outcome => ({
    kind: 'fn',
    suite: l.suite,
    tree: l.tree,
    file: l.file,
    line: l.lines?.[0] ?? null,
    ruleId: null,
    dimension: l.dimension,
    labelId: l.id,
    cwe: null,
  });
  const policy = () => 'fp' as const;

  it('takes a label the rules missed: fn becomes tp', () => {
    const l = label('L1');
    const s = score(addHunt([fn(l)], [hunt(11)], { labels: [l], policy }));
    expect(s).toMatchObject({ tp: 1, fn: 0, fp: 0 });
  });

  it('a second finding on the same defect is a duplicate, not a second tp', () => {
    const l = label('L1');
    const s = score(addHunt([fn(l)], [hunt(10), hunt(12)], { labels: [l], policy }));
    expect(s).toMatchObject({ tp: 1, duplicate: 1, fp: 0 });
  });

  it('a performance finding cannot answer a security label', () => {
    const l = label('L1');
    const s = score(addHunt([fn(l)], [hunt(11, 'performance')], { labels: [l], policy }));
    expect(s).toMatchObject({ tp: 0, fn: 1, fp: 1 });
  });

  it('a finding on a must-stay-quiet label is a false positive; elsewhere the suite policy decides', () => {
    const quiet = label('Q', { expect: 'none' });
    const tn: Outcome = { ...fn(quiet), kind: 'tn' };
    expect(score(addHunt([tn], [hunt(11)], { labels: [quiet], policy }))).toMatchObject({
      fp: 1,
      tn: 0,
    });
    expect(
      score(addHunt([], [hunt(40)], { labels: [], policy: () => 'ignore' as const })),
    ).toMatchObject({ fp: 0, ignored: 1 });
  });
});

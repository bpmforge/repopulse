import { describe, expect, it } from 'vitest';
import type { AnalysisGateway, CompleteResult } from '@repopulse/analysis';
import {
  groupByRule,
  renderBatchAgreement,
  runBatchAgreement,
  sampleEvenly,
} from './batch-agreement.js';
import { gatewayBatchJudge } from './batch-agreement-model.js';
import type { BenchFinding } from './match.js';
import { prepareBenchmark } from './run.js';
import { benchKey } from './stages-model.js';
import type { JudgeVerdict } from './stages.js';

// W30-08: judge verdicts at batch 4 against a larger batch, on the benchmark.
const prep = prepareBenchmark({ yaml: false });
const input = { suites: prep.suites, findings: prep.findings, match: prep.match };
const now = () => new Date('2026-12-01T00:00:00Z');

describe('batch agreement (W30-08)', () => {
  it('two sizes that answer alike agree on every finding, and the larger one makes fewer calls', async () => {
    const r = await runBatchAgreement(
      input,
      async (group, size) => ({
        verdicts: group.map(() => 'real' as const),
        calls: Math.ceil(group.length / size),
      }),
      { model: 'scripted', now },
    );
    expect(r.findings).toBeGreaterThan(0);
    expect(r.agreement).toMatchObject({
      compared: r.findings,
      same: r.findings,
      rate: 1,
      flips: [],
    });
    expect(r.sizes.map((s) => s.size)).toEqual([4, 16]);
    expect(r.sizes[1]!.calls).toBeLessThanOrEqual(r.sizes[0]!.calls);
    expect(renderBatchAgreement(r)).toContain('agree on **100.0%**');
  });

  it('counts disagreements by direction and by label, and no verdict is never compared', async () => {
    let n = 0;
    const flipEvery = 3;
    const r = await runBatchAgreement(
      input,
      async (group, size) => ({
        verdicts: group.map((): JudgeVerdict | null => {
          if (size === 4) return 'real';
          n += 1;
          if (n % 7 === 0) return null;
          return n % flipEvery === 0 ? 'likely_false_positive' : 'real';
        }),
        calls: 1,
      }),
      { model: 'scripted', now },
    );
    const flipped = r.agreement.flips.reduce((t, f) => t + f.tp + f.fp + f.other, 0);
    expect(r.agreement.compared).toBe(r.findings - r.sizes[1]!.errors);
    expect(r.agreement.same + flipped).toBe(r.agreement.compared);
    expect(
      r.agreement.flips.every((f) => f.from === 'real' && f.to === 'likely_false_positive'),
    ).toBe(true);
    const dropped = r.sizes[1]!;
    expect(dropped.droppedTp + dropped.droppedFp).toBeLessThanOrEqual(
      dropped.verdicts.likely_false_positive,
    );
  });

  it('a failed rule group is no verdict for its findings, and is reported', async () => {
    const r = await runBatchAgreement(
      input,
      async () => {
        throw new Error('provider down');
      },
      { model: 'scripted', now, maxFindings: 5 },
    );
    expect(r.findings).toBe(5);
    expect(r.sizes[0]!.errors).toBe(5);
    expect(r.agreement.compared).toBe(0);
    expect(r.agreement.rate).toBeNull();
    expect(r.errors.length).toBeGreaterThan(0);
  });

  it('groups by rule in a stable order and samples across the list', () => {
    const f = (ruleId: string, file: string): { finding: BenchFinding } => ({
      finding: {
        suite: 's',
        tree: 't',
        file,
        lineStart: 1,
        lineEnd: 1,
        ruleId,
        dimension: 'sast',
        cwe: null,
      },
    });
    const g = groupByRule([f('b', '2.ts'), f('a', '1.ts'), f('b', '1.ts')]);
    expect(g.map((x) => x.map((y) => benchKey(y.finding)))).toEqual([
      ['s/t/1.ts:1:a'],
      ['s/t/1.ts:1:b', 's/t/2.ts:1:b'],
    ]);
    expect(sampleEvenly([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 5)).toEqual([0, 2, 4, 6, 8]);
  });
});

describe('gatewayBatchJudge', () => {
  // A model that answers every hit "real", citing the hit's own flagged line.
  function model(opts: { garbleBatches?: boolean } = {}) {
    const hits: number[] = [];
    const gateway: AnalysisGateway = {
      async complete(prompt): Promise<CompleteResult> {
        const sections = prompt.split(/^## Hit /m).slice(1);
        const answer = (text: string) => {
          const line = Number(/Flagged lines: (\d+)-/.exec(text)?.[1] ?? '1');
          const quote = new RegExp(`^\\s*${line}\\| (.*)$`, 'm').exec(text)?.[1]?.trim() ?? '';
          return {
            verdict: 'real',
            confidence: 4,
            citations: [{ line, quote: quote.slice(0, 20) }],
            rationale: 'the parameter reaches exec',
            vex_justification: null,
            vex_statement: null,
            patch: null,
          };
        };
        hits.push(Math.max(1, sections.length));
        const text =
          sections.length === 0
            ? JSON.stringify(answer(prompt))
            : opts.garbleBatches
              ? 'not json'
              : JSON.stringify(sections.map((s) => ({ hit: /^(H\d+)/.exec(s)![1], ...answer(s) })));
        return { text, model: 'scripted', tokensIn: 1, tokensOut: 1, costUsd: null, durationMs: 1 };
      },
      async health() {
        return { ok: true };
      },
    };
    return { gateway, hits };
  }
  const group = Array.from({ length: 6 }, (_, i) => ({
    finding: {
      suite: 's',
      tree: 't',
      file: `src/f${i}.ts`,
      lineStart: 2,
      lineEnd: 2,
      ruleId: 'exec-user-input',
      dimension: 'sast',
      cwe: null,
    } satisfies BenchFinding,
    source: ['export function run(cmd: string) {', `  return exec(cmd + "${i}");`, '}'].join('\n'),
  }));

  it("packs a rule's hits by the batch size, as the judge does", async () => {
    const m = model();
    const at4 = await gatewayBatchJudge({ gateway: m.gateway, contextWindow: 200_000 })(group, 4);
    expect(m.hits).toEqual([4, 2]);
    expect(at4).toEqual({ verdicts: Array(6).fill('real'), calls: 2 });
    const m16 = model();
    const at16 = await gatewayBatchJudge({ gateway: m16.gateway, contextWindow: 200_000 })(
      group,
      16,
    );
    expect(m16.hits).toEqual([6]);
    expect(at16.calls).toBe(1);
  });

  it('a hit rejected in a batched answer is asked again alone', async () => {
    const m = model({ garbleBatches: true });
    const r = await gatewayBatchJudge({ gateway: m.gateway, contextWindow: 200_000 })(group, 16);
    expect(m.hits).toEqual([6, 1, 1, 1, 1, 1, 1]);
    expect(r.verdicts).toEqual(Array(6).fill('real'));
  });
});

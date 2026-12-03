// Does a bigger judge batch change the verdicts? (W30-08)
//
// A hosted model now takes up to 16 hits of one rule a call instead of 4. That
// is only safe if the model answers each hit the same way in a bigger batch.
// This runs the product's judge over the benchmark corpus's rule findings
// twice, once per batch size, grouped by rule exactly as a scan's judge run
// groups them, and reports: how often the two runs agree on a finding, which
// way the disagreements go, and how many real (tp) and false (fp) findings
// each size dropped. The corpus is labelled, so a disagreement can be read as
// better or worse, not only as different.
//
// Pure arithmetic here; the model side is injected (batch-agreement-model.ts).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { matchFindings, type BenchFinding } from './match.js';
import { benchKey } from './stages-model.js';
import { stageSuites, type JudgeVerdict, type StageInput } from './stages.js';

/** Judges one rule's findings at one batch size; null = no verdict (error or rejected twice). */
export type BatchJudge = (
  group: readonly { finding: BenchFinding; source: string }[],
  batchSize: number,
) => Promise<{ verdicts: (JudgeVerdict | null)[]; calls: number }>;

export interface BatchSizeResult {
  size: number;
  calls: number;
  verdicts: Record<JudgeVerdict, number>;
  /** Findings with no verdict: a provider error, or an answer rejected alone too. */
  errors: number;
  /** Real findings (tp) this size called a likely false positive, and false ones (fp). */
  droppedTp: number;
  droppedFp: number;
}

export interface BatchAgreementReport {
  schema: 1;
  model: string;
  ranAt: string;
  findings: number;
  rules: number;
  sizes: BatchSizeResult[];
  agreement: {
    /** Findings both sizes gave a verdict for. */
    compared: number;
    same: number;
    /** same / compared, 0-1; null when nothing was compared. */
    rate: number | null;
    /** Disagreements by direction (smaller size's verdict -> larger size's). */
    flips: { from: JudgeVerdict; to: JudgeVerdict; tp: number; fp: number; other: number }[];
  };
  errors: string[];
}

/** Rule findings grouped by rule, in a stable order (the judge asks one rule at a time). */
export function groupByRule<T extends { finding: BenchFinding }>(items: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  const sorted = [...items].sort((a, b) => benchKey(a.finding).localeCompare(benchKey(b.finding)));
  for (const it of sorted) {
    const k = `${it.finding.dimension}\u0000${it.finding.ruleId}`;
    const g = groups.get(k);
    if (g) g.push(it);
    else groups.set(k, [it]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, g]) => g);
}

/** Every n-th finding so a cap still spans the corpus. */
export function sampleEvenly<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  const step = items.length / max;
  return Array.from({ length: max }, (_, i) => items[Math.floor(i * step)]!);
}

export async function runBatchAgreement(
  input: StageInput,
  judge: BatchJudge,
  opts: {
    model: string;
    sizes?: readonly [number, number];
    concurrency?: number;
    maxFindings?: number;
    now?: () => Date;
    read?: (abs: string) => string;
  },
): Promise<BatchAgreementReport> {
  const read = opts.read ?? ((abs: string) => readFileSync(abs, 'utf8'));
  const [small, large] = opts.sizes ?? [4, 16];
  const suites = stageSuites(input.suites);
  const ids = new Set(suites.map((s) => s.manifest.id));
  const treeDir = new Map(
    suites.flatMap((s) => s.trees.map((t) => [`${s.manifest.id}/${t.id}`, t.dir])),
  );
  const labels = input.match.labels.filter((l) => ids.has(l.suite));
  const all = input.findings.filter((f) => ids.has(f.suite));
  const findings = sampleEvenly(all, opts.maxFindings ?? Number.POSITIVE_INFINITY);
  const kindOf = new Map(
    matchFindings({ findings: all, ...input.match, labels })
      .filter((o) => o.ruleId !== null)
      .map((o) => [`${o.suite}/${o.tree}/${o.file}:${o.line}:${o.ruleId}`, o.kind]),
  );
  const errors: string[] = [];
  const items = findings.map((finding) => ({
    finding,
    source: read(path.join(treeDir.get(`${finding.suite}/${finding.tree}`)!, finding.file)),
  }));
  const groups = groupByRule(items);

  const runSize = async (size: number) => {
    const verdict = new Map<string, JudgeVerdict | null>();
    let calls = 0;
    let next = 0;
    const width = Math.max(1, opts.concurrency ?? 4);
    await Promise.all(
      Array.from({ length: Math.min(width, groups.length) }, async () => {
        while (next < groups.length) {
          const g = groups[next++]!;
          try {
            const r = await judge(g, size);
            calls += r.calls;
            g.forEach((it, i) => verdict.set(benchKey(it.finding), r.verdicts[i] ?? null));
          } catch (err) {
            errors.push(`size ${size}, rule ${g[0]!.finding.ruleId}: ${String(err)}`);
            for (const it of g) verdict.set(benchKey(it.finding), null);
          }
        }
      }),
    );
    const counts: Record<JudgeVerdict, number> = {
      real: 0,
      likely_false_positive: 0,
      needs_human: 0,
    };
    let errs = 0;
    let droppedTp = 0;
    let droppedFp = 0;
    for (const it of items) {
      const k = benchKey(it.finding);
      const v = verdict.get(k) ?? null;
      if (v === null) {
        errs += 1;
        continue;
      }
      counts[v] += 1;
      if (v === 'likely_false_positive') {
        const kind = kindOf.get(k);
        if (kind === 'tp') droppedTp += 1;
        if (kind === 'fp') droppedFp += 1;
      }
    }
    const result: BatchSizeResult = {
      size,
      calls,
      verdicts: counts,
      errors: errs,
      droppedTp,
      droppedFp,
    };
    return { result, verdict };
  };

  const a = await runSize(small);
  const b = await runSize(large);
  let compared = 0;
  let same = 0;
  const flips = new Map<string, BatchAgreementReport['agreement']['flips'][number]>();
  for (const it of items) {
    const k = benchKey(it.finding);
    const x = a.verdict.get(k) ?? null;
    const y = b.verdict.get(k) ?? null;
    if (x === null || y === null) continue;
    compared += 1;
    if (x === y) {
      same += 1;
      continue;
    }
    const f = flips.get(`${x}>${y}`) ?? { from: x, to: y, tp: 0, fp: 0, other: 0 };
    const kind = kindOf.get(k);
    if (kind === 'tp') f.tp += 1;
    else if (kind === 'fp') f.fp += 1;
    else f.other += 1;
    flips.set(`${x}>${y}`, f);
  }
  return {
    schema: 1,
    model: opts.model,
    ranAt: (opts.now ?? (() => new Date()))().toISOString(),
    findings: items.length,
    rules: groups.length,
    sizes: [a.result, b.result],
    agreement: {
      compared,
      same,
      rate: compared === 0 ? null : same / compared,
      flips: [...flips.values()].sort((p, q) =>
        `${p.from}${p.to}`.localeCompare(`${q.from}${q.to}`),
      ),
    },
    errors,
  };
}

const pct = (n: number | null) => (n === null ? 'n/a' : `${(n * 100).toFixed(1)}%`);

export function renderBatchAgreement(r: BatchAgreementReport): string {
  const [a, b] = r.sizes;
  const lines = [
    `# Judge batch size: ${a!.size} vs ${b!.size} hits a call (W30-08)`,
    '',
    `Model: ${r.model}. Ran ${r.ranAt.slice(0, 10)}. ${r.findings} rule findings over ${r.rules} rules (benchmark stage suites).`,
    '',
    `Verdicts agree on **${pct(r.agreement.rate)}** of the ${r.agreement.compared} findings both sizes answered.`,
    '',
    '| Batch | Calls | Real | Likely false | Needs human | No verdict | Real ones dropped | False ones dropped |',
    '| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...r.sizes.map(
      (s) =>
        `| ${s.size} | ${s.calls} | ${s.verdicts.real} | ${s.verdicts.likely_false_positive} | ${s.verdicts.needs_human} | ${s.errors} | ${s.droppedTp} | ${s.droppedFp} |`,
    ),
    '',
  ];
  if (r.agreement.flips.length > 0) {
    lines.push(
      `Where they differ (batch ${a!.size} verdict -> batch ${b!.size} verdict; tp = a real finding, fp = a false one):`,
      '',
      '| From | To | tp | fp | unlabelled |',
      '| --- | --- | ---: | ---: | ---: |',
      ...r.agreement.flips.map((f) => `| ${f.from} | ${f.to} | ${f.tp} | ${f.fp} | ${f.other} |`),
      '',
    );
  }
  if (r.errors.length > 0) {
    lines.push(`${r.errors.length} rule groups failed; their findings count as no verdict.`, '');
  }
  return lines.join('\n');
}

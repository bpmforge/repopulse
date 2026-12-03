import type { LabMeasuredManifest } from './lab-measured.js';

// Every shipped rule with its measured precision (W30-29), published with each
// rulepack release as docs/benchmarks/rule-precision.md.
//
// Two measurements, side by side and never blended (the same rule as
// apps/api/src/lib/rule-precision.ts): the labelled benchmark corpus
// (docs/benchmarks/report.json, true and false positives on code with known
// answers) and the Rule Lab (judged hits on public projects). A rule with
// neither says "not measured", never a default.

interface ReportRule {
  rule: string;
  engine: string;
  dimension?: string;
  score: { tp: number; fp: number; precision: number | null };
}

export interface RulePrecisionRow {
  ruleId: string;
  benchmark: { tp: number; fp: number; precision: number | null } | null;
  lab: {
    judged: number;
    real: number;
    false: number;
    precision: number | null;
    live: boolean;
  } | null;
}

/** Pure: one row per shipped or measured rule, sorted by id. */
export function rulePrecisionRows(args: {
  shipped: readonly string[];
  report: { byRule?: ReportRule[] };
  lab: LabMeasuredManifest;
}): RulePrecisionRow[] {
  const bench = new Map((args.report.byRule ?? []).map((r) => [r.rule, r.score]));
  const lab = new Map(
    [
      ...args.lab.rules.map((e) => [e, true] as const),
      ...args.lab.notLive.map((e) => [e, false] as const),
    ].map(([e, live]) => [
      e.ruleId,
      { judged: e.judged, real: e.real, false: e.false, precision: e.precision, live },
    ]),
  );
  // W22-01: the fact pack's rules record facts about files and raise no
  // finding, so there is no precision to publish for them.
  const ids = new Set(
    [...args.shipped, ...bench.keys(), ...lab.keys()].filter((id) => !id.startsWith('bpm-fact-')),
  );
  return [...ids].sort().map((ruleId) => {
    const b = bench.get(ruleId);
    return {
      ruleId,
      benchmark: b && b.tp + b.fp > 0 ? { tp: b.tp, fp: b.fp, precision: b.precision } : null,
      lab: lab.get(ruleId) ?? null,
    };
  });
}

export function renderRulePrecision(args: Parameters<typeof rulePrecisionRows>[0]): string {
  const rows = rulePrecisionRows(args);
  const pct = (p: number | null) => (p === null ? '—' : `${(p * 100).toFixed(1)}%`);
  const measured = rows.filter((r) => r.benchmark || r.lab).length;
  return [
    '# Rule precision, per rule (W30-29)',
    '',
    `Every rule the rulepacks ship, with its measured precision. ${measured} of ${rows.length} rules are measured; the rest say "not measured".`,
    'Benchmark: true and false positives on the labelled corpus (docs/BENCHMARKS.md). Rule Lab: hits on public',
    `projects judged by the AI judge (docs/design/RULE_LAB.md), measured ${args.lab.measured.date ?? 'not yet'}. The two are never blended.`,
    'Regenerated with each rulepack release (`rule-lab:measure --render-only` after `bench`).',
    '',
    '| Rule | Benchmark precision | Benchmark TP / FP | Lab precision | Lab real / false | Lab start |',
    '|---|--:|--:|--:|--:|---|',
    ...rows.map((r) => {
      const b = r.benchmark;
      const l = r.lab;
      return `| \`${r.ruleId}\` | ${b ? pct(b.precision) : 'not measured'} | ${b ? `${b.tp} / ${b.fp}` : '—'} | ${l ? pct(l.precision) : 'not measured'} | ${l ? `${l.real} / ${l.false}` : '—'} | ${l ? (l.live ? 'live' : 'shadow') : '—'} |`;
    }),
    '',
  ].join('\n');
}

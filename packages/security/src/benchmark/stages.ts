// Staged accuracy (W22-10): what each layer adds, measured on the same corpus.
//
//   rules            the deterministic engines alone (the published benchmark)
//   rules + judge    the same findings after a model judged each one; a
//                    `likely_false_positive` verdict drops the finding, as the
//                    product would hide it from the default view
//   + hunt           plus what a model found reading each file on its own
//
// Pure scoring here; the model calls are injected (stages-model.ts), so the
// arithmetic is tested without a model. A provider error is never scored as an
// answer: a judge call that fails KEEPS the finding (the product keeps an
// unjudged finding too) and a hunt call that fails adds nothing, and both are
// counted, so a run with errors says so beside its numbers.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { GraphContext } from '../triage/graph.js';
import type { ContextPacket } from '../triage/packet.js';
import { treeFiles, type Suite } from './corpus.js';
import {
  matchFindings,
  score,
  scoreBy,
  type BenchFinding,
  type Label,
  type MatchInput,
  type Outcome,
  type Score,
} from './match.js';

export type JudgeVerdict = 'real' | 'likely_false_positive' | 'needs_human';

/** A finding a model raised while reading a file, already mapped to a line range. */
export interface HuntFinding {
  lineStart: number;
  lineEnd: number;
  /** The specialist's dimension: security, performance, ai_slop, code_health. */
  dimension: string;
  cwe: number | null;
}

/**
 * W22-02: the evidence a scan gives the judge beside the file: the scan-time
 * packet and the code map's view. The benchmark builds both from the suite
 * tree when asked (--evidence), so before/after is the same run twice.
 */
export interface JudgeEvidence {
  packet: ContextPacket | null;
  graph: GraphContext | null;
}

/** What --evidence plugs in: a label for the report and the builder. */
export interface StageEvidence {
  label: string;
  /** Built once for every finding the judge will read, same order. */
  of: (items: { finding: BenchFinding; treeDir: string }[]) => Promise<(JudgeEvidence | null)[]>;
}

export interface StageModel {
  /** Display name, recorded with the numbers. */
  model: string;
  judge(
    finding: BenchFinding,
    source: string,
    evidence?: JudgeEvidence | null,
  ): Promise<JudgeVerdict>;
  hunt(file: { path: string; content: string }): Promise<HuntFinding[]>;
}

/**
 * Which benchmark dimensions a hunt finding can satisfy. The specialists name
 * areas by job, the corpus by scanner family; a security reviewer reporting a
 * logged secret or an unlogged failure is answering the same label a rule
 * would, so it counts there too.
 */
export const HUNT_DIMENSIONS: Record<string, readonly string[]> = {
  security: ['sast', 'secrets', 'logging'],
  performance: ['performance'],
  ai_slop: ['slop'],
  code_health: ['slop'],
};

/** Language of a corpus file, by extension; what the per-language rows are keyed on. */
export function languageOf(file: string): string {
  const ext = path.extname(file).toLowerCase();
  const map: Record<string, string> = {
    '.js': 'javascript',
    '.jsx': 'javascript',
    '.mjs': 'javascript',
    '.cjs': 'javascript',
    '.ts': 'typescript',
    '.tsx': 'typescript',
    '.py': 'python',
    '.go': 'go',
    '.java': 'java',
    '.kt': 'kotlin',
    '.swift': 'swift',
    '.rs': 'rust',
    '.c': 'c',
    '.h': 'c',
    '.cpp': 'cpp',
    '.cs': 'csharp',
    '.rb': 'ruby',
    '.php': 'php',
  };
  return map[ext] ?? 'other';
}

/**
 * Suites a stage runs on: static suites that were prepared, without the
 * regression floor (rule-fixtures are each rule's own trigger cases; a model
 * reading them says nothing about unseen code).
 */
export function stageSuites(suites: readonly Suite[]): Suite[] {
  return suites.filter(
    (s) => s.prepared && s.manifest.lane !== 'adapters' && s.manifest.id !== 'rule-fixtures',
  );
}

function overlaps(a: { lineStart: number; lineEnd: number }, lines?: readonly [number, number]) {
  return !lines || (a.lineStart <= lines[1] && a.lineEnd >= lines[0]);
}

/** A hunt finding speaks to a label: same file, overlapping lines, a dimension it can answer. */
export function huntSatisfies(f: BenchFinding & { hunt: string }, l: Label): boolean {
  if (f.suite !== l.suite || f.tree !== l.tree || f.file !== l.file) return false;
  if (!overlaps(f, l.lines)) return false;
  if (l.cwe !== undefined && f.cwe !== null) return f.cwe === l.cwe;
  return (HUNT_DIMENSIONS[f.hunt] ?? []).includes(l.dimension);
}

/**
 * Add hunt findings to a stage's outcomes. Rule findings keep the labels they
 * took; a hunt finding first takes a label the rules MISSED (fn -> tp, kind
 * kept as 'tp'), then counts as a duplicate where the rules already had it,
 * as an FP on a must-stay-quiet label, and otherwise per the suite's policy.
 */
export function addHunt(
  base: readonly Outcome[],
  hunt: readonly (BenchFinding & { hunt: string })[],
  input: Pick<MatchInput, 'labels' | 'policy'>,
): Outcome[] {
  const labels = new Map(input.labels.map((l) => [`${l.suite}/${l.tree}/${l.id}`, l]));
  const key = (o: { suite: string; tree: string; labelId: string | null }) =>
    `${o.suite}/${o.tree}/${o.labelId}`;
  const out = [...base];
  const missed = new Set(base.filter((o) => o.kind === 'fn').map(key));
  const found = new Set(base.filter((o) => o.kind === 'tp').map(key));
  const sorted = [...hunt].sort(
    (a, b) =>
      a.suite.localeCompare(b.suite) ||
      a.tree.localeCompare(b.tree) ||
      a.file.localeCompare(b.file) ||
      a.lineStart - b.lineStart,
  );
  for (const f of sorted) {
    const base = {
      suite: f.suite,
      tree: f.tree,
      file: f.file,
      line: f.lineStart,
      ruleId: f.ruleId,
      dimension: f.dimension,
      cwe: f.cwe,
    };
    const candidates = [...labels.values()].filter((l) => huntSatisfies(f, l));
    const take = candidates.find(
      (l) => l.expect === 'finding' && missed.has(`${l.suite}/${l.tree}/${l.id}`),
    );
    if (take) {
      const k = `${take.suite}/${take.tree}/${take.id}`;
      missed.delete(k);
      found.add(k);
      const at = out.findIndex((o) => o.kind === 'fn' && key(o) === k);
      if (at >= 0) out.splice(at, 1);
      out.push({ ...base, kind: 'tp', labelId: take.id });
      continue;
    }
    const already = candidates.find((l) => l.expect === 'finding');
    if (already) {
      out.push({ ...base, kind: 'duplicate', labelId: already.id });
      continue;
    }
    const quiet = candidates.find((l) => l.expect === 'none');
    if (quiet) {
      const k = `${quiet.suite}/${quiet.tree}/${quiet.id}`;
      const at = out.findIndex((o) => o.kind === 'tn' && key(o) === k);
      if (at >= 0) out.splice(at, 1);
      out.push({ ...base, kind: 'fp', labelId: quiet.id });
      continue;
    }
    out.push({
      ...base,
      kind: input.policy(f.suite) === 'ignore' ? 'ignored' : 'fp',
      labelId: null,
    });
  }
  return out;
}

export interface StageScores {
  all: Score;
  byLanguage: { key: string; score: Score }[];
  bySuite: { key: string; score: Score }[];
  byDimension: { key: string; score: Score }[];
}

function scores(outcomes: readonly Outcome[]): StageScores {
  return {
    all: score(outcomes),
    byLanguage: scoreBy(outcomes, (o) => languageOf(o.file)),
    bySuite: scoreBy(outcomes, (o) => o.suite),
    byDimension: scoreBy(outcomes, (o) => o.dimension),
  };
}

export interface StagesReport {
  schema: 1;
  model: string;
  ranAt: string;
  corpus: { id: string; commit: string | null; files: number; labels: number }[];
  rules: StageScores;
  judge: StageScores & {
    verdicts: Record<JudgeVerdict, number>;
    /** W22-02: what the judge was given beside the file (null = the file alone). */
    evidence: string | null;
    /** Each judged finding's verdict (null = error), keyed suite/tree/file:line:rule, to compare runs. */
    byFinding: Record<string, JudgeVerdict | null>;
    errors: number;
    /** Real findings (tp) the judge dropped, and false ones (fp) it dropped. */
    droppedTp: number;
    droppedFp: number;
    /**
     * The findings the judge read: all of them, or an even sample of each
     * suite (--judge-max-per-suite; unjudged findings are kept, as the product
     * keeps an unjudged finding). Precision over that sample before and after.
     */
    sample: {
      judged: number;
      of: number;
      tp: number;
      fp: number;
      precisionBefore: number | null;
      precisionAfter: number | null;
    };
  };
  hunt: StageScores & { files: number; findings: number; errors: number };
  /** Which stages had provider errors; a number beside an error is a lower bound of effort, not of accuracy. */
  complete: boolean;
  errors: string[];
}

export interface StageInput {
  suites: readonly Suite[];
  findings: readonly BenchFinding[];
  match: Omit<MatchInput, 'findings'>;
}

/**
 * Every file the hunt reads: each source file in the stage suites' trees,
 * labelled or not, so a finding on clean code is counted against the model.
 * `maxPerSuite` caps each suite's share (Juliet alone is about a thousand
 * files), taking every n-th file so the sample spans the suite; the report
 * records how many were read.
 */
export function huntFiles(
  suites: readonly Suite[],
  maxPerSuite = Number.POSITIVE_INFINITY,
): { suite: Suite; tree: string; file: string; abs: string }[] {
  const out: { suite: Suite; tree: string; file: string; abs: string }[] = [];
  for (const suite of stageSuites(suites)) {
    const mine: typeof out = [];
    for (const tree of suite.trees) {
      for (const file of treeFiles(tree.dir)) {
        if (languageOf(file) === 'other') continue;
        mine.push({ suite, tree: tree.id, file, abs: path.join(tree.dir, file) });
      }
    }
    if (mine.length <= maxPerSuite) out.push(...mine);
    else {
      const step = mine.length / maxPerSuite;
      for (let i = 0; i < maxPerSuite; i++) out.push(mine[Math.floor(i * step)]!);
    }
  }
  return out;
}

/** Every finding, or at most `maxPerSuite` of each suite taken evenly across it. */
export function judgeSample(
  findings: readonly BenchFinding[],
  maxPerSuite = Number.POSITIVE_INFINITY,
): Set<BenchFinding> {
  const bySuite = new Map<string, BenchFinding[]>();
  for (const f of findings) {
    const xs = bySuite.get(f.suite);
    if (xs) xs.push(f);
    else bySuite.set(f.suite, [f]);
  }
  const out = new Set<BenchFinding>();
  for (const xs of bySuite.values()) {
    if (xs.length <= maxPerSuite) xs.forEach((f) => out.add(f));
    else {
      const step = xs.length / maxPerSuite;
      for (let i = 0; i < maxPerSuite; i++) out.add(xs[Math.floor(i * step)]!);
    }
  }
  return out;
}

/** `fn` over `items`, at most `width` at a time, results in order. */
async function poolMap<T, R>(
  items: readonly T[],
  fn: (t: T) => Promise<R>,
  width: number,
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(Math.max(1, width), items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

/** W22-02: the evidence for every finding the judge reads; empty when not asked for. */
async function judgeEvidence(
  list: BenchFinding[],
  dirOf: (f: BenchFinding) => string,
  evidence: StageEvidence | undefined,
): Promise<Map<BenchFinding, JudgeEvidence | null>> {
  const out = new Map<BenchFinding, JudgeEvidence | null>();
  if (!evidence) return out;
  // Evidence is extra: a failure to build it judges each file alone.
  const built = await evidence
    .of(list.map((finding) => ({ finding, treeDir: dirOf(finding) })))
    .catch(() => list.map(() => null));
  list.forEach((f, i) => out.set(f, built[i] ?? null));
  return out;
}

export async function runStages(
  input: StageInput,
  model: StageModel,
  opts: {
    concurrency?: number;
    now?: () => Date;
    read?: (abs: string) => string;
    huntMaxFiles?: number;
    /** Most rule findings the judge reads per suite, sampled evenly. */
    judgeMaxPerSuite?: number;
    /** W22-02: the packet and code map per finding; absent = the file alone. */
    evidence?: StageEvidence;
  } = {},
): Promise<StagesReport> {
  const read = opts.read ?? ((abs: string) => readFileSync(abs, 'utf8'));
  const suites = stageSuites(input.suites);
  const ids = new Set(suites.map((s) => s.manifest.id));
  const findings = input.findings.filter((f) => ids.has(f.suite));
  const labels = input.match.labels.filter((l) => ids.has(l.suite));
  const match = { ...input.match, labels };
  const errors: string[] = [];
  const treeDir = new Map(
    suites.flatMap((s) => s.trees.map((t) => [`${s.manifest.id}/${t.id}`, t.dir])),
  );

  const pool = <T, R>(items: readonly T[], fn: (t: T) => Promise<R>) =>
    poolMap(items, fn, opts.concurrency ?? 4);

  // Stage 1: rules alone.
  const rulesOutcomes = matchFindings({ findings, ...match });

  // Stage 2: the judge reads every rule finding.
  const verdicts: Record<JudgeVerdict, number> = {
    real: 0,
    likely_false_positive: 0,
    needs_human: 0,
  };
  let judgeErrors = 0;
  const toJudge = judgeSample(findings, opts.judgeMaxPerSuite);
  const dirOf = (f: BenchFinding) => treeDir.get(`${f.suite}/${f.tree}`)!;
  const evidenceOf = await judgeEvidence(
    findings.filter((f) => toJudge.has(f)),
    dirOf,
    opts.evidence,
  );
  const judged = await pool(findings, async (f) => {
    if (!toJudge.has(f)) return null;
    try {
      const source = read(path.join(dirOf(f), f.file));
      const v = await model.judge(f, source, evidenceOf.get(f) ?? null);
      verdicts[v] += 1;
      return v;
    } catch (err) {
      judgeErrors += 1;
      errors.push(
        `judge ${f.suite}/${f.tree}/${f.file}:${f.lineStart} ${f.ruleId}: ${String(err)}`,
      );
      return null;
    }
  });
  const kept = findings.filter((_, i) => judged[i] !== 'likely_false_positive');
  const judgeOutcomes = matchFindings({ findings: kept, ...match });
  const dropped = findings.filter((_, i) => judged[i] === 'likely_false_positive');
  const kindOf = new Map(
    rulesOutcomes
      .filter((o) => o.ruleId !== null)
      .map((o) => [`${o.suite}/${o.tree}/${o.file}:${o.line}:${o.ruleId}`, o.kind]),
  );
  const kindFor = (f: BenchFinding) =>
    kindOf.get(`${f.suite}/${f.tree}/${f.file}:${f.lineStart}:${f.ruleId}`);
  const droppedKinds = dropped.map(kindFor);
  const sampleKinds = [...toJudge].map(kindFor);
  const sTp = sampleKinds.filter((k) => k === 'tp').length;
  const sFp = sampleKinds.filter((k) => k === 'fp').length;
  const dTp = droppedKinds.filter((k) => k === 'tp').length;
  const dFp = droppedKinds.filter((k) => k === 'fp').length;
  const ratio = (tp: number, fp: number) => (tp + fp === 0 ? null : tp / (tp + fp));

  // Stage 3: the hunt reads every labelled file on its own.
  const files = huntFiles(input.suites, opts.huntMaxFiles);
  let huntErrors = 0;
  const hunted = await pool(files, async (h) => {
    try {
      const found = await model.hunt({ path: h.file, content: read(h.abs) });
      return found.map((x): BenchFinding & { hunt: string } => ({
        suite: h.suite.manifest.id,
        tree: h.tree,
        file: h.file,
        lineStart: x.lineStart,
        lineEnd: x.lineEnd,
        ruleId: `ai.hunt.${x.dimension}`,
        dimension: (HUNT_DIMENSIONS[x.dimension] ?? [x.dimension])[0]!,
        cwe: x.cwe,
        hunt: x.dimension,
      }));
    } catch (err) {
      huntErrors += 1;
      errors.push(`hunt ${h.suite.manifest.id}/${h.tree}/${h.file}: ${String(err)}`);
      return [];
    }
  });
  const huntFindings = hunted.flat();
  const huntOutcomes = addHunt(judgeOutcomes, huntFindings, match);

  return {
    schema: 1,
    model: model.model,
    ranAt: (opts.now ?? (() => new Date()))().toISOString(),
    corpus: suites.map((s) => ({
      id: s.manifest.id,
      commit: s.manifest.fetch?.commit ?? s.manifest.source.commit ?? null,
      files: new Set(s.labels.map((l) => `${l.tree}/${l.file}`)).size,
      labels: s.labels.length,
    })),
    rules: scores(rulesOutcomes),
    judge: {
      ...scores(judgeOutcomes),
      verdicts,
      evidence: opts.evidence?.label ?? null,
      byFinding: Object.fromEntries(
        findings.flatMap((f, i) =>
          toJudge.has(f)
            ? [[`${f.suite}/${f.tree}/${f.file}:${f.lineStart}:${f.ruleId}`, judged[i] ?? null]]
            : [],
        ),
      ),
      errors: judgeErrors,
      droppedTp: dTp,
      droppedFp: dFp,
      sample: {
        judged: toJudge.size,
        of: findings.length,
        tp: sTp,
        fp: sFp,
        precisionBefore: ratio(sTp, sFp),
        precisionAfter: ratio(sTp - dTp, sFp - dFp),
      },
    },
    hunt: {
      ...scores(huntOutcomes),
      files: files.length,
      findings: huntFindings.length,
      errors: huntErrors,
    },
    complete: errors.length === 0,
    errors,
  };
}

const pct = (n: number | null): string => (n === null ? '—' : `${(n * 100).toFixed(1)}%`);

/** The markdown table docs/benchmarks/stages.md carries. */
export function renderStages(r: StagesReport): string {
  const row = (name: string, s: Score) =>
    `| ${name} | ${s.tp} | ${s.fp} | ${s.fn} | ${pct(s.precision)} | ${pct(s.recall)} |`;
  const head = '| Stage | TP | FP | FN | Precision | Recall |\n|---|--:|--:|--:|--:|--:|';
  const langs = [
    ...new Set([...r.rules.byLanguage, ...r.hunt.byLanguage].map((x) => x.key)),
  ].sort();
  const get = (xs: { key: string; score: Score }[], k: string) =>
    xs.find((x) => x.key === k)?.score;
  const lines = [
    `# Staged accuracy: rules, + AI judge, + AI hunt`,
    '',
    `Model: **${r.model}**. Ran ${r.ranAt}. ${r.complete ? 'Complete: no provider errors.' : `**Incomplete: ${r.errors.length} provider error(s)**; a failed judge call kept its finding and a failed hunt call added nothing.`}`,
    '',
    'Generated by `pnpm --filter @repopulse/security bench:stages` (W22-10). The rules stage is the',
    'published benchmark over the same suites; the judge drops a finding it calls likely false;',
    'the hunt adds what a model found reading each labelled file on its own.',
    '',
    head,
    row('Rules alone', r.rules.all),
    row('Rules + AI judge', r.judge.all),
    row('Rules + AI judge + AI hunt', r.hunt.all),
    '',
    `Judge evidence: ${r.judge.evidence ?? 'the file alone'}.`,
    '',
    `Judge verdicts: ${r.judge.verdicts.real} real, ${r.judge.verdicts.likely_false_positive} likely false, ${r.judge.verdicts.needs_human} needs a human; ${r.judge.errors} errors. It dropped ${r.judge.droppedFp} false and ${r.judge.droppedTp} real findings.`,
    ...(r.judge.sample.judged < r.judge.sample.of
      ? [
          `The judge read an even sample: ${r.judge.sample.judged} of ${r.judge.sample.of} rule findings (unjudged ones are kept, so the judge row understates its effect). On the sample (${r.judge.sample.tp} real, ${r.judge.sample.fp} false): precision ${pct(r.judge.sample.precisionBefore)} before the judge, ${pct(r.judge.sample.precisionAfter)} after.`,
        ]
      : []),
    `Hunt: ${r.hunt.files} files read, ${r.hunt.findings} findings, ${r.hunt.errors} errors.`,
    '',
    '## By language (precision / recall)',
    '',
    '| Language | Rules | + Judge | + Hunt |',
    '|---|--:|--:|--:|',
    ...langs.map((k) => {
      const cell = (s: Score | undefined) => (s ? `${pct(s.precision)} / ${pct(s.recall)}` : '—');
      return `| ${k} | ${cell(get(r.rules.byLanguage, k))} | ${cell(get(r.judge.byLanguage, k))} | ${cell(get(r.hunt.byLanguage, k))} |`;
    }),
    '',
    '## Corpus',
    '',
    '| Suite | Commit | Files | Labels |',
    '|---|---|--:|--:|',
    ...r.corpus.map(
      (c) =>
        `| ${c.id} | ${c.commit ? `\`${c.commit.slice(0, 12)}\`` : 'ours'} | ${c.files} | ${c.labels} |`,
    ),
    '',
  ];
  if (r.errors.length)
    lines.push('## Errors', '', ...r.errors.slice(0, 50).map((e) => `- ${e}`), '');
  return lines.join('\n');
}

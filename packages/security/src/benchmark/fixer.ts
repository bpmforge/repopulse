import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { ANTI_SLOP_SCANNER_KEY } from '../scanners/anti-slop/run.js';
import { LOGGING_SCANNER_KEY } from '../scanners/logging/run.js';
import { PERF_SCANNER_KEY } from '../scanners/perf/run.js';
import { SEMGREP_SCANNER_KEY } from '../scanners/semgrep/scanner.js';
import { PatchRejectedError, validateAndApply } from '../patches/diff.js';
import { buildPatchPrompt, extractNoSafeFix, PATCH_PROMPT_VERSION } from '../patches/prompt.js';
import { runSecondCheck, type SecondCheckAsk } from '../patches/second-check.js';
import { extractTest } from '../patches/fix-test.js';
import {
  hitDedupKey,
  verifyPatch,
  type FileRuleRunner,
  type RuleHit,
  type RuleRunInput,
  type RuleRunOutput,
} from '../patches/verify.js';
import { cacheDir, CORPUS_DIR, type Suite, type Tree } from './corpus.js';
import { runYamlPacks, type YamlPacks, type YamlTool } from './engines.js';
import { matchFindings, type BenchFinding, type MatchInput } from './match.js';
import { languageOf } from './stages.js';

// The fixer benchmark (W30-26): how often the product's own fixer reaches each
// level of proof on code whose weakness is known.
//
// Each case is a real weakness a shipped rule finds on a labelled corpus file:
//   - pairs: the `changes` suite (a correct file and the same file after one
//     edit added a defect) and the fix-pairs manifest (public CVE fixes, a
//     vulnerable and a fixed commit each, fetched by bench:prepare-fix-pairs);
//   - suite cases: the true positives on Juliet and the OWASP Benchmark,
//     whose safe variants sit in the same suite but not as a before/after pair.
// For each, the fixer is run exactly as a scan runs it: the same prompt
// (buildPatchPrompt), the same shape gate (validateAndApply), the same guards
// and before/after re-scan (verifyPatch), and the same second check
// (runSecondCheck) with a checker model that did not draft. The only stand-in
// is the rule runner: the benchmark has no scan image, so the packs run through
// whichever of opengrep or semgrep is on the machine, as the rest of the
// benchmark does. No database, no forge, no customer code.
//
// `ci_tests` is never measured: it needs the customer's own CI (N-2, Repo
// Pulse runs no code). The report says how many fixes shipped a test for it.

// ---- The corpus of known fixes ---------------------------------------------

/** The suite of hand-written before/after pairs; its `after` trees hold the defect. */
export const PAIR_SUITE = 'changes';

/** Where the real-CVE pairs are listed, and where their prep step puts the files. */
export const FIX_PAIRS_DIR = path.join(CORPUS_DIR, 'fix-pairs');

const sha = z.string().regex(/^[0-9a-f]{40}$/, 'a full 40-character commit id');

/**
 * One public vulnerable/fixed pair. Every field is checked against the
 * upstream repository before a pair is committed: the ids are never typed
 * from memory (scripts read them with `git ls-remote` / the advisory).
 */
export const fixPairSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
    /** The advisory the fix closed: CVE-..., GHSA-..., or the project's own id. */
    advisory: z.string().min(1),
    language: z.string().min(1),
    cwe: z.number().int().positive(),
    source: z
      .object({
        /** owner/name on github.com. */
        repository: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
        licence: z.string().min(1),
        vulnerable_commit: sha,
        fixed_commit: sha,
      })
      .strict(),
    /** The file the fix changed, at its path in the repository. */
    file: z
      .string()
      .min(1)
      .refine(
        (f) => !f.startsWith('/') && !f.split('/').some((s) => s === '..' || s === ''),
        'a relative path inside the repository',
      ),
    /** sha256 of the file at each commit, recorded by the prep step. */
    sha256: z
      .object({
        vulnerable: z.string().regex(/^[0-9a-f]{64}$/),
        fixed: z.string().regex(/^[0-9a-f]{64}$/),
      })
      .strict()
      .optional(),
    note: z.string().optional(),
  })
  .strict();
export type FixPair = z.infer<typeof fixPairSchema>;

export const fixPairManifestSchema = z
  .object({
    description: z.string().optional(),
    pairs: z.array(fixPairSchema),
  })
  .strict();

export function loadFixPairs(dir: string = FIX_PAIRS_DIR): FixPair[] {
  const file = path.join(dir, 'pairs.json');
  if (!existsSync(file)) return [];
  const manifest = fixPairManifestSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const ids = new Set<string>();
  for (const p of manifest.pairs) {
    if (ids.has(p.id)) throw new Error(`fix-pairs: duplicate id ${p.id}`);
    ids.add(p.id);
    if (p.source.vulnerable_commit === p.source.fixed_commit) {
      throw new Error(`fix-pairs: ${p.id} names the same commit twice`);
    }
  }
  return manifest.pairs;
}

/** A pair's vulnerable file, once prepared: a one-file tree under the cache. */
export function pairTree(pair: FixPair, dir: string = FIX_PAIRS_DIR): Tree | null {
  const root = path.join(cacheDir(dir), pair.id, 'vulnerable');
  return existsSync(path.join(root, pair.file))
    ? { suite: 'fix-pairs', id: pair.id, dir: root }
    : null;
}

// ---- Cases -------------------------------------------------------------------

export interface FixCase {
  /** suite/tree/file:line:rule — the same identity the other benchmark tools use. */
  key: string;
  suite: string;
  tree: string;
  /** Absolute tree directory. */
  dir: string;
  file: string;
  language: string;
  finding: BenchFinding;
  /** `pair`: a known fixed version exists beside it; `suite`: a safe variant elsewhere in the suite. */
  known: 'pair' | 'suite';
  advisory?: string;
}

const caseKey = (f: BenchFinding) => `${f.suite}/${f.tree}/${f.file}:${f.lineStart}:${f.ruleId}`;

/** Every `n`th item, so a capped suite is a spread, not its first few files. */
export function spread<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  const step = items.length / max;
  return Array.from({ length: max }, (_, i) => items[Math.floor(i * step)]!);
}

/**
 * The fixer's cases: one per true positive (a label a YAML-pack rule
 * satisfied), from the pair suite, Juliet and the OWASP Benchmark, plus every
 * pack finding on a prepared fix pair that names the pair's CWE.
 */
export function fixCases(args: {
  suites: readonly Suite[];
  findings: readonly BenchFinding[];
  match: Omit<MatchInput, 'findings'>;
  /** Rule ids the YAML packs own; only those can be re-run on a patched file here. */
  yamlRules: ReadonlySet<string>;
  pairs?: readonly { pair: FixPair; tree: Tree; findings: readonly BenchFinding[] }[];
  only?: readonly string[];
  maxPerSuite: number;
}): FixCase[] {
  const wanted = new Set(args.only ?? [PAIR_SUITE, 'juliet-java', 'owasp-benchmark', 'fix-pairs']);
  const outcomes = matchFindings({ findings: args.findings, ...args.match });
  const byKey = new Map(args.findings.map((f) => [caseKey(f), f]));
  const out: FixCase[] = [];

  for (const suite of args.suites) {
    const id = suite.manifest.id;
    if (!wanted.has(id) || !suite.prepared) continue;
    const trees = new Map(suite.trees.map((t) => [t.id, t]));
    const cases: FixCase[] = [];
    for (const o of outcomes) {
      if (o.kind !== 'tp' || o.suite !== id || o.ruleId === null || o.line === null) continue;
      if (!args.yamlRules.has(o.ruleId)) continue;
      const f = byKey.get(`${o.suite}/${o.tree}/${o.file}:${o.line}:${o.ruleId}`);
      const tree = trees.get(o.tree);
      if (!f || !tree) continue;
      cases.push({
        key: caseKey(f),
        suite: id,
        tree: o.tree,
        dir: tree.dir,
        file: o.file,
        language: languageOf(o.file),
        finding: f,
        // A pair only where the defect is in an `after` tree with its correct
        // `before` beside it; a label on a before tree has no known fix there.
        known:
          id === PAIR_SUITE &&
          o.tree.endsWith('/after') &&
          trees.has(o.tree.replace(/after$/, 'before'))
            ? 'pair'
            : 'suite',
      });
    }
    cases.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    out.push(...spread(cases, args.maxPerSuite));
  }

  if (wanted.has('fix-pairs')) {
    const cases: FixCase[] = [];
    for (const { pair, tree, findings } of args.pairs ?? []) {
      // The pair's own weakness: a pack rule on the changed file with its CWE.
      const f = findings.find(
        (x) => x.file === pair.file && x.cwe === pair.cwe && args.yamlRules.has(x.ruleId),
      );
      if (!f) continue;
      cases.push({
        key: caseKey(f),
        suite: 'fix-pairs',
        tree: tree.id,
        dir: tree.dir,
        file: pair.file,
        language: pair.language,
        finding: f,
        known: 'pair',
        advisory: pair.advisory,
      });
    }
    out.push(...spread(cases, args.maxPerSuite));
  }
  return out;
}

// ---- The rule runner ---------------------------------------------------------

/** The scanner each pack dimension's findings are stored under (runners.ts). */
export function scannerKeyFor(dimension: string): string {
  if (dimension === 'logging') return LOGGING_SCANNER_KEY;
  if (dimension === 'performance') return PERF_SCANNER_KEY;
  if (dimension === 'slop') return ANTI_SLOP_SCANNER_KEY;
  return SEMGREP_SCANNER_KEY;
}

/** A benchmark finding as the rule hit the pack runners produce for it. */
export function hitOf(
  f: Pick<BenchFinding, 'file' | 'lineStart' | 'ruleId' | 'dimension' | 'cwe'>,
): RuleHit {
  return {
    scannerKey: scannerKeyFor(f.dimension),
    ruleId: f.ruleId,
    dimension: f.dimension,
    file: f.file,
    lineStart: f.lineStart,
    // The evidence quote every pack scanner stores (runners.ts packRunner).
    evidenceQuote: `${f.file}:${f.lineStart} — ${f.ruleId}`,
    title: f.ruleId,
    cwe: f.cwe !== null ? `CWE-${f.cwe}` : null,
  };
}

/**
 * Every YAML pack over the one-file directory verifyPatch writes, through the
 * engine on this machine: the benchmark's stand-in for the scan image's packs.
 */
export function benchRuleRunner(tool: YamlTool, packs: YamlPacks): FileRuleRunner {
  return {
    key: `bench_${tool.name}`,
    scannerKeys: [
      SEMGREP_SCANNER_KEY,
      LOGGING_SCANNER_KEY,
      PERF_SCANNER_KEY,
      ANTI_SLOP_SCANNER_KEY,
    ],
    scansDir: true,
    async run(input: RuleRunInput): Promise<RuleRunOutput> {
      try {
        const run = runYamlPacks(tool, [{ suite: 'fix', id: 'state', dir: input.dir }], packs);
        if (run.errors.includes(`fix/state/${input.file}`)) {
          return {
            status: 'failed',
            hits: [],
            reason: `${tool.name} could not parse ${input.file}`,
          };
        }
        return {
          status: 'succeeded',
          hits: run.findings.map(hitOf),
          toolVersions: { [tool.name]: tool.version },
        };
      } catch (err) {
        return {
          status: 'failed',
          hits: [],
          reason: err instanceof Error ? err.message : String(err),
        };
      }
    },
  };
}

// ---- One case ------------------------------------------------------------------

/** The model that drafts, as the benchmark calls it. */
export interface FixDrafter {
  /** The name the report keys rows on. */
  model: string;
  draft(prompt: string): Promise<{ text: string; model: string | null }>;
}

/**
 * Where a case ended. The last three are kept fixes, by proof level;
 * the rest say why there was no kept fix.
 */
export const FIX_OUTCOMES = [
  'no_draft',
  'no_safe_fix',
  'diff_rejected',
  'rejected',
  'failed',
  'rule_cleared',
  'second_check',
] as const;
export type FixOutcomeKind = (typeof FIX_OUTCOMES)[number];

export interface FixOutcome {
  key: string;
  suite: string;
  language: string;
  ruleId: string;
  cwe: number | null;
  known: FixCase['known'];
  outcome: FixOutcomeKind;
  /** The verdict or rejection code (`target_still_present`, `diff_no_hunks`...). */
  code: string;
  reason: string;
  /** The fix shipped a test for the customer's CI (W30-25). Never run here. */
  test: boolean;
  /** Why a kept fix's test was not kept, where one was asked for (W30-34). */
  testNote?: string;
  /** The second check's status on a kept fix. */
  secondCheck?: 'agrees' | 'disagrees' | 'not_run';
  diff?: string;
}

export async function fixOne(
  c: FixCase,
  deps: {
    drafter: FixDrafter;
    runners: readonly FileRuleRunner[];
    checker?: SecondCheckAsk;
    /** Scratch root for verifyPatch; a fresh temp dir when absent. */
    root?: string;
  },
): Promise<FixOutcome> {
  const f = c.finding;
  const base = {
    key: c.key,
    suite: c.suite,
    language: c.language,
    ruleId: f.ruleId,
    cwe: f.cwe,
    known: c.known,
    test: false,
  };
  const end = (
    outcome: FixOutcomeKind,
    code: string,
    reason: string,
    more: Partial<FixOutcome> = {},
  ) => ({
    ...base,
    outcome,
    code,
    reason: reason.slice(0, 500),
    ...more,
  });
  const source = readFileSync(path.join(c.dir, c.file), 'utf8');
  const hit = hitOf(f);
  const prompt = buildPatchPrompt(
    {
      file: c.file,
      lineStart: f.lineStart,
      lineEnd: f.lineEnd,
      title: f.ruleId,
      ruleId: f.ruleId,
      scannerKey: hit.scannerKey,
      evidence: hit.evidenceQuote,
      recommendation: '',
    },
    source,
  );

  let completion: { text: string; model: string | null };
  try {
    completion = await deps.drafter.draft(prompt);
  } catch (err) {
    return end('no_draft', 'model_error', err instanceof Error ? err.message : String(err));
  }
  const noSafeFix = extractNoSafeFix(completion.text);
  if (noSafeFix !== null) return end('no_safe_fix', 'no_safe_fix', noSafeFix);

  let applied;
  try {
    applied = validateAndApply({ modelText: completion.text, file: c.file, source });
  } catch (err) {
    if (!(err instanceof PatchRejectedError)) throw err;
    return end('diff_rejected', `diff_${err.code}`, err.message);
  }
  const test = extractTest(completion.text, c.file);
  const target = {
    dedupKey: hitDedupKey(hit),
    scannerKey: hit.scannerKey,
    ruleId: f.ruleId,
    file: c.file,
  };
  const root = deps.root ?? mkdtempSync(path.join(tmpdir(), 'rp-fixer-'));
  try {
    const verdict = await verifyPatch({
      target,
      before: source,
      after: applied.after,
      runners: deps.runners,
      treeComplete: false,
      root,
    });
    const diff = applied.canonicalDiff;
    if (verdict.status !== 'verified') {
      return end(verdict.status, verdict.code, verdict.reason, { diff });
    }
    const second = await runSecondCheck({
      target,
      title: f.ruleId,
      before: verdict.hits.before,
      after: verdict.hits.after,
      diff,
      patchedSource: applied.after,
      drafterModel: completion.model,
      ask: deps.checker,
    });
    return end(second.proofLevel, verdict.code, second.record.reason, {
      diff,
      test: test?.ok === true,
      ...(test && !test.ok ? { testNote: test.reason } : {}),
      secondCheck: second.record.status,
    });
  } finally {
    if (deps.root === undefined) rmSync(root, { recursive: true, force: true });
  }
}

// ---- The report ----------------------------------------------------------------

export interface FixerRow {
  cases: number;
  /** A diff that applied and went to the re-scan. */
  drafted: number;
  counts: Record<FixOutcomeKind, number>;
  /** Kept fixes (rule_cleared or better) that shipped a test for the customer's CI. */
  withTest: number;
}

export interface FixerModelReport {
  model: string;
  /** The second check's model, or null when none was given (every kept fix then stays at rule_cleared). */
  checker: string | null;
  promptVersion: string;
  engine: string;
  measured: { date: string; commit: string | null };
  total: FixerRow;
  byLanguage: Record<string, FixerRow>;
  bySuite: Record<string, FixerRow>;
  outcomes: FixOutcome[];
}

export interface FixerReport {
  /** One entry per drafting model, newest run per model kept. */
  models: FixerModelReport[];
}

function emptyRow(): FixerRow {
  return {
    cases: 0,
    drafted: 0,
    counts: Object.fromEntries(FIX_OUTCOMES.map((k) => [k, 0])) as Record<FixOutcomeKind, number>,
    withTest: 0,
  };
}

export function tally(outcomes: readonly FixOutcome[]): FixerRow {
  const row = emptyRow();
  for (const o of outcomes) {
    row.cases++;
    row.counts[o.outcome]++;
    if (o.outcome === 'rejected' || o.outcome === 'failed' || isKept(o)) row.drafted++;
    if (isKept(o) && o.test) row.withTest++;
  }
  return row;
}

export const isKept = (o: Pick<FixOutcome, 'outcome'>) =>
  o.outcome === 'rule_cleared' || o.outcome === 'second_check';

function groupBy(outcomes: readonly FixOutcome[], key: (o: FixOutcome) => string) {
  const groups = new Map<string, FixOutcome[]>();
  for (const o of outcomes) groups.set(key(o), [...(groups.get(key(o)) ?? []), o]);
  return Object.fromEntries([...groups.keys()].sort().map((k) => [k, tally(groups.get(k)!)]));
}

export function modelReport(args: {
  model: string;
  checker: string | null;
  engine: string;
  measured: { date: string; commit: string | null };
  outcomes: FixOutcome[];
}): FixerModelReport {
  return {
    model: args.model,
    checker: args.checker,
    promptVersion: PATCH_PROMPT_VERSION,
    engine: args.engine,
    measured: args.measured,
    total: tally(args.outcomes),
    byLanguage: groupBy(args.outcomes, (o) => o.language),
    bySuite: groupBy(args.outcomes, (o) => o.suite),
    outcomes: args.outcomes,
  };
}

/** The previous report with this model's entry replaced, models in name order. */
export function mergeFixerReport(prev: FixerReport | null, next: FixerModelReport): FixerReport {
  const models = (prev?.models ?? []).filter((m) => m.model !== next.model);
  models.push(next);
  models.sort((a, b) => (a.model < b.model ? -1 : a.model > b.model ? 1 : 0));
  return { models };
}

export async function runFixer(
  cases: readonly FixCase[],
  deps: Parameters<typeof fixOne>[1] & { concurrency?: number; onCase?: (o: FixOutcome) => void },
): Promise<FixOutcome[]> {
  const out: FixOutcome[] = new Array(cases.length);
  let next = 0;
  const worker = async () => {
    while (next < cases.length) {
      const i = next++;
      const c = cases[i]!;
      try {
        out[i] = await fixOne(c, deps);
      } catch (err) {
        out[i] = {
          key: c.key,
          suite: c.suite,
          language: c.language,
          ruleId: c.finding.ruleId,
          cwe: c.finding.cwe,
          known: c.known,
          outcome: 'failed',
          code: 'error',
          reason: (err instanceof Error ? err.message : String(err)).slice(0, 500),
          test: false,
        };
      }
      deps.onCase?.(out[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, deps.concurrency ?? 2) }, worker));
  return out;
}

const pct = (n: number, d: number) => (d === 0 ? '—' : `${((100 * n) / d).toFixed(1)}%`);

function rowLine(name: string, r: FixerRow): string {
  const kept = r.counts.rule_cleared + r.counts.second_check;
  return `| ${name} | ${r.cases} | ${pct(r.drafted, r.cases)} | ${pct(kept, r.cases)} | ${pct(r.counts.second_check, r.cases)} | ${pct(r.withTest, r.cases)} |`;
}

export function renderFixer(report: FixerReport): string {
  const lines = [
    '# Fixer benchmark (W30-26)',
    '',
    'How often the fixer reaches each level of proof on code with a known weakness,',
    'per drafting model. Each case is a true positive a shipped rule finds on the',
    'corpus; the fixer drafts, the patch goes through the same shape gate, guards,',
    're-scan and second check a scan uses. Shares are of all cases.',
    '',
    '- **Drafted**: a diff that applied to the file and went to the re-scan.',
    '- **Rule no longer matches**: kept, at `rule_cleared` or better.',
    '- **Second check agrees**: other rules of the same weakness class and a model that',
    '  did not draft both find it gone (`second_check`).',
    '- **Test shipped**: a kept fix came with a test for your CI. `ci_tests` is not',
    '  measured here: Repo Pulse runs no tests; your CI reports that level.',
    '',
  ];
  if (report.models.length === 0) lines.push('No runs yet.', '');
  for (const m of report.models) {
    lines.push(
      `## ${m.model}`,
      '',
      `Second check: ${m.checker ?? 'no checker model given, so no fix could pass it'}. Engine: ${m.engine}. Prompt ${m.promptVersion}. Measured ${m.measured.date}${m.measured.commit ? ` at ${m.measured.commit.slice(0, 8)}` : ''}.`,
      '',
      '| | Cases | Drafted | Rule no longer matches | Second check agrees | Test shipped |',
      '|---|---:|---:|---:|---:|---:|',
      rowLine('**All**', m.total),
      ...Object.entries(m.byLanguage).map(([k, r]) => rowLine(k, r)),
      '',
      '| Suite | Cases | Drafted | Rule no longer matches | Second check agrees | Test shipped |',
      '|---|---:|---:|---:|---:|---:|',
      ...Object.entries(m.bySuite).map(([k, r]) => rowLine(k, r)),
      '',
      'Where the rest ended: ' +
        FIX_OUTCOMES.filter((k) => k !== 'rule_cleared' && k !== 'second_check')
          .map((k) => `${k} ${m.total.counts[k]}`)
          .join(', ') +
        '.',
      '',
    );
  }
  return lines.join('\n');
}

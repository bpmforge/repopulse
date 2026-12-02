import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { shippedRuleIds, RULEPACKS_DIR } from './shipped-ids.js';

// Rule Lab: draft rules from public fix commits (W30-28).
//
// A public advisory whose fix is one commit gives a real weakness, the code
// before it was fixed and the code after. A model is shown both and asked for
// ONE Opengrep rule; the rule is kept only if it fires on the vulnerable file
// and is silent on the fixed one, run by the same engine the product runs.
// A kept rule enters the Lab pack as a SHADOW candidate (`metadata.lifecycle:
// candidate`) with its advisory, repository and fix commit recorded; shadow
// findings never reach the default list, scores or CI (W18-29), and a rule
// leaves shadow only through the measured promotion path (W30-29, the
// install's 20 findings / 30 days / under 20% false).
//
// NOTHING HERE PROMOTES A RULE OR CHANGES AN EXISTING ONE. The writer appends
// to the Lab pack only, refuses any id the product already ships in any pack
// (a registry row keyed by a shipped id would re-state that rule; shipped-ids
// .ts), forces `lifecycle: candidate` whatever the model wrote, and never
// rewrites a rule already in the Lab pack. fix-draft.test.ts holds this.

export const FIX_DRAFT_PROMPT_VERSION = 'rule-lab-fix-draft.v1';

/** Every Lab rule id starts with this, so a Lab rule is never mistaken for a hand-written one. */
export const LAB_ID_PREFIX = 'bpm-lab-';

/** The Lab pack: one file, appended to, among the shipped semgrep packs. */
export const LAB_PACK_FILE = path.join(RULEPACKS_DIR, 'semgrep', 'bpm-lab.v1.yaml');

/** Largest file shown to the model, per side. */
const MAX_SIDE_BYTES = 24 * 1024;

/** The languages a drafted rule may name (Opengrep ids). */
const LANGUAGES = new Set([
  'javascript',
  'typescript',
  'python',
  'java',
  'go',
  'ruby',
  'php',
  'csharp',
  'kotlin',
  'rust',
  'c',
  'cpp',
  'swift',
]);

/** Keys a drafted rule may carry. Anything else (fix:, options:, paths:) is refused. */
const RULE_KEYS = new Set([
  'id',
  'languages',
  'severity',
  'message',
  'mode',
  'pattern',
  'patterns',
  'pattern-either',
  'pattern-regex',
  'pattern-sources',
  'pattern-sinks',
  'pattern-sanitizers',
  'metadata',
]);

export interface FixPairInput {
  /** The advisory the fix closed (CVE-..., GHSA-...). */
  advisory: string;
  cwe: number;
  language: string;
  repository: string;
  fixedCommit: string;
  /** Path of the changed file in the repository. */
  file: string;
  vulnerable: string;
  fixed: string;
}

export function buildFixRulePrompt(pair: FixPairInput): string {
  const clip = (s: string) =>
    Buffer.byteLength(s) > MAX_SIDE_BYTES ? `${s.slice(0, MAX_SIDE_BYTES)}\n… (cut)` : s;
  return [
    'You write static-analysis rules for Opengrep (Semgrep syntax). Below is one file from a',
    `public project before and after the commit that fixed ${pair.advisory} (CWE-${pair.cwe}).`,
    '',
    'Write ONE rule that matches the weakness in the BEFORE file and does NOT match the AFTER',
    'file. Match the shape of the weakness, not this project: no project-specific names unless',
    'the weakness is about a specific library API. Prefer taint mode for a source-to-sink flow.',
    '',
    `Answer with JSON only: {"rule": {"id": "${LAB_ID_PREFIX}<short-kebab-name>", "languages": ["${pair.language}"],`,
    '"severity": "ERROR"|"WARNING", "message": "<one sentence a developer reads>", and the',
    'pattern keys (pattern, patterns, pattern-either, pattern-regex, or mode: taint with',
    'pattern-sources / pattern-sinks / pattern-sanitizers)}}.',
    'If no rule can tell the two files apart without matching ordinary safe code, answer',
    '{"no_rule": "<why>"}.',
    '',
    `File: ${pair.file}`,
    '',
    'BEFORE (vulnerable):',
    '```',
    clip(pair.vulnerable),
    '```',
    '',
    'AFTER (fixed):',
    '```',
    clip(pair.fixed),
    '```',
  ].join('\n');
}

export type DraftedRule = Record<string, unknown> & { id: string };

export type ParsedDraft = { ok: true; rule: DraftedRule } | { ok: false; reason: string };

function firstJsonObject(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * The model's rule, checked for shape and stamped. The model's own metadata
 * is dropped: lifecycle, CWE and provenance are written here, so a draft can
 * never ship live or claim another source.
 */
export function parseDraftedRule(
  text: string,
  pair: FixPairInput,
  opts: { model: string; taken?: ReadonlySet<string> },
): ParsedDraft {
  const answer = firstJsonObject(text) as Record<string, unknown> | null;
  if (!answer) return { ok: false, reason: 'the answer was not JSON' };
  if (typeof answer.no_rule === 'string') {
    return { ok: false, reason: `the model wrote no rule: ${answer.no_rule.slice(0, 300)}` };
  }
  const rule = answer.rule as Record<string, unknown> | undefined;
  if (!rule || typeof rule !== 'object') return { ok: false, reason: 'no "rule" in the answer' };
  const id = rule.id;
  if (typeof id !== 'string' || !new RegExp(`^${LAB_ID_PREFIX}[a-z0-9][a-z0-9-]{2,60}$`).test(id)) {
    return { ok: false, reason: `the id must be ${LAB_ID_PREFIX}<kebab-name>` };
  }
  const taken = opts.taken ?? shippedRuleIds();
  if (taken.has(id)) {
    return { ok: false, reason: `${id} is already a shipped rule; a Lab draft never changes one` };
  }
  const extra = Object.keys(rule).filter((k) => !RULE_KEYS.has(k));
  if (extra.length > 0)
    return { ok: false, reason: `keys not allowed in a draft: ${extra.join(', ')}` };
  const langs = rule.languages;
  if (
    !Array.isArray(langs) ||
    langs.length === 0 ||
    !langs.every((l) => LANGUAGES.has(String(l)))
  ) {
    return { ok: false, reason: 'languages must name supported languages' };
  }
  if (rule.severity !== 'ERROR' && rule.severity !== 'WARNING') {
    return { ok: false, reason: 'severity must be ERROR or WARNING' };
  }
  if (typeof rule.message !== 'string' || rule.message.trim() === '') {
    return { ok: false, reason: 'the rule has no message' };
  }
  const taint = rule.mode === 'taint';
  if (rule.mode !== undefined && !taint) return { ok: false, reason: 'mode may only be taint' };
  const hasPattern = ['pattern', 'patterns', 'pattern-either', 'pattern-regex'].some(
    (k) => rule[k] !== undefined,
  );
  if (taint ? !(rule['pattern-sources'] && rule['pattern-sinks']) : !hasPattern) {
    return { ok: false, reason: 'the rule has nothing to match' };
  }
  const rest = { ...rule };
  delete rest.metadata;
  return {
    ok: true,
    rule: {
      ...rest,
      id,
      metadata: {
        lifecycle: 'candidate',
        cwe: `CWE-${pair.cwe}`,
        provenance:
          'Rule Lab draft from a public fix commit (W30-28); not copied from any registry.',
        source: {
          advisory: pair.advisory,
          repository: pair.repository,
          fixed_commit: pair.fixedCommit,
        },
        drafted_by: opts.model,
        prompt_version: FIX_DRAFT_PROMPT_VERSION,
      },
    },
  };
}

// ---- YAML -------------------------------------------------------------------
//
// The product reads rule ids off `- id:` lines (readRulepack, shipped-ids), so
// the pack is written as block YAML. Every string is a JSON string, which is a
// valid YAML double-quoted scalar, so no pattern text can break out of it.

function yamlValue(v: unknown, indent: string): string {
  if (Array.isArray(v)) {
    if (v.length === 0) return ' []';
    return v
      .map((item) => {
        const body = yamlValue(item, `${indent}  `);
        return isBlock(item) ? `\n${indent}- ${body.trimStart()}` : `\n${indent}-${body}`;
      })
      .join('');
  }
  if (v && typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>);
    if (entries.length === 0) return ' {}';
    return entries
      .map(([k, val]) => `\n${indent}${JSON.stringify(k)}:${yamlValue(val, `${indent}  `)}`)
      .join('');
  }
  if (typeof v === 'string') return ` ${JSON.stringify(v)}`;
  if (typeof v === 'number' || typeof v === 'boolean') return ` ${String(v)}`;
  return ' null';
}

const isBlock = (v: unknown) => v !== null && typeof v === 'object';

/** One rule as a `rules:` list item, `- id:` first so the id readers find it. */
export function ruleYaml(rule: DraftedRule): string {
  const { id, ...rest } = rule;
  const lines = [`  - id: ${JSON.stringify(id)}`];
  for (const [k, v] of Object.entries(rest))
    lines.push(`    ${JSON.stringify(k)}:${yamlValue(v, '      ')}`);
  return lines.join('\n') + '\n';
}

const PACK_HEADER = `# bpm-lab — rules drafted by the Rule Lab from public fix commits (W30-28).
#
# Written by packages/security/src/rules/fix-draft.ts, never by hand. Each rule
# fired on the vulnerable file of its advisory's fix and was silent on the fixed
# file, and records its advisory, repository and fix commit. EVERY RULE IS A
# CANDIDATE (shadow): it is measured, never shown by default, and leaves shadow
# only through the measured promotion path (W30-29). docs/design/RULE_LAB.md.
rules:
`;

/** Ids already in the Lab pack. */
export function labPackIds(file: string = LAB_PACK_FILE): Set<string> {
  if (!existsSync(file)) return new Set();
  const ids = new Set<string>();
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*-\s+id:\s*["']?([^"'\s#]+)/.exec(line);
    if (m?.[1]) ids.add(m[1]);
  }
  return ids;
}

/**
 * Appends kept rules to the Lab pack. Refuses, by throwing, a rule that is not
 * a Lab candidate or whose id is shipped anywhere already (Lab pack included).
 */
export function appendToLabPack(
  rules: readonly DraftedRule[],
  opts: { file?: string; taken?: ReadonlySet<string> } = {},
): number {
  const file = opts.file ?? LAB_PACK_FILE;
  const taken = new Set([...(opts.taken ?? shippedRuleIds()), ...labPackIds(file)]);
  for (const r of rules) {
    const meta = r.metadata as { lifecycle?: unknown } | undefined;
    if (!r.id.startsWith(LAB_ID_PREFIX) || meta?.lifecycle !== 'candidate') {
      throw new Error(`${r.id}: only Lab candidates are written to the Lab pack`);
    }
    if (taken.has(r.id))
      throw new Error(`${r.id}: already shipped; a Lab draft never changes a rule`);
    taken.add(r.id);
  }
  if (rules.length === 0) return 0;
  const before = existsSync(file) ? readFileSync(file, 'utf8') : PACK_HEADER;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, before + rules.map(ruleYaml).join(''));
  return rules.length;
}

// ---- Testing a draft on its pair ---------------------------------------------

export interface EngineTool {
  bin: string;
  name: 'opengrep' | 'semgrep';
}

export interface PairTest {
  vulnerableHits: number;
  fixedHits: number;
  /** The engine refused the rule (bad syntax) or failed; the reason. */
  error?: string;
}

/** Runs one rule over each side, each in its own one-file directory. */
export function testRuleOnPair(rule: DraftedRule, pair: FixPairInput, tool: EngineTool): PairTest {
  const scratch = mkdtempSync(path.join(tmpdir(), 'rp-lab-draft-'));
  try {
    const ruleFile = path.join(scratch, 'rule.yaml');
    writeFileSync(ruleFile, `rules:\n${ruleYaml(rule)}`);
    const count = (side: 'vulnerable' | 'fixed'): number | string => {
      const dir = path.join(scratch, side);
      const target = path.join(dir, pair.file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, pair[side]);
      const proc = spawnSync(
        tool.bin,
        [
          'scan',
          '--json',
          '--quiet',
          ...(tool.name === 'semgrep'
            ? ['--metrics=off', '--disable-version-check']
            : ['--taint-intrafile']),
          '--config',
          ruleFile,
          dir,
        ],
        {
          encoding: 'utf8',
          maxBuffer: 64 * 1024 * 1024,
          env: {
            ...process.env,
            SEMGREP_ENABLE_VERSION_CHECK: '0',
            SEMGREP_SEND_METRICS: 'off',
            PYTHONUTF8: '1',
          },
        },
      );
      let out: { results?: unknown[]; errors?: { message?: string; level?: string }[] };
      try {
        out = JSON.parse(proc.stdout || '{}');
      } catch {
        return `${tool.name} gave no JSON (exit ${proc.status}): ${(proc.stderr ?? '').slice(0, 200)}`;
      }
      const fatal = (out.errors ?? []).find((e) => e.level !== 'warn');
      if (fatal) return `${tool.name} refused the rule: ${(fatal.message ?? '').slice(0, 300)}`;
      return (out.results ?? []).length;
    };
    const v = count('vulnerable');
    if (typeof v === 'string') return { vulnerableHits: 0, fixedHits: 0, error: v };
    const f = count('fixed');
    if (typeof f === 'string') return { vulnerableHits: v, fixedHits: 0, error: f };
    return { vulnerableHits: v, fixedHits: f };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

// ---- A batch -------------------------------------------------------------------

export interface FixRuleDrafter {
  model: string;
  draft(prompt: string): Promise<string>;
}

export interface DraftOutcome {
  pair: string;
  advisory: string;
  kept: boolean;
  ruleId: string | null;
  reason: string;
  vulnerableHits?: number;
  fixedHits?: number;
}

export interface DraftBatchResult {
  model: string;
  promptVersion: string;
  tried: number;
  kept: DraftedRule[];
  outcomes: DraftOutcome[];
}

export async function runFixDraftBatch(
  pairs: readonly (FixPairInput & { id: string })[],
  deps: { drafter: FixRuleDrafter; tool: EngineTool; taken?: ReadonlySet<string> },
): Promise<DraftBatchResult> {
  const taken = new Set(deps.taken ?? [...shippedRuleIds(), ...labPackIds()]);
  const kept: DraftedRule[] = [];
  const outcomes: DraftOutcome[] = [];
  for (const pair of pairs) {
    const base = { pair: pair.id, advisory: pair.advisory };
    let text: string;
    try {
      text = await deps.drafter.draft(buildFixRulePrompt(pair));
    } catch (err) {
      outcomes.push({
        ...base,
        kept: false,
        ruleId: null,
        reason: `model error: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300),
      });
      continue;
    }
    const parsed = parseDraftedRule(text, pair, { model: deps.drafter.model, taken });
    if (!parsed.ok) {
      outcomes.push({ ...base, kept: false, ruleId: null, reason: parsed.reason });
      continue;
    }
    const test = testRuleOnPair(parsed.rule, pair, deps.tool);
    const counts = { vulnerableHits: test.vulnerableHits, fixedHits: test.fixedHits };
    const reason = test.error
      ? test.error
      : test.vulnerableHits === 0
        ? 'silent on the vulnerable file'
        : test.fixedHits > 0
          ? 'still fires on the fixed file'
          : 'fires on the vulnerable file and is silent on the fixed one';
    const ok = !test.error && test.vulnerableHits > 0 && test.fixedHits === 0;
    outcomes.push({ ...base, kept: ok, ruleId: parsed.rule.id, reason, ...counts });
    if (ok) {
      kept.push(parsed.rule);
      taken.add(parsed.rule.id);
    }
  }
  return {
    model: deps.drafter.model,
    promptVersion: FIX_DRAFT_PROMPT_VERSION,
    tried: pairs.length,
    kept,
    outcomes,
  };
}

/** The batch report: counts and reasons only, never the pair's code. */
export function renderDraftBatch(r: DraftBatchResult, opts: { written: boolean }): string {
  const thrown = r.outcomes.filter((o) => !o.kept);
  return [
    `# Rule Lab draft batch (${r.model}, ${r.promptVersion})`,
    '',
    `Pairs tried: ${r.tried}. Rules kept: ${r.kept.length}. Thrown out: ${thrown.length}.`,
    opts.written
      ? `Kept rules were appended to the Lab pack as shadow candidates.`
      : 'Dry run: nothing was written to the Lab pack.',
    '',
    '| Pair | Advisory | Rule | Kept | Why |',
    '|---|---|---|---|---|',
    ...r.outcomes.map(
      (o) =>
        `| ${o.pair} | ${o.advisory} | ${o.ruleId ?? '—'} | ${o.kept ? 'yes' : 'no'} | ${o.reason.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`,
    ),
    '',
  ].join('\n');
}

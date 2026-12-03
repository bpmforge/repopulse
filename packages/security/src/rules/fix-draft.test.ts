import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findYamlTool } from '../benchmark/engines.js';
import {
  appendToLabPack,
  labPackIds,
  LAB_PACK_FILE,
  parseDraftedRule,
  ruleYaml,
  runFixDraftBatch,
  type DraftedRule,
  type FixPairInput,
} from './fix-draft.js';
import { RULEPACKS_DIR, shippedRuleIds } from './shipped-ids.js';

const pair: FixPairInput & { id: string } = {
  id: 'demo',
  advisory: 'CVE-0000-0001',
  cwe: 95,
  language: 'javascript',
  repository: 'owner/name',
  fixedCommit: 'b'.repeat(40),
  file: 'src/calc.js',
  vulnerable: 'export function calc(expr) {\n  return eval(expr);\n}\n',
  fixed: 'export function calc(expr) {\n  return Number(expr);\n}\n',
};

const draft = (rule: Record<string, unknown>) => JSON.stringify({ rule });
const good = {
  id: 'bpm-lab-js-eval-arg',
  languages: ['javascript'],
  severity: 'ERROR',
  message: 'eval of a value; code injection when it is user input.',
  pattern: 'eval($X)',
  metadata: { lifecycle: 'active', cwe: 'CWE-1' },
};

function hashTree(dir: string): string {
  const h = createHash('sha256');
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) walk(full);
      else h.update(full).update(readFileSync(full));
    }
  };
  walk(dir);
  return h.digest('hex');
}

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'rp-lab-test-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('Rule Lab drafts from fix commits (W30-28)', () => {
  it('stamps a draft as a shadow candidate with its advisory, whatever the model wrote', () => {
    const parsed = parseDraftedRule(draft(good), pair, { model: 'haiku', taken: new Set() });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.rule.metadata).toMatchObject({
      lifecycle: 'candidate',
      cwe: 'CWE-95',
      source: { advisory: 'CVE-0000-0001', repository: 'owner/name', fixed_commit: 'b'.repeat(40) },
      drafted_by: 'haiku',
    });
  });

  it('refuses a shipped id, a non-Lab id, keys a draft may not carry, and no rule at all', () => {
    const taken = shippedRuleIds();
    const shipped = [...taken].find((id) => id.startsWith('bpm-js-'))!;
    const reason = (text: string, t: ReadonlySet<string> = new Set()) => {
      const p = parseDraftedRule(text, pair, { model: 'm', taken: t });
      return p.ok ? 'kept' : p.reason;
    };
    expect(reason(draft({ ...good, id: shipped }))).toMatch(/bpm-lab-/);
    expect(reason(draft({ ...good, id: 'bpm-lab-taken' }), new Set(['bpm-lab-taken']))).toMatch(
      /never changes/,
    );
    expect(reason(draft({ ...good, fix: 'Number($X)' }))).toMatch(/fix/);
    expect(reason(draft({ ...good, paths: { exclude: ['*'] } }))).toMatch(/paths/);
    expect(reason(draft({ ...good, severity: 'INFO' }))).toMatch(/severity/);
    expect(reason(draft({ ...good, pattern: undefined }))).toMatch(/nothing to match/);
    expect(reason(JSON.stringify({ no_rule: 'too project-specific' }))).toMatch(/no rule/);
    expect(reason('here is a rule: eval')).toMatch(/not JSON/);
  });

  it('writes block YAML whose id the pack readers find, with every string quoted', () => {
    const p = parseDraftedRule(
      draft({
        ...good,
        patterns: [{ pattern: 'eval($X)' }, { 'pattern-not': 'eval("1")' }],
        pattern: undefined,
      }),
      pair,
      { model: 'm', taken: new Set() },
    );
    if (!p.ok) throw new Error(p.reason);
    const yaml = ruleYaml(p.rule);
    expect(yaml.split('\n')[0]).toBe('  - id: "bpm-lab-js-eval-arg"');
    expect(yaml).toContain('"pattern-not": "eval(\\"1\\")"');
  });

  it('appends only Lab candidates, never over a shipped or existing id', () => {
    const file = path.join(dir, 'bpm-lab.v1.yaml');
    const p = parseDraftedRule(draft(good), pair, { model: 'm', taken: new Set() });
    if (!p.ok) throw new Error(p.reason);
    expect(appendToLabPack([p.rule], { file, taken: new Set() })).toBe(1);
    expect(labPackIds(file)).toEqual(new Set(['bpm-lab-js-eval-arg']));
    expect(() => appendToLabPack([p.rule], { file, taken: new Set() })).toThrow(/never changes/);
    const live = {
      ...p.rule,
      id: 'bpm-lab-other',
      metadata: { lifecycle: 'active' },
    } as DraftedRule;
    expect(() => appendToLabPack([live], { file, taken: new Set() })).toThrow(
      /only Lab candidates/,
    );
    const shipped = { ...p.rule, id: [...shippedRuleIds()][0]! } as DraftedRule;
    expect(() => appendToLabPack([shipped], { file })).toThrow();
    expect(readFileSync(file, 'utf8')).toMatch(/^# bpm-lab/);
  });

  const tool = findYamlTool();
  describe.skipIf(!tool)('with the engine', () => {
    it('keeps a rule that tells the pair apart, throws out one that does not, and writes nothing in a batch', async () => {
      const before = hashTree(RULEPACKS_DIR);
      const answers = [
        draft(good),
        draft({ ...good, id: 'bpm-lab-js-any-return', pattern: 'return $X;' }),
        draft({ ...good, id: 'bpm-lab-js-never', pattern: 'nonexistent_call_xyz($X)' }),
        draft({ ...good, id: 'bpm-lab-js-broken', pattern: 'eval(((' }),
      ];
      let i = 0;
      const result = await runFixDraftBatch(
        [pair, { ...pair, id: 'b' }, { ...pair, id: 'c' }, { ...pair, id: 'd' }],
        {
          tool: tool!,
          drafter: { model: 'm', draft: async () => answers[i++]! },
          taken: new Set(),
        },
      );
      expect(result.outcomes.map((o) => [o.kept, o.reason.split(':')[0]])).toEqual([
        [true, 'fires on the vulnerable file and is silent on the fixed one'],
        [false, 'still fires on the fixed file'],
        [false, 'silent on the vulnerable file'],
        [false, expect.stringMatching(/refused the rule|gave no JSON/)],
      ]);
      expect(result.kept.map((r) => r.id)).toEqual(['bpm-lab-js-eval-arg']);
      // A batch never touches the shipped packs; only appendToLabPack writes.
      expect(hashTree(RULEPACKS_DIR)).toBe(before);
      expect(LAB_PACK_FILE.startsWith(RULEPACKS_DIR)).toBe(true);
    }, 120_000);
  });
});

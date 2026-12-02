import { describe, expect, it, vi } from 'vitest';
import {
  cweOf,
  numberedExcerpt,
  parseSecondCheckAnswer,
  runSecondCheck,
  sameClassMatches,
  type SecondCheckAsk,
} from './second-check.js';
import { hitDedupKey, type PatchTarget, type RuleHit } from './verify.js';

// W30-24: the second, independent check on a patched file.

const hit = (over: Partial<RuleHit>): RuleHit => ({
  scannerKey: 'semgrep',
  ruleId: 'bpm-inj-sql-js',
  dimension: 'sast',
  file: 'src/db.js',
  lineStart: 10,
  evidenceQuote: 'src/db.js:10 — bpm-inj-sql-js',
  title: 'SQL built from input',
  cwe: 'CWE-89: SQL Injection',
  ...over,
});
const TARGET_HIT = hit({});
const target: PatchTarget = {
  dedupKey: hitDedupKey(TARGET_HIT),
  scannerKey: 'semgrep',
  ruleId: 'bpm-inj-sql-js',
  file: 'src/db.js',
};
const PATCHED = [
  'const q = `select * from users where id = ${id}`;',
  'db.query(q);',
  'module.exports = {};',
].join('\n');

const base = {
  target,
  title: 'SQL built from input',
  before: [TARGET_HIT],
  after: [] as RuleHit[],
  diff: '--- a/src/db.js\n+++ b/src/db.js\n@@ -10 +10 @@\n-x\n+y',
  patchedSource: PATCHED,
  drafterModel: 'qwen3-coder',
};

describe('cweOf', () => {
  it('reads the CWE id from rule metadata', () => {
    expect(cweOf('CWE-89: SQL Injection')).toBe('CWE-89');
    expect(cweOf('cwe-78')).toBe('CWE-78');
    expect(cweOf(null)).toBeNull();
    expect(cweOf('none')).toBeNull();
  });
});

describe('sameClassMatches', () => {
  it('finds other rules of the same class near the finding, not far away or of another class', () => {
    const after = [
      hit({ ruleId: 'bpm-inj-sql-template-js', lineStart: 12 }),
      hit({ ruleId: 'bpm-inj-sql-far', lineStart: 200 }),
      hit({ ruleId: 'bpm-xss-js', lineStart: 11, cwe: 'CWE-79' }),
      hit({ ruleId: 'bpm-inj-sql-other-file', file: 'src/other.js' }),
      // The target's own rule is the re-scan's business.
      hit({ lineStart: 30 }),
    ];
    expect(sameClassMatches({ target, before: [TARGET_HIT], after })).toEqual({
      cwe: 'CWE-89',
      matches: [{ ruleId: 'bpm-inj-sql-template-js', line: 12 }],
    });
  });

  it('has nothing to compare when the target carries no weakness class', () => {
    const plain = hit({ cwe: null });
    const t = { ...target, dedupKey: hitDedupKey(plain) };
    expect(sameClassMatches({ target: t, before: [plain], after: [hit({ ruleId: 'x' })] })).toEqual(
      {
        cwe: null,
        matches: [],
      },
    );
  });
});

describe('parseSecondCheckAnswer', () => {
  it('counts a yes only with a quoted line that is in the patched file', () => {
    const yes = parseSecondCheckAnswer(
      '{"still_present": true, "line": 1, "quote": "const q = `select * from users where id = ${id}`;", "reason": "Still interpolated."}',
      PATCHED,
    );
    expect(yes).toMatchObject({ stillPresent: true, line: 1 });
    const invented = parseSecondCheckAnswer(
      '{"still_present": true, "quote": "db.raw(input)", "reason": "Raw query."}',
      PATCHED,
    );
    expect(invented).toMatchObject({ stillPresent: false, unsupported: true });
    expect(invented!.reason).toContain('not in the patched file');
  });

  it('reads a no, and refuses what is not an answer', () => {
    expect(
      parseSecondCheckAnswer('Sure. {"still_present": false, "reason": "Parameterised."}', PATCHED),
    ).toMatchObject({ stillPresent: false, reason: 'Parameterised.' });
    expect(parseSecondCheckAnswer('looks fine', PATCHED)).toBeNull();
    expect(parseSecondCheckAnswer('{"still_present": "maybe"}', PATCHED)).toBeNull();
  });
});

describe('numberedExcerpt', () => {
  it('numbers the lines so a quote can be placed', () => {
    expect(numberedExcerpt('a\nb\nc', 2)).toBe('1: a\n2: b\n3: c');
  });
});

describe('runSecondCheck', () => {
  const answering =
    (text: string, model = 'llama-guard'): SecondCheckAsk =>
    async () => ({ text, model, connection: 'second box' });

  it('raises the fix to second_check when the rules and the second model agree', async () => {
    const ask = vi.fn(answering('{"still_present": false, "reason": "Bound parameter now."}'));
    const r = await runSecondCheck({ ...base, ask });
    expect(r.proofLevel).toBe('second_check');
    expect(r.record).toMatchObject({
      status: 'agrees',
      cwe: 'CWE-89',
      drafter_model: 'qwen3-coder',
      checker_model: 'llama-guard',
      checker_connection: 'second box',
    });
    // The checker is told which model drafted, so it can be another one.
    expect(ask.mock.calls[0]![0].drafterModel).toBe('qwen3-coder');
    expect(ask.mock.calls[0]![0].prompt).toContain('CWE-89');
  });

  it('holds the fix when another rule of the class still matches, without asking a model', async () => {
    const ask = vi.fn(answering('{"still_present": false}'));
    const r = await runSecondCheck({
      ...base,
      after: [hit({ ruleId: 'bpm-inj-sql-template-js', lineStart: 11 })],
      ask,
    });
    expect(r.proofLevel).toBe('rule_cleared');
    expect(r.record).toMatchObject({ status: 'disagrees', by: 'rules' });
    expect(r.record.reason).toContain('bpm-inj-sql-template-js at line 11');
    expect(ask).not.toHaveBeenCalled();
  });

  it('holds the fix on a yes with evidence, and keeps the evidence', async () => {
    const r = await runSecondCheck({
      ...base,
      ask: answering(
        '{"still_present": true, "line": 1, "quote": "const q = `select * from users where id = ${id}`;", "reason": "Template string is still concatenation."}',
      ),
    });
    expect(r.proofLevel).toBe('rule_cleared');
    expect(r.record).toMatchObject({
      status: 'disagrees',
      by: 'model',
      evidence: { line: 1 },
    });
  });

  it('never counts the drafter checking itself, a refusal, or an unreadable answer', async () => {
    const self = await runSecondCheck({
      ...base,
      ask: answering('{"still_present": false}', 'qwen3-coder'),
    });
    expect(self.record.status).toBe('not_run');
    expect(self.proofLevel).toBe('rule_cleared');
    const refused = await runSecondCheck({
      ...base,
      ask: async () => ({ refused: 'No independent connection.' }),
    });
    expect(refused.record).toMatchObject({
      status: 'not_run',
      reason: 'No independent connection.',
    });
    const garbled = await runSecondCheck({ ...base, ask: answering('no json') });
    expect(garbled.record.status).toBe('not_run');
    const none = await runSecondCheck({ ...base, ask: undefined });
    expect(none.record.status).toBe('not_run');
  });

  it('reads an unsupported yes as no answer, not as agreement', async () => {
    const r = await runSecondCheck({
      ...base,
      ask: answering('{"still_present": true, "quote": "made up line", "reason": "x"}'),
    });
    expect(r.record.status).toBe('not_run');
    expect(r.proofLevel).toBe('rule_cleared');
  });
});

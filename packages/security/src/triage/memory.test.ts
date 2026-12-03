import { describe, expect, it } from 'vitest';
import { judgedCodeDigest, moveCitations, REUSABLE_CHECKLIST_VERSIONS } from './memory.js';
import { TRIAGE_CHECKLIST_VERSION } from './types.js';

// W30-09: a verdict is remembered by rule and normalised code.
const CODE = ['function f(id) {', '  return db.query("x" + id);', '}'].join('\n');
const hit = (over: Partial<Parameters<typeof judgedCodeDigest>[0]> = {}) => ({
  scannerKey: 'semgrep',
  ruleId: 'sql-concat',
  dimension: 'sast',
  lineStart: 11,
  lineEnd: 11,
  contextLines: CODE,
  contextStartLine: 10,
  ...over,
});

describe('judgedCodeDigest', () => {
  it('is the same for the same code moved, shifted or re-indented', () => {
    const d = judgedCodeDigest(hit());
    expect(d).toMatch(/^[0-9a-f]{64}$/);
    expect(judgedCodeDigest(hit({ lineStart: 41, lineEnd: 41, contextStartLine: 40 }))).toBe(d);
    expect(
      judgedCodeDigest(hit({ contextLines: CODE.replace('  return', '\treturn  ') + '\n\n' })),
    ).toBe(d);
  });

  it('differs for another rule, another area, other code or other flagged lines', () => {
    const d = judgedCodeDigest(hit());
    expect(judgedCodeDigest(hit({ ruleId: 'other' }))).not.toBe(d);
    expect(judgedCodeDigest(hit({ scannerKey: 'opengrep' }))).not.toBe(d);
    expect(judgedCodeDigest(hit({ dimension: 'performance' }))).not.toBe(d);
    expect(judgedCodeDigest(hit({ contextLines: CODE.replace('id)', 'id2)') }))).not.toBe(d);
    expect(judgedCodeDigest(hit({ lineStart: 10, lineEnd: 10 }))).not.toBe(d);
  });

  it('is null when there is no stored code', () => {
    expect(judgedCodeDigest(hit({ contextLines: null }))).toBeNull();
    expect(judgedCodeDigest(hit({ lineStart: null }))).toBeNull();
    expect(judgedCodeDigest(hit({ lineStart: 99, lineEnd: 99 }))).toBeNull();
  });

  it('reuses answers to the current checklist only', () => {
    expect(REUSABLE_CHECKLIST_VERSIONS).toContain(TRIAGE_CHECKLIST_VERSION);
    expect(REUSABLE_CHECKLIST_VERSIONS).not.toContain('triage.v0');
  });
});

describe('moveCitations', () => {
  it("shifts the original file's lines to the new hit and leaves other files alone", () => {
    expect(
      moveCitations(
        [
          { file: 'a.ts', line: 11, text: 'x' },
          { file: 'lib/db.ts', line: 3, text: 'y' },
        ],
        { file: 'a.ts', lineStart: 11 },
        { file: 'b.ts', lineStart: 41 },
      ),
    ).toEqual([
      { file: 'b.ts', line: 41, text: 'x' },
      { file: 'lib/db.ts', line: 3, text: 'y' },
    ]);
  });
});

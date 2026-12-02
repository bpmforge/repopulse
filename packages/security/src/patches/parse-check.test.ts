import { describe, expect, it } from 'vitest';
import { canParse, checkPatchParses } from './parse-check.js';
import { judgePatch, hitDedupKey, type FileRuleRunner, type RuleHit } from './verify.js';

// W30-22: a patch that leaves the file unparseable is refused.

const FILE = 'src/run.js';
const BEFORE = ['export function run(cmd) {', '  return eval(cmd);', '}'].join('\n');
// The model "fixed" eval by deleting the line and the closing brace.
const BROKEN = ['export function run(cmd) {', '  return (cmd'].join('\n');

const evalHit: RuleHit = {
  scannerKey: 'semgrep',
  ruleId: 'bpm-eval',
  dimension: 'sast',
  file: FILE,
  lineStart: 2,
  evidenceQuote: `${FILE}:2 — bpm-eval`,
  title: 'bpm-eval',
};
const runner: FileRuleRunner = {
  key: 'semgrep_pack',
  scannerKeys: ['semgrep'],
  run: async () => ({ status: 'succeeded', hits: [] }),
};

describe('what happened before W30-22', () => {
  it('a rule engine that skips an unparseable file reports no hit, and the verdict alone calls the broken patch verified', () => {
    // Opengrep on a file it cannot parse: a logged parse error, no findings,
    // status succeeded. judgePatch sees the target gone and nothing new.
    const verdict = judgePatch({
      target: {
        dedupKey: hitDedupKey(evalHit),
        scannerKey: 'semgrep',
        ruleId: 'bpm-eval',
        file: FILE,
      },
      runners: [runner],
      before: new Map([['semgrep_pack', { status: 'succeeded', hits: [evalHit] }]]),
      after: new Map([['semgrep_pack', { status: 'succeeded', hits: [] }]]),
    });
    expect(verdict.status).toBe('verified');
    // ...which is why the parse check runs first in verifyPatch.
    expect(checkPatchParses({ file: FILE, before: BEFORE, after: BROKEN }).status).toBe('broken');
  });
});

describe('checkPatchParses', () => {
  it('refuses a JavaScript or TypeScript patch that no longer parses, in plain words', () => {
    const r = checkPatchParses({ file: FILE, before: BEFORE, after: BROKEN });
    expect(r).toMatchObject({ status: 'broken', language: 'JavaScript' });
    expect(r.status === 'broken' && r.reason).toMatch(
      /^The patched file is no longer valid JavaScript: .+\(line \d+\)\. A rule engine skips/,
    );
    const ts = checkPatchParses({
      file: 'a.ts',
      before: 'const x: number = 1;',
      after: 'const x: number = ;',
    });
    expect(ts).toMatchObject({ status: 'broken', language: 'TypeScript' });
  });

  it('passes a patch that parses, JSX and TSX included', () => {
    expect(
      checkPatchParses({ file: FILE, before: BEFORE, after: BEFORE.replace('eval(cmd)', 'cmd') }),
    ).toEqual({
      status: 'parsed',
      language: 'JavaScript',
    });
    expect(
      checkPatchParses({
        file: 'a.tsx',
        before: '',
        after: 'export const A = () => <div>{1 as number}</div>;',
      }).status,
    ).toBe('parsed');
    expect(checkPatchParses({ file: 'c.json', before: '{}', after: '{"a":' }).status).toBe(
      'broken',
    );
  });

  it('a language with no parser reads as parse not checked, never as parsed', () => {
    const r = checkPatchParses({
      file: 'main.go',
      before: 'package main',
      after: 'package main {',
    });
    expect(r).toMatchObject({ status: 'not_checked', language: null });
    expect(r.status === 'not_checked' && r.reason).toMatch(
      /^Parse not checked: no parser for \.go/,
    );
    expect(canParse('main.go')).toBe(false);
    expect(canParse('a.mts')).toBe(true);
  });

  it('an original that never parsed says nothing about the patch', () => {
    const r = checkPatchParses({ file: FILE, before: 'function (', after: 'function ((' });
    expect(r.status).toBe('not_checked');
  });
});

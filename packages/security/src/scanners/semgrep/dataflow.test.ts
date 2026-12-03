import { describe, expect, it } from 'vitest';
import { parseOpengrepOutput, traceOf } from './output.js';

// W22-02 slice 3: the taint trace Opengrep gives with --dataflow-traces,
// verbatim from opengrep 1.25.0 / 1.27.1 on the injection fixtures (Mac,
// 2026-12-02; both versions gave the same output).
const ROOT = '/src';
const TRACE = {
  taint_source: [
    'CliLoc',
    [
      {
        path: '/src/app.py',
        start: { line: 16, col: 11, offset: 365 },
        end: { line: 16, col: 23, offset: 377 },
      },
      'request.args',
    ],
  ],
  intermediate_vars: [
    {
      location: {
        path: '/src/app.py',
        start: { line: 16, col: 5, offset: 359 },
        end: { line: 16, col: 8, offset: 362 },
      },
      content: 'uid',
    },
  ],
  taint_sink: [
    'CliLoc',
    [
      {
        path: '/src/app.py',
        start: { line: 18, col: 20, offset: 436 },
        end: { line: 18, col: 63, offset: 479 },
      },
      '"SELECT * FROM users WHERE id = \'%s\'" % uid',
    ],
  ],
};
const strip = (p: string) => p.slice(ROOT.length + 1);

describe('the Opengrep taint trace (W22-02 slice 3)', () => {
  it('reads source, the variables it passed through, and the sink, as places', () => {
    expect(traceOf(TRACE, strip)).toEqual([
      { role: 'source', file: 'app.py', line: 16, what: 'request.args' },
      { role: 'through', file: 'app.py', line: 16, what: 'uid' },
      {
        role: 'sink',
        file: 'app.py',
        line: 18,
        what: '"SELECT * FROM users WHERE id = \'%s\'" % uid',
      },
    ]);
  });

  it('reads a source reached through a call (CliCall) by its first location', () => {
    const viaCall = {
      taint_source: ['CliCall', [[TRACE.taint_source[1]![0], 'get_id()'], [], []]],
      taint_sink: TRACE.taint_sink,
    };
    expect(traceOf(viaCall, strip)!.map((s) => `${s.role}:${s.line}:${s.what}`)).toEqual([
      'source:16:get_id()',
      'sink:18:"SELECT * FROM users WHERE id = \'%s\'" % uid',
    ]);
  });

  it('an unknown shape is no trace, never a failed parse', () => {
    expect(traceOf(undefined, strip)).toBeUndefined();
    expect(traceOf({ taint_source: ['Other', 1] }, strip)).toBeUndefined();
    const out = parseOpengrepOutput({
      stdout: JSON.stringify({
        results: [
          {
            check_id: 'bpm-inj-sql-py',
            path: '/src/app.py',
            start: { line: 18 },
            end: { line: 18 },
            extra: { message: 'SQL.', severity: 'ERROR', dataflow_trace: { nonsense: true } },
          },
          {
            check_id: 'bpm-inj-sql-py',
            path: '/src/app.py',
            start: { line: 20 },
            end: { line: 20 },
            extra: { message: 'SQL.', severity: 'ERROR', dataflow_trace: TRACE },
          },
        ],
        errors: [],
      }),
      rootDir: ROOT,
      knownRuleIds: ['bpm-inj-sql-py'],
    });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.findings[0]!.dataflow).toBeUndefined();
    expect(out.findings[1]!.dataflow).toHaveLength(3);
  });
});

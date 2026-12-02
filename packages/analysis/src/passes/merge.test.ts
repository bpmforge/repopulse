import { describe, expect, it } from 'vitest';
import { mergeDuplicateFindings, type MergeableFinding } from './merge.js';

// W30-11: duplicate AI findings are one finding before the second model sees them.
const f = (over: Partial<MergeableFinding> = {}): MergeableFinding => ({
  dimension: 'security',
  severity: 3,
  confidence: 3,
  file: 'src/a.ts',
  line_range: [10, 12],
  title: 'SQL injection',
  evidence_quote: 'db.query("select " + id)',
  ...over,
});

describe('mergeDuplicateFindings', () => {
  it('merges same file, same area, overlapping lines; the most severe leads and every quote is kept', () => {
    const r = mergeDuplicateFindings([
      f({ title: 'A', evidence_quote: 'q1' }),
      f({ title: 'B', severity: 5, line_range: [12, 14], evidence_quote: 'q2' }),
      f({ title: 'C', line_range: [14, 20], evidence_quote: 'q3' }),
    ]);
    expect(r).toMatchObject({ before: 3, after: 1 });
    expect(r.findings[0]).toMatchObject({ title: 'B', severity: 5, evidence_quote: 'q2' });
    expect(r.findings[0]!.also!.map((x) => x.evidence_quote)).toEqual(['q1', 'q3']);
  });

  it('keeps apart other files, other areas and lines that do not touch', () => {
    const r = mergeDuplicateFindings([
      f(),
      f({ file: 'src/b.ts' }),
      f({ dimension: 'performance' }),
      f({ line_range: [13, 15] }),
    ]);
    expect(r.after).toBe(4);
    expect(r.findings.every((x) => x.also === undefined)).toBe(true);
  });

  it('the merged severity is the highest of the group even when another copy leads on confidence ties', () => {
    const r = mergeDuplicateFindings([
      f({ severity: 4, confidence: 2, evidence_quote: 'x' }),
      f({ severity: 4, confidence: 5, evidence_quote: 'y' }),
    ]);
    expect(r.findings[0]).toMatchObject({ evidence_quote: 'y', severity: 4 });
    expect(r.findings[0]!.also).toEqual([
      { title: 'SQL injection', evidence_quote: 'x', line_range: [10, 12] },
    ]);
  });

  it('a copy quoting the same text adds no second quote; output order follows the input', () => {
    const r = mergeDuplicateFindings([
      f({ file: 'z.ts' }),
      f({ evidence_quote: 'same' }),
      f({ evidence_quote: ' SAME ' }),
    ]);
    expect(r.findings.map((x) => x.file)).toEqual(['z.ts', 'src/a.ts']);
    expect(r.findings[1]!.also).toBeUndefined();
    expect(mergeDuplicateFindings([])).toEqual({ findings: [], before: 0, after: 0 });
  });
});

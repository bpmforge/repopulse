import { describe, expect, it } from 'vitest';
import { areaOf, firstStep, planOrder, type ReviewFinding } from './repo-review.js';

// W30-17: the pure parts of the repository review.

const f = (over: Partial<ReviewFinding>): ReviewFinding => ({
  id: 1,
  dimension: 'code_health',
  ruleId: null,
  severity: 3,
  title: 't',
  file: null,
  lineStart: null,
  recommendation: '',
  effectiveRisk: null,
  riskBand: null,
  model: false,
  ...over,
});

describe('areaOf', () => {
  it('puts model-cost rules in their own area, ahead of performance', () => {
    expect(areaOf({ dimension: 'performance', ruleId: 'bpm-perf-ai-call-in-loop' })).toBe(
      'model_cost',
    );
    expect(areaOf({ dimension: 'performance', ruleId: 'bpm-perf-n-plus-one' })).toBe('performance');
  });

  it('groups the security dimensions, both slop dimensions, and the rest as health', () => {
    for (const d of ['secrets', 'dependency', 'sast', 'iac', 'chain', 'compound', 'security']) {
      expect(areaOf({ dimension: d, ruleId: null })).toBe('security');
    }
    expect(areaOf({ dimension: 'ai_slop', ruleId: null })).toBe('slop');
    expect(areaOf({ dimension: 'slop', ruleId: null })).toBe('slop');
    for (const d of ['code_health', 'logging', 'test_coverage', 'knowledge']) {
      expect(areaOf({ dimension: d, ruleId: null })).toBe('health');
    }
  });
});

describe('planOrder', () => {
  it('orders by band, then area, then priced risk, severity and id', () => {
    const items = [
      f({ id: 6, dimension: 'slop', riskBand: 'act' }),
      f({ id: 5, dimension: 'sast', riskBand: null, severity: 5 }),
      f({ id: 4, dimension: 'sast', riskBand: 'schedule' }),
      f({ id: 3, dimension: 'sast', riskBand: 'act', effectiveRisk: 10 }),
      f({ id: 2, dimension: 'sast', riskBand: 'act', effectiveRisk: 90 }),
      f({ id: 1, dimension: 'code_health', riskBand: null, severity: 5 }),
      f({ id: 0, dimension: 'code_health', riskBand: null, severity: 5 }),
    ];
    expect(items.sort(planOrder).map((x) => x.id)).toEqual([2, 3, 6, 4, 5, 0, 1]);
  });
});

describe('firstStep', () => {
  it('keeps the first sentence and caps a long one', () => {
    expect(firstStep('Use a parameterised query. Then add a test.')).toBe(
      'Use a parameterised query.',
    );
    expect(firstStep('  ')).toBe('');
    const long = firstStep('x'.repeat(300));
    expect(long).toHaveLength(158);
    expect(long.endsWith('…')).toBe(true);
  });
});

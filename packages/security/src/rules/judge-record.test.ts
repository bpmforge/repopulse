import { describe, expect, it } from 'vitest';
import {
  inJudgeSample,
  isProvenRule,
  JUDGE_SKIP_DEFAULTS,
  judgeSkipConfigFromEnv,
  provenRuleSentence,
  realShare,
} from './judge-record.js';

// W30-21: a rule with a proven record with the judge.
describe('judge record', () => {
  it('is proven at 50 verdicts and 95% real, not before', () => {
    expect(isProvenRule({ verdicts: 50, real: 48 })).toBe(true);
    expect(isProvenRule({ verdicts: 49, real: 49 })).toBe(false);
    expect(isProvenRule({ verdicts: 50, real: 47 })).toBe(false);
    expect(isProvenRule({ verdicts: 0, real: 0 })).toBe(false);
    expect(realShare({ verdicts: 0, real: 0 })).toBeNull();
  });

  it('samples one hit in N by id, and a sample of 1 turns skipping off', () => {
    expect([10, 11, 20, 25].map((id) => inJudgeSample(id))).toEqual([true, false, true, false]);
    const off = { ...JUDGE_SKIP_DEFAULTS, sampleEvery: 1 };
    expect(isProvenRule({ verdicts: 100, real: 100 }, off)).toBe(false);
    expect(inJudgeSample(7, off)).toBe(true);
  });

  it('says the figure with the count behind it', () => {
    expect(provenRuleSentence({ verdicts: 50, real: 49 })).toBe(
      'Not AI reviewed: this rule is right 98% of the time (49 of 50 AI judge verdicts were real), so new hits are only sampled.',
    );
  });

  it('reads the settings, and falls back on nonsense', () => {
    expect(judgeSkipConfigFromEnv({})).toEqual(JUDGE_SKIP_DEFAULTS);
    expect(
      judgeSkipConfigFromEnv({
        AI_JUDGE_SKIP_MIN_VERDICTS: '100',
        AI_JUDGE_SKIP_MIN_REAL: '0.9',
        AI_JUDGE_SKIP_SAMPLE: '1',
      }),
    ).toEqual({ minVerdicts: 100, minRealShare: 0.9, sampleEvery: 1 });
    expect(
      judgeSkipConfigFromEnv({
        AI_JUDGE_SKIP_MIN_VERDICTS: '5',
        AI_JUDGE_SKIP_MIN_REAL: '0.2',
        AI_JUDGE_SKIP_SAMPLE: '0',
      }),
    ).toEqual(JUDGE_SKIP_DEFAULTS);
  });
});

import { describe, expect, it } from 'vitest';
import {
  PROOF_LEVELS,
  PROOF_LEVEL_LABEL,
  PROOF_LEVEL_SENTENCE,
  proofLevelOf,
} from './proof-level.js';

// W30-23: every fix names how far it was proven, in words.
describe('proof levels', () => {
  it('has three levels, each named in words that never say "verified"', () => {
    expect(PROOF_LEVELS).toEqual(['rule_cleared', 'second_check', 'ci_tests']);
    for (const level of PROOF_LEVELS) {
      expect(PROOF_LEVEL_LABEL[level]).not.toMatch(/verified/i);
      expect(PROOF_LEVEL_SENTENCE[level]).not.toMatch(/verified/i);
    }
    expect(PROOF_LEVEL_LABEL.rule_cleared).toBe('Rule no longer matches');
    expect(PROOF_LEVEL_LABEL.second_check).toBe('Second check agrees');
    expect(PROOF_LEVEL_LABEL.ci_tests).toBe('Tests pass in your CI');
  });

  it('reads a fix kept before the level existed at the first level, and a patch not kept at none', () => {
    expect(proofLevelOf({ status: 'verified', proofLevel: null })).toBe('rule_cleared');
    expect(proofLevelOf({ status: 'verified', proofLevel: 'ci_tests' })).toBe('ci_tests');
    expect(proofLevelOf({ status: 'verified', proofLevel: 'nonsense' })).toBe('rule_cleared');
    expect(proofLevelOf({ status: 'rejected', proofLevel: null })).toBeNull();
    expect(proofLevelOf({ status: 'pending' })).toBeNull();
  });
});

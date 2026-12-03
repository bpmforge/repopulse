import { describe, expect, it, vi } from 'vitest';

// A Lab-live rule (W30-29) starts live on an install even though its pack line
// says candidate, and an admin's registry row still wins.
vi.mock('./lab-measured.data.js', () => ({
  LAB_MEASURED_MANIFEST: {
    ticket: 'W30-29',
    measured: { date: '2026-12-02', server: 'lab.example' },
    bar: { minJudged: 20, maxFalseRate: 0.2 },
    judge: { model: 'm', calls: 0, tokensIn: 0, tokensOut: 0 },
    rules: [
      {
        ruleId: 'bpm-lab-live',
        hits: 40,
        judged: 25,
        real: 23,
        false: 2,
        unsure: 0,
        precision: 0.92,
        repos: ['o/n@abc'],
      },
    ],
    notLive: [
      {
        ruleId: 'bpm-lab-noisy',
        hits: 40,
        judged: 25,
        real: 10,
        false: 15,
        unsure: 0,
        precision: 0.4,
        repos: ['o/n@abc'],
      },
    ],
  },
}));

const { effectiveStatus, shippedStatusOf } = await import('./shadow.js');

describe('Lab evidence sets the starting state only (W30-29)', () => {
  it('starts a Lab-live rule live and leaves the rest in shadow', () => {
    expect(shippedStatusOf({ lifecycle: 'candidate' }, 'bpm-lab-live')).toBe('active');
    expect(shippedStatusOf({ lifecycle: 'candidate' }, 'bpm-lab-noisy')).toBe('candidate');
  });

  it('lets the install decide afterwards: a registry row wins', () => {
    const shipped = shippedStatusOf({ lifecycle: 'candidate' }, 'bpm-lab-live');
    expect(effectiveStatus(shipped, 'candidate')).toBe('candidate');
    expect(effectiveStatus(shipped, 'deprecated')).toBe('deprecated');
    expect(effectiveStatus(shipped, undefined)).toBe('active');
  });
});

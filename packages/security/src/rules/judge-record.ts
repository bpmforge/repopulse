// A rule's record with the AI judge (W30-21).
//
// Some rules are almost always right: the judge has answered "real" to nearly
// every hit it was shown. Asking it again for each new hit of such a rule
// spends model time to learn what the record already says. A rule with at
// least `minVerdicts` judge verdicts of which at least `minRealShare` were
// real is PROVEN: its new hits are not sent to the judge, except a sample
// (one in `sampleEvery`, chosen by finding id so the same hits are sampled
// every run). The sample keeps the record current, and a rule whose measured
// share falls below the threshold is judged in full again on the next run.
//
// This path never suppresses, closes or marks a finding: a skipped hit stays
// open and unverified, and its screen says why it was not reviewed, with the
// count behind the figure.

export interface JudgeSkipConfig {
  /** Fewest model verdicts before a rule's record counts. */
  minVerdicts: number;
  /** Least share of those that were real (0-1). */
  minRealShare: number;
  /** One new hit in this many is still judged (1 = every hit, i.e. skipping off). */
  sampleEvery: number;
}

export const JUDGE_SKIP_DEFAULTS: JudgeSkipConfig = {
  minVerdicts: 50,
  minRealShare: 0.95,
  sampleEvery: 10,
};

export interface RuleRecord {
  scannerKey: string | null;
  ruleId: string | null;
  dimension: string;
  /** Verdicts a model gave (reused copies and second opinions not counted). */
  verdicts: number;
  /** Of those, judged real and not dismissed by a person. */
  real: number;
}

export const ruleRecordKey = (r: {
  scannerKey: string | null;
  ruleId: string | null;
  dimension: string;
}): string => `${r.scannerKey ?? ''}\u0000${r.ruleId ?? ''}\u0000${r.dimension}`;

/** The real share of a record, or null with no verdicts. */
export function realShare(r: Pick<RuleRecord, 'verdicts' | 'real'>): number | null {
  return r.verdicts === 0 ? null : r.real / r.verdicts;
}

/** Proven: enough verdicts, and enough of them real. */
export function isProvenRule(
  r: Pick<RuleRecord, 'verdicts' | 'real'>,
  c: JudgeSkipConfig = JUDGE_SKIP_DEFAULTS,
): boolean {
  const share = realShare(r);
  return (
    c.sampleEvery > 1 && r.verdicts >= c.minVerdicts && share !== null && share >= c.minRealShare
  );
}

/** Whether a hit of a proven rule is in the sample that is still judged. */
export function inJudgeSample(
  findingId: number,
  c: JudgeSkipConfig = JUDGE_SKIP_DEFAULTS,
): boolean {
  return c.sampleEvery <= 1 || findingId % c.sampleEvery === 0;
}

/** "this rule is right 97% of the time (49 of 50 AI judge verdicts real)". */
export function provenRuleSentence(r: Pick<RuleRecord, 'verdicts' | 'real'>): string {
  const share = realShare(r) ?? 0;
  return `Not AI reviewed: this rule is right ${Math.floor(share * 100)}% of the time (${r.real} of ${r.verdicts} AI judge verdicts were real), so new hits are only sampled.`;
}

function num(raw: string | undefined, fallback: number, ok: (n: number) => boolean): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return ok(n) ? n : fallback;
}

/** AI_JUDGE_SKIP_MIN_VERDICTS, AI_JUDGE_SKIP_MIN_REAL, AI_JUDGE_SKIP_SAMPLE. */
export function judgeSkipConfigFromEnv(env: Record<string, string | undefined>): JudgeSkipConfig {
  return {
    minVerdicts: num(
      env.AI_JUDGE_SKIP_MIN_VERDICTS,
      JUDGE_SKIP_DEFAULTS.minVerdicts,
      (n) => Number.isInteger(n) && n >= 10 && n <= 100_000,
    ),
    minRealShare: num(
      env.AI_JUDGE_SKIP_MIN_REAL,
      JUDGE_SKIP_DEFAULTS.minRealShare,
      (n) => Number.isFinite(n) && n >= 0.5 && n <= 1,
    ),
    sampleEvery: num(
      env.AI_JUDGE_SKIP_SAMPLE,
      JUDGE_SKIP_DEFAULTS.sampleEvery,
      (n) => Number.isInteger(n) && n >= 1 && n <= 1000,
    ),
  };
}

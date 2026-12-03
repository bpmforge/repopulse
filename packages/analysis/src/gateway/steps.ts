// What a model call was FOR, in the words Settings → Models shows (W30-12).
//
// Every call through the gateway carries `meta.initiator` (who asked) and
// usually `meta.role` (what routing served). Neither alone names the step a
// person recognises: the judge and the AI pass's triage share a role, and a
// first look and a pull-request review share an initiator family. This maps
// both to one step, so calls and tokens can be counted per step.

export const MODEL_CALL_STEPS = [
  'first_look',
  'review',
  'pull_request_review',
  'judge',
  'cve_check',
  'slop_judgement',
  'fix',
  'verify',
  'scanner_check',
  'rule_drafting',
  'other',
] as const;
export type ModelCallStep = (typeof MODEL_CALL_STEPS)[number];

/** Labels for the Settings table, in the order a scan runs them. */
export const MODEL_CALL_STEP_LABELS: Record<ModelCallStep, string> = {
  first_look: 'First look',
  review: 'Folder review',
  pull_request_review: 'Pull request review',
  judge: 'Judge',
  cve_check: 'CVE check',
  slop_judgement: 'Slop judgement',
  fix: 'Fix',
  verify: 'Verify',
  scanner_check: 'Scanner checks',
  rule_drafting: 'Rule drafting',
  other: 'Other',
};

export function modelCallStep(meta: {
  initiator: string;
  role?: string | null | undefined;
}): ModelCallStep {
  const i = meta.initiator;
  if (i === 'ai-pass:first-look') return 'first_look';
  if (i === 'ai-pass:pull-request') return 'pull_request_review';
  if (i === 'ai-pass:review') return 'review';
  if (i === 'ai-judge' || i === 'ai-pass:triage') return 'judge';
  if (i === 'scanner:dependency_cve:verify' || i === 'ai-second-opinion') return 'cve_check';
  if (i === 'scanner:anti_slop') return 'slop_judgement';
  if (i === 'ai-fix') return 'fix';
  if (i === 'second-model-verify') return 'verify';
  if (i.startsWith('scheduler:')) return 'rule_drafting';
  if (i.startsWith('scanner:')) return 'scanner_check';
  // A call from a path this list does not name yet still lands somewhere
  // sensible by what served it.
  if (meta.role === 'patch') return 'fix';
  if (meta.role === 'triage' || meta.role === 'triage_fast') return 'judge';
  return 'other';
}

/** One finished (or failed) gateway call, as the call log stores it. Never holds request content. */
export interface ModelCallRecord {
  step: ModelCallStep;
  repoId: string;
  role: string | null;
  providerId: number | null;
  model: string;
  /** null = the provider did not report usage; 0 = it reported zero. */
  tokensIn: number | null;
  tokensOut: number | null;
  durationMs: number;
  ok: boolean;
}

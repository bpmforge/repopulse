import { sql } from 'drizzle-orm';
import { read, type Database } from '@repopulse/shared';
import { hitDedupKey, type PatchTarget, type RuleHit } from './verify.js';

// The second, independent check on a patched file (W30-24, PRODUCT_REVIEW
// 2026-12-01 Part 3).
//
// The re-scan proves one thing: the rule that raised the finding no longer
// matches. A fix can satisfy that rule and leave the weakness in place in
// another form (the query built by concatenation becomes a query built by a
// template string). So after the re-scan passes, two more checks run, in this
// order, and only agreement from both raises the fix to `second_check`:
//
//   1. Mechanical. Every other rule that covers the same weakness class (the
//      same CWE) already ran on the patched file in the re-scan; if one of
//      them still matches near the finding, the weakness is still there by a
//      rule's own account. No model is asked.
//   2. A second model, never the one that drafted the patch, is asked whether
//      the weakness is still present in another form. A "yes" counts only with
//      evidence: a line quoted from the patched file that is really in it.
//      A "yes" without such a line is read as no answer.
//
// A "yes" from either holds the fix at the first level (`rule_cleared`) and
// says why. It never deletes the patch or changes its status: the fix is still
// what the re-scan proved, and a person reads the reason beside it.

/** How far from the finding's line a same-class match still counts as the same place. */
export const SAME_CLASS_WINDOW = 15;

/** Bump when the question or the answer's shape changes; stored on the record. */
export const SECOND_CHECK_PROMPT_VERSION = 'patch-second-check.v1';

/** `CWE-89` from `CWE-89: SQL Injection`, or null. */
export function cweOf(raw: string | null | undefined): string | null {
  const m = /CWE-(\d+)/i.exec(raw ?? '');
  return m ? `CWE-${m[1]}` : null;
}

export interface SameClassMatch {
  ruleId: string;
  line: number | null;
}

/**
 * Other rules of the target's weakness class still matching near it on the
 * patched file. The target's own rule is the re-scan's business, not this one's.
 */
export function sameClassMatches(args: {
  target: PatchTarget;
  before: readonly RuleHit[];
  after: readonly RuleHit[];
}): { cwe: string | null; matches: SameClassMatch[] } {
  const targetHit = args.before.find((h) => hitDedupKey(h) === args.target.dedupKey);
  const cwe = cweOf(targetHit?.cwe);
  if (!targetHit || !cwe) return { cwe, matches: [] };
  const near = (line: number | null): boolean =>
    targetHit.lineStart === null ||
    line === null ||
    Math.abs(line - targetHit.lineStart) <= SAME_CLASS_WINDOW;
  const matches = args.after
    .filter(
      (h) =>
        h.file === args.target.file &&
        h.ruleId !== args.target.ruleId &&
        cweOf(h.cwe) === cwe &&
        near(h.lineStart),
    )
    .map((h) => ({ ruleId: h.ruleId, line: h.lineStart }));
  return { cwe, matches };
}

export interface SecondCheckQuestion {
  title: string;
  ruleId: string | null;
  cwe: string | null;
  file: string;
  line: number | null;
  diff: string;
  /** The patched file around the finding, with line numbers. */
  excerpt: string;
}

const EXCERPT_RADIUS = 40;

/** The patched file around `line`, numbered, so a quoted line can be checked. */
export function numberedExcerpt(source: string, line: number | null): string {
  const lines = source.split('\n');
  const centre = line === null ? 1 : Math.max(1, Math.min(line, lines.length));
  const from = Math.max(1, centre - EXCERPT_RADIUS);
  const to = Math.min(lines.length, centre + EXCERPT_RADIUS);
  const out: string[] = [];
  for (let n = from; n <= to; n += 1) out.push(`${n}: ${lines[n - 1]}`);
  return out.join('\n');
}

/** The question, refute-first: the checker is asked to find the weakness, not to bless the fix. */
export function buildSecondCheckPrompt(q: SecondCheckQuestion): string {
  return [
    'You are reviewing a security fix that another model wrote. Your job is to find out whether the weakness is still present in the patched code, in the same form or another form. Do not judge style.',
    '',
    `Finding: ${q.title}`,
    `Rule: ${q.ruleId ?? '(none)'}`,
    `Weakness class: ${q.cwe ?? 'not recorded'}`,
    `File: ${q.file}${q.line !== null ? `, near line ${q.line}` : ''}`,
    '',
    'The patch:',
    '```diff',
    q.diff,
    '```',
    '',
    'The patched file around the finding (line numbers on the left):',
    '```',
    q.excerpt,
    '```',
    '',
    'Answer with JSON only:',
    '{"still_present": true|false, "line": <line number or null>, "quote": "<the exact line from the patched file that shows it, or empty>", "reason": "<one or two sentences>"}',
    'Say still_present true ONLY if you can quote the line in the patched file where the weakness still is. If you cannot quote one, say false.',
  ].join('\n');
}

export interface SecondCheckAnswer {
  stillPresent: boolean;
  line: number | null;
  quote: string;
  reason: string;
}

function firstJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

/**
 * The model's answer, or null when it cannot be read. A "yes" whose quote is
 * not a line of the patched file is not evidence; it is returned with
 * `stillPresent: false` and a reason that says the quote did not match, so the
 * record shows what was claimed and why it did not count.
 */
export function parseSecondCheckAnswer(
  text: string,
  patchedSource: string,
): (SecondCheckAnswer & { unsupported?: true }) | null {
  const raw = firstJsonObject(text);
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.still_present !== 'boolean') return null;
  const reason = typeof o.reason === 'string' ? o.reason.trim().slice(0, 600) : '';
  const quote = typeof o.quote === 'string' ? o.quote.trim().slice(0, 400) : '';
  const line = typeof o.line === 'number' && Number.isInteger(o.line) ? o.line : null;
  if (!o.still_present) return { stillPresent: false, line: null, quote: '', reason };
  const lines = patchedSource.split('\n').map((l) => l.trim());
  if (quote.length < 3 || !lines.includes(quote)) {
    return {
      stillPresent: false,
      line,
      quote,
      reason: `The checker said the weakness is still present but its quoted line is not in the patched file, so it is not counted as evidence. It said: ${reason}`,
      unsupported: true,
    };
  }
  return { stillPresent: true, line: lines.indexOf(quote) + 1, quote, reason };
}

/** What the worker hands the drafting job: ask the checker model, or say why it cannot be asked. */
export type SecondCheckAsk = (req: {
  /** The model that drafted the patch; the checker must be another. Null for a submitted diff. */
  drafterModel: string | null;
  prompt: string;
}) => Promise<{ text: string; model: string; connection: string | null } | { refused: string }>;

/**
 * Stored on the patch row (verified_patches.second_check). `agrees`: both
 * checks found the weakness gone. `disagrees`: one found it still there.
 * `not_run`: no independent check could be made; the fix stays at the first
 * level and the reason says why.
 */
export interface SecondCheckRecord {
  status: 'agrees' | 'disagrees' | 'not_run';
  /** Which check decided a disagreement. */
  by?: 'rules' | 'model';
  cwe: string | null;
  same_class: SameClassMatch[];
  drafter_model: string | null;
  checker_model: string | null;
  checker_connection: string | null;
  evidence?: { line: number | null; quote: string };
  reason: string;
  prompt_version: string;
}

export interface SecondCheckResult {
  record: SecondCheckRecord;
  /** The level the fix carries: `second_check` only when both checks agree. */
  proofLevel: 'rule_cleared' | 'second_check';
}

export async function runSecondCheck(args: {
  target: PatchTarget;
  title: string;
  before: readonly RuleHit[];
  after: readonly RuleHit[];
  diff: string;
  patchedSource: string;
  drafterModel: string | null;
  ask: SecondCheckAsk | undefined;
}): Promise<SecondCheckResult> {
  const { cwe, matches } = sameClassMatches(args);
  const base = {
    cwe,
    same_class: matches,
    drafter_model: args.drafterModel,
    prompt_version: SECOND_CHECK_PROMPT_VERSION,
  };
  const hold = (record: SecondCheckRecord): SecondCheckResult => ({
    record,
    proofLevel: 'rule_cleared',
  });

  if (matches.length > 0) {
    const named = matches
      .map((m) => `${m.ruleId}${m.line !== null ? ` at line ${m.line}` : ''}`)
      .join(', ');
    return hold({
      ...base,
      status: 'disagrees',
      by: 'rules',
      checker_model: null,
      checker_connection: null,
      reason: `Another rule for the same weakness (${cwe}) still matches near the finding on the patched file: ${named}. The fix clears its own rule, but the weakness may remain in another form.`,
    });
  }
  if (!args.ask) {
    return hold({
      ...base,
      status: 'not_run',
      checker_model: null,
      checker_connection: null,
      reason: 'No second model is available to this job, so the fix stays at the first level.',
    });
  }

  const targetHit = args.before.find((h) => hitDedupKey(h) === args.target.dedupKey);
  const line = targetHit?.lineStart ?? null;
  const prompt = buildSecondCheckPrompt({
    title: args.title,
    ruleId: args.target.ruleId,
    cwe,
    file: args.target.file,
    line,
    diff: args.diff,
    excerpt: numberedExcerpt(args.patchedSource, line),
  });
  const asked = await args.ask({ drafterModel: args.drafterModel, prompt });
  if ('refused' in asked) {
    return hold({
      ...base,
      status: 'not_run',
      checker_model: null,
      checker_connection: null,
      reason: asked.refused,
    });
  }
  const checker = { checker_model: asked.model, checker_connection: asked.connection };
  // Belt and braces: the worker picks another connection, and this refuses
  // the drafter's own model should routing have handed it back anyway.
  if (args.drafterModel !== null && asked.model === args.drafterModel) {
    return hold({
      ...base,
      ...checker,
      status: 'not_run',
      reason: `The only model that answered (${asked.model}) is the one that drafted the patch, so its answer is not a second check.`,
    });
  }
  const answer = parseSecondCheckAnswer(asked.text, args.patchedSource);
  if (!answer) {
    return hold({
      ...base,
      ...checker,
      status: 'not_run',
      reason: `The second model (${asked.model}) gave an answer that could not be read, so the fix stays at the first level.`,
    });
  }
  if (answer.stillPresent) {
    return hold({
      ...base,
      ...checker,
      status: 'disagrees',
      by: 'model',
      evidence: { line: answer.line, quote: answer.quote },
      reason: `The second model (${asked.model}) says the weakness is still present${answer.line !== null ? ` at line ${answer.line}` : ''}: ${answer.reason}`,
    });
  }
  if (answer.unsupported) {
    return hold({ ...base, ...checker, status: 'not_run', reason: answer.reason });
  }
  return {
    record: {
      ...base,
      ...checker,
      status: 'agrees',
      reason: `No other rule for this weakness matches near the finding, and the second model (${asked.model}) found it gone${answer.reason ? `: ${answer.reason}` : '.'}`,
    },
    proofLevel: 'second_check',
  };
}

export interface SecondCheckCount {
  model: string;
  agrees: number;
  disagrees: number;
  not_run: number;
}

/**
 * Agreement and disagreement per model, from the stored records (W30-24):
 * by the model that checked, and by the model that drafted (how often its
 * fixes held up). A rules-only disagreement has no checker and counts only
 * under its drafter.
 */
export async function secondCheckCounts(
  db: Database,
  workspaceId: number,
): Promise<{ by_checker: SecondCheckCount[]; by_drafter: SecondCheckCount[] }> {
  const tally = async (field: 'checker_model' | 'drafter_model'): Promise<SecondCheckCount[]> => {
    const rows = await db.execute<{ model: string; status: string; n: number }>(sql`
      select ${read.verifiedPatches.secondCheck} ->> ${field} as model,
        ${read.verifiedPatches.secondCheck} ->> 'status' as status,
        count(*)::int as n
      from ${read.verifiedPatches}
      where ${read.verifiedPatches.workspaceId} = ${workspaceId}
        and ${read.verifiedPatches.secondCheck} ->> ${field} is not null
      group by 1, 2`);
    const byModel = new Map<string, SecondCheckCount>();
    for (const r of rows) {
      const c = byModel.get(r.model) ?? { model: r.model, agrees: 0, disagrees: 0, not_run: 0 };
      if (r.status === 'agrees' || r.status === 'disagrees' || r.status === 'not_run') {
        c[r.status] += Number(r.n);
      }
      byModel.set(r.model, c);
    }
    return [...byModel.values()].sort((a, b) => a.model.localeCompare(b.model));
  };
  return { by_checker: await tally('checker_model'), by_drafter: await tally('drafter_model') };
}

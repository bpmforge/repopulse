import { createHash } from 'node:crypto';
import { TRIAGE_BATCH_PROMPT_VERSION, TRIAGE_CHECKLIST_VERSION, type CitedLine } from './types.js';

// Judge memory (W30-09): a verdict is remembered by the rule and the code it
// judged, so the same code is not judged twice.
//
// The judge reads a rule hit's flagged lines and the code around them (the
// context the scan stored). Two hits of the same rule on the same code (a
// copied function, a file that moved, lines that shifted when something above
// them changed) are the same question; the model's answer to one is its
// answer to the other. The digest below is that question's identity:
//
//   rule (scanner, rule id, area) + the flagged lines + the code around them,
//   each line with its whitespace collapsed and blank lines dropped.
//
// Not in it: the file path and line numbers (a move or a shift is the same
// code), and the rule's version and the checklist's version, which are kept
// beside it so a change to either makes the memory not apply (the caller
// matches them exactly).

/** The prompt versions whose answers are reusable now: a new checklist forgets the old ones. */
export const REUSABLE_CHECKLIST_VERSIONS: readonly string[] = [
  TRIAGE_CHECKLIST_VERSION,
  TRIAGE_BATCH_PROMPT_VERSION,
];

const normLines = (text: string): string[] =>
  text
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0);

export interface JudgedCode {
  scannerKey: string | null;
  ruleId: string | null;
  dimension: string;
  lineStart: number | null;
  lineEnd: number | null;
  /** The stored code context, starting at contextStartLine. */
  contextLines: string | null;
  contextStartLine: number | null;
}

/**
 * The digest of what the judge read for a hit, or null when there is no
 * stored code to read (such a hit is never judged, so never remembered).
 */
export function judgedCodeDigest(h: JudgedCode): string | null {
  if (!h.contextLines || h.lineStart === null) return null;
  const start = h.contextStartLine ?? 1;
  const lines = h.contextLines.split('\n');
  const from = Math.max(0, h.lineStart - start);
  const to = Math.max(from, (h.lineEnd ?? h.lineStart) - start);
  const flagged = lines.slice(from, to + 1).join('\n');
  if (normLines(flagged).length === 0) return null;
  return createHash('sha256')
    .update(
      [
        'judge-memory.v1',
        h.scannerKey ?? '',
        h.ruleId ?? '',
        h.dimension,
        normLines(flagged).join('\n'),
        normLines(h.contextLines).join('\n'),
      ].join('\u0000'),
    )
    .digest('hex');
}

/**
 * Citations of a remembered verdict, moved to the new hit: a line of the
 * original hit's file is shifted by the distance between the two hits; a line
 * of another file (evidence the packet showed) stays as it was.
 */
export function moveCitations(
  citations: readonly CitedLine[],
  from: { file: string | null; lineStart: number | null },
  to: { file: string | null; lineStart: number | null },
): CitedLine[] {
  const shift = (to.lineStart ?? 0) - (from.lineStart ?? 0);
  return citations.map((c) =>
    from.file !== null && to.file !== null && c.file === from.file
      ? { ...c, file: to.file, line: c.line + shift }
      : { ...c },
  );
}

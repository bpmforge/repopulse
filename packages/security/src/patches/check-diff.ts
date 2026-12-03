import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SNAPSHOT_PREFIX, shred, snapshotRoot } from '../snapshot/index.js';
import type { SourceFile } from '../snapshot/sources.js';
import { PatchRejectedError, validateAndApply } from './diff.js';
import { safeJoin, type FileRuleRunner, type RuleHit, type RuleRunOutput } from './verify.js';

// check_diff: what would this change add? (W30-02)
//
// A coding agent sends a unified diff of a change it has not committed yet.
// Each changed file is rebuilt as it is at the scanned commit (before) and
// with the change applied (after), both are scanned by the same mechanical
// rule sets a proven fix is re-checked with, and the answer is the rule hits
// the change ADDS. No model is called.
//
// WHAT "ADDS" MEANS. A hit is new when the after file has more hits of that
// rule on that exact line text than the before file had. Line text rather than
// line number, because a change that inserts lines above an old finding moves
// it without adding it; and counted, so a change that copies a flagged line
// adds one.
//
// THE SOURCE. The submitted change and the files it touches exist on disk for
// the length of one check, in snap-* scratch directories under the snapshot
// root (the same place and treatment as a scan's source), and are shredded in
// a `finally`. Nothing of the submitted code is stored.

/** Caps: an agent's change is checked, not a branch. */
export const CHECK_DIFF_MAX_BYTES = 256 * 1024;
export const CHECK_DIFF_MAX_FILES = 50;

export interface DiffFile {
  path: string;
  status: 'modified' | 'added' | 'deleted';
  /** This file's part of the diff, headers included. */
  chunk: string;
}

const stripPrefix = (p: string): string => {
  const bare = p.split('\t')[0]!.trim();
  return bare === '/dev/null' ? bare : bare.replace(/^[ab]\//, '');
};

/** Splits a multi-file unified diff into one part per file. */
export function splitDiff(text: string): DiffFile[] {
  if (Buffer.byteLength(text, 'utf8') > CHECK_DIFF_MAX_BYTES) {
    throw new PatchRejectedError(
      'too_large',
      `The diff is larger than ${CHECK_DIFF_MAX_BYTES / 1024} KB; check a smaller change.`,
    );
  }
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const starts: number[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (lines[i]!.startsWith('--- ') && lines[i + 1]!.startsWith('+++ ')) starts.push(i);
  }
  if (starts.length === 0) {
    throw new PatchRejectedError('malformed', 'The diff has no ---/+++ file header.');
  }
  if (starts.length > CHECK_DIFF_MAX_FILES) {
    throw new PatchRejectedError(
      'too_large',
      `The diff touches ${starts.length} files (cap ${CHECK_DIFF_MAX_FILES}).`,
    );
  }
  return starts.map((start, n) => {
    const end = starts[n + 1] ?? lines.length;
    // A `diff --git` line before the next header belongs to the next file.
    let stop = end;
    while (
      stop > start + 2 &&
      /^(diff --git |index |new file mode|deleted file mode)/.test(lines[stop - 1]!)
    ) {
      stop -= 1;
    }
    const oldPath = stripPrefix(lines[start]!.slice(4));
    const newPath = stripPrefix(lines[start + 1]!.slice(4));
    const status =
      oldPath === '/dev/null' ? 'added' : newPath === '/dev/null' ? 'deleted' : 'modified';
    return {
      path: status === 'deleted' ? oldPath : newPath,
      status,
      chunk: lines.slice(start, stop).join('\n'),
    } as DiffFile;
  });
}

/** The content of an added file: its `+` lines. */
function addedContent(chunk: string): string {
  const out: string[] = [];
  for (const line of chunk.split('\n').slice(2)) {
    if (line.startsWith('+')) out.push(line.slice(1));
  }
  return out.join('\n') + '\n';
}

export interface NewFinding {
  file: string;
  line: number | null;
  scanner: string;
  rule_id: string;
  dimension: string;
  title: string;
  /** The line of the changed file the rule matched. */
  evidence: string;
}

export interface CheckDiffResult {
  /** `complete`: every rule set ran on every checked file. */
  status: 'complete' | 'incomplete';
  new_findings: NewFinding[];
  checked: string[];
  not_checked: { file: string; reason: string }[];
  runs: {
    runner: string;
    state: 'before' | 'after';
    status: RuleRunOutput['status'];
    reason?: string;
  }[];
  duration_ms: number;
}

export interface CheckDiffArgs {
  diff: string;
  /** The file at the base commit, or null when the base has no such file. */
  readBase: (file: string) => Promise<string | null>;
  runners: readonly FileRuleRunner[];
  /** The base tree, for whole-tree rules; changed files are substituted in. */
  tree?: readonly SourceFile[];
  treeComplete?: boolean;
  root?: string;
  now?: () => number;
}

function withFiles(
  tree: readonly SourceFile[] | undefined,
  files: ReadonlyMap<string, string>,
): SourceFile[] | undefined {
  if (!tree) return undefined;
  const out = tree.filter((f) => !files.has(f.path));
  for (const [p, source] of files) out.push({ path: p, source } as SourceFile);
  return out;
}

const hitKey = (h: RuleHit, text: string) =>
  `${h.file}\u0000${h.scannerKey}\u0000${h.ruleId}\u0000${text.trim()}`;

export async function checkDiff(args: CheckDiffArgs): Promise<CheckDiffResult> {
  const now = args.now ?? Date.now;
  const started = now();
  const parts = splitDiff(args.diff);
  const before = new Map<string, string>();
  const after = new Map<string, string>();
  const notChecked: CheckDiffResult['not_checked'] = [];

  for (const part of parts) {
    if (part.status === 'deleted') {
      notChecked.push({ file: part.path, reason: 'Deleted: a removed file adds no findings.' });
      continue;
    }
    if (part.status === 'added') {
      before.set(part.path, '');
      after.set(part.path, addedContent(part.chunk));
      continue;
    }
    const base = await args.readBase(part.path);
    if (base === null) {
      notChecked.push({
        file: part.path,
        reason: 'Not in the scanned commit, so the change could not be applied to it.',
      });
      continue;
    }
    try {
      const applied = validateAndApply({ modelText: part.chunk, file: part.path, source: base });
      before.set(part.path, base);
      after.set(part.path, applied.after);
    } catch (err) {
      if (!(err instanceof PatchRejectedError)) throw err;
      notChecked.push({
        file: part.path,
        reason:
          err.code === 'does_not_apply'
            ? 'The change does not apply to this file as Repo Pulse last scanned it; pass base_commit, or rebase.'
            : err.message,
      });
    }
  }

  const result: CheckDiffResult = {
    status: 'complete',
    new_findings: [],
    checked: [...after.keys()].sort(),
    not_checked: notChecked,
    runs: [],
    duration_ms: 0,
  };
  if (after.size === 0) {
    result.status = 'incomplete';
    result.duration_ms = now() - started;
    return result;
  }

  const root = snapshotRoot(args.root !== undefined ? { root: args.root } : {});
  await mkdir(root, { recursive: true, mode: 0o700 });
  const scratch = {
    before: await mkdtemp(path.join(root, SNAPSHOT_PREFIX)),
    after: await mkdtemp(path.join(root, SNAPSHOT_PREFIX)),
  };
  try {
    const hits = { before: [] as RuleHit[], after: [] as RuleHit[] };
    for (const state of ['before', 'after'] as const) {
      const files = state === 'before' ? before : after;
      for (const [file, source] of files) {
        const full = safeJoin(scratch[state], file);
        await mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
        await writeFile(full, source, { mode: 0o600 });
      }
      const tree = withFiles(args.tree, files);
      for (const runner of args.runners) {
        // A pack runner scans its whole directory, so it runs once per state;
        // an in-process runner reads one file at a time.
        const targets = runner.scansDir ? [[...files.keys()][0]!] : [...files.keys()];
        for (const file of targets) {
          let out: RuleRunOutput;
          try {
            out = await runner.run({
              dir: scratch[state],
              file,
              source: files.get(file)!,
              ...(tree ? { tree } : {}),
              treeComplete: args.treeComplete ?? false,
            });
          } catch (err) {
            out = {
              status: 'failed',
              hits: [],
              reason: err instanceof Error ? err.message : String(err),
            };
          }
          if (out.status === 'failed') result.status = 'incomplete';
          result.runs.push({
            runner: runner.key,
            state,
            status: out.status,
            ...(out.reason ? { reason: out.reason.slice(0, 300) } : {}),
          });
          // Only hits in a changed file count: a pack sees the directory.
          hits[state].push(...out.hits.filter((h) => files.has(h.file)));
        }
      }
    }

    const lineOf = (files: Map<string, string>, h: RuleHit): string =>
      h.lineStart === null ? '' : (files.get(h.file)?.split('\n')[h.lineStart - 1] ?? '');
    const seen = new Map<string, number>();
    for (const h of hits.before) {
      const k = hitKey(h, lineOf(before, h));
      seen.set(k, (seen.get(k) ?? 0) + 1);
    }
    const dedupe = new Set<string>();
    for (const h of hits.after) {
      const text = lineOf(after, h);
      const k = hitKey(h, text);
      const left = seen.get(k) ?? 0;
      if (left > 0) {
        seen.set(k, left - 1);
        continue;
      }
      const once = `${k}\u0000${h.lineStart}`;
      if (dedupe.has(once)) continue;
      dedupe.add(once);
      result.new_findings.push({
        file: h.file,
        line: h.lineStart,
        scanner: h.scannerKey,
        rule_id: h.ruleId,
        dimension: h.dimension,
        title: h.title,
        evidence: text.trim().slice(0, 300),
      });
    }
    result.new_findings.sort(
      (a, b) => a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0),
    );
  } finally {
    await shred(scratch.before);
    await shred(scratch.after);
  }
  result.duration_ms = now() - started;
  return result;
}

import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkDiff, splitDiff } from './check-diff.js';
import type { FileRuleRunner, RuleHit } from './verify.js';

// check_diff (W30-02): the hits a change ADDS, with a stub rule set. What is
// under test is the comparison and the scratch handling, not the shipped packs.

function hitsFor(file: string, source: string, needle: string, ruleId: string): RuleHit[] {
  return source.split('\n').flatMap((text, i) =>
    text.includes(needle)
      ? [
          {
            scannerKey: 'semgrep',
            ruleId,
            dimension: 'sast',
            file,
            lineStart: i + 1,
            evidenceQuote: `${file}:${i + 1} — ${ruleId}`,
            title: ruleId,
          },
        ]
      : [],
  );
}

/** A pack-like runner: scans every file in its directory, as Opengrep does. */
function dirRunner(seen: string[][] = []): FileRuleRunner {
  return {
    key: 'stub_pack',
    scannerKeys: ['semgrep'],
    scansDir: true,
    async run(input) {
      const files: string[] = [];
      const walk = async (d: string, rel = ''): Promise<void> => {
        for (const e of await readdir(d, { withFileTypes: true })) {
          const r = rel ? `${rel}/${e.name}` : e.name;
          if (e.isDirectory()) await walk(path.join(d, e.name), r);
          else files.push(r);
        }
      };
      await walk(input.dir);
      seen.push(files.sort());
      const hits: RuleHit[] = [];
      for (const f of files) {
        const source = await readFile(path.join(input.dir, f), 'utf8');
        hits.push(...hitsFor(f, source, 'eval(', 'bpm-eval'));
      }
      return { status: 'succeeded', hits };
    },
  };
}

const BASE: Record<string, string> = {
  'src/run.js': ['function run(cmd) {', '  return eval(cmd);', '}', ''].join('\n'),
  'src/ok.js': ['export const a = 1;', ''].join('\n'),
};

let root = '';
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'rp-check-diff-'));
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const readBase = async (f: string) => BASE[f] ?? null;

describe('splitDiff', () => {
  it('splits a git diff into one part per file, with added and deleted files named', () => {
    const parts = splitDiff(
      [
        'diff --git a/src/ok.js b/src/ok.js',
        'index 1..2 100644',
        '--- a/src/ok.js',
        '+++ b/src/ok.js',
        '@@ -1 +1 @@',
        '-export const a = 1;',
        '+export const a = 2;',
        'diff --git a/src/new.js b/src/new.js',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/src/new.js',
        '@@ -0,0 +1 @@',
        '+eval(x);',
        '--- a/src/gone.js',
        '+++ /dev/null',
        '@@ -1 +0,0 @@',
        '-x',
      ].join('\n'),
    );
    expect(parts.map((p) => [p.path, p.status])).toEqual([
      ['src/ok.js', 'modified'],
      ['src/new.js', 'added'],
      ['src/gone.js', 'deleted'],
    ]);
    expect(parts[0]!.chunk).not.toContain('new file mode');
  });
});

describe('checkDiff', () => {
  it('reports what the change adds, not what was already there, with no scratch left behind', async () => {
    const seen: string[][] = [];
    const result = await checkDiff({
      diff: [
        '--- a/src/run.js',
        '+++ b/src/run.js',
        '@@ -1,3 +1,5 @@',
        '+// a note',
        '+// another note',
        ' function run(cmd) {',
        '   return eval(cmd);',
        ' }',
        '--- a/src/ok.js',
        '+++ b/src/ok.js',
        '@@ -1 +1,2 @@',
        ' export const a = 1;',
        '+export const b = eval(input);',
      ].join('\n'),
      readBase,
      runners: [dirRunner(seen)],
      root,
    });
    expect(result.status).toBe('complete');
    // The old eval moved down two lines: not new. The added one is.
    expect(result.new_findings).toEqual([
      {
        file: 'src/ok.js',
        line: 2,
        scanner: 'semgrep',
        rule_id: 'bpm-eval',
        dimension: 'sast',
        title: 'bpm-eval',
        evidence: 'export const b = eval(input);',
      },
    ]);
    expect(result.checked).toEqual(['src/ok.js', 'src/run.js']);
    // One pack run per state, over both changed files.
    expect(seen).toEqual([
      ['src/ok.js', 'src/run.js'],
      ['src/ok.js', 'src/run.js'],
    ]);
    expect(await readdir(root)).toEqual([]);
  });

  it('a new file is checked whole; a copied flagged line counts once more', async () => {
    const result = await checkDiff({
      diff: ['--- /dev/null', '+++ b/src/new.js', '@@ -0,0 +1,2 @@', '+eval(a);', '+eval(a);'].join(
        '\n',
      ),
      readBase,
      runners: [dirRunner()],
      root,
    });
    expect(result.new_findings.map((f) => f.line)).toEqual([1, 2]);
  });

  it('says which files it could not check, and why, instead of calling them clean', async () => {
    const result = await checkDiff({
      diff: [
        '--- a/src/missing.js',
        '+++ b/src/missing.js',
        '@@ -1 +1 @@',
        '-a',
        '+b',
        '--- a/src/ok.js',
        '+++ b/src/ok.js',
        '@@ -1 +1 @@',
        '-export const zzz = 9;',
        '+export const zzz = 10;',
      ].join('\n'),
      readBase,
      runners: [dirRunner()],
      root,
    });
    expect(result.status).toBe('incomplete');
    expect(result.checked).toEqual([]);
    expect(result.not_checked.map((n) => n.file)).toEqual(['src/missing.js', 'src/ok.js']);
    expect(result.not_checked[1]!.reason).toMatch(/does not apply.*base_commit/);
  });

  it('a rule set that fails makes the answer incomplete, never clean', async () => {
    const failing: FileRuleRunner = {
      key: 'boom',
      scannerKeys: ['semgrep'],
      async run() {
        throw new Error('sandbox unavailable');
      },
    };
    const result = await checkDiff({
      diff: ['--- /dev/null', '+++ b/src/new.js', '@@ -0,0 +1 @@', '+x();'].join('\n'),
      readBase,
      runners: [failing],
      root,
    });
    expect(result.status).toBe('incomplete');
    expect(result.runs[0]).toMatchObject({ runner: 'boom', status: 'failed' });
    expect(await readdir(root)).toEqual([]);
  });

  it('refuses a diff with no file header', async () => {
    await expect(checkDiff({ diff: 'hello', readBase, runners: [], root })).rejects.toThrow(
      /no ---\/\+\+\+ file header/,
    );
  });
});

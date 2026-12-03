import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// W30-14: one definition of non-production code. Nineteen scanners used to keep
// their own "is this a test or a fixture" regex and drifted apart; they now
// take it from @repopulse/shared (pathRule / pathMatcher / pathKindsPattern).
// This guard fails when a scanner grows its own copy again.
//
// The two files allowed below keep patterns that are NOT a skip rule over the
// shared kinds: test-integrity names which files hold test CASES and which are
// test helpers (a classifier the scanner reports on), and placeholder-values
// adds shapes only it leaves out (`unit_tests/`, seeds, templates) on top of
// the shared kinds.
const ROOT = join(__dirname, '..');
const ALLOWED = new Set([
  'scanners/anti-slop/test-integrity.ts',
  'scanners/anti-slop/placeholder-values.ts',
]);
const COPY = /fixtures\?|__fixtures__|testdata|test-data|__tests__\|/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

describe('one shared path rule (W30-14)', () => {
  it('no scanner source keeps its own test or fixture path regex', () => {
    const copies = sources(ROOT)
      .map((p) => relative(ROOT, p))
      .filter((rel) => !ALLOWED.has(rel))
      .filter((rel) =>
        readFileSync(join(ROOT, rel), 'utf8')
          .split('\n')
          .some(
            (line) =>
              !line.trim().startsWith('//') && !line.trim().startsWith('*') && COPY.test(line),
          ),
      );
    expect(copies).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { extractTest, newFileDiff, testLayoutFor, testPromptLines } from './fix-test.js';
import { buildPatchPrompt } from './prompt.js';

// W30-25: the test shipped with a fix.

describe('testLayoutFor', () => {
  it('names a new test file beside the source, per language', () => {
    expect(testLayoutFor('src/db.ts')?.path).toBe('src/db.repopulse-fix.test.ts');
    expect(testLayoutFor('lib/run.js')?.path).toBe('lib/run.repopulse-fix.test.js');
    expect(testLayoutFor('app/views.py')?.path).toBe('app/test_views_repopulse_fix.py');
    expect(testLayoutFor('cmd/main.go')?.path).toBe('cmd/main_repopulse_fix_test.go');
    expect(testLayoutFor('root.py')?.path).toBe('test_root_repopulse_fix.py');
  });

  it('has none for other languages, or for a file that is itself a test', () => {
    expect(testLayoutFor('src/Main.java')).toBeNull();
    expect(testLayoutFor('src/db.test.ts')).toBeNull();
    expect(testLayoutFor('app/test_views.py')).toBeNull();
    expect(testLayoutFor('Makefile')).toBeNull();
  });
});

describe('the prompt', () => {
  const finding = {
    file: 'src/db.ts',
    lineStart: 2,
    lineEnd: 2,
    title: 'SQL built from input',
    ruleId: 'bpm-inj-sql-ts',
    scannerKey: 'semgrep',
    evidence: 'db.query(q)',
    recommendation: 'Use a parameter.',
  };
  it('asks for a test that fails before and passes after, at the named path', () => {
    const prompt = buildPatchPrompt(finding, 'const q = 1;\ndb.query(q);\n');
    expect(prompt).toContain('It will NOT be run by us');
    expect(prompt).toContain('FAIL on the original file and PASS on the patched file');
    expect(prompt).toContain('"path": "src/db.repopulse-fix.test.ts"');
  });
  it('asks for none where there is no layout', () => {
    expect(testPromptLines('src/Main.java')).toEqual([]);
    expect(buildPatchPrompt({ ...finding, file: 'src/Main.java' }, 'x\n')).not.toContain('"test"');
  });
});

describe('extractTest', () => {
  const answer = (test: unknown) => JSON.stringify({ diff: '--- a/x', test });
  it('keeps a test at the named path, as a new-file diff', () => {
    const t = extractTest(
      answer({ path: 'src/db.repopulse-fix.test.ts', content: 'test("x", () => {});\n' }),
      'src/db.ts',
    );
    expect(t).toEqual({
      ok: true,
      path: 'src/db.repopulse-fix.test.ts',
      content: 'test("x", () => {});\n',
      diff: '--- /dev/null\n+++ b/src/db.repopulse-fix.test.ts\n@@ -0,0 +1,1 @@\n+test("x", () => {});\n',
    });
  });

  it('refuses a test at any other path, so it can never overwrite a file', () => {
    expect(extractTest(answer({ path: 'src/db.ts', content: 'x' }), 'src/db.ts')).toMatchObject({
      ok: false,
    });
    expect(extractTest(answer({ path: '../../etc/x', content: 'x' }), 'src/db.ts')).toMatchObject({
      ok: false,
    });
  });

  it('says when there is none, or it is empty or too big; null where none was asked', () => {
    expect(extractTest(JSON.stringify({ diff: 'd' }), 'src/db.ts')).toMatchObject({ ok: false });
    expect(
      extractTest(answer({ path: 'src/db.repopulse-fix.test.ts', content: '  ' }), 'src/db.ts'),
    ).toMatchObject({ ok: false, reason: 'The test file was empty.' });
    expect(
      extractTest(
        answer({ path: 'src/db.repopulse-fix.test.ts', content: 'x'.repeat(17_000) }),
        'src/db.ts',
      ),
    ).toMatchObject({ ok: false });
    expect(extractTest(answer({ path: 'a', content: 'b' }), 'src/Main.java')).toBeNull();
  });
});

describe('newFileDiff', () => {
  it('counts the lines and ends with a newline', () => {
    expect(newFileDiff('a.go', 'package a\n\nfunc T() {}')).toBe(
      '--- /dev/null\n+++ b/a.go\n@@ -0,0 +1,3 @@\n+package a\n+\n+func T() {}\n',
    );
  });
});

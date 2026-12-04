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
    expect(testLayoutFor('src/main.rs')).toBeNull();
    expect(testLayoutFor('src/db.test.ts')).toBeNull();
    expect(testLayoutFor('src/test/java/a/LoginTest.java')).toBeNull();
    expect(testLayoutFor('a/LoginServiceTest.java')).toBeNull();
    expect(testLayoutFor('a/OrdersIT.kt')).toBeNull();
    expect(testLayoutFor('app/test_views.py')).toBeNull();
    expect(testLayoutFor('Makefile')).toBeNull();
  });
});

describe('testLayoutFor, Java and Kotlin (W30-34)', () => {
  it('mirrors src/main/<lang>/ to src/test/<lang>/, in the same package', () => {
    expect(testLayoutFor('svc/src/main/java/com/acme/Login.java')).toMatchObject({
      path: 'svc/src/test/java/com/acme/LoginRepopulseFixTest.java',
      language: 'java',
      className: 'LoginRepopulseFixTest',
    });
    expect(testLayoutFor('src/main/kotlin/a/Repo.kt')).toMatchObject({
      path: 'src/test/kotlin/a/RepoRepopulseFixTest.kt',
      language: 'kotlin',
    });
    expect(testLayoutFor('app/src/main/java/a/Repo.kt')?.path).toBe(
      'app/src/test/java/a/RepoRepopulseFixTest.kt',
    );
  });
  it('puts the test beside the file anywhere else', () => {
    expect(testLayoutFor('testcode/BenchmarkTest00001.java')?.path).toBe(
      'testcode/BenchmarkTest00001RepopulseFixTest.java',
    );
    expect(testLayoutFor('Main.java')?.path).toBe('MainRepopulseFixTest.java');
  });
  it('asks for JUnit 5 and the class name in the prompt', () => {
    const lines = testPromptLines('src/main/java/a/Login.java').join('\n');
    expect(lines).toContain('"path": "src/test/java/a/LoginRepopulseFixTest.java"');
    expect(lines).toContain('JUnit 5');
    expect(lines).toContain('one class named LoginRepopulseFixTest');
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
    expect(testPromptLines('src/main.rs')).toEqual([]);
    expect(buildPatchPrompt({ ...finding, file: 'src/main.rs' }, 'x\n')).not.toContain('"test"');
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
    expect(extractTest(answer({ path: 'a', content: 'b' }), 'src/main.rs')).toBeNull();
  });

  it('keeps a JUnit test only with the named class and a @Test (W30-34)', () => {
    const file = 'src/main/java/a/Login.java';
    const path = 'src/test/java/a/LoginRepopulseFixTest.java';
    const good = [
      'package a;',
      'import org.junit.jupiter.api.Test;',
      'import static org.junit.jupiter.api.Assertions.assertThrows;',
      'class LoginRepopulseFixTest {',
      '  @Test void refusesTraversal() { assertThrows(IllegalArgumentException.class, () -> Login.open("../x")); }',
      '}',
      '',
    ].join('\n');
    expect(extractTest(answer({ path, content: good }), file)).toMatchObject({ ok: true, path });
    expect(
      extractTest(
        answer({ path, content: good.replace('class LoginRepopulseFixTest', 'class Other') }),
        file,
      ),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('class LoginRepopulseFixTest') });
    expect(
      extractTest(answer({ path, content: good.replace('  @Test void', '  void') }), file),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('@Test') });
    expect(
      extractTest(
        answer({ path, content: '// class LoginRepopulseFixTest @Test\nclass X {}\n' }),
        file,
      ),
    ).toMatchObject({ ok: false });
    const kt = 'src/test/kotlin/a/RepoRepopulseFixTest.kt';
    expect(
      extractTest(
        answer({
          path: kt,
          content:
            'package a\nimport org.junit.jupiter.api.Test\nclass RepoRepopulseFixTest {\n  @Test fun ok() {}\n}\n',
        }),
        'src/main/kotlin/a/Repo.kt',
      ),
    ).toMatchObject({ ok: true, path: kt });
  });
});

describe('newFileDiff', () => {
  it('counts the lines and ends with a newline', () => {
    expect(newFileDiff('a.go', 'package a\n\nfunc T() {}')).toBe(
      '--- /dev/null\n+++ b/a.go\n@@ -0,0 +1,3 @@\n+package a\n+\n+func T() {}\n',
    );
  });
});

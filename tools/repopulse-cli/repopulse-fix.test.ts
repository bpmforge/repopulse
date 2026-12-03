import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { diffTargets, EXIT, main, parseArgs } from './repopulse.mjs';

// `repopulse fix apply` (W30-31): the customer's own checkout applies a fix
// Repo Pulse proved. Driven against a fake server and a REAL git repository
// in a scratch directory, so what is proven is what a developer would see.

const SOURCE = 'function run(cmd) {\n  return eval(cmd);\n}\n';
const DIFF = [
  '--- a/src/run.js',
  '+++ b/src/run.js',
  '@@ -1,3 +1,3 @@',
  ' function run(cmd) {',
  '-  return eval(cmd);',
  '+  return JSON.parse(cmd);',
  ' }',
  '',
].join('\n');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function repo(): { dir: string; sha: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'rp-fix-apply-'));
  dirs.push(dir);
  const git = (...a: string[]) =>
    execFileSync('git', a, {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 't',
        GIT_AUTHOR_EMAIL: 't@example.invalid',
        GIT_COMMITTER_NAME: 't',
        GIT_COMMITTER_EMAIL: 't@example.invalid',
      },
    });
  git('init', '-q');
  mkdirSync(path.join(dir, 'src'));
  writeFileSync(path.join(dir, 'src/run.js'), SOURCE);
  git('add', '.');
  git('commit', '-qm', 'base');
  return { dir, sha: git('rev-parse', 'HEAD').trim() };
}

function harness(cwd: string, fix: Record<string, unknown>, status = 200) {
  const requests: { url: string; method: string | undefined }[] = [];
  const gitCalls: string[][] = [];
  let out = '';
  let err = '';
  const io = {
    out: (t: string) => void (out += t),
    err: (t: string) => void (err += t),
    fetch: (async (url: URL | string, init?: RequestInit) => {
      requests.push({ url: String(url), method: init?.method });
      return new Response(JSON.stringify(fix), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch,
    writeFile: async () => {},
    sleep: async () => {},
    now: () => 0,
    git: (args: string[], opts: { cwd?: string; input?: string } = {}) =>
      new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
        gitCalls.push(args);
        const child = spawn('git', args, { cwd: opts.cwd ?? cwd });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8').on('data', (d) => (stdout += d));
        child.stderr.setEncoding('utf8').on('data', (d) => (stderr += d));
        child.on('close', (c) => resolve({ code: c ?? 1, stdout, stderr }));
        child.stdin.end(opts.input ?? '');
      }),
    readFile: async (p: string) => {
      try {
        return await readFile(p, 'utf8');
      } catch {
        return null;
      }
    },
  };
  return { io, requests, gitCalls, out: () => out, err: () => err };
}

const ENV = { REPOPULSE_TOKEN: 'rpci_test', REPOPULSE_SERVER: 'https://rp.example.test' };
const fixFor = (sha: string, over: Record<string, unknown> = {}) => ({
  finding_id: 42,
  file: 'src/run.js',
  commit_sha: sha,
  source: 'repopulse',
  proof: {
    level: 'rule_cleared',
    label: 'Rule no longer matches',
    sentence: 'The rule was re-run on the patched file; no tests were run.',
  },
  filename: 'repopulse-finding-42-run.js.patch',
  diff: DIFF,
  ...over,
});

describe('repopulse fix apply', () => {
  it('parses the command, and never takes the token from argv', () => {
    expect(parseArgs(['fix', 'apply', '#42', '--dry-run'], ENV)).toEqual({
      kind: 'fix-apply',
      config: { server: 'https://rp.example.test', token: 'rpci_test', finding: 42, dryRun: true },
    });
    expect(() => parseArgs(['fix', 'apply', '42'], { REPOPULSE_SERVER: 'https://x' })).toThrow(
      /REPOPULSE_TOKEN/,
    );
    expect(() => parseArgs(['fix', 'apply'], ENV)).toThrow(/finding id/);
    expect(() => parseArgs(['fix', 'make', '1'], ENV)).toThrow(/fix apply/);
  });

  it('prints the proof and the diff, applies it to the checkout, and commits nothing', async () => {
    const { dir, sha } = repo();
    const h = harness(dir, fixFor(sha));
    expect(await main(['fix', 'apply', '42'], ENV, h.io)).toBe(EXIT.PASS);
    expect(h.requests).toEqual([
      { url: 'https://rp.example.test/api/v1/findings/42/fix', method: 'GET' },
    ]);
    expect(h.out()).toMatch(/Proof: Rule no longer matches\. The rule was re-run/);
    expect(h.out()).toContain('+  return JSON.parse(cmd);');
    expect(h.out()).toMatch(/Nothing was committed or pushed/);
    expect(readFileSync(path.join(dir, 'src/run.js'), 'utf8')).toContain('JSON.parse');
    // Still one commit; the change sits in the working tree for the developer.
    expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim()).toBe(
      sha,
    );
    expect(h.gitCalls.map((c) => c[0])).not.toContain('commit');
    expect(h.gitCalls.map((c) => c[0])).not.toContain('push');
  });

  it('--dry-run checks and changes nothing', async () => {
    const { dir, sha } = repo();
    const h = harness(dir, fixFor(sha));
    expect(await main(['fix', 'apply', '42', '--dry-run'], ENV, h.io)).toBe(EXIT.PASS);
    expect(readFileSync(path.join(dir, 'src/run.js'), 'utf8')).toBe(SOURCE);
    expect(h.out()).toMatch(/applies cleanly\. Nothing was changed/);
  });

  it('refuses when the file has changed since the commit the fix was proven at', async () => {
    const { dir, sha } = repo();
    writeFileSync(path.join(dir, 'src/run.js'), `${SOURCE}// local edit\n`);
    const h = harness(dir, fixFor(sha));
    expect(await main(['fix', 'apply', '42'], ENV, h.io)).toBe(EXIT.REFUSED);
    expect(h.err()).toMatch(/src\/run\.js has changed since commit/);
    expect(readFileSync(path.join(dir, 'src/run.js'), 'utf8')).toContain('// local edit');
  });

  it('refuses when the proven commit is not in this checkout', async () => {
    const { dir } = repo();
    const h = harness(dir, fixFor('f'.repeat(40)));
    expect(await main(['fix', 'apply', '42'], ENV, h.io)).toBe(EXIT.REFUSED);
    expect(h.err()).toMatch(/is not in this checkout.*git fetch origin/);
  });

  it('refuses a patch that writes any file but the finding’s', async () => {
    const { dir, sha } = repo();
    const h = harness(dir, fixFor(sha, { diff: DIFF.replaceAll('src/run.js', '../etc/x') }));
    expect(await main(['fix', 'apply', '42'], ENV, h.io)).toBe(EXIT.REFUSED);
    expect(h.gitCalls).toEqual([]);
  });

  it('a finding with no proven fix is a server answer, not an apply', async () => {
    const { dir } = repo();
    const h = harness(dir, { title: 'No proven fix' }, 404);
    expect(await main(['fix', 'apply', '42'], ENV, h.io)).toBe(EXIT.SERVER);
    expect(h.err()).toMatch(/404: No proven fix/);
    expect(h.gitCalls).toEqual([]);
  });
});

// W30-25: a test ships with the fix; the customer's CI runs it and reports.
describe('the shipped test', () => {
  const TEST = "const { run } = require('./run.js');\ntest('no eval', () => {});\n";
  const TEST_DIFF = [
    '--- /dev/null',
    '+++ b/src/run.repopulse-fix.test.js',
    '@@ -0,0 +1,2 @@',
    ...TEST.trimEnd()
      .split('\n')
      .map((l) => `+${l}`),
    '',
  ].join('\n');

  it('fix apply adds the test as a new file and says how to report it, committing nothing', async () => {
    const { dir, sha } = repo();
    const h = harness(
      dir,
      fixFor(sha, { test: { path: 'src/run.repopulse-fix.test.js', diff: TEST_DIFF } }),
    );
    expect(await main(['fix', 'apply', '42'], ENV, h.io)).toBe(EXIT.PASS);
    expect(readFileSync(path.join(dir, 'src/run.repopulse-fix.test.js'), 'utf8')).toBe(TEST);
    expect(h.out()).toMatch(/Repo Pulse has not run it/);
    expect(h.out()).toContain('repopulse fix report 42 --before fail --after pass');
    expect(h.gitCalls.map((c) => c[0])).not.toContain('commit');
  });

  it('does not add a test that would overwrite a file or leave the repository', async () => {
    const { dir, sha } = repo();
    const h = harness(
      dir,
      fixFor(sha, {
        test: {
          path: 'src/run.js',
          diff: TEST_DIFF.replace('src/run.repopulse-fix.test.js', 'src/run.js'),
        },
      }),
    );
    expect(await main(['fix', 'apply', '42'], ENV, h.io)).toBe(EXIT.PASS);
    expect(h.err()).toMatch(/shipped test was not added: src\/run\.js already exists/);
    expect(readFileSync(path.join(dir, 'src/run.js'), 'utf8')).toContain('JSON.parse');
  });

  it('fix report posts the two results and the commit, and prints the answer', async () => {
    const { dir } = repo();
    const h = harness(dir, {
      counts: true,
      reason: 'The test failed without the fix and passed with it, in your CI.',
      proof: { level: 'ci_tests', label: 'Tests pass in your CI' },
    });
    const bodies: string[] = [];
    const fetchImpl = h.io.fetch;
    h.io.fetch = (async (url: URL | string, init?: RequestInit) => {
      bodies.push(String(init?.body));
      return fetchImpl(url, init);
    }) as typeof fetch;
    expect(
      await main(
        ['fix', 'report', '42', '--before', 'fail', '--after', 'pass', '--sha', 'abc1234'],
        ENV,
        h.io,
      ),
    ).toBe(EXIT.PASS);
    expect(h.requests).toEqual([
      { url: 'https://rp.example.test/api/v1/findings/42/fix/test-result', method: 'POST' },
    ]);
    expect(JSON.parse(bodies[0]!)).toEqual({
      before: 'fail',
      after: 'pass',
      commit_sha: 'abc1234',
    });
    expect(h.out()).toMatch(/Proof: Tests pass in your CI/);
    expect(h.gitCalls).toEqual([]);
  });

  it('fix report refuses anything but pass or fail, and needs the commit', () => {
    expect(() =>
      parseArgs(
        ['fix', 'report', '42', '--before', 'ok', '--after', 'pass', '--sha', 'abc1234'],
        ENV,
      ),
    ).toThrow(/--before must be pass or fail/);
    expect(() =>
      parseArgs(['fix', 'report', '42', '--before', 'fail', '--after', 'pass'], ENV),
    ).toThrow(/--sha/);
  });
});

describe('diffTargets', () => {
  it('names the files a diff writes', () => {
    expect(diffTargets(DIFF)).toEqual(['src/run.js']);
    expect(diffTargets('--- /dev/null\n+++ b/a.js\n--- a/b.js\n+++ b/b.js\n')).toEqual([
      'a.js',
      'b.js',
    ]);
  });
});

describe('the shipped file', () => {
  const source = readFileSync(new URL('./repopulse.mjs', import.meta.url), 'utf8');
  it('never runs git commit or git push, and opens no pull request', () => {
    const gitArgs = [...source.matchAll(/io\.git\(\s*\[\s*'([a-z-]+)'/g)].map((m) => m[1]);
    expect(new Set(gitArgs)).toEqual(new Set(['rev-parse', 'cat-file', 'show', 'apply']));
    expect(source).not.toMatch(/\/pulls['"`]/);
    // W30-25: the one POST is the test-result report.
    expect([...source.matchAll(/method: '([A-Z]+)'/g)].map((m) => m[1]).sort()).toEqual([
      'GET',
      'POST',
    ]);
    expect(source).toContain('/fix/test-result');
  });
});

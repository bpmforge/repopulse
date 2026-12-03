import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  byRule,
  insideRepository,
  labClient,
  main,
  parseList,
  REPO_ROOT,
  ruleCounts,
  scanRepo,
} from './rule-lab.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHA = 'a'.repeat(40);

/** A fake install: just the routes the runner uses, recording every call. */
function fakeInstall(opts: { scanAnswers?: number[]; commit?: string } = {}) {
  const calls: { method: string; url: string; headers: Record<string, string>; body?: unknown }[] =
    [];
  const repos: { id: number; org: string; name: string }[] = [];
  const answers = [...(opts.scanAnswers ?? [202])];
  let polls = 0;
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = Object.fromEntries(
      Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [
        k.toLowerCase(),
        v,
      ]),
    );
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url: url.pathname + url.search, headers, body });
    const p = url.pathname;
    if (p === '/auth/local/login') {
      return json(
        200,
        { must_change_password: false },
        { 'set-cookie': 'rp_sid=abc; Path=/; HttpOnly' },
      );
    }
    if (headers.cookie !== 'rp_sid=abc') return json(401, { title: 'No active session' });
    if (p === '/api/v1/repos') return json(200, { items: repos });
    if (p === '/api/v1/connections/3/repos' && method === 'POST') {
      const [full] = (body as { repo_full_names: string[] }).repo_full_names;
      const [org, name] = full!.split('/');
      repos.push({ id: 7, org: org!, name: name! });
      return json(200, { created: 1 });
    }
    if (p === '/api/v1/repos/7/scan') {
      const status = answers.shift() ?? 202;
      return status === 202
        ? json(202, { started: ['semgrep', 'secrets'], already_running: [], up_to_date: [] })
        : json(status, { title: 'not yet' });
    }
    if (p === '/api/v1/repos/7/scan-runs') {
      polls++;
      const done = polls > 1;
      return json(200, {
        runs: [
          {
            scanner_key: 'semgrep',
            status: done ? 'succeeded' : 'running',
            commit_sha: opts.commit ?? SHA,
          },
          { scanner_key: 'secrets', status: 'succeeded', commit_sha: opts.commit ?? SHA },
        ],
      });
    }
    if (p === '/api/v1/findings/groups') {
      const shadow = url.searchParams.get('experimental') === 'only';
      return json(200, {
        groups: shadow
          ? [{ key: 'bpm-new-rule', count: 4, model: 0 }]
          : [
              { key: 'bpm-js-eval', count: 2, model: 0 },
              { key: 'bpm-new-rule', count: 0, model: 0 },
            ],
        rest: { groups: 0, count: 0, model: 0 },
      });
    }
    // Any other route, a forge-looking URL above all, fails the test.
    throw new Error(`unexpected call ${method} ${p}`);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const clock = () => {
  let t = 0;
  return () => (t += 1000);
};

describe('rule lab runner (W30-27)', () => {
  it('checks the list: licence required, full commit ids or null, no duplicates', () => {
    const ok = { full_name: 'o/n', licence: 'MIT', commit: SHA };
    expect(parseList({ repos: [ok, { ...ok, full_name: 'o/m', commit: null }] }).errors).toEqual(
      [],
    );
    const bad = parseList({
      repos: [
        { ...ok, full_name: 'o/l', licence: '' },
        { ...ok, full_name: 'o/x', commit: 'abc123' },
        { ...ok, full_name: 'https://github.com/o/n' },
        ok,
        { ...ok, full_name: 'O/N' },
      ],
    });
    expect(bad.errors).toHaveLength(4);
    expect(bad.repos.map((r) => r.full_name)).toEqual(['o/n']);
    // The committed list is valid.
    const committed = parseList(JSON.parse(readFileSync(path.join(HERE, 'repos.json'), 'utf8')));
    expect(committed.errors).toEqual([]);
    expect(committed.repos.length).toBeGreaterThan(0);
  });

  it('adds, scans and reads back per-rule counts through the install, never the forge', async () => {
    const install = fakeInstall({ scanAnswers: [409, 202] });
    const api = labClient({ server: 'https://lab.example/', fetch: install.fetchImpl });
    await api.login('lab@example.com', 'pw');
    const logs: string[] = [];
    const r = await scanRepo(
      api,
      { full_name: 'owner/proj', licence: 'MIT', commit: SHA },
      { connection: 3, timeoutMs: 60_000, pollMs: 0, now: clock(), log: (s) => logs.push(s) },
    );
    expect(r.error).toBeUndefined();
    expect(r.scanned_commits).toEqual([SHA]);
    expect(r.drift).toBe(false);
    expect(r.rules).toEqual([
      { rule_id: 'bpm-js-eval', active: 2, shadow: 0 },
      { rule_id: 'bpm-new-rule', active: 0, shadow: 4 },
    ]);
    expect(logs.some((l) => l.includes('not ready (409)'))).toBe(true);
    // Every call went to the install, every write carried the CSRF header.
    expect(
      install.calls.every((c) => c.url.startsWith('/auth/') || c.url.startsWith('/api/v1/')),
    ).toBe(true);
    expect(
      install.calls
        .filter((c) => c.method === 'POST')
        .every((c) => c.headers['x-requested-with'] === 'repopulse'),
    ).toBe(true);
    expect(install.calls.find((c) => c.url.includes('/connections/3/repos'))?.body).toEqual({
      repo_full_names: ['owner/proj'],
    });
  });

  it('says when the install scanned another commit than the pinned one, and stops at the deadline', async () => {
    const moved = fakeInstall({ commit: 'b'.repeat(40) });
    const api = labClient({ server: 'https://lab.example', fetch: moved.fetchImpl });
    await api.login('e', 'p');
    const r = await scanRepo(
      api,
      { full_name: 'owner/proj', licence: 'MIT', commit: SHA },
      { connection: 3, timeoutMs: 60_000, pollMs: 0, now: clock() },
    );
    expect(r.drift).toBe(true);

    const stuck = fakeInstall({ scanAnswers: Array(10).fill(409) });
    const api2 = labClient({ server: 'https://lab.example', fetch: stuck.fetchImpl });
    await api2.login('e', 'p');
    const late = await scanRepo(
      api2,
      { full_name: 'owner/proj', licence: 'MIT', commit: null },
      { connection: 3, timeoutMs: 2_500, pollMs: 0, now: clock() },
    );
    expect(late.error).toMatch(/deadline/);
  });

  it('totals counts per rule across repositories', () => {
    expect(ruleCounts({ groups: [{ key: 'a', count: 1 }] }, { groups: [] })).toEqual([
      { rule_id: 'a', active: 1, shadow: 0 },
    ]);
    const repo = (rules: { rule_id: string; active: number; shadow: number }[]) => ({
      full_name: 'o/n',
      licence: 'MIT',
      pinned_commit: null,
      scanned_commits: [],
      drift: false,
      scanners: [],
      rules,
    });
    expect(
      byRule([
        repo([{ rule_id: 'a', active: 1, shadow: 0 }]),
        repo([
          { rule_id: 'a', active: 2, shadow: 1 },
          { rule_id: 'b', active: 0, shadow: 3 },
        ]),
      ]),
    ).toEqual({ a: { repos: 2, active: 3, shadow: 1 }, b: { repos: 1, active: 0, shadow: 3 } });
  });

  it('refuses to write results inside this repository (W30-30)', async () => {
    expect(insideRepository(REPO_ROOT)).toBe(true);
    expect(insideRepository(path.join(REPO_ROOT, 'docs/benchmarks'))).toBe(true);
    expect(insideRepository(path.join(REPO_ROOT, '..', 'elsewhere'))).toBe(false);
    process.env.RULE_LAB_EMAIL = 'e';
    process.env.RULE_LAB_PASSWORD = 'p';
    try {
      const code = await main([
        'scan',
        '--server',
        'https://lab.example',
        '--connection',
        '3',
        '--out',
        path.join(REPO_ROOT, 'lab-out'),
      ]);
      expect(code).toBe(2);
    } finally {
      delete process.env.RULE_LAB_EMAIL;
      delete process.env.RULE_LAB_PASSWORD;
    }
  });
});

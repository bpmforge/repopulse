#!/usr/bin/env node
// @ts-check
// Rule Lab runner (W30-27): scan a pinned list of public repositories on a
// bpmforge Repo Pulse install, and keep what every rule found, per rule and
// per repository.
//
// THE RUNNER MAKES NO FORGE CALL. It drives the install over its own API, as
// an admin would from the screens: add a repository by owner/name, press
// "Run scans", read the runs and the findings rolled up by rule. Every forge
// request (listing, backfill, the tarball each scan reads) is made by the
// install, through its budgeted client and its rate budget (Law 7), and every
// scan reads the API tarball into an ephemeral sandbox and deletes it (C1a).
// Nothing is cloned. No customer data is involved: the list holds public
// projects only, and the install should be one that holds no customer's
// repositories.
//
// ONE FILE, NO DEPENDENCIES, like tools/repopulse-cli: plain JavaScript checked
// by tsc (`// @ts-check` + JSDoc).
//
//   RULE_LAB_EMAIL=... RULE_LAB_PASSWORD=... \
//     node tools/rule-lab/rule-lab.mjs scan --server https://lab.example --connection 3
//       [--list tools/rule-lab/repos.json] [--out DIR] [--only owner/name] [--max-repos N]
//       [--timeout-minutes 90] [--pin]
//   node tools/rule-lab/rule-lab.mjs check [--list FILE]
//
// Output (default ~/.repopulse-rule-lab/results.json): rule counts per
// repository and the commit each scanner read. Counts only, never a file or a
// line: a real weakness in someone else's project is reported to its
// maintainers privately, never published by us (docs/design/RULE_LAB.md).

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const VERSION = '1.0.0';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_LIST = path.join(HERE, 'repos.json');
export const DEFAULT_OUT = path.join(homedir(), '.repopulse-rule-lab');

/** Terminal scan-run states; anything else is still going. */
const DONE = new Set(['succeeded', 'failed', 'skipped', 'partial', 'cancelled']);

/**
 * @typedef {object} LabRepo
 * @property {string} full_name  owner/name on the install's forge
 * @property {string} licence    SPDX id or the project's own words, read from its LICENSE
 * @property {string | null} commit  the commit the Lab's figures were measured at (40 hex), null until pinned
 * @property {string} [note]
 */

/**
 * The list, checked. A repository without a licence is refused: we publish
 * counts measured on it, and must be able to say under what terms we read it.
 * @param {unknown} raw
 * @returns {{ repos: LabRepo[], errors: string[] }}
 */
export function parseList(raw) {
  /** @type {string[]} */
  const errors = [];
  /** @type {LabRepo[]} */
  const repos = [];
  const list = raw && typeof raw === 'object' ? /** @type {any} */ (raw).repos : undefined;
  if (!Array.isArray(list)) return { repos, errors: ['the list must be {"repos": [...]}'] };
  const seen = new Set();
  list.forEach((r, i) => {
    const where = `repos[${i}]`;
    if (!r || typeof r !== 'object') return void errors.push(`${where}: not an object`);
    const fullName = r.full_name;
    if (typeof fullName !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName)) {
      return void errors.push(`${where}: full_name must be owner/name`);
    }
    if (seen.has(fullName.toLowerCase())) return void errors.push(`${where}: ${fullName} twice`);
    seen.add(fullName.toLowerCase());
    if (typeof r.licence !== 'string' || r.licence.trim() === '') {
      return void errors.push(`${fullName}: no licence recorded`);
    }
    if (r.commit !== null && (typeof r.commit !== 'string' || !/^[0-9a-f]{40}$/.test(r.commit))) {
      return void errors.push(`${fullName}: commit must be a full 40-character id or null`);
    }
    repos.push({
      full_name: fullName,
      licence: r.licence,
      commit: r.commit,
      ...(typeof r.note === 'string' ? { note: r.note } : {}),
    });
  });
  return { repos, errors };
}

/**
 * @typedef {object} RuleCount
 * @property {string} rule_id
 * @property {number} active  open findings from rules that are on
 * @property {number} shadow  open findings from shadow rules (measured, not shown by default)
 */

/**
 * One repository's per-rule counts, from the two `GET /findings/groups?by=rule`
 * answers (active rules, then shadow rules only).
 * @param {{ groups: { key: string, count: number }[] }} active
 * @param {{ groups: { key: string, count: number }[] }} shadow
 * @returns {RuleCount[]}
 */
export function ruleCounts(active, shadow) {
  /** @type {Map<string, RuleCount>} */
  const rows = new Map();
  const row = (/** @type {string} */ id) => {
    let r = rows.get(id);
    if (!r) rows.set(id, (r = { rule_id: id, active: 0, shadow: 0 }));
    return r;
  };
  for (const g of active.groups) row(g.key).active += g.count;
  for (const g of shadow.groups) row(g.key).shadow += g.count;
  return [...rows.values()].sort((a, b) =>
    a.rule_id < b.rule_id ? -1 : a.rule_id > b.rule_id ? 1 : 0,
  );
}

/**
 * @typedef {object} RepoResult
 * @property {string} full_name
 * @property {string} licence
 * @property {string | null} pinned_commit
 * @property {string[]} scanned_commits  every commit a scanner read in this run
 * @property {boolean} drift  the install scanned another commit than the pinned one
 * @property {{ key: string, status: string, commit: string | null }[]} scanners
 * @property {RuleCount[]} rules
 * @property {string} [error]
 */

/**
 * Totals per rule across repositories: what the rule-level report publishes.
 * @param {RepoResult[]} repos
 */
export function byRule(repos) {
  /** @type {Record<string, { repos: number, active: number, shadow: number }>} */
  const out = {};
  for (const r of repos) {
    for (const c of r.rules) {
      const t = (out[c.rule_id] ??= { repos: 0, active: 0, shadow: 0 });
      t.repos += 1;
      t.active += c.active;
      t.shadow += c.shadow;
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** This repository's root: two levels above this file. */
export const REPO_ROOT = path.resolve(HERE, '../..');

/**
 * W30-30: Lab results never go inside this repository, so they cannot be
 * committed by accident (docs/DISCLOSURE.md).
 * @param {string} dir
 */
export function insideRepository(dir) {
  const rel = path.relative(REPO_ROOT, path.resolve(dir));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** @param {string[]} argv @param {string} name */
function flag(argv, name) {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}

/**
 * A small API client: local sign-in, the session cookie, the CSRF header the
 * install requires on writes.
 * @param {{ server: string, fetch?: typeof fetch }} opts
 */
export function labClient(opts) {
  const doFetch = opts.fetch ?? fetch;
  const base = opts.server.replace(/\/+$/, '');
  /** @type {Map<string, string>} */
  const cookies = new Map();
  /**
   * @param {string} method
   * @param {string} url
   * @param {unknown} [body]
   * @returns {Promise<{ status: number, body: any }>}
   */
  async function call(method, url, body) {
    const res = await doFetch(`${base}${url}`, {
      method,
      headers: {
        accept: 'application/json',
        'x-requested-with': 'repopulse',
        ...(cookies.size ? { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: 'manual',
    });
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const eq = pair?.indexOf('=') ?? -1;
      if (pair && eq > 0) cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = { raw: text.slice(0, 300) };
    }
    return { status: res.status, body: parsed };
  }
  return {
    call,
    /** @param {string} email @param {string} password */
    async login(email, password) {
      const r = await call('POST', '/auth/local/login', { email, password });
      if (r.status !== 200) throw new Error(`sign-in refused (${r.status})`);
      if (r.body?.must_change_password) {
        throw new Error('the Lab account must change its password in the app first');
      }
    },
  };
}

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Scan one repository on the install and read back its per-rule counts.
 * @param {ReturnType<typeof labClient>} api
 * @param {LabRepo} repo
 * @param {{ connection: number, timeoutMs: number, pollMs?: number, now?: () => number, log?: (s: string) => void }} opts
 * @returns {Promise<RepoResult>}
 */
export async function scanRepo(api, repo, opts) {
  const log = opts.log ?? (() => {});
  const now = opts.now ?? Date.now;
  const poll = opts.pollMs ?? 15_000;
  const deadline = now() + opts.timeoutMs;
  /** @type {RepoResult} */
  const result = {
    full_name: repo.full_name,
    licence: repo.licence,
    pinned_commit: repo.commit,
    scanned_commits: [],
    drift: false,
    scanners: [],
    rules: [],
  };
  const fail = (/** @type {string} */ why) => ({ ...result, error: why });

  const findRepo = async () => {
    const list = await api.call('GET', '/api/v1/repos');
    if (list.status !== 200) throw new Error(`GET /repos answered ${list.status}`);
    return /** @type {{ id: number, org: string, name: string }[]} */ (list.body.items).find(
      (r) => `${r.org}/${r.name}`.toLowerCase() === repo.full_name.toLowerCase(),
    );
  };
  let found = await findRepo();
  if (!found) {
    // The install looks the repository up on its forge, through its own client.
    const added = await api.call('POST', `/api/v1/connections/${opts.connection}/repos`, {
      repo_full_names: [repo.full_name],
    });
    if (added.status !== 200) {
      return fail(`the install did not add it (${added.status}): ${added.body?.title ?? ''}`);
    }
    log(`${repo.full_name}: added`);
    found = await findRepo();
    if (!found) return fail('added, but not listed afterwards');
  }

  // Press "Run scans". Until the first backfill has the head, the install
  // answers 409; wait and press again, inside the deadline.
  const since = new Date(now()).toISOString();
  /** @type {string[]} */
  let keys = [];
  for (;;) {
    const press = await api.call('POST', `/api/v1/repos/${found.id}/scan`, {});
    if (press.status === 202) {
      keys = [...press.body.started, ...press.body.already_running, ...press.body.up_to_date];
      break;
    }
    if (press.status === 429 || press.status === 409 || press.status === 503) {
      if (now() > deadline)
        return fail(`no scan could start before the deadline (${press.status})`);
      log(`${repo.full_name}: not ready (${press.status}), waiting`);
      await sleep(poll);
      continue;
    }
    return fail(`the install refused the scan (${press.status}): ${press.body?.title ?? ''}`);
  }
  log(`${repo.full_name}: scanning (${keys.join(', ')})`);

  /** @type {{ scanner_key: string, status: string, commit_sha: string | null }[]} */
  let runs = [];
  for (;;) {
    const r = await api.call(
      'GET',
      `/api/v1/repos/${found.id}/scan-runs?since=${encodeURIComponent(since)}`,
    );
    if (r.status !== 200) return fail(`GET scan-runs answered ${r.status}`);
    runs = r.body.runs ?? r.body.items ?? [];
    const latest = new Map();
    for (const run of runs) if (!latest.has(run.scanner_key)) latest.set(run.scanner_key, run);
    const pending = keys.filter((k) => !latest.has(k) || !DONE.has(latest.get(k).status));
    if (pending.length === 0) {
      runs = [...latest.values()];
      break;
    }
    if (now() > deadline) return fail(`still scanning at the deadline: ${pending.join(', ')}`);
    await sleep(poll);
  }
  result.scanners = runs
    .map((r) => ({ key: r.scanner_key, status: r.status, commit: r.commit_sha ?? null }))
    .sort((a, b) => (a.key < b.key ? -1 : 1));
  result.scanned_commits = [
    ...new Set(result.scanners.map((s) => s.commit).filter((c) => typeof c === 'string')),
  ].sort();
  result.drift = repo.commit !== null && result.scanned_commits.some((c) => c !== repo.commit);

  const groups = async (/** @type {string} */ mode) => {
    const g = await api.call(
      'GET',
      `/api/v1/findings/groups?by=rule&repo_id=${found.id}&status=active&experimental=${mode}`,
    );
    if (g.status !== 200) throw new Error(`findings/groups answered ${g.status}`);
    // `rest` sums the groups past the first 300; the Lab names every rule, so
    // a list that long is said rather than silently cut.
    if (g.body.rest?.groups > 0)
      log(`${repo.full_name}: ${g.body.rest.groups} rules past the first 300 not itemised`);
    return g.body;
  };
  result.rules = ruleCounts(await groups('exclude'), await groups('only'));
  return result;
}

const HELP = `rule-lab ${VERSION} — scan a pinned list of public repositories on a Repo Pulse install (W30-27)

  rule-lab scan --server URL --connection ID [--list FILE] [--out DIR] [--only owner/name]
                [--max-repos N] [--timeout-minutes 90] [--pin]
  rule-lab check [--list FILE]

Signs in with RULE_LAB_EMAIL and RULE_LAB_PASSWORD (a local admin account on the install).
The runner makes no forge call: the install adds, fetches and scans through its own
budgeted client. Results go to DIR/results.json (default ${DEFAULT_OUT}).
--pin writes each scanned commit back into the list as its pinned commit.`;

/** @param {string[]} argv */
export async function main(argv) {
  const [cmd] = argv;
  const listFile = path.resolve(flag(argv, 'list') ?? DEFAULT_LIST);
  if (cmd !== 'scan' && cmd !== 'check') {
    console.log(HELP);
    return cmd === undefined || cmd === '--help' ? 0 : 2;
  }
  const raw = JSON.parse(await readFile(listFile, 'utf8'));
  const { repos, errors } = parseList(raw);
  if (errors.length > 0) {
    for (const e of errors) console.error(`list: ${e}`);
    return 2;
  }
  if (cmd === 'check') {
    console.log(
      `${repos.length} repositories, ${repos.filter((r) => r.commit === null).length} not pinned yet`,
    );
    return 0;
  }

  const server = flag(argv, 'server');
  const connection = Number(flag(argv, 'connection'));
  const email = process.env.RULE_LAB_EMAIL;
  const password = process.env.RULE_LAB_PASSWORD;
  if (!server || !Number.isInteger(connection) || !email || !password) {
    console.error('scan needs --server, --connection and RULE_LAB_EMAIL / RULE_LAB_PASSWORD');
    return 2;
  }
  const only = flag(argv, 'only');
  const max = Number(flag(argv, 'max-repos') ?? Infinity);
  const timeoutMs = Number(flag(argv, 'timeout-minutes') ?? 90) * 60_000;
  const out = path.resolve(flag(argv, 'out') ?? DEFAULT_OUT);
  if (insideRepository(out)) {
    console.error(
      `--out ${out} is inside this repository. Lab results stay out of git (docs/DISCLOSURE.md); pick a directory elsewhere.`,
    );
    return 2;
  }

  const api = labClient({ server });
  await api.login(email, password);
  const picked = repos
    .filter((r) => !only || r.full_name.toLowerCase() === only.toLowerCase())
    .slice(0, max);
  /** @type {RepoResult[]} */
  const results = [];
  // One repository at a time: each scan is a tarball through the install's
  // budget, and the Lab never competes with itself for it.
  for (const repo of picked) {
    const r = await scanRepo(api, repo, { connection, timeoutMs, log: (s) => console.error(s) });
    console.error(
      `${repo.full_name}: ${r.error ?? `${r.rules.length} rules, at ${r.scanned_commits.map((c) => c.slice(0, 12)).join(', ') || 'no commit'}${r.drift ? ' (not the pinned commit)' : ''}`}`,
    );
    results.push(r);
  }

  await mkdir(out, { recursive: true });
  const report = {
    generated_at: new Date().toISOString(),
    server,
    list: path.basename(listFile),
    repos: results,
    by_rule: byRule(results.filter((r) => !r.error)),
  };
  await writeFile(path.join(out, 'results.json'), JSON.stringify(report, null, 2) + '\n');
  console.error(`results -> ${path.join(out, 'results.json')}`);

  if (argv.includes('--pin')) {
    for (const r of results) {
      const entry = raw.repos.find(
        (/** @type {any} */ x) => x.full_name.toLowerCase() === r.full_name.toLowerCase(),
      );
      if (!r.error && entry && r.scanned_commits.length === 1) entry.commit = r.scanned_commits[0];
    }
    await writeFile(listFile, JSON.stringify(raw, null, 2) + '\n');
  }
  return results.some((r) => r.error) ? 1 : 0;
}

const invoked = process.argv[1] ? pathToFileURL(realpathSync(process.argv[1])).href : '';
if (invoked === import.meta.url) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(3);
    },
  );
}

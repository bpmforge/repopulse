#!/usr/bin/env node
// @ts-check
// Release self-scan (W30-20, docs/RELEASE.md step 6b).
//
// Scans Repo Pulse's own release commit with the release build: an install of
// the bundle just built (the smoke-test install of step 6), signed in as a
// local admin, with bpmforge/repopulse on a forge connection. It presses "Run
// scans" through the install's own API (tools/rule-lab's client; the install
// makes every forge call through its budgeted client), reads the open
// findings back, and writes docs/release-notes/vX.Y.Z-self-scan.md:
//
//   - the commit each scanner read, and each scanner's outcome;
//   - open findings by area and risk band;
//   - every finding in the "act" band, with the reason it ships, from
//     docs/release-notes/self-scan-explained.json;
//   - the accuracy figures the release publishes (docs/benchmarks).
//
// It EXITS 1 when an act-band finding has no explanation, or when a scanner
// read another commit than the release commit: fix it or explain it before
// the tag (RELEASE.md). Explanations match on rule id and file, so they carry
// from one release to the next until the code changes.
//
//   RULE_LAB_EMAIL=... RULE_LAB_PASSWORD=... node scripts/self-scan.mjs \
//     --server http://localhost:8080 --connection 1 --version 0.4.0 \
//     --commit $(git rev-parse HEAD)

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { labClient, scanRepo } from '../tools/rule-lab/rule-lab.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SELF = 'bpmforge/repopulse';
export const EXPLAINED = path.join(ROOT, 'docs/release-notes/self-scan-explained.json');

/**
 * The area a finding belongs to, as the Repository Review report names them
 * (W30-17, repo-review.ts): model cost, security, performance, AI slop, and
 * code health for the rest.
 * @param {{ dimension: string, rule_id: string | null }} f
 */
export function areaOf(f) {
  // The same order of tests as repo-review.ts `areaOf`, so the two never disagree.
  if (f.rule_id?.startsWith('bpm-perf-ai-')) return 'Model cost';
  if (SECURITY_DIMENSIONS.includes(f.dimension)) return 'Security';
  if (f.dimension === 'performance') return 'Performance';
  if (f.dimension === 'slop' || f.dimension === 'ai_slop') return 'AI slop';
  return 'Code health';
}

/** insights SECURITY_DIMENSIONS (score/security-inputs.ts); self-scan.test.mjs keeps them equal. */
export const SECURITY_DIMENSIONS = ['security', 'secrets', 'sast', 'iac', 'dependency', 'chain', 'compound'];

/**
 * @typedef {{ id: number, dimension: string, rule_id: string | null, title: string,
 *   file: string | null, line_range?: [number | null, number | null], risk_band: string | null,
 *   severity: number }} Finding
 * @typedef {{ rule_id: string, file: string | null, reason: string }} Explanation
 */

/** @param {Finding} f @param {Explanation[]} explained */
export function explanationFor(f, explained) {
  return explained.find((e) => e.rule_id === f.rule_id && (e.file ?? null) === (f.file ?? null)) ?? null;
}

/**
 * The release check: act-band findings without a reason, and scanners that
 * read another commit or did not succeed. Pure.
 * @param {{ findings: Finding[], explained: Explanation[], commit: string,
 *   scanners: { key: string, status: string, commit: string | null }[] }} a
 */
export function releaseProblems(a) {
  /** @type {string[]} */
  const out = [];
  for (const s of a.scanners) {
    if (s.commit && s.commit !== a.commit) out.push(`${s.key} read ${s.commit.slice(0, 12)}, not the release commit`);
    if (s.status !== 'succeeded') out.push(`${s.key} ended ${s.status}`);
  }
  for (const f of a.findings) {
    if (f.risk_band === 'act' && !explanationFor(f, a.explained)) {
      out.push(`act-band finding without an explanation: ${f.rule_id ?? f.title} in ${f.file ?? 'the repository'}`);
    }
  }
  return out;
}

/**
 * The self-scan page. Pure.
 * @param {{ version: string, commit: string, date: string, findings: Finding[],
 *   explained: Explanation[], scanners: { key: string, status: string, commit: string | null }[],
 *   accuracy: { precision: number | null, recall: number | null, fixer: string | null } }} a
 */
export function renderSelfScan(a) {
  const bands = ['act', 'schedule', 'track', null];
  const areas = ['Security', 'Performance', 'Model cost', 'AI slop', 'Code health'];
  const count = (/** @type {string} */ area, /** @type {string | null} */ band) =>
    a.findings.filter((f) => areaOf(f) === area && (f.risk_band ?? null) === band).length;
  const pct = (/** @type {number | null} */ p) => (p === null ? '—' : `${(p * 100).toFixed(1)}%`);
  const act = a.findings.filter((f) => f.risk_band === 'act').sort((x, y) => x.id - y.id);
  return [
    `# Repo Pulse ${a.version}: scanned with itself`,
    '',
    `The release build scanned the release commit \`${a.commit}\` on ${a.date} (W30-20, docs/RELEASE.md).`,
    'Counts are open findings from live rules; findings from rules in trial are not counted, as in the product.',
    '',
    '## Scanners',
    '',
    '| Scanner | Outcome | Commit read |',
    '|---|---|---|',
    ...a.scanners.map((s) => `| ${s.key} | ${s.status} | ${s.commit ? `\`${s.commit.slice(0, 12)}\`` : '—'} |`),
    '',
    '## Open findings by area and risk band',
    '',
    '| Area | Act | Schedule | Track | Not priced | Total |',
    '|---|--:|--:|--:|--:|--:|',
    ...areas.map((area) => {
      const cells = bands.map((b) => count(area, b));
      return `| ${area} | ${cells.join(' | ')} | ${cells.reduce((s, n) => s + n, 0)} |`;
    }),
    `| **All** | ${bands.map((b) => a.findings.filter((f) => (f.risk_band ?? null) === b).length).join(' | ')} | ${a.findings.length} |`,
    '',
    '## High risk (act band): fixed or explained before the tag',
    '',
    ...(act.length === 0
      ? ['None open.']
      : [
          '| Finding | Rule | Where | Why it ships |',
          '|---|---|---|---|',
          ...act.map((f) => {
            const e = explanationFor(f, a.explained);
            const where = f.file ? `${f.file}${f.line_range?.[0] ? `:${f.line_range[0]}` : ''}` : 'repository';
            return `| ${f.title.replace(/\|/g, '\\|')} | \`${f.rule_id ?? '—'}\` | \`${where}\` | ${e ? e.reason.replace(/\|/g, '\\|') : '**not explained**'} |`;
          }),
        ]),
    '',
    '## Accuracy published with this release',
    '',
    `Rules on the labelled benchmark: precision ${pct(a.accuracy.precision)}, recall ${pct(a.accuracy.recall)} (docs/benchmarks/report.md).`,
    ...(a.accuracy.fixer ? [`Fixer: ${a.accuracy.fixer} (docs/benchmarks/fixer.md).`] : []),
    'Per-rule precision: docs/benchmarks/rule-precision.md.',
    '',
  ].join('\n');
}

/** The benchmark figures from the committed reports. */
export function readAccuracy(root = ROOT) {
  /** @type {{ precision: number | null, recall: number | null, fixer: string | null }} */
  const out = { precision: null, recall: null, fixer: null };
  try {
    const r = JSON.parse(readFileSync(path.join(root, 'docs/benchmarks/report.json'), 'utf8'));
    out.precision = r.totals?.precision ?? null;
    out.recall = r.totals?.recall ?? null;
  } catch {
    // Absent report: the page says "—" rather than inventing a figure.
  }
  try {
    const f = JSON.parse(readFileSync(path.join(root, 'docs/benchmarks/fixer.json'), 'utf8'));
    const m = f.models?.[0];
    if (m) {
      const kept = (m.total.counts.rule_cleared ?? 0) + (m.total.counts.second_check ?? 0);
      out.fixer = `${kept} of ${m.total.cases} cases reached a rescan-proven fix or better (${m.model}, ${m.measured.date})`;
    }
  } catch {
    // As above.
  }
  return out;
}

/** @param {ReturnType<typeof labClient>} api @param {number} repoId */
async function openFindings(api, repoId) {
  /** @type {Finding[]} */
  const out = [];
  let cursor = null;
  do {
    const q = new URLSearchParams({ repo_id: String(repoId), status: 'active', experimental: 'exclude', ...(cursor ? { cursor } : {}) });
    const r = await api.call('GET', `/api/v1/findings?${q}`);
    if (r.status !== 200) throw new Error(`GET /findings answered ${r.status}`);
    out.push(...r.body.items);
    cursor = r.body.next_cursor ?? null;
  } while (cursor);
  return out;
}

/** @param {string[]} argv @param {string} name */
const flag = (argv, name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

/** @param {string[]} argv */
async function main(argv) {
  const server = flag(argv, 'server');
  const connection = Number(flag(argv, 'connection'));
  const version = flag(argv, 'version');
  const commit = flag(argv, 'commit');
  const email = process.env[flag(argv, 'email-env') ?? 'RULE_LAB_EMAIL'];
  const password = process.env[flag(argv, 'password-env') ?? 'RULE_LAB_PASSWORD'];
  if (!server || !connection || !version || !commit || !/^[0-9a-f]{40}$/.test(commit) || !email || !password) {
    console.error(
      'usage: self-scan.mjs --server URL --connection N --version X.Y.Z --commit <40-hex sha>, with RULE_LAB_EMAIL / RULE_LAB_PASSWORD',
    );
    return 2;
  }
  const api = labClient({ server });
  await api.login(email, password);
  const timeoutMs = Number(flag(argv, 'timeout-minutes') ?? 90) * 60_000;
  const result = await scanRepo(api, { full_name: SELF, licence: 'Apache-2.0', commit }, {
    connection,
    timeoutMs,
    log: (s) => console.error(s),
  });
  if (result.error) {
    console.error(`self-scan failed: ${result.error}`);
    return 1;
  }
  const repos = await api.call('GET', '/api/v1/repos');
  const repo = repos.body.items.find((/** @type {{ org: string, name: string }} */ r) => `${r.org}/${r.name}` === SELF);
  const findings = await openFindings(api, repo.id);
  /** @type {Explanation[]} */
  const explained = JSON.parse(readFileSync(EXPLAINED, 'utf8')).explained ?? [];
  const page = renderSelfScan({
    version,
    commit,
    date: new Date().toISOString().slice(0, 10),
    findings,
    explained,
    scanners: result.scanners,
    accuracy: readAccuracy(),
  });
  const out = path.join(ROOT, `docs/release-notes/v${version}-self-scan.md`);
  writeFileSync(out, page);
  console.log(`wrote ${path.relative(ROOT, out)}: ${findings.length} open findings`);
  const problems = releaseProblems({ findings, explained, commit, scanners: result.scanners });
  for (const p of problems) console.error(`NOT READY: ${p}`);
  return problems.length > 0 ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}

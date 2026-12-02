import type { AnalysisGateway } from '@repopulse/analysis';
import { runTriage } from '../triage/run.js';
import type { TriageCandidate } from '../triage/types.js';
import {
  LAB_BAR,
  meetsLabBar,
  type LabMeasuredManifest,
  type LabRuleEntry,
} from './lab-measured.js';

// Measuring the Lab's shadow rules wide (W30-29).
//
// Reads every shadow hit the Lab install holds for the repositories a Rule Lab
// run scanned (the runner's results.json), through the install's own API, and
// puts each to the product's AI judge (runTriage, the triage checklist a scan
// uses), one hit per call, up to a cap per rule. The hit's code comes from the
// context lines the install stored at scan time; nothing is fetched from a
// forge. Calls and tokens are counted and reported with the figures.
//
// The judge's verdicts are the measurement. They stay in the Lab: what is
// published is per-rule counts and precision (docs/DISCLOSURE.md).

export interface LabFinding {
  id: number;
  repo: string;
  rule_id: string;
  scanner_key: string | null;
  dimension: string;
  title: string;
  file: string | null;
  line_range: [number | null, number | null];
  evidence: string;
  context: { start_line: number; lines: string[] } | null;
}

export type LabVerdict = 'real' | 'false' | 'unsure';

/** The install's API, as the measurement reads it. */
export interface LabApi {
  /** Shadow findings of one rule in one repository, open or confirmed, at most `max`. */
  shadowFindings(repoId: number, ruleId: string, max: number): Promise<LabFinding[]>;
  repoId(fullName: string): Promise<number | null>;
}

/** A small client over fetch: local sign-in, the session cookie, the CSRF header. */
export function labApi(opts: { server: string; fetch?: typeof fetch }) {
  const doFetch = opts.fetch ?? fetch;
  const base = opts.server.replace(/\/+$/, '');
  const cookies = new Map<string, string>();
  async function call(
    method: string,
    url: string,
    body?: unknown,
  ): Promise<{ status: number; body: unknown }> {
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
      const pair = c.split(';')[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq > 0) cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
    }
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  }
  const api: LabApi & { login(email: string, password: string): Promise<void> } = {
    async login(email, password) {
      const r = await call('POST', '/auth/local/login', { email, password });
      if (r.status !== 200) throw new Error(`sign-in refused (${r.status})`);
    },
    async repoId(fullName) {
      const r = await call('GET', '/api/v1/repos');
      if (r.status !== 200) throw new Error(`GET /repos answered ${r.status}`);
      const { items } = r.body as { items: { id: number; org: string; name: string }[] };
      const hit = items.find((x) => `${x.org}/${x.name}`.toLowerCase() === fullName.toLowerCase());
      return hit?.id ?? null;
    },
    async shadowFindings(repoId, ruleId, max) {
      const out: LabFinding[] = [];
      let cursor: string | null = null;
      do {
        const q = new URLSearchParams({
          repo_id: String(repoId),
          rule_id: ruleId,
          experimental: 'only',
          status: 'active',
          ...(cursor ? { cursor } : {}),
        });
        const r = await call('GET', `/api/v1/findings?${q}`);
        if (r.status !== 200) throw new Error(`GET /findings answered ${r.status}`);
        const page = r.body as {
          items: (Omit<LabFinding, 'repo'> & { repo: { org: string; name: string } })[];
          next_cursor?: string | null;
        };
        for (const f of page.items as (Omit<LabFinding, 'repo'> & {
          repo: { org: string; name: string };
        })[]) {
          out.push({ ...f, repo: `${f.repo.org}/${f.repo.name}` });
        }
        cursor = page.next_cursor ?? null;
      } while (cursor && out.length < max);
      return out.slice(0, max);
    },
  };
  return api;
}

/** A Lab finding as the judge's candidate, its stored context as the source window. */
export function labCandidate(f: LabFinding): TriageCandidate | null {
  const [lineStart, lineEnd] = f.line_range;
  if (!f.context || !f.file || lineStart === null) return null;
  return {
    finding: {
      dedupKey: `lab:${f.id}`,
      scannerKey: f.scanner_key ?? 'semgrep',
      ruleId: f.rule_id,
      title: f.title,
      dimension: f.dimension,
      file: f.file,
      lineStart,
      lineEnd: lineEnd ?? lineStart,
      evidenceQuote: f.evidence.slice(0, 600),
      cwe: null,
    },
    reachability: { tier: null },
    source: f.context.lines.join('\n'),
    sourceStartLine: f.context.start_line,
    effectiveRisk: 5,
  };
}

/** Counts every model call and its tokens, delegating everything else. */
export function countingGateway(gateway: AnalysisGateway) {
  const usage = { calls: 0, tokensIn: 0, tokensOut: 0, model: null as string | null };
  const counted = Object.create(gateway) as AnalysisGateway;
  counted.complete = async (prompt, opts) => {
    const r = await gateway.complete(prompt, opts);
    usage.calls += 1;
    usage.tokensIn += r.tokensIn ?? 0;
    usage.tokensOut += r.tokensOut ?? 0;
    usage.model = r.model ?? usage.model;
    return r;
  };
  return { gateway: counted, usage };
}

/** One hit's verdict from the product's judge. */
export async function judgeLabFinding(
  f: LabFinding,
  gateway: AnalysisGateway,
): Promise<LabVerdict> {
  const candidate = labCandidate(f);
  if (!candidate) return 'unsure';
  const result = await runTriage([candidate], {
    gateway,
    limit: 1,
    contextWindow: null,
    meta: { repoId: '0', prNumber: 0, initiator: 'rule-lab-measure' },
  });
  const v = result.proposals[0]?.verdict;
  return v === 'real' ? 'real' : v === 'likely_false_positive' ? 'false' : 'unsure';
}

/** Every `n`th item, so a capped rule's sample spreads over its hits and repositories. */
function spread<T>(items: readonly T[], max: number): T[] {
  if (items.length <= max) return [...items];
  const step = items.length / max;
  return Array.from({ length: max }, (_, i) => items[Math.floor(i * step)]!);
}

export interface RuleHits {
  ruleId: string;
  /** Hits counted by the runner, across repositories. */
  hits: number;
  repos: string[];
  findings: LabFinding[];
}

/** Judges up to `maxPerRule` hits of each rule and tallies them. */
export async function measureRules(
  rules: readonly RuleHits[],
  judge: (f: LabFinding) => Promise<LabVerdict>,
  opts: { maxPerRule: number; onHit?: (ruleId: string, v: LabVerdict) => void },
): Promise<LabRuleEntry[]> {
  const out: LabRuleEntry[] = [];
  for (const r of rules) {
    const sample = spread(r.findings, opts.maxPerRule);
    const tally = { real: 0, false: 0, unsure: 0 };
    for (const f of sample) {
      let v: LabVerdict;
      try {
        v = await judge(f);
      } catch {
        // A failed call is no verdict, counted as unsure, never as either side.
        v = 'unsure';
      }
      tally[v] += 1;
      opts.onHit?.(r.ruleId, v);
    }
    const decided = tally.real + tally.false;
    out.push({
      ruleId: r.ruleId,
      hits: r.hits,
      judged: sample.length,
      ...tally,
      precision: decided === 0 ? null : Math.round((tally.real / decided) * 1000) / 1000,
      repos: [...r.repos].sort(),
    });
  }
  return out;
}

/** The manifest from measured entries: live and not live by the bar. Pure. */
export function deriveLabMeasured(
  entries: readonly LabRuleEntry[],
  meta: { date: string; server: string; judge: LabMeasuredManifest['judge'] },
): LabMeasuredManifest {
  const byId = (a: LabRuleEntry, b: LabRuleEntry) => (a.ruleId < b.ruleId ? -1 : 1);
  return {
    ticket: 'W30-29',
    measured: { date: meta.date, server: meta.server },
    bar: { minJudged: LAB_BAR.minJudged, maxFalseRate: LAB_BAR.maxFalseRate },
    judge: meta.judge,
    rules: entries.filter((e) => meetsLabBar(e)).sort(byId),
    notLive: entries.filter((e) => !meetsLabBar(e)).sort(byId),
  };
}

export function renderLabMeasured(m: LabMeasuredManifest): string {
  const pct = (p: number | null) => (p === null ? '—' : `${(p * 100).toFixed(1)}%`);
  const row = (e: LabRuleEntry, live: boolean) =>
    `| \`${e.ruleId}\` | ${e.hits} | ${e.judged} | ${e.real} | ${e.false} | ${e.unsure} | ${pct(e.precision)} | ${live ? 'live' : 'shadow'} | ${e.repos.length} |`;
  return [
    '# Rule Lab: shadow rules measured wide (W30-29)',
    '',
    `Measured ${m.measured.date ?? 'never'}. Judge: ${m.judge.model ?? '—'}, ${m.judge.calls} calls, ${m.judge.tokensIn} tokens in, ${m.judge.tokensOut} out.`,
    '',
    `A rule starts live on a new install when at least ${m.bar.minJudged} of its hits were judged real or false and under ${m.bar.maxFalseRate * 100}% were false (the install's own promotion bar). The install's own findings can still demote it. Precision = real ÷ (real + false); unsure counts as neither. Counts only: no finding in a third-party project is published (docs/DISCLOSURE.md).`,
    '',
    '| Rule | Hits | Judged | Real | False | Unsure | Precision | Starts | Repos |',
    '|---|--:|--:|--:|--:|--:|--:|---|--:|',
    ...m.rules.map((e) => row(e, true)),
    ...m.notLive.map((e) => row(e, false)),
    ...(m.rules.length + m.notLive.length === 0
      ? ['| (no measurement yet) | | | | | | | | |']
      : []),
    '',
  ].join('\n');
}

/** The data module the product reads, as text. */
export function labMeasuredModule(m: LabMeasuredManifest): string {
  return [
    '// GENERATED by `pnpm --filter @repopulse/security rule-lab:measure` (lab-measure-cli.ts).',
    '// Do not edit by hand: lab-measured.test.ts fails when an entry is below the bar',
    '// or listed on the wrong side of it.',
    "import type { LabMeasuredManifest } from './lab-measured.js';",
    '',
    `export const LAB_MEASURED_MANIFEST: LabMeasuredManifest = ${JSON.stringify(m, null, 2)};`,
    '',
  ].join('\n');
}

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FIX_PAIRS_DIR, fixPairManifestSchema, type FixPair } from '../benchmark/fixer.js';
import { languageOf } from '../benchmark/stages.js';
import { pathMatcher } from '@repopulse/shared';

/** Tests, fixtures, mocks, generated and example code are not where a fix lives (W30-14 rule). */
const NOT_THE_FIX = pathMatcher(['test', 'fixture', 'mock', 'generated', 'example']);

// Rule Lab: advisories with a fix commit, turned into before/after pairs (W30-28).
//
//   pnpm --filter @repopulse/security rule-lab:pairs-from-osv <osv json file or dir> [--max N]
//
// Reads OSV advisories (the format of the GitHub Advisory Database and
// osv.dev exports), keeps those with a FIX reference to one GitHub commit and
// a CWE, and asks GitHub's public REST API for that commit's parent, changed
// files and the repository's licence. Each changed source file becomes one
// pair in fixtures/benchmark/fix-pairs/pairs.json, unpinned; then
// bench:prepare-fix-pairs --pin fetches both sides and records their hashes.
// Every id comes from the advisory and the API, never from memory.
//
// Dev tooling run by hand on a machine that can reach GitHub, like the other
// prep steps; the product's forge calls go through its budgeted client and are
// not involved. Unauthenticated calls are limited to 60 an hour; pass
// --token-env <NAME> to read a token from that variable and raise it.

export interface FixCommitRef {
  advisory: string;
  cwe: number;
  repository: string;
  commit: string;
  ecosystem: string | null;
}

const COMMIT_URL = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/commit\/([0-9a-f]{40})\/?$/;

/** The advisory's GitHub fix commits, when it names exactly one CWE. Pure. */
export function osvFixCommits(osv: unknown): FixCommitRef[] {
  if (!osv || typeof osv !== 'object') return [];
  const o = osv as {
    id?: unknown;
    aliases?: unknown;
    references?: { type?: string; url?: string }[];
    database_specific?: { cwe_ids?: unknown };
    affected?: { package?: { ecosystem?: string } }[];
  };
  if (typeof o.id !== 'string') return [];
  const cves = Array.isArray(o.aliases) ? o.aliases.filter((a) => /^CVE-/.test(String(a))) : [];
  const advisory = String(cves[0] ?? o.id);
  const cweIds = Array.isArray(o.database_specific?.cwe_ids) ? o.database_specific!.cwe_ids : [];
  // One CWE or none kept: a pair is graded against one weakness.
  if (cweIds.length !== 1) return [];
  const cwe = Number(/^CWE-(\d+)$/.exec(String(cweIds[0]))?.[1]);
  if (!Number.isInteger(cwe) || cwe <= 0) return [];
  const ecosystem = o.affected?.[0]?.package?.ecosystem ?? null;
  const out: FixCommitRef[] = [];
  for (const ref of o.references ?? []) {
    if (ref.type !== 'FIX' || typeof ref.url !== 'string') continue;
    const m = COMMIT_URL.exec(ref.url);
    if (m) out.push({ advisory, cwe, repository: m[1]!, commit: m[2]!, ecosystem });
  }
  // Several fix commits is a fix in pieces; no single pair shows it.
  return out.length === 1 ? out : [];
}

/** What the REST API says about one commit and its repository. */
export interface CommitFacts {
  parent: string | null;
  files: { filename: string; status: string; changes: number }[];
  licence: string | null;
}

/** Up to three changed source files of one known language, from the fix's facts. Pure. */
export function pairsFromCommit(ref: FixCommitRef, facts: CommitFacts): FixPair[] {
  if (!facts.parent || !facts.licence || facts.licence === 'NOASSERTION') return [];
  const files = facts.files
    .filter((f) => f.status === 'modified' && languageOf(f.filename) !== 'other')
    .filter((f) => !NOT_THE_FIX(f.filename))
    .sort((a, b) => b.changes - a.changes)
    .slice(0, 3);
  const slug = ref.advisory.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return files.map((f, i) => ({
    id: files.length === 1 ? slug : `${slug}-${i + 1}`,
    advisory: ref.advisory,
    language: languageOf(f.filename),
    cwe: ref.cwe,
    source: {
      repository: ref.repository,
      licence: facts.licence!,
      vulnerable_commit: facts.parent!,
      fixed_commit: ref.commit,
    },
    file: f.filename,
  }));
}

async function github(url: string, token: string | undefined): Promise<unknown> {
  const res = await fetch(`https://api.github.com${url}`, {
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': 'repopulse-rule-lab',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) throw new Error(`GET ${url}: ${res.status}`);
  return res.json();
}

function osvFiles(target: string): string[] {
  if (!statSync(target).isDirectory()) return [target];
  return readdirSync(target)
    .filter((f) => f.endsWith('.json'))
    .map((f) => path.join(target, f));
}

async function main(argv: string[]): Promise<number> {
  const target = argv.find(
    (a, i) => !a.startsWith('--') && argv[i - 1] !== '--max' && argv[i - 1] !== '--token-env',
  );
  if (!target) {
    console.error(
      'usage: rule-lab:pairs-from-osv <osv json file or dir> [--max N] [--token-env NAME]',
    );
    return 2;
  }
  const maxIdx = argv.indexOf('--max');
  const max = maxIdx >= 0 ? Number(argv[maxIdx + 1]) : 20;
  // Named by flag, like the bench CLIs' --api-key-env: the variable is the operator's.
  const tokenIdx = argv.indexOf('--token-env');
  const token = tokenIdx >= 0 ? process.env[argv[tokenIdx + 1] ?? ''] : undefined;
  const file = path.join(FIX_PAIRS_DIR, 'pairs.json');
  const manifest = fixPairManifestSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const have = new Set(manifest.pairs.map((p) => p.id));
  let added = 0;
  let tried = 0;
  for (const f of osvFiles(path.resolve(target))) {
    for (const ref of osvFixCommits(JSON.parse(readFileSync(f, 'utf8')))) {
      if (tried >= max) break;
      tried++;
      try {
        const commit = (await github(`/repos/${ref.repository}/commits/${ref.commit}`, token)) as {
          parents?: { sha: string }[];
          files?: { filename: string; status: string; changes: number }[];
        };
        const repo = (await github(`/repos/${ref.repository}`, token)) as {
          license?: { spdx_id?: string } | null;
        };
        const pairs = pairsFromCommit(ref, {
          parent: commit.parents?.length === 1 ? commit.parents[0]!.sha : null,
          files: commit.files ?? [],
          licence: repo.license?.spdx_id ?? null,
        });
        for (const p of pairs) {
          if (have.has(p.id)) continue;
          manifest.pairs.push(p);
          have.add(p.id);
          added++;
        }
        console.error(
          `${ref.advisory}: ${pairs.length} pair(s) from ${ref.repository}@${ref.commit.slice(0, 12)}`,
        );
      } catch (err) {
        console.error(
          `${ref.advisory}: skipped (${err instanceof Error ? err.message : String(err)})`,
        );
      }
    }
  }
  fixPairManifestSchema.parse(manifest);
  writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
  console.error(
    `${tried} fix commits read, ${added} pairs added (unpinned: run bench:prepare-fix-pairs --pin)`,
  );
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    },
  );
}

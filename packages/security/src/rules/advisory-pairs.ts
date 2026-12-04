import type { FixPair } from '../benchmark/fixer.js';
import { languageOf } from '../benchmark/stages.js';
import { pathMatcher } from '@repopulse/shared';

/** Tests, fixtures, mocks, generated and example code are not where a fix lives (W30-14 rule). */
const NOT_THE_FIX = pathMatcher(['test', 'fixture', 'mock', 'generated', 'example']);

// Rule Lab: advisories with a fix commit, turned into before/after pairs (W30-28).
//
//   pnpm --filter @repopulse/security rule-lab:pairs-from-osv <osv json file or dir> [--max N]
//
// This file holds the pure parts; the CLI that calls GitHub's API is
// scripts/pairs-from-osv.ts, outside src/, so no product source names a forge
// host (validate-arch rule 4, Law 7).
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
  // Commit links, FIX-typed first. The GitHub Advisory Database's OSV export
  // types every commit link WEB, never FIX (all 11,677 in the npm and PyPI
  // exports, 2026-12-03), so FIX alone found nothing. A WEB commit link is
  // read as the fix only when the advisory has no FIX-typed one; it is usually
  // the fix, and the draft step still keeps a rule only when it fires on the
  // parent and is silent on the commit, which a non-fix commit would not pass.
  const commitsOf = (typed: (t: string | undefined) => boolean): FixCommitRef[] => {
    const seen = new Map<string, FixCommitRef>();
    for (const ref of o.references ?? []) {
      if (!typed(ref.type) || typeof ref.url !== 'string') continue;
      const m = COMMIT_URL.exec(ref.url);
      if (m && !seen.has(`${m[1]}@${m[2]}`)) {
        seen.set(`${m[1]}@${m[2]}`, { advisory, cwe, repository: m[1]!, commit: m[2]!, ecosystem });
      }
    }
    return [...seen.values()];
  };
  const fix = commitsOf((t) => t === 'FIX');
  const out = fix.length > 0 ? fix : commitsOf((t) => t === 'WEB');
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

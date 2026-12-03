import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { FIX_PAIRS_DIR, fixPairManifestSchema } from '../src/benchmark/fixer.js';
import { osvFixCommits, pairsFromCommit } from '../src/rules/advisory-pairs.js';

// Rule Lab (W30-28): the CLI half of src/rules/advisory-pairs.ts. Dev tooling
// run by hand on a machine that can reach GitHub, like the other prep steps.
// It lives outside src/ because it calls GitHub's public REST API directly:
// the product's forge calls go through packages/forge's budgeted client
// (Law 7), and validate-arch rule 4 polices every src/ tree for the host.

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

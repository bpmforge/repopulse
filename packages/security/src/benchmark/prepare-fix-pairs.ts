import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cacheDir } from './corpus.js';
import { FIX_PAIRS_DIR, fixPairManifestSchema, type FixPair } from './fixer.js';

// Prep step for the real-CVE fix pairs (W30-26). Run by hand, never by the
// benchmark:
//
//   pnpm --filter @repopulse/security bench:prepare-fix-pairs          # fetch + verify
//   pnpm --filter @repopulse/security bench:prepare-fix-pairs --pin    # record the hashes
//
// Fetches the changed file at the vulnerable and the fixed commit from
// raw.githubusercontent.com into the gitignored cache. A pair whose commit or
// path does not resolve is refused, which is the check that its ids were read
// from upstream and not guessed; once pinned, bytes that differ are refused.

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex');

export function rawUrl(pair: FixPair, side: 'vulnerable' | 'fixed'): string {
  const commit = side === 'vulnerable' ? pair.source.vulnerable_commit : pair.source.fixed_commit;
  return `https://raw.githubusercontent.com/${pair.source.repository}/${commit}/${pair.file
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
}

async function main(argv: string[]): Promise<number> {
  const pin = argv.includes('--pin');
  const file = path.join(FIX_PAIRS_DIR, 'pairs.json');
  const manifest = fixPairManifestSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  let failed = 0;
  for (const pair of manifest.pairs) {
    const hashes: Record<'vulnerable' | 'fixed', string> = { vulnerable: '', fixed: '' };
    for (const side of ['vulnerable', 'fixed'] as const) {
      const res = await fetch(rawUrl(pair, side));
      if (!res.ok) {
        console.error(
          `${pair.id}: ${side} file did not resolve (${res.status}); check the commit and path upstream`,
        );
        failed++;
        continue;
      }
      const body = Buffer.from(await res.arrayBuffer());
      hashes[side] = sha256(body);
      if (!pin && pair.sha256 && pair.sha256[side] !== hashes[side]) {
        console.error(`${pair.id}: ${side} bytes differ from the pinned sha256; refusing`);
        failed++;
        continue;
      }
      const dest = path.join(cacheDir(FIX_PAIRS_DIR), pair.id, side, pair.file);
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, body);
    }
    if (hashes.vulnerable && hashes.fixed && hashes.vulnerable === hashes.fixed) {
      console.error(
        `${pair.id}: the file is identical at both commits, so the fix did not change it`,
      );
      failed++;
    } else if (pin && hashes.vulnerable && hashes.fixed) {
      pair.sha256 = { vulnerable: hashes.vulnerable, fixed: hashes.fixed };
    }
    if (!pin && !pair.sha256) console.error(`${pair.id}: not pinned yet; run with --pin`);
  }
  if (pin) writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n');
  console.error(`${manifest.pairs.length} pairs, ${failed} problems`);
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err);
      process.exit(1);
    },
  );
}

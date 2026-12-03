import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { CORPUS_DIR, cacheDir, suiteSchema, type PinnedSpec } from './corpus.js';

// Prep step for the pinned vulnerable-app suites (W22-10). Run by hand, never
// by the benchmark itself:
//
//   pnpm --filter @repopulse/security bench:prepare-pinned webgoat         # fetch + verify
//   pnpm --filter @repopulse/security bench:prepare-pinned webgoat --pin   # re-pin hashes
//   pnpm --filter @repopulse/security bench:prepare-pinned --all           # every pinned suite
//
// The labels are hand-written in suite.json against the pinned commit; this
// script downloads exactly the listed files into the suite's gitignored
// .cache and refuses any whose SHA-256 differs, so a moved upstream can never
// silently re-grade the labels. One raw file per request (a handful of files
// per suite), with curl for the same reason as prepare-owasp.ts.

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

export function rawFileUrl(spec: PinnedSpec, file: string): string {
  const encoded = file.split('/').map(encodeURIComponent).join('/');
  return spec.rawUrl.replace('{commit}', spec.commit).replace('{path}', encoded);
}

/** Files whose digest differs from the pin, as `path: want -> got`. */
export function hashMismatches(spec: PinnedSpec, digests: ReadonlyMap<string, string>): string[] {
  return spec.files
    .filter((f) => digests.get(f.path) !== f.sha256)
    .map((f) => `${f.path}: ${f.sha256} -> ${digests.get(f.path) ?? 'missing'}`);
}

function prepare(id: string, pin: boolean): void {
  const dir = path.join(CORPUS_DIR, id);
  const manifestPath = path.join(dir, 'suite.json');
  const manifest = suiteSchema.parse(JSON.parse(readFileSync(manifestPath, 'utf8')));
  const spec = manifest.pinned;
  if (!spec) throw new Error(`${id}: suite.json has no pinned spec`);

  const cache = cacheDir(dir);
  rmSync(cache, { recursive: true, force: true });
  const digests = new Map<string, string>();
  for (const f of spec.files) {
    const bytes = execFileSync('curl', ['-sSfL', '--retry', '3', rawFileUrl(spec, f.path)], {
      maxBuffer: 64 * 1024 * 1024,
    });
    digests.set(f.path, sha256(bytes));
    const out = path.join(cache, spec.tree, f.path);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, bytes);
  }
  if (pin) {
    for (const f of spec.files) f.sha256 = digests.get(f.path)!;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  } else {
    const bad = hashMismatches(spec, digests);
    if (bad.length > 0) {
      rmSync(cache, { recursive: true, force: true });
      throw new Error(`${id}: hash mismatch\n  ${bad.join('\n  ')}`);
    }
  }
  // The marker loadSuite reads as "prepared"; the labels themselves are in suite.json.
  writeFileSync(path.join(cache, 'labels.json'), '[]\n');
  process.stdout.write(`${id}: ${spec.files.length} files at ${spec.commit.slice(0, 12)}\n`);
}

function pinnedSuites(): string[] {
  return readdirSync(CORPUS_DIR)
    .sort()
    .filter((name) => {
      const file = path.join(CORPUS_DIR, name, 'suite.json');
      return existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).pinned !== undefined;
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const pin = args.includes('--pin');
  const ids = args.includes('--all') ? pinnedSuites() : args.filter((a) => !a.startsWith('--'));
  if (ids.length === 0) throw new Error('usage: bench:prepare-pinned <suite...> | --all [--pin]');
  for (const id of ids) prepare(id, pin);
}

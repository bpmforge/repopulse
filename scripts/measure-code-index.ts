// W22-01: index size, build time and fact counts per repository, for the
// design doc. Run on a machine that has the repositories on disk:
//
//   pnpm exec tsx scripts/measure-code-index.ts <dir> [<dir> ...] [--no-facts]
//
// Prints one JSON line per directory, then a Markdown table. Reads only;
// writes nothing to the database or the repositories.
import { buildCodeIndex } from '../packages/security/src/index/code-index.js';
import { extractFacts } from '../packages/security/src/index/facts.js';
import { basename } from 'node:path';

const args = process.argv.slice(2);
const withFacts = !args.includes('--no-facts');
const dirs = args.filter((a) => !a.startsWith('--'));
if (dirs.length === 0) {
  console.error('usage: tsx scripts/measure-code-index.ts <dir> [<dir> ...] [--no-facts]');
  process.exit(2);
}

const count = <T>(list: T[], key: (x: T) => string) => {
  const out: Record<string, number> = {};
  for (const x of list) out[key(x)] = (out[key(x)] ?? 0) + 1;
  return out;
};

const rows: Record<string, unknown>[] = [];
for (const dir of dirs) {
  const index = await buildCodeIndex(dir);
  const row: Record<string, unknown> = {
    repo: basename(dir),
    files: index.files.length,
    languages: count(index.files, (f) => f.language ?? 'other'),
    methods: count(index.files, (f) => f.method),
    defs: index.defs.length,
    refRows: index.refs.length,
    refLines: index.refs.reduce((n, r) => n + r.lines.length, 0),
    calls: index.calls.length,
    callsWithReceiver: index.calls.filter((c) => c.receiver !== null).length,
    imports: index.imports.length,
    truncated: index.truncated,
    buildMs: index.buildMs,
    jsonKb: Math.round(Buffer.byteLength(JSON.stringify(index)) / 1024),
  };
  if (withFacts) {
    const started = Date.now();
    const run = await extractFacts({ targetDir: dir });
    row.factsStatus = run.status;
    row.facts = run.facts.length;
    row.factKinds = count(run.facts, (f) => f.kind);
    row.factsMs = Date.now() - started;
    if (run.reason) row.factsReason = run.reason;
  }
  console.log(JSON.stringify(row));
  rows.push(row);
}

console.log('\n| Repo | Files | Defs | Ref rows | Calls (with receiver) | Imports | Facts | Map JSON | Build | Facts run |');
console.log('|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  console.log(
    `| ${r.repo} | ${r.files} | ${r.defs} | ${r.refRows} | ${r.calls} (${r.callsWithReceiver}) | ${r.imports} | ${r.facts ?? '-'} | ${r.jsonKb} kB | ${((r.buildMs as number) / 1000).toFixed(1)} s | ${r.factsMs !== undefined ? `${((r.factsMs as number) / 1000).toFixed(1)} s` : '-'} |`,
  );
}

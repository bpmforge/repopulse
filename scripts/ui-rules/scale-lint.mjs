#!/usr/bin/env node
// W28-02 — keep spacing on the 4-px scale (SP-1, docs/design/ux-rules).
//
// Fails when apps/web/src uses a Tailwind spacing step off the grid
// (0.5, 1.5, 2.5, 3.5, px, or an arbitrary [Npx] that is not a multiple of 4)
// for margin, padding, gap or space-*, or a CSS padding/margin/gap in px that
// is not a multiple of 4. Run by `pnpm lint`. A CSS line marked /* scale-ok */
// (a 1px border overlap) is allowed.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
const SRC = join(ROOT, 'apps', 'web', 'src');
const PROPS = '(?:m|mx|my|mt|mb|ml|mr|ms|me|p|px|py|pt|pb|pl|pr|ps|pe|gap|gap-x|gap-y|space-x|space-y)';
const TW = new RegExp(`(?<![\\w-])-?(?:[a-z0-9]+:)*${PROPS}-(0\\.5|1\\.5|2\\.5|3\\.5|px|\\[(\\d+(?:\\.\\d+)?)px\\])(?![\\w.-])`, 'g');
const CSS = /\b(?:padding|margin|gap|row-gap|column-gap)(?:-[a-z-]+)?\s*:\s*([^;]+);/g;

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

const problems = [];
for (const file of walk(SRC)) {
  const text = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file);
  const lineOf = (i) => text.slice(0, i).split('\n').length;
  if (/\.(tsx?|jsx?)$/.test(file)) {
    for (const m of text.matchAll(TW)) {
      if (m[2] !== undefined && Number(m[2]) % 4 === 0) continue;
      problems.push(`${rel}:${lineOf(m.index)}  ${m[0].trim()}`);
    }
  }
  if (file.endsWith('.css')) {
    for (const m of text.matchAll(CSS)) {
      // A hairline overlap (borders collapsing) is not a gap: mark it /* scale-ok */.
      const lineEnd = text.indexOf('\n', m.index);
      if (text.slice(m.index, lineEnd).includes('scale-ok')) continue;
      for (const v of m[1].matchAll(/(-?\d+(?:\.\d+)?)(px|rem)\b/g)) {
        const px = v[2] === 'rem' ? Number(v[1]) * 16 : Number(v[1]);
        if (Math.abs(px) % 4 !== 0) problems.push(`${rel}:${lineOf(m.index)}  ${m[0].trim()}`);
      }
    }
  }
}

if (problems.length) {
  console.error(`Spacing off the 4-px scale (SP-1), ${problems.length}:\n  ${problems.join('\n  ')}`);
  console.error('Use 4, 8, 12, 16, 24, 32, 48: tight 8, default 16, section 32.');
  process.exit(1);
}
console.log('scale-lint: spacing on the 4-px scale.');

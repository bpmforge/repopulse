import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findYamlTool } from '../benchmark/engines.js';
import { FACT_KINDS, FACTS_RULEPACK_DIR, FACTS_RULEPACK_FILE, factOf } from './facts.js';

// The fact pack (W22-01): routes, auth guards, sanitizers and sinks. The
// fixtures announce each expected fact inline — a `ruleid: <id>` comment (// or
// #) names a rule that must match the next code line — so the golden set is
// exact both ways: every announced fact found, nothing else, and nothing in
// the clean near-misses.

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACK = path.join(FACTS_RULEPACK_DIR, FACTS_RULEPACK_FILE);
const FIXTURES = path.resolve(HERE, '../../fixtures/facts');
const text = readFileSync(PACK, 'utf8');
const ids = [...text.matchAll(/^\s*-\s*id:\s*(\S+)\s*$/gm)].map((m) => m[1]!);

describe('the fact pack is ours and says only facts', () => {
  it('names every rule bpm-fact-<kind>-…, with a provenance line each', () => {
    expect(ids.length).toBeGreaterThanOrEqual(20);
    for (const id of ids) expect(id).toMatch(/^bpm-fact-(route|auth|sanitizer|sink)-/);
    expect((text.match(/provenance: written for RepoPulse/g) ?? []).length).toBe(ids.length);
    for (const marker of ['semgrep.dev', 'r2c']) expect(text).not.toContain(marker);
  });

  it('puts kind|framework|detail in every message, with a known kind', () => {
    const messages = [...text.matchAll(/^\s+message: '([^']*)'$/gm)].map((m) => m[1]!);
    expect(messages.length).toBe(ids.length);
    for (const m of messages) {
      const [kind, framework] = m.split('|');
      expect(FACT_KINDS as readonly string[], m).toContain(kind);
      expect(framework, m).toMatch(/^[a-z]+$/);
    }
  });

  it('covers routes, guards, sanitizers and sinks for Express, Flask/Django, Spring, Gin, Rails and ASP.NET', () => {
    for (const fw of ['express', 'flask', 'django', 'spring', 'gin', 'rails', 'aspnet']) {
      expect(ids, fw).toContain(`bpm-fact-route-${fw}`);
    }
    for (const fw of ['rails', 'aspnet']) expect(ids, fw).toContain(`bpm-fact-auth-${fw}`);
    for (const kind of ['auth', 'sanitizer', 'sink']) {
      expect(ids.some((id) => id.startsWith(`bpm-fact-${kind}-`))).toBe(true);
    }
  });

  it('excludes test files from every rule', () => {
    expect((text.match(/^\s+exclude: \[/gm) ?? []).length).toBe(ids.length);
  });
});

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

const ANNOUNCE = /(?:\/\/|#)\s*ruleid:\s*(bpm-\S+)/;

/** The announcements in a fixture tree, as `id:file:line` of the next code line. */
function announced(dir: string): string[] {
  const out: string[] = [];
  for (const file of walk(dir)) {
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.forEach((line, i) => {
      const m = ANNOUNCE.exec(line);
      if (!m) return;
      let j = i + 1;
      while (ANNOUNCE.test(lines[j] ?? '')) j++;
      out.push(`${m[1]}:${path.relative(dir, file)}:${j + 1}`);
    });
  }
  return out.sort();
}

describe('the fixtures announce every rule', () => {
  it('every rule has a trigger, and the clean tree announces nothing', () => {
    const named = new Set(announced(path.join(FIXTURES, 'triggering')).map((a) => a.split(':')[0]));
    expect([...named].sort()).toEqual([...ids].sort());
    expect(announced(path.join(FIXTURES, 'clean'))).toEqual([]);
  });
});

// ---- Golden sets, run by the engine on this machine ----------------------
//
// Opengrep (or Semgrep) on the PATH, no network; skipped without one. The
// worker runs the same pack in the scan sandbox (extractFacts).

const tool = findYamlTool();
const describeIfEngine = tool ? describe : describe.skip;

function runPack(target: string) {
  const r = spawnSync(
    tool!.bin,
    // Semgrep only: Opengrep 1.25 rejects --metrics and prints nothing (Mac gate,
    // 2026-12-03), like engines.ts.
    [
      'scan',
      '--config',
      PACK,
      '--json',
      '--quiet',
      ...(tool!.name === 'semgrep' ? ['--metrics=off', '--disable-version-check'] : []),
      target,
    ],
    {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        SEMGREP_ENABLE_VERSION_CHECK: '0',
        SEMGREP_SEND_METRICS: 'off',
        PYTHONUTF8: '1',
      },
    },
  );
  const out = JSON.parse(r.stdout) as {
    results: {
      check_id: string;
      path: string;
      start: { line: number };
      end: { line: number };
      extra: { message: string };
    }[];
    errors: { message?: string }[];
  };
  const ruleOf = (c: string) => c.split('.').at(-1)!;
  return {
    hits: [
      ...new Set(
        out.results.map(
          (x) => `${ruleOf(x.check_id)}:${path.relative(target, x.path)}:${x.start.line}`,
        ),
      ),
    ].sort(),
    facts: out.results.map((x) =>
      factOf({
        ruleId: ruleOf(x.check_id),
        file: path.relative(target, x.path),
        lineStart: x.start.line,
        lineEnd: x.end.line,
        message: x.extra.message,
      }),
    ),
    errors: out.errors,
  };
}

describeIfEngine('fact pack golden sets (W22-01)', () => {
  it('records exactly the facts the triggering fixtures announce', () => {
    const target = path.join(FIXTURES, 'triggering');
    const r = runPack(target);
    // Zero errors is load-bearing: a rule that fails to parse drops out silently.
    expect(r.errors).toEqual([]);
    expect(r.hits).toEqual(announced(target));
    expect(r.facts.every((f) => f !== null)).toBe(true);
    const routes = r.facts.filter((f) => f?.kind === 'route').map((f) => f!.detail);
    expect(routes).toEqual(
      expect.arrayContaining(['get /users/:id', 'GetMapping /accounts/{id}', 'GET /items/:id']),
    );
  }, 300_000);

  it('records nothing on the clean near-misses', () => {
    const r = runPack(path.join(FIXTURES, 'clean'));
    expect(r.errors).toEqual([]);
    expect(r.hits).toEqual([]);
  }, 300_000);
});

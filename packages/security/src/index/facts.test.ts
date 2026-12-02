import { describe, expect, it } from 'vitest';
import type { SemgrepRunArgs, SemgrepRunResult } from '../scanners/semgrep/scanner.js';
import {
  extractFacts,
  FACT_DETAIL_MAX,
  FACTS_RULEPACK_FILE,
  factOf,
  factsFrom,
  factsPackVersion,
} from './facts.js';

const hit = (o: Partial<SemgrepRunResult['findings'][number]>) =>
  ({
    ruleId: 'bpm-fact-route-express',
    file: 'src/app.js',
    lineStart: 3,
    lineEnd: 5,
    severity: 2,
    title: '',
    message: 'route|express|get "/users/:id"',
    yields: [],
    cwe: null,
    shippedStatus: 'active',
    ...o,
  }) as SemgrepRunResult['findings'][number];

describe('factOf', () => {
  it('reads kind, framework and detail from the message, without quotes', () => {
    expect(factOf(hit({}))).toEqual({
      path: 'src/app.js',
      kind: 'route',
      framework: 'express',
      detail: 'get /users/:id',
      ruleId: 'bpm-fact-route-express',
      startLine: 3,
      endLine: 5,
    });
  });

  it('is null for another pack, an unknown kind or a malformed message', () => {
    expect(factOf(hit({ ruleId: 'bpm-inj-sql-js' }))).toBeNull();
    expect(factOf(hit({ message: 'secret|express|x' }))).toBeNull();
    expect(factOf(hit({ message: 'no pipes here' }))).toBeNull();
  });

  it('keeps a detail short and on one line: never a block of code', () => {
    const long = factOf(hit({ message: `auth_guard|express|${'a\n  b '.repeat(200)}` }))!;
    expect(long.detail.length).toBeLessThanOrEqual(FACT_DETAIL_MAX);
    expect(long.detail).not.toContain('\n');
  });
});

describe('factsFrom', () => {
  it('keeps one fact per rule, file and line, in path then line order', () => {
    const facts = factsFrom([
      hit({ file: 'b.js', lineStart: 9 }),
      hit({ file: 'a.js', lineStart: 7 }),
      hit({ file: 'a.js', lineStart: 7, message: 'route|express|get /again' }),
      hit({
        file: 'a.js',
        lineStart: 2,
        ruleId: 'bpm-fact-sink-sql-js',
        message: 'sink|javascript|sql',
      }),
    ]);
    expect(facts.map((f) => `${f.path}:${f.startLine}:${f.kind}`)).toEqual([
      'a.js:2:sink',
      'a.js:7:route',
      'b.js:9:route',
    ]);
  });
});

describe('extractFacts', () => {
  const ok = (findings: SemgrepRunResult['findings']): SemgrepRunResult => ({
    status: 'succeeded',
    findings,
    toolErrors: [],
    durationMs: 1,
    toolVersions: { opengrep: 'test' },
  });

  it('runs only the fact pack, in the sandbox runner, and returns its facts', async () => {
    let seen: SemgrepRunArgs | null = null;
    const r = await extractFacts({
      targetDir: '/snap',
      run: async (a) => {
        seen = a;
        return ok([hit({})]);
      },
    });
    expect(r).toMatchObject({ status: 'succeeded', reason: null });
    expect(r.facts).toHaveLength(1);
    expect(seen!.targetDir).toBe('/snap');
    expect(seen!.rulepackDir).toMatch(/rulepacks[/\\]facts$/);
    expect(seen!.rulepackFiles!(FACTS_RULEPACK_FILE)).toBe(true);
    expect(seen!.rulepackFiles!('bpm-baseline.v1.yaml')).toBe(false);
  });

  it('says why when the engine failed, and returns no facts', async () => {
    const r = await extractFacts({
      targetDir: '/snap',
      run: async () => ({ ...ok([]), status: 'timed_out', error: 'took too long' }),
    });
    expect(r).toEqual({ status: 'failed', facts: [], reason: 'took too long' });
  });
});

describe('factsPackVersion', () => {
  it('names the pack file and a content hash', () => {
    expect(factsPackVersion()).toMatch(/^bpm-fact\.v1\.yaml@[0-9a-f]{12}$/);
  });
});

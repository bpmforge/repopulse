import { describe, expect, it } from 'vitest';
import type { AnalysisGateway, CompleteResult } from '@repopulse/analysis';
import { renderGraphContext, type GraphContext } from './graph.js';
import type { ContextPacket } from './packet.js';
import { runTriage } from './run.js';
import type { TriageCandidate } from './types.js';

// W22-02 slice 2: the judge's prompt carries what the code map knows about the
// flagged line, read at triage time: callers from the parsed graph (with the
// receiver and the reliability flag), callees and where they are defined, and
// the file's route and guard facts. Names and lines only.

const FILE = 'src/orders.ts';

const GRAPH: GraphContext = {
  mapCommit: 'abc123def4567890',
  sameCommit: true,
  method: 'tree-sitter',
  enclosing: { symbol: 'show', kind: 'method', startLine: 3, endLine: 12 },
  callers: {
    symbol: 'show',
    shown: [
      { path: 'src/admin.ts', caller: 'render', line: 9, receiver: null },
      { path: 'test/orders.test.ts', caller: '<module>', line: 2, receiver: 'orders' },
    ],
    total: 2,
    definitions: 2,
    crossFileGraphReliable: true,
  },
  callees: [
    {
      callee: 'load',
      receiver: 'repo',
      line: 6,
      defs: [{ path: 'src/repo.ts', line: 4, kind: 'method' }],
    },
  ],
  calleesTotal: 1,
  facts: [
    { kind: 'route', framework: 'express', detail: 'get /orders/:id', line: 2 },
    { kind: 'sink', framework: 'javascript', detail: 'sql', line: 7 },
  ],
};

const PACKET: ContextPacket = {
  v: 1,
  enclosing: null,
  definitions: [],
  unresolved: [],
  callers: {
    symbol: 'show',
    shown: [
      { symbol: 'show', file: 'src/admin.ts', line: 9, text: '  return show(req.params.id);' },
    ],
    total: 1,
    crossFileGraphReliable: false,
    method: 'name-match',
  },
  omitted: [],
};

function candidate(over: Partial<TriageCandidate> = {}): TriageCandidate {
  return {
    finding: {
      dedupKey: 'k-7',
      scannerKey: 'semgrep',
      ruleId: 'bpm-sql-concat',
      title: 'SQL built by concatenation',
      dimension: 'security',
      file: FILE,
      lineStart: 7,
      lineEnd: 7,
      evidenceQuote: 'db.query("SELECT ... " + id)',
    },
    reachability: { tier: null },
    source: [
      '  show(id) {',
      '    const repo = this.repo;',
      '    return db.query("SELECT " + id);',
      '  }',
    ].join('\n'),
    sourceStartLine: 5,
    effectiveRisk: 5,
    ...over,
  };
}

function scripted() {
  const prompts: string[] = [];
  const gateway: AnalysisGateway = {
    async complete(prompt): Promise<CompleteResult> {
      prompts.push(prompt);
      return {
        text: JSON.stringify({
          verdict: 'confirmed',
          confidence: 4,
          citations: [{ line: 7 }],
          rationale: 'reachable from a route',
          vex_justification: null,
          vex_statement: null,
          patch: null,
        }),
        model: 'scripted',
        tokensIn: 1,
        tokensOut: 1,
        costUsd: null,
        durationMs: 1,
      };
    },
    async health() {
      return { ok: true };
    },
  };
  return { gateway, prompts };
}

const meta = { repoId: '1', prNumber: 0, initiator: 'test' };

describe('the code map section of the judge prompt (W22-02 slice 2)', () => {
  it('shows graph callers with receivers and the reliability flag, facts and callees', () => {
    const r = renderGraphContext(GRAPH, 1_500);
    expect(r.text).toContain('## From the code map (parsed names and lines; no code)');
    expect(r.text).toContain('the commit of this finding');
    expect(r.text).toContain('inside method `show` (lines 3-12)');
    expect(r.text).toContain('crossFileGraphReliable=true');
    expect(r.text).toContain('2 definitions share this name');
    expect(r.text).toContain('- src/admin.ts:9 in `render`');
    expect(r.text).toContain('test/orders.test.ts:2 in `<module>` via `orders`');
    expect(r.text).toContain('- line 2: route get /orders/:id [express]');
    expect(r.text).toContain('- line 7: sink (sql) [javascript]');
    expect(r.text).toContain('- line 6: `repo`.`load` -> method at src/repo.ts:4');
    expect(r.leftOut).toEqual([]);
  });

  it('says when the map is of another commit, or the file was not parsed, or the flag is false', () => {
    const r = renderGraphContext(
      {
        ...GRAPH,
        sameCommit: false,
        method: 'regex',
        callers: { ...GRAPH.callers!, shown: [], total: 0, crossFileGraphReliable: false },
      },
      1_500,
    );
    expect(r.text).toContain('NOT the commit of this finding');
    expect(r.text).toContain('regex fallback');
    expect(r.text).toContain(
      'crossFileGraphReliable=false: an empty or short list is NOT evidence',
    );
    expect(r.text).toContain('- none');
  });

  it('names what did not fit, and never exceeds the budget', () => {
    const many: GraphContext = {
      ...GRAPH,
      callers: {
        ...GRAPH.callers!,
        shown: Array.from({ length: 12 }, (_, i) => ({
          path: `src/caller-with-a-long-name-${i}.ts`,
          caller: `handlerNumber${i}`,
          line: i + 1,
          receiver: 'someService',
        })),
        total: 40,
      },
    };
    const r = renderGraphContext(many, 300);
    expect(r.tokens).toBeLessThanOrEqual(300);
    expect(r.leftOut.some((l) => l.includes('of 40 graph callers of show'))).toBe(true);
    expect(renderGraphContext(many, 20)).toEqual({
      text: '',
      tokens: 0,
      leftOut: ['the code map section'],
    });
  });

  it('puts the section in the prompt; graph callers replace the name-matched ones, keeping their lines', async () => {
    const { gateway, prompts } = scripted();
    await runTriage([candidate({ packet: PACKET, graph: GRAPH })], { gateway, meta });
    const p = prompts[0]!;
    expect(p).toContain('## From the code map');
    expect(p).toContain('- src/admin.ts:9 in `render`: return show(req.params.id);');
    // The packet's own caller list (name-match, flag false) is not shown beside it.
    expect(p).not.toContain('found by name only');
    expect(p.indexOf('## From the code map')).toBeLessThan(p.indexOf('Respond ONLY with JSON'));
  });

  it('a finding with no map gets the prompt it got before', async () => {
    const a = scripted();
    const b = scripted();
    await runTriage([candidate({ packet: PACKET })], { gateway: a.gateway, meta });
    await runTriage([candidate({ packet: PACKET, graph: null })], { gateway: b.gateway, meta });
    expect(b.prompts[0]).toBe(a.prompts[0]);
    expect(a.prompts[0]).toContain('found by name only');
    expect(a.prompts[0]).not.toContain('## From the code map');
  });
});

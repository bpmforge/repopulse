import { describe, expect, it } from 'vitest';
import { buildCombinedPrompt } from '../specialists/combined.js';
import { specialistById } from '../specialists/registry.js';
import { runSpecialists } from '../specialists/run.js';
import type { AnalysisGateway } from '../gateway/types.js';
import { AUTHZ_FACTS_PER_FILE, authorizationAddendum, type RouteFact } from './authz.js';
import { buildChunkPrompt } from './prompt.js';

// W22-05: the authorization review reads the code map's routes and guards.

const route = (line: number, detail: string): RouteFact => ({
  kind: 'route',
  framework: 'express',
  detail,
  line,
});
const facts = new Map<string, RouteFact[]>([
  [
    'src/routes/orders.ts',
    [
      route(4, 'get /orders/:id'),
      route(9, 'delete /orders/:id'),
      { kind: 'auth_guard', framework: 'express', detail: 'requireAdmin', line: 9 },
      { kind: 'sink', framework: 'javascript', detail: 'sql', line: 5 },
    ],
  ],
  ['src/util.ts', [{ kind: 'sink', framework: 'javascript', detail: 'exec', line: 2 }]],
]);
const chunk = (paths: string[]) => ({
  paths,
  text: paths.map((p) => `--- ${p}\n+x`).join('\n'),
  promptTokens: 3,
  projectedOutputTokens: 800,
});

describe('the authorization addendum (W22-05)', () => {
  it('lists routes and guards with lines, only for files with a route; sinks are left out', () => {
    const text = authorizationAddendum(facts, ['src/routes/orders.ts', 'src/util.ts']);
    expect(text).toMatch(/compare each handler with its neighbours/);
    expect(text).toContain('- src/routes/orders.ts');
    expect(text).toContain('line 4: route get /orders/:id [express]');
    expect(text).toContain('line 9: auth guard requireAdmin [express]');
    expect(text).not.toContain('sql');
    expect(text).not.toContain('src/util.ts');
    expect(authorizationAddendum(facts, ['src/util.ts'])).toBe('');
    expect(authorizationAddendum(undefined, ['src/routes/orders.ts'])).toBe('');
  });

  it('caps the listing per file and says how many it left out', () => {
    const many = new Map([
      [
        'r.ts',
        Array.from({ length: AUTHZ_FACTS_PER_FILE + 5 }, (_, i) => route(i + 1, `get /${i}`)),
      ],
    ]);
    expect(authorizationAddendum(many, ['r.ts'])).toContain('5 more not listed');
  });

  it('rides on security prompts only, single and combined', () => {
    const base = {
      chunk: chunk(['src/routes/orders.ts']),
      prTitle: 't',
      prBody: null,
      routeFacts: facts,
    };
    expect(buildChunkPrompt({ ...base, dimension: 'security' }).text).toContain(
      'Routes and guards in these files',
    );
    expect(buildChunkPrompt({ ...base, dimension: 'performance' }).text).not.toContain(
      'Routes and guards',
    );
    const combined = buildCombinedPrompt({
      specialists: [specialistById('security'), specialistById('code_health')],
      chunk: chunk(['src/routes/orders.ts']),
      title: 'Hunt',
      routeFacts: facts,
    }).text;
    expect(combined).toContain('## Checklist: security, authorization');
    expect(combined.indexOf('authorization')).toBeLessThan(combined.indexOf('Respond ONLY'));
  });

  it('runSpecialists hands the facts to the security prompt it sends', async () => {
    const prompts: string[] = [];
    const gateway = {
      complete: async (prompt: string) => {
        prompts.push(prompt);
        return { text: '{"findings":[]}', tokensIn: 1, tokensOut: 1, model: 'm' };
      },
    } as unknown as AnalysisGateway;
    await runSpecialists(
      { kind: 'file', path: 'src/routes/orders.ts', content: 'router.get("/orders/:id", h);\n' },
      {
        gateway,
        prTitle: 't',
        meta: { repoId: '1', prNumber: 0, initiator: 'test' },
        only: ['security'],
        force: true,
        routeFacts: facts,
      },
    );
    expect(prompts.some((p) => p.includes('Routes and guards in these files'))).toBe(true);
  });
});

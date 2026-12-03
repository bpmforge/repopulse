import { describe, expect, it } from 'vitest';
import { createAnalysisGateway } from './index.js';
import { modelCallStep, type ModelCallRecord } from './steps.js';

// W30-12: every call names its step, and the gateway reports each call once.

describe('modelCallStep', () => {
  it('names the step a person recognises from the initiator, then the role', () => {
    const cases: [string, string | undefined, string][] = [
      ['ai-pass:first-look', undefined, 'first_look'],
      ['ai-pass:pull-request', 'security', 'pull_request_review'],
      ['ai-pass:review', 'security', 'review'],
      ['ai-judge', 'triage', 'judge'],
      ['ai-pass:triage', 'triage', 'judge'],
      ['scanner:dependency_cve:verify', undefined, 'cve_check'],
      ['ai-second-opinion', 'triage', 'cve_check'],
      ['scanner:anti_slop', 'ai_slop', 'slop_judgement'],
      ['ai-fix', 'patch', 'fix'],
      ['second-model-verify', undefined, 'verify'],
      ['scanner:logging_hygiene', undefined, 'scanner_check'],
      ['scheduler:rule_draft_pass', undefined, 'rule_drafting'],
      ['someone-new', 'patch', 'fix'],
      ['someone-new', undefined, 'other'],
    ];
    for (const [initiator, role, want] of cases) {
      expect(modelCallStep({ initiator, role }), initiator).toBe(want);
    }
  });
});

describe('the gateway reports every call (W30-12)', () => {
  const host = { baseUrl: 'http://127.0.0.1:1', modelSlot: 'm', providerId: 9, name: 'lan' };
  const meta = {
    repoId: '5',
    prNumber: 0,
    dimension: 'security' as const,
    checklistVersion: 'v',
    initiator: 'ai-judge',
    role: 'triage' as const,
  };
  const opts = { tier: 'T2' as const, maxTokens: 45_000, expectJson: true as const, meta };

  function reply(usage: Record<string, number> | null) {
    return async () =>
      new Response(
        JSON.stringify({
          model: 'm',
          choices: [{ message: { content: '{}' }, finish_reason: 'stop' }],
          ...(usage ? { usage } : {}),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
  }

  it('records tokens when the provider reports usage', async () => {
    const seen: ModelCallRecord[] = [];
    const gw = createAnalysisGateway({
      hosts: [host],
      fetchImpl: reply({ prompt_tokens: 120, completion_tokens: 7 }) as unknown as typeof fetch,
      onCall: (r) => void seen.push(r),
    });
    await gw.complete('p', opts);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      step: 'judge',
      repoId: '5',
      tokensIn: 120,
      tokensOut: 7,
      ok: true,
    });
  });

  it('records null, not zero, when the provider reports no usage', async () => {
    const seen: ModelCallRecord[] = [];
    const gw = createAnalysisGateway({
      hosts: [host],
      fetchImpl: reply(null) as unknown as typeof fetch,
      onCall: (r) => void seen.push(r),
    });
    await gw.complete('p', opts);
    expect(seen[0]).toMatchObject({ tokensIn: null, tokensOut: null, ok: true });
  });

  it('records a failed call, and a throwing recorder never fails the analysis', async () => {
    const seen: ModelCallRecord[] = [];
    const failing = createAnalysisGateway({
      hosts: [host],
      fetchImpl: (async () => new Response('nope', { status: 400 })) as unknown as typeof fetch,
      onCall: (r) => void seen.push(r),
    });
    await expect(failing.complete('p', opts)).rejects.toThrow();
    expect(seen.at(-1)).toMatchObject({ ok: false, tokensIn: null });

    const throwing = createAnalysisGateway({
      hosts: [host],
      fetchImpl: reply({ prompt_tokens: 1, completion_tokens: 1 }) as unknown as typeof fetch,
      onCall: () => {
        throw new Error('log down');
      },
    });
    await expect(throwing.complete('p', opts)).resolves.toMatchObject({ text: '{}' });
  });
});
